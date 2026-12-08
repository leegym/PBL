import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import psycopg2
from psycopg2.extras import Json, execute_values

from judge_rule_final import (
    judge_clause, select_contract_id_from_db, fetch_special_terms_from_db, save_rule_results_to_db, _parse_target_id,
    LEVEL_MAP
)
from explainer import analyze_clauses, print_results, load_json, SAMPLE_DIR, RETRY_WAIT, MAJOR_CATEGORY_NAMES
from rag_search import reset_usage_cost, get_usage_cost

JUDGE_WORKERS = 5   # 규칙표 판정(양식 값 추출 LLM)을 동시에 돌릴 특약 수

# DB 접속 (.env의 DB_*, 팀원 저장 함수와 같은 psycopg2 연결을 씀)
DB_CONFIG = {
    "host": os.getenv("DB_HOST"),
    "port": os.getenv("DB_PORT", "5432"),
    "dbname": os.getenv("DB_NAME"),
    "user": os.getenv("DB_USER"),
    "password": os.getenv("DB_PASSWORD"),
}


# =====================================================================
# 1. 규칙표 판정: 특약마다 judge_clause → 판정 결과(RuleResult) 목록
# =====================================================================

# 판정에 실패하면(None, Gemini 503 같은 일시 오류) RETRY_WAIT초 쉬고 한 번만 다시 시도
def judge_with_retry(target: dict) -> dict | None:
    result = judge_clause(target["target_id"], target["clause_text"])

    if result is None:
        print(f"규칙표 판정 실패, {RETRY_WAIT}초 후 다시 시도 ({target['target_id']})")
        time.sleep(RETRY_WAIT)
        result = judge_clause(target["target_id"], target["clause_text"])

    return result


# 다시 시도해도 실패한 특약(None)은 목록에 넣지 않음 → explainer가 그 특약만 분석 실패로 처리
def judge_all(targets: list[dict]) -> list[dict]:
    with ThreadPoolExecutor(max_workers=JUDGE_WORKERS) as executor:
        results = list(executor.map(judge_with_retry, targets))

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


# DB(contracts.structured_text)에서 온 특약은 target_id·원문만 있음
# → RAG 경로(검색 질의 생성·검색·리랭커·등급 의견)가 읽는 summary_text·category를 채움
#   summary_text: 없으면 원문 그대로 (RAG 경로는 검색 질의 생성 때 쉬운 요약으로 바뀜)
#   category: 없으면 판정 결과의 대분류 (예: "A 계약 체결·기간 및 종료")
def fill_rag_fields(targets: list[dict], rule_results: list[dict]) -> list[dict]:
    rule_by_id = {r["target_id"]: r for r in rule_results}
    filled = []

    for t in targets:
        t = dict(t)
        t["summary_text"] = t.get("summary_text") or t["clause_text"]

        if not t.get("category"):
            major = rule_by_id.get(t["target_id"], {}).get("major_category") or ""
            t["category"] = f"{major} {MAJOR_CATEGORY_NAMES.get(major, '')}".strip() or "미분류"

        filled.append(t)

    return filled


# =====================================================================
# 2. 전체 실행: 규칙표 판정 → explainer(규칙표 결과 그대로 또는 RAG) → 설명
# =====================================================================

# → (판정 결과 목록, 특약별 분석 결과 목록)
def run(targets: list[dict]) -> tuple[list[dict], list[dict]]:
    rule_results = judge_all(targets)
    print_judgements(targets, rule_results)
    targets = fill_rag_fields(targets, rule_results)
    print()
    return rule_results, analyze_clauses(targets, rule_results)


# =====================================================================
# 3. DB 저장: 규칙표 경로는 팀원 save_rule_results_to_db, RAG 경로·판정 실패 특약은 여기서
# =====================================================================

FAILED_TITLE = "분석하지 못한 특약"

INSERT_SQL = """
    INSERT INTO contract_findings (
        contract_id, clause_no, unit_index, category_major, category_minor, level, decided_by, rule_id,
        review_priority, precedent_dispute, title, body, fix_suggestion, target_clause, target_summary,
        evidence, case_refs, order_no, extracted
    ) VALUES %s
"""


# 팀원 저장 함수에 넘길 목록: 특약 순서 그대로, 판정 실패 특약은 grade = None 자리표시
# (팀원 함수는 grade가 없는 항목을 건너뛰지만 순번은 세므로, order_no = 특약 순번으로 양쪽이 맞음)
def rule_list_for_save(targets: list[dict], rule_results: list[dict]) -> list[dict]:
    rule_by_id = {r["target_id"]: r for r in rule_results}
    return [rule_by_id.get(t["target_id"]) or {"target_id": t["target_id"], "grade": None} for t in targets]


# RAG 경로(decided_by = llm_adjust)와 판정 실패(decided_by = error) 특약의 저장 행
# 관련 판례·사례는 등급과 상관없이 case_refs에 넣고, "판례상 다툼 소지" 태그는 주의일 때만
def build_rows(contract_id: int, targets: list[dict], rule_results: list[dict], analyses: list[dict]) -> list[dict]:
    rule_by_id = {r["target_id"]: r for r in rule_results}
    analysis_by_id = {a["target_id"]: a for a in analyses}
    rows = []

    for order_no, t in enumerate(targets, start=1):
        tid = t["target_id"]
        a = analysis_by_id[tid]

        if a["path"] == "rule":   # 규칙표 경로는 팀원 함수가 저장
            continue

        clause_no, unit_index = _parse_target_id(tid, order_no)
        row = {
            "contract_id": contract_id, "clause_no": clause_no, "unit_index": unit_index,
            "rule_id": None, "review_priority": False, "precedent_dispute": False,
            "target_clause": t["clause_text"], "order_no": order_no,
        }

        if a["path"] == "error":
            row.update({
                "category_major": "Z", "category_minor": "기타", "level": "unknown", "decided_by": "error",
                "title": FAILED_TITLE, "body": a["explanation"], "fix_suggestion": None, "target_summary": None,
                "evidence": None, "case_refs": None, "extracted": None,
            })
        else:
            r = rule_by_id[tid]
            major = r["major_category"] if r["major_category"] in ("A", "B", "C", "D", "E", "F") else "F"   # 팀원 저장과 같은 대체값
            sub_type = r["sub_type"] or "기타"
            level = LEVEL_MAP[a["grade"]]

            row.update({
                "category_major": major, "category_minor": sub_type, "level": level, "decided_by": "llm_adjust",
                "review_priority": level == "caution" and major in ("A", "B", "E"),   # 팀원 저장과 같은 기준
                "precedent_dispute": level == "caution" and bool(a["cases"]),
                "title": a["headline"] or f"{sub_type} 특약 검토",
                "body": a["explanation"],
                "fix_suggestion": a["tip"] or None,
                "target_summary": a["summary_text"],
                "evidence": a["basis"] or None,
                "case_refs": a["cases"] or None,
                "extracted": {"form_values": r.get("form_values") or {}, "needs_check": a["needs_check"],
                              "opinion_grades": a["opinion_grades"]},
            })

        rows.append(row)

    return rows


COLUMNS = ["contract_id", "clause_no", "unit_index", "category_major", "category_minor", "level", "decided_by", "rule_id",
           "review_priority", "precedent_dispute", "title", "body", "fix_suggestion", "target_clause", "target_summary",
           "evidence", "case_refs", "order_no", "extracted"]
JSON_COLUMNS = {"evidence", "case_refs", "extracted"}


# 규칙표 행에 검사·검증을 통과한 LLM 보충을 덮어씀 (팀원 함수가 넣은 직후, 같은 트랜잭션에서)
# title ← 요약(headline), fix_suggestion ← 팁(tip), evidence의 각 조문에 근거 설명(point) 추가
# 보충이 비어 있는 칸은 팀원 함수가 넣은 값을 그대로 둠 (COALESCE)
UPDATE_RULE_SQL = """
    UPDATE contract_findings
    SET title = COALESCE(%s, title), fix_suggestion = COALESCE(%s, fix_suggestion), evidence = COALESCE(%s, evidence)
    WHERE contract_id = %s AND clause_no = %s AND unit_index = %s AND decided_by = 'rule'
"""


def rule_note_updates(targets: list[dict], rule_results: list[dict], analyses: list[dict]) -> list[dict]:
    rule_by_id = {r["target_id"]: r for r in rule_results}
    analysis_by_id = {a["target_id"]: a for a in analyses}
    updates = []

    for order_no, t in enumerate(targets, start=1):
        a = analysis_by_id[t["target_id"]]

        if a["path"] != "rule":
            continue

        # 근거 설명은 순서가 아니라 (법령 표시명, 조 번호)로 짝지음 (law_label = 법령명, 시행령·시행규칙이면 "법령명 종류")
        points = {(b["law_label"], b["article_no"]): b["point"] for b in a["basis"] if b["point"]}
        evidence = None

        if points:
            evidence = []
            for b in rule_by_id[t["target_id"]].get("basis_articles") or []:
                label = b["law_name"] if b.get("law_type", "법률") == "법률" else f"{b['law_name']} {b['law_type']}"
                evidence.append({**b, "point": points.get((label, b["article_no"]), "")})

        if a["headline"] or a["tip"] or evidence:
            clause_no, unit_index = _parse_target_id(t["target_id"], order_no)
            updates.append({"target_id": t["target_id"], "clause_no": clause_no, "unit_index": unit_index,
                            "title": a["headline"] or None, "fix_suggestion": a["tip"] or None, "evidence": evidence})

    return updates


# 규칙표 행(팀원 함수: 그 계약의 기존 결과를 지우고 넣음 → 규칙표 보충 덮어쓰기)과 RAG·실패 행을 한 트랜잭션으로 저장
# run = False면 넣어 본 뒤 되돌림 (DB 제약에 걸리는지까지 확인하는 미리보기)
def save_results(conn, contract_id: int, targets: list[dict], rule_results: list[dict], analyses: list[dict],
                 run: bool):
    rows = build_rows(contract_id, targets, rule_results, analyses)

    print(f"\n[저장할 RAG·판정 실패 행] {len(rows)}개")
    for row in rows:
        print(f"  order {row['order_no']} / 조항 {row['clause_no']}-{row['unit_index']} / {row['decided_by']} {row['level']}"
              f" / {row['category_major']} {row['category_minor']} / 판례 {len(row['case_refs'] or [])}개"
              f"{' (다툼 소지)' if row['precedent_dispute'] else ''} / {row['title']}")

    values = [tuple(Json(row[c]) if c in JSON_COLUMNS and row[c] is not None else row[c] for c in COLUMNS)
              for row in rows]

    updates = rule_note_updates(targets, rule_results, analyses)

    print(f"\n[규칙표 행에 덮어쓸 LLM 보충] {len(updates)}개")
    for u in updates:
        print(f"  {u['target_id']} / 조항 {u['clause_no']}-{u['unit_index']} / 요약 {'있음' if u['title'] else '없음'}"
              f" / 팁 {'있음' if u['fix_suggestion'] else '없음'}"
              f" / 근거 설명 {sum(1 for e in u['evidence'] or [] if e['point'])}개")

    try:
        rule_count = save_rule_results_to_db(
            conn, contract_id, rule_list_for_save(targets, rule_results),
            clause_texts={t["target_id"]: t["clause_text"] for t in targets}, replace_existing=True, commit=False,
        )

        updated = 0

        with conn.cursor() as cur:
            for u in updates:
                cur.execute(UPDATE_RULE_SQL, (u["title"], u["fix_suggestion"], Json(u["evidence"]) if u["evidence"] else None,
                                              contract_id, u["clause_no"], u["unit_index"]))
                updated += cur.rowcount   # 근거 조문이 없어 팀원 함수가 건너뛴 특약은 0

            if values:
                execute_values(cur, INSERT_SQL, values)

        if run:
            conn.commit()
            print(f"\nDB 저장 완료: contract_id={contract_id}, 규칙표 {rule_count}개(보충 반영 {updated}개) "
                  f"+ RAG·판정 실패 {len(rows)}개")
        else:
            conn.rollback()
            print(f"\n미리보기: 규칙표 {rule_count}개(보충 반영 {updated}개) + RAG·판정 실패 {len(rows)}개를 넣어 보고 되돌림 "
                  f"(DB 변경 없음). "
                  f"저장하려면 --run")
    except Exception:
        conn.rollback()
        raise


# 실행
# cd src && uv run python pipeline.py               → json_data/targets.json으로 분석만 (DB 사용 안 함)
# cd src && uv run python pipeline.py --db          → DB 계약서를 골라 분석, 저장은 미리보기만
# cd src && uv run python pipeline.py --db --run    → DB 계약서를 골라 분석하고 contract_findings에 저장
if __name__ == "__main__":
    reset_usage_cost()

    if "--db" in sys.argv:
        conn = psycopg2.connect(**DB_CONFIG)

        try:
            contract_id = select_contract_id_from_db(conn)
            targets = [{"target_id": tid, "clause_text": text}
                       for tid, text in fetch_special_terms_from_db(conn, contract_id)]

            if not targets:
                print(f"contract_id={contract_id}에 분석할 특약이 없습니다.")
            else:
                print(f"\n== contract_id={contract_id} 특약 {len(targets)}개: 규칙표 판정 + RAG + 설명 생성 ==")
                rule_results, analyses = run(targets)
                print_results(analyses, {t["target_id"]: t["clause_text"] for t in targets})
                save_results(conn, contract_id, targets, rule_results, analyses, run="--run" in sys.argv)
        finally:
            conn.close()
    else:
        # 특약 파싱 결과 샘플
        targets = load_json(SAMPLE_DIR / "targets.json")
        print("== 규칙표 판정 + RAG + 설명 생성 ==")
        print_results(run(targets)[1], {t["target_id"]: t["clause_text"] for t in targets})

    print(f"\n이번 실행 비용: 약 ${get_usage_cost():.3f} (임베딩 제외)")
