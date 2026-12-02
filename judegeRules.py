import json
import operator
import re
from collections import defaultdict
from google import genai
from concurrent.futures import ThreadPoolExecutor

client = genai.Client(api_key=)

with open(r"C:\Users\USER\OneDrive\바탕 화면\pbl\rules.json", "r", encoding="utf-8") as f:
    RULES = json.load(f)

schema_guide = defaultdict(lambda: defaultdict(set))
sub_to_major = {} 

for rule in RULES:
    sub_type = rule["세부유형"]
    # 규칙 ID의 첫 알파벳을 대분류(major_category)로 추출 (예: "A01" -> "A")
    if rule.get("id"):
        sub_to_major[sub_type] = rule["id"][0].upper()

    for cond in rule["조건"]:
        field = cond["항목"]
        val = cond["기준"]
        if isinstance(val, str):
            schema_guide[sub_type][field].add(val)
        else:
            schema_guide[sub_type][field].add(f"<숫자({type(val).__name__})>")

guide_text = ""
for sub_type, fields in schema_guide.items():
    guide_text += f"\n- 세부유형: '{sub_type}'\n"
    for field, vals in fields.items():
        guide_text += f"  * {field}: {list(vals)}\n"

def parse_basis_article(article_str: str, law_type: str = "법률") -> dict:
    parts = article_str.strip().split(" ", 1)
    law_name = parts[0]
    article_no = parts[1] if len(parts) > 1 else ""
    return {
        "law_name": law_name,
        "law_type": law_type,
        "article_no": article_no
    }

def parse_precedent(prec_str: str) -> dict:
    cleaned = re.sub(r"^(대법원|헌법재판소|서울고등법원|서울중앙지방법원)\s*", "", prec_str.strip())
    return {"case_no": cleaned}

#양식표 채우기
def extract_slots(clause_text: str) -> dict:
    prompt = f"""
    당신은 임대차 계약서 특약 분석기입니다. 
    아래 [추출 가이드]를 참고하여, 주어진 [특약 문장]을 해당하는 '세부유형'으로 분류하고 각 항목의 값을 JSON으로 추출하세요.

    [추출 가이드 (세부유형별 항목 및 허용된 기준값)]
    {guide_text}

    [규칙]
    1. 특약의 의미가 가이드의 선택지와 일치하면 반드시 가이드에 적힌 정확한 문자열(또는 숫자)로 매핑하세요. (예: '계약금을 돌려주지 않는다' -> '포기')
    2. 특약에서 해당 항목에 대한 언급이 없으면 null을 넣으세요.
    3. 특약 내용이 너무 모호하거나, 가이드에 없는 예외적인 조건이 붙어 1차 규칙으로 판정하기 위험하면 "is_ambiguous": true로 설정하세요.

    [출력 JSON 형식]
    {{
      "세부유형": "가이드에 있는 세부유형 중 하나",
      "추출값": {{
        "항목명": "매핑된 값 또는 숫자"
      }},
      "is_ambiguous": false
    }}

    [특약 문장]
    "{clause_text}"
    """

    response = client.models.generate_content(
        model="gemini-3.8-flash",
        contents=prompt,
        config={
            "response_mime_type": "application/json",
            "temperature": 0.0,
            "thinking_config": {"thinking_budget": 0},
        },
    )
    return json.loads(response.text)

OPS = {
    "=": operator.eq,
    "!=": operator.ne,
    ">": operator.gt,
    "<": operator.lt,
    ">=": operator.ge,
    "<=": operator.le,
}

GRADE_PRIORITY = {"위험": 3, "주의": 2, "일반": 1}

def judge_clause(target_id: str, clause_text: str) -> dict:
    extracted = extract_slots(clause_text)
    sub_type = extracted.get("세부유형", "")
    major_category = sub_to_major.get(sub_type, "")
    raw_slots = extracted.get("추출값") or {}

    form_values = {
        k: {"value": v} for k, v in raw_slots.items() if v is not None
    }

    # 모호함 -> 규칙표로 전달
    if extracted.get("is_ambiguous"):
        return {
            "target_id": target_id,
            "major_category": major_category,
            "sub_type": sub_type,
            "grade": None,
            "matched_rule_ids": [],
            "basis_articles": [],
            "precedents": [],
            "rule_text": "",
            "form_values": form_values
        }

    matched_rules = []
    for rule in RULES:
        if rule.get("세부유형") != sub_type:
            continue

        matched = True
        for cond in rule["조건"]:
            field = cond["항목"]
            op_str = cond["비교"]
            target_val = cond["기준"]
            actual_val = raw_slots.get(field)

            if actual_val is None or op_str not in OPS:
                matched = False
                break
            try:
                if not OPS[op_str](actual_val, target_val):
                    matched = False
                    break
            except TypeError:
                matched = False
                break

        if matched:
            matched_rules.append(rule)

    # 일치하는 규칙이 x -> 규칙표로 넘김
    if not matched_rules:
        return {
            "target_id": target_id,
            "major_category": major_category,
            "sub_type": sub_type,
            "grade": None,
            "matched_rule_ids": [],
            "basis_articles": [],
            "precedents": [],
            "rule_text": "",
            "form_values": form_values
        }

    primary_rule = max(matched_rules, key=lambda r: GRADE_PRIORITY.get(r["등급"], 0))
    
    matched_rule_ids = [r["id"] for r in matched_rules]
    
    basis_articles = []
    seen_articles = set()
    for r in matched_rules:
        law_type = r.get("기준성격", "법률")
        if law_type == "판례": 
            law_type = "법률"
        for art in r.get("근거조문", []):
            if art not in seen_articles:
                seen_articles.add(art)
                basis_articles.append(parse_basis_article(art, law_type))


    precedents = []
    seen_precs = set()
    for r in matched_rules:
        raw_prec = r.get("참고판례")
        if raw_prec:
            for p in str(raw_prec).split(","):
                p_clean = p.strip()
                if p_clean and p_clean not in seen_precs:
                    seen_precs.add(p_clean)
                    precedents.append(parse_precedent(p_clean))

    return {
        "target_id": target_id,
        "major_category": major_category,
        "sub_type": sub_type,
        "grade": primary_rule["등급"],
        "matched_rule_ids": matched_rule_ids,
        "basis_articles": basis_articles,
        "precedents": precedents,
        "rule_text": primary_rule.get("설명", ""),
        "form_values": form_values
    }

if __name__ == "__main__":
    sample_inputs = [
        "차임 연체가 1기에 달한 경우 임대인은 독촉 절차 없이 임차인에게 즉시 퇴거를 요구할 수 있다.", 
        "월세 연체 시 연체액에 연 15%의 이자를 더하여 보증금에서 공제할 수 있다.", 
        "수리가 필요한 때에는 임차인이 지체 없이 임대인에게 통지한다.",
        "임차인이 중개보수를 지급하지 아니하는 경우 임대인은 계약갱신을 거절할 수 있다.",
        "임차주택 실내에서는 흡연을 금지하기로 한다.",
        "임차인은 임대인의 요청이 있으면 계약 이행 확인서를 작성하여 제출하며, 그 기재 내용은 임대인이 정한다."
    ]

    with ThreadPoolExecutor(max_workers=5) as executor:
        results = list(executor.map(
            lambda idx_text: judge_clause(f"T{idx_text[0]:02d}", idx_text[1]),
            enumerate(sample_inputs, 1)
        ))

    print(json.dumps(results, ensure_ascii=False, indent=2))

    output_path = r"C:\Users\USER\OneDrive\바탕 화면\pbl\rule_results.json"
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print(f"판정 결과가 '{output_path}'에 저장되었습니다.")