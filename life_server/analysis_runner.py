# 계약서 AI 분석 실행 (life_server ↔ 팀원 분석 코드 연결)
# 분석 코드 위치: 프로젝트 루트의 extract_targets.py, pipeline.py(judgeRules), explainer.py, rag_search.py ...
# 흐름: PDF 글자 추출 → 특약 추출(extract_targets) → 규칙표 판정(judge_all) → RAG·설명(analyze_clauses)
#       → contract_findings에 넣을 행으로 변환
import os
import sys

import pymupdf

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)  # 루트의 분석 코드를 import 하려고

# 분석에 꼭 필요한 .env 값 (life_server/.env)
REQUIRED_ENV = ["GOOGLE_API_KEY", "MODEL_NAME", "DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"]

GRADE_TO_LEVEL = {"위험": "risk", "주의": "caution", "일반": "normal"}

# 규칙표에 안 걸려 대분류가 없을 때: 특약 추출 분류 → 대분류(A~F)
CATEGORY_TO_MAJOR = {
    "계약기간": "A", "계약해지": "A",
    "보증금": "B",
    "차임": "C", "관리비": "C",
    "수선의무": "D", "원상복구": "D",
    "특약": "F",
}

DEFAULT_TITLE = {"risk": "위험한 특약", "caution": "확인이 필요한 특약", "normal": "큰 문제 없는 특약"}


# 분석 준비 안 된 값 목록 (비어 있으면 분석 가능)
def missing_env():
    return [name for name in REQUIRED_ENV if not (os.getenv(name) or "").strip()]


MIN_TEXT = 30  # 이보다 글자가 적으면 스캔본으로 보고 OCR

# 스캔·사진 PDF 글자 읽기 (Gemini, GOOGLE_API_KEY 사용)
OCR_MODEL = "gemini-3.8-flash"  # 팀원 분석 코드와 같은 모델
OCR_PROMPT = (
    "이 PDF는 스캔하거나 사진으로 찍은 부동산 임대차 계약서예요.\n"
    "모든 페이지의 글자를 위에서 아래 순서대로 원문 그대로 옮겨 적으세요.\n"
    "- 요약, 설명, 고쳐 쓰기 없이 글자만 출력\n"
    "- 표는 한 행을 한 줄로\n"
    "- 체크된 칸은 ☑, 빈 칸은 □\n"
    "- 읽을 글자가 없으면 아무것도 출력하지 않기"
)


def ocr_text(path):
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=os.getenv("GOOGLE_API_KEY"))
    with open(path, "rb") as f:
        pdf = types.Part.from_bytes(data=f.read(), mime_type="application/pdf")
    response = client.models.generate_content(model=OCR_MODEL, contents=[pdf, OCR_PROMPT])
    return response.text or ""


# PDF 글자 추출 (글자가 없는 스캔본은 OCR)
def pdf_text(path):
    with pymupdf.open(path) as pdf:
        text = "\n".join(page.get_text() for page in pdf)
    if len(text.strip()) >= MIN_TEXT:
        return text

    print("[OCR] PDF에 글자가 없어서 Gemini로 읽어요:", os.path.basename(path))
    text = ocr_text(path)
    if len(text.strip()) < MIN_TEXT:
        raise ValueError("PDF에서 글자를 읽지 못했어요. 스캔 상태를 확인해 주세요")
    return text


def major_of(rule, target):
    major = (rule or {}).get("major_category") or ""
    if len(major) == 1 and major in "ABCDEF":
        return major
    category = (target or {}).get("category")
    category = getattr(category, "value", category) or ""  # Enum이면 값만
    return CATEGORY_TO_MAJOR.get(str(category), "F")


# 분석 결과 → contract_findings 행 목록
def to_rows(targets, rule_results, results):
    target_by_id = {t["target_id"]: t for t in targets}
    rule_by_id = {r["target_id"]: r for r in rule_results}
    rows = []

    for no, r in enumerate(results, start=1):
        target = target_by_id.get(r["target_id"], {})
        rule = rule_by_id.get(r["target_id"])
        level = GRADE_TO_LEVEL.get(r.get("grade"))
        failed = level is None  # 이 특약만 분석 실패

        if failed:
            level = "caution"
        basis = r.get("basis") or []
        rule_ids = (rule or {}).get("matched_rule_ids") or []

        # 규칙표로 정해졌고 근거 조문이 있으면 'rule', 그 외(RAG·LLM 판단, 실패)는 'llm_adjust'
        if r.get("path") == "rule" and rule_ids and basis:
            decided_by, rule_id = "rule", rule_ids[0]
        else:
            decided_by, rule_id = "llm_adjust", None

        rows.append({
            "clause_no": no,
            "unit_index": 1,
            "category_major": major_of(rule, target),
            "category_minor": (rule or {}).get("sub_type") or "기타",
            "level": level,
            "decided_by": decided_by,
            "rule_id": rule_id,
            "review_priority": level == "caution" and bool(r.get("needs_check")),
            "title": "분석하지 못한 특약" if failed else (r.get("headline") or DEFAULT_TITLE[level]),
            "body": r.get("explanation") or "설명을 만들지 못했어요.",
            "fix_suggestion": r.get("tip") or None,
            "target_clause": target.get("clause_text") or "",
            "target_summary": target.get("summary_text") or None,
            "evidence": basis or None,
            "order_no": no,
            "extracted": (rule or {}).get("form_values") or None,
            "judgment_log": {
                "path": r.get("path"),
                "grade": r.get("grade"),
                "needs_check": r.get("needs_check"),
                "matched_rule_ids": rule_ids,
                "opinion_grades": r.get("opinion_grades") or [],
                "precedents": r.get("precedents") or [],
            },
        })
    return rows


# 종합 위험도: 특약 중 가장 높은 등급
def overall_of(rows):
    levels = {row["level"] for row in rows}
    if "risk" in levels:
        return "risk"
    if "caution" in levels:
        return "caution"
    return "normal"


# PDF 하나 분석 → (종합 위험도, 행 목록)
def analyze(path):
    # 무거운 분석 코드는 실제로 분석할 때만 불러옴 (키 없이도 서버는 켜지게)
    from extract_targets import extract_targets
    from pipeline import judge_all
    from explainer import analyze_clauses

    text = pdf_text(path)
    targets = extract_targets(text) or []
    if not targets:
        return "normal", []
    rule_results = judge_all(targets)
    results = analyze_clauses(targets, rule_results)
    rows = to_rows(targets, rule_results, results)
    return overall_of(rows), rows
