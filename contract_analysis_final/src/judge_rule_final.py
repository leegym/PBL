import os
import json
import operator
import re
from collections import defaultdict
from pathlib import Path
from google import genai
from concurrent.futures import ThreadPoolExecutor
from dotenv import load_dotenv
from rag_search import print_usage
import psycopg2
from psycopg2.extras import Json, execute_values

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY")
DATABASE_URL = os.getenv("DATABASE_URL")

client = genai.Client(api_key=GOOGLE_API_KEY)

SLOT_MODEL = "gemini-4-hydrogen"   # 특약 양식 값 추출 모델

# 규칙표: 이 파일과 같은 폴더(src)의 rules.json (실행 위치와 상관없이 찾음)
RULES_PATH = Path(__file__).resolve().parent / "rules.json"

with open(RULES_PATH, "r", encoding="utf-8") as f:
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

# 근거조문 글자 → {법령명, 법령 종류, 조 번호} (DB 조회 없이 글자만 봄)
# 앞의 "참고:"와 뒤의 "[DB 밖]"은 떼고, 법령명 뒤에 시행령·시행규칙이 있으면 그것을 법령 종류로 씀 (없으면 법률)
# 예: "참고: 주택임대차보호법 시행령 제9조" → 주택임대차보호법 / 시행령 / 제9조
def parse_basis_article(article_str: str) -> dict:
    text = re.sub(r"^참고\s*:\s*", "", article_str.strip())
    text = re.sub(r"\s*\[DB 밖\]$", "", text)
    law_name, _, article_no = text.partition(" ")
    law_type = "법률"
    for t in ("시행규칙", "시행령"):
        if article_no.startswith(t + " "):
            law_type = t
            article_no = article_no[len(t):].strip()
            break
    return {
        "law_name": law_name,
        "law_type": law_type,
        "article_no": article_no
    }

def parse_precedent(prec_str: str) -> dict:
    cleaned = re.sub(r"^(대법원|헌법재판소|서울고등법원|서울중앙지방법원|서울중앙지법)\s*", "", prec_str.strip())
    return {"case_no": cleaned}

#양식표 채우기
def extract_slots(clause_text: str, target_id: str = "") -> dict:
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
        model=SLOT_MODEL,
        contents=prompt,
        config={
            "response_mime_type": "application/json",
            "temperature": 0.0,
            "thinking_config": {"thinking_level": "LOW"},
        },
    )
    print_usage(f"{target_id} 특약 양식 값 추출", response, SLOT_MODEL)
    return json.loads(response.text)

# in: 기준값이 추출값 안에 들어 있으면 걸림 (여러 개 선택 칸)
# 추출값이 목록이면 그 항목 중 하나와 같을 때, 글자면 그 글자 안에 기준값이 들어 있을 때
def contains(actual_val, target_val) -> bool:
    if isinstance(actual_val, list):
        return target_val in actual_val
    return str(target_val) in str(actual_val)


OPS = {
    "=": operator.eq,
    "!=": operator.ne,
    ">": operator.gt,
    "<": operator.lt,
    ">=": operator.ge,
    "<=": operator.le,
    "in": contains,
}

GRADE_PRIORITY = {"위험": 3, "주의": 2, "일반": 1}
RULE_GRADES = {r["id"]: r["등급"] for r in RULES}   # 규칙 ID → 등급 (저장할 rule_id를 고를 때 씀)

# 양식 값 추출에 실패하면 경고 후 None (호출하는 쪽에서 판정 결과 목록에 넣지 않음 → explainer가 분석 실패로 처리)
def judge_clause(target_id: str, clause_text: str) -> dict | None:
    try:
        extracted = extract_slots(clause_text, target_id)
        if not isinstance(extracted, dict) or not isinstance(extracted.get("추출값") or {}, dict):
            raise ValueError(f"응답 형식이 다름: {str(extracted)[:100]}")
    except Exception as e:
        print(f"[경고] 규칙표 판정 실패 ({target_id}): {e}")
        return None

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
        for art in r.get("근거조문", []):
            basis = parse_basis_article(art)
            # "참고:"를 뗀 뒤 같은 조문이 되면 한 번만 넣음
            key = (basis["law_name"], basis["law_type"], basis["article_no"])
            if key not in seen_articles:
                seen_articles.add(key)
                basis_articles.append(basis)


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


# DB 저장 (contract_findings)
LEVEL_MAP = {
    "위험": "risk",
    "주의": "caution",
    "일반": "normal",
}

def _parse_target_id(target_id: str, fallback_idx: int) -> tuple[int, int]:
    nums = [int(n) for n in re.findall(r"\d+", str(target_id))]
    if len(nums) >= 2:
        return nums[0], nums[1]
    elif len(nums) == 1:
        return nums[0], 1
    return fallback_idx, 1


def select_contract_id_from_db(conn) -> int:
    """
    DB의 contracts 테이블에 올라온 계약서 목록을 조회해 출력하고,
    사용자가 선택한 contract_id를 반환합니다.
    """
    with conn.cursor() as cur:
        cur.execute("""
            SELECT id, file_name, status, created_at
            FROM contracts
            ORDER BY id DESC
        """)
        rows = cur.fetchall()

    if not rows:
        raise ValueError("DB의 contracts 테이블에 저장된 계약서가 없습니다.")

    print("\n=== DB에 등록된 계약서 목록 ===")
    valid_ids = set()
    for cid, file_name, status, created_at in rows:
        valid_ids.add(cid)
        print(f"  [ID: {cid}] 파일명: {file_name} | 상태: {status} | 등록일: {created_at}")

    latest_id = rows[0][0]
    while True:
        user_input = input(f"\n분석할 계약서 ID를 입력하세요 (엔터 시 최신 ID={latest_id} 선택): ").strip()
        if not user_input:
            return latest_id
        if user_input.isdigit() and int(user_input) in valid_ids:
            return int(user_input)
        print("목록에 있는 올바른 계약서 ID 숫자를 입력해 주세요.")


def fetch_special_terms_from_db(conn, contract_id: int) -> list[tuple[str, str]]:
    """
    contracts 테이블에서 해당 contract_id의 structured_text JSON을 읽어
    '특약사항' (또는 'special_terms') 목록을 [(target_id, text), ...] 형태로 반환합니다.
    """
    with conn.cursor() as cur:
        cur.execute(
            "SELECT structured_text FROM contracts WHERE id = %s",
            (contract_id,)
        )
        row = cur.fetchone()

    if not row:
        raise ValueError(f"contracts 테이블에 id={contract_id} 데이터가 존재하지 않습니다.")

    structured_text = row[0]
    if not structured_text:
        return []

    if isinstance(structured_text, str):
        structured_text = json.loads(structured_text)

    # 실제 DB에 저장된 키('특약사항')를 우선 조회하고, 없으면 'special_terms' 확인
    special_terms = structured_text.get("특약사항") or structured_text.get("special_terms") or []
    indexed_inputs = []

    for idx, term in enumerate(special_terms, start=1):
        if isinstance(term, dict):
            clause_no = term.get("no", idx)
            clause_text = (term.get("text") or "").strip()
        else:
            clause_no = idx
            clause_text = str(term).strip()

        if clause_text:
            indexed_inputs.append((f"T{int(clause_no):02d}", clause_text))

    return indexed_inputs


def save_rule_results_to_db(
    conn,
    contract_id: int,
    results: list[dict | None],
    clause_texts: dict[str, str] | None = None,
    replace_existing: bool = True,
    commit: bool = True,        # False면 커밋하지 않음 (부르는 쪽에서 다른 저장과 묶어서 커밋)
) -> int:
    clause_texts = clause_texts or {}
    rows_to_insert = []
    seen_units = set()

    valid_results = [r for r in results if r is not None]

    for order_no, item in enumerate(valid_results, start=1):
        raw_grade = item.get("grade")
        if not raw_grade or raw_grade not in LEVEL_MAP:
            continue

        level = LEVEL_MAP[raw_grade]
        target_id = item.get("target_id", "")
        clause_no, unit_index = _parse_target_id(target_id, order_no)

        if (clause_no, unit_index) in seen_units:
            raise ValueError(f"중복된 특약 조각입니다: contract_id={contract_id}, clause_no={clause_no}, unit_index={unit_index}")
        seen_units.add((clause_no, unit_index))

        category_major = item.get("major_category") or "F"
        category_minor = item.get("sub_type") or "기타"
        decided_by = "rule"

        matched_rule_ids = item.get("matched_rule_ids") or []
        if not matched_rule_ids:
            raise ValueError(f"rule 판정 결과에 rule_id가 없습니다: target_id={target_id}")
        # 등급을 정한 규칙(가장 높은 등급, 같으면 먼저 걸린 규칙)과 같은 규칙
        rule_id = max(matched_rule_ids, key=lambda rid: GRADE_PRIORITY.get(RULE_GRADES.get(rid), 0))

        review_priority = (level == "caution") and (category_major in ("A", "B", "E"))

        basis_articles = item.get("basis_articles") or []
        if not basis_articles:
            # DB 제약: decided_by = rule이면 evidence가 꼭 있어야 함 → 이 특약만 저장하지 않음
            print(f"[경고] 근거 조문이 없어 저장하지 않음: target_id={target_id}")
            continue

        # 참고 판례는 등급과 상관없이 저장하고, "판례상 다툼 소지" 태그는 주의일 때만
        precedents = item.get("precedents") or []
        case_refs_val = Json(precedents) if len(precedents) > 0 else None
        precedent_dispute = (level == "caution") and len(precedents) > 0

        extracted_payload = {
            "form_values": item.get("form_values") or {},
            "matched_rule_ids": matched_rule_ids,
        }

        target_clause = clause_texts.get(target_id, "")
        rule_text = item.get("rule_text", "")

        rows_to_insert.append((
            contract_id,
            clause_no,
            unit_index,
            category_major,
            category_minor,
            level,
            decided_by,
            rule_id,
            review_priority,
            precedent_dispute,
            f"{category_minor} 특약 검토",
            rule_text,
            None,
            target_clause,
            None,
            Json(basis_articles),
            case_refs_val,
            order_no,
            Json(extracted_payload),
        ))

    insert_sql = """
        INSERT INTO contract_findings (
            contract_id,
            clause_no,
            unit_index,
            category_major,
            category_minor,
            level,
            decided_by,
            rule_id,
            review_priority,
            precedent_dispute,
            title,
            body,
            fix_suggestion,
            target_clause,
            target_summary,
            evidence,
            case_refs,
            order_no,
            extracted
        ) VALUES %s
    """

    def write(cur):
        if replace_existing:
            cur.execute("DELETE FROM contract_findings WHERE contract_id = %s", (contract_id,))
        if rows_to_insert:
            execute_values(cur, insert_sql, rows_to_insert)

    if commit:
        with conn:                      # 끝나면 커밋, 오류면 되돌림
            with conn.cursor() as cur:
                write(cur)
    else:
        with conn.cursor() as cur:      # 커밋은 부르는 쪽에서
            write(cur)

    return len(rows_to_insert)


if __name__ == "__main__":
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL 환경변수가 설정되지 않았습니다.")

    conn = psycopg2.connect(DATABASE_URL)

    try:
        # 1. DB에 올라온 계약서 목록을 보여주고 분석할 contract_id 선택
        target_contract_id = select_contract_id_from_db(conn)

        # 2. 선택한 계약서의 DB(contracts.structured_text)에서 특약 목록 불러오기
        indexed_inputs = fetch_special_terms_from_db(conn, target_contract_id)
        if not indexed_inputs:
            print(f"contract_id={target_contract_id}에 분석할 특약이 없습니다.")
        else:
            clause_text_map = dict(indexed_inputs)

            # 3. 규칙표 기반 특약 판정 실행
            with ThreadPoolExecutor(max_workers=5) as executor:
                results = list(executor.map(
                    lambda item: judge_clause(item[0], item[1]),
                    indexed_inputs
                ))

            print(json.dumps(results, ensure_ascii=False, indent=2))

            # 4. 규칙 판정 결과 DB 저장 실행
            saved_count = save_rule_results_to_db(
                conn=conn,
                contract_id=target_contract_id,
                results=results,
                clause_texts=clause_text_map,
                replace_existing=True,
            )
            print(f"DB(contract_findings)에 contract_id={target_contract_id}의 규칙 판정 결과 {saved_count}건이 저장되었습니다.")
    finally:
        conn.close()
