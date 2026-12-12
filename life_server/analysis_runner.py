# 계약서 AI 위험 분석 실행 (life_server ↔ 진철 님 분석 코드 연결)
# 분석 코드 위치: 프로젝트 루트의 contract_analysis_final/src (함수만 빌려 씀, 파일은 안 고침)
# 흐름: contracts.structured_text의 '특약사항'(계약서 읽기 parse_runner가 채움)
#       → 규칙표 판정 → RAG·설명 생성(pipeline.run) → contract_findings 저장 → 종합 위험도
# ※ 팀원 코드는 분석 실패 특약을 Z·unknown·error로, 참고 판례를 등급과 상관없이 저장하는데
#   지금 공유 DB 제약이 그 값을 막아서, 저장할 때만 DB에 맞게 바꿈 (DB 스키마·팀원 파일은 그대로)
import importlib
import importlib.util
import os
import sys
import threading

from psycopg2.extras import Json, execute_values

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT_DIR, "contract_analysis_final", "src")

# 분석에 꼭 필요한 .env 값 (life_server/.env)
REQUIRED_ENV = ["GOOGLE_API_KEY", "DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"]
# 꼭 필요한 파이썬 패키지 (불러오는 이름: 설치하는 이름)
REQUIRED_PACKAGES = {"google.genai": "google-genai", "psycopg": "psycopg[binary]", "pydantic": "pydantic"}
# 분석 코드 파일 (루트에도 같은 이름 파일이 있어서 이 폴더에서 불러왔는지 확인함)
ANALYSIS_MODULES = ["pipeline", "judge_rule_final", "explainer", "rag_search", "reranker"]

_modules = None
_modules_lock = threading.Lock()


def installed(module):
    try:
        return importlib.util.find_spec(module) is not None
    except ModuleNotFoundError:
        return False


# 준비 안 된 것 → 안내 문구 (준비됐으면 "")
def setup_problem():
    env = [name for name in REQUIRED_ENV if not (os.getenv(name) or "").strip()]
    packages = [pkg for module, pkg in REQUIRED_PACKAGES.items() if not installed(module)]
    if env:
        return "계약서 분석 설정이 아직 안 돼 있어요. life_server/.env에 " + ", ".join(env) + " 값을 넣어 주세요"
    if packages:
        return "계약서 분석에 필요한 프로그램이 없어요. pip install " + " ".join(packages) + " 를 실행해 주세요"
    if not os.path.isdir(SRC_DIR):
        return "분석 코드(contract_analysis_final/src)를 찾을 수 없어요"
    return ""


def same_dir(module, folder):
    here = os.path.dirname(os.path.abspath(module.__file__))
    return os.path.normcase(here) == os.path.normcase(folder)


# 분석 코드 불러오기 (처음 한 번만) → (pipeline, judge_rule_final)
def modules():
    global _modules
    with _modules_lock:
        if _modules is None:
            if SRC_DIR in sys.path:
                sys.path.remove(SRC_DIR)
            sys.path.insert(0, SRC_DIR)  # 루트의 같은 이름 파일보다 먼저 찾게
            pipeline = importlib.import_module("pipeline")
            judge = importlib.import_module("judge_rule_final")
            wrong = [name for name in ANALYSIS_MODULES if name in sys.modules and not same_dir(sys.modules[name], SRC_DIR)]
            if wrong:
                raise ImportError("분석 코드를 잘못된 곳에서 불러왔어요: " + ", ".join(wrong) + " (서버를 다시 켜 주세요)")
            _modules = (pipeline, judge)
    return _modules


# 저장 행을 지금 DB 제약에 맞춤
def fit_row(row):
    row = dict(row)
    # 분석 실패 특약: DB에 없는 값(Z·unknown·error) 대신 '주의'로 (제목은 "분석하지 못한 특약" 그대로)
    if row["decided_by"] == "error":
        row.update({"category_major": "F", "level": "caution", "decided_by": "llm_adjust"})
    # DB는 판례(case_refs)를 '판례상 다툼 소지'일 때만 받음 → 그 외에는 extracted로 옮겨 둠
    if row["case_refs"] and not row["precedent_dispute"]:
        row["extracted"] = dict(row["extracted"] or {}, case_refs=row["case_refs"])
        row["case_refs"] = None
    return row


# contract_findings 저장 (팀원 pipeline.save_results와 같은 순서·SQL, 값만 DB 제약에 맞춤, 커밋은 부르는 쪽에서)
def save(conn, contract_id, targets, rule_results, analyses):
    pipeline, judge = modules()

    # 1) 규칙표 행 (그 계약의 기존 결과를 지우고 넣음). 주의가 아니면 참고 판례는 빼고 저장 (위 DB 제약)
    rules_for_db = [r if r.get("grade") == "주의" else dict(r, precedents=[]) for r in rule_results]
    judge.save_rule_results_to_db(
        conn, contract_id, pipeline.rule_list_for_save(targets, rules_for_db),
        clause_texts={t["target_id"]: t["clause_text"] for t in targets}, replace_existing=True, commit=False,
    )

    with conn.cursor() as cur:
        # 2) 규칙표 행에 LLM 보충(요약·팁·근거 설명) 덮어쓰기
        for u in pipeline.rule_note_updates(targets, rule_results, analyses):
            cur.execute(pipeline.UPDATE_RULE_SQL, (u["title"], u["fix_suggestion"], Json(u["evidence"]) if u["evidence"] else None,
                                                   contract_id, u["clause_no"], u["unit_index"]))

        # 3) RAG 경로·분석 실패 행
        rows = [fit_row(row) for row in pipeline.build_rows(contract_id, targets, rule_results, analyses)]
        if rows:
            values = [tuple(Json(row[c]) if c in pipeline.JSON_COLUMNS and row[c] is not None else row[c] for c in pipeline.COLUMNS)
                      for row in rows]
            execute_values(cur, pipeline.INSERT_SQL, values)


# 종합 위험도: 저장된 특약 중 가장 높은 등급 (특약이 없으면 normal)
def overall_of(conn, contract_id):
    with conn.cursor() as cur:
        cur.execute("SELECT DISTINCT level FROM contract_findings WHERE contract_id = %s", (contract_id,))
        levels = {row[0] for row in cur.fetchall()}
    for level in ("risk", "caution"):
        if level in levels:
            return level
    return "normal"


# 계약서 하나 분석 → contract_findings 저장 (커밋은 부르는 쪽에서), 반환: (종합 위험도, 특약 수)
# conn: psycopg2 연결 (팀원 함수가 기본 cursor로 row[0]을 읽으므로 RealDictCursor 연결은 안 됨)
def analyze(conn, contract_id):
    pipeline, judge = modules()

    targets = [{"target_id": tid, "clause_text": text} for tid, text in judge.fetch_special_terms_from_db(conn, contract_id)]
    conn.commit()  # 읽기만 했으니 트랜잭션을 닫음 (분석이 몇 분 걸려도 DB에 트랜잭션을 열어 두지 않게)
    if not targets:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM contract_findings WHERE contract_id = %s", (contract_id,))
        return "normal", 0

    rule_results, analyses = pipeline.run(targets)
    if all(a["path"] == "error" for a in analyses):
        raise RuntimeError("특약을 하나도 분석하지 못했어요 (Gemini API 키·연결을 확인해 주세요)")

    save(conn, contract_id, targets, rule_results, analyses)
    return overall_of(conn, contract_id), len(targets)
