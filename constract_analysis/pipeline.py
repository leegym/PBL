import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ocr.judgeRule_최종 import judge_clause
from explainer import analyze_clauses, print_results, load_json
from rag_search import reset_usage_cost, get_usage_cost

JUDGE_WORKERS = 5   # 규칙표 판정(양식 값 추출 LLM)을 동시에 돌릴 특약 수
TARGETS_PATH = Path(__file__).resolve().parent / "targets.json"   # 특약 파싱 결과 샘플 (pipeline.py와 같은 폴더)


# =====================================================================
# 1. 규칙표 판정: 특약마다 judge_clause → 판정 결과(RuleResult) 목록
# =====================================================================

# 판정에 실패한 특약(None)은 목록에 넣지 않음 → explainer가 그 특약만 분석 실패로 처리
def judge_all(targets: list[dict]) -> list[dict]:
    with ThreadPoolExecutor(max_workers=JUDGE_WORKERS) as executor:
        results = list(executor.map(
            lambda t: judge_clause(t["target_id"], t["clause_text"]),
            targets
        ))

    return [r for r in results if r is not None]


def print_judgements(targets: list[dict], rule_results: list[dict]):
    rule_by_id = {r["target_id"]: r for r in rule_results}

    print("\n[규칙표 판정 결과]")
    for t in targets:
        r = rule_by_id.get(t["target_id"])
        if r is None:
            print(f"  {t['target_id']}: 판정 실패")
            continue
        grade = r["grade"] or "없음 → RAG"
        print(f"  {t['target_id']}: {r['major_category']} {r['sub_type']} / 등급 {grade} / 걸린 규칙 {r['matched_rule_ids']}")


# =====================================================================
# 2. 전체 실행: 규칙표 판정 → explainer(규칙표 결과 그대로 또는 RAG) → 설명
# =====================================================================

def run(targets: list[dict]) -> list[dict]:
    rule_results = judge_all(targets)
    print_judgements(targets, rule_results)
    print()
    return analyze_clauses(targets, rule_results)


if __name__ == "__main__":

    # 특약 파싱 결과 샘플 (팀원에게 넘겨받는 형식)
    targets = load_json(TARGETS_PATH)
    clause_by_id = {t["target_id"]: t["clause_text"] for t in targets}
    reset_usage_cost()

    print("== 규칙표 판정 + RAG + 설명 생성 ==")
    print_results(run(targets), clause_by_id)

    print(f"\n이번 실행 비용: 약 ${get_usage_cost():.3f} (임베딩 제외)")
