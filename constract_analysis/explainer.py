import os
import re
import json
import time
import textwrap
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Literal, TypedDict

import psycopg
from dotenv import load_dotenv
from google import genai
from pydantic import BaseModel, Field, ValidationError
from rag_search import (
    generate_legal_queries, rag_search, get_embeddings, print_usage, reset_usage_cost, get_usage_cost, psycopg_db
)
from reranker import rerank, MANDATORY_RULES

load_dotenv()

# Gemini 설정
GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY")

client = genai.Client(
    api_key=GOOGLE_API_KEY
)

# 등급 의견 (RAG 경로 전용)
OPINION_MODEL = "gemini-3.8-flash"   # 등급을 정하는 핵심 판단이라 설명 생성과 같은 모델
OPINION_RUNS = 1                     # temperature 0이면 여러 번 물어도 같은 답이라 1번만
OPINION_TEMPERATURE = 0
OPINION_MAX_OUTPUT_TOKENS = 4096     # 응답 폭주 방지 (3.8-flash는 생각 토큰도 여기에 포함)

# 설명 생성 (두 경로 공통)
EXPLAIN_MODEL = "gemini-3.8-flash"
EXPLAIN_TEMPERATURE = 0
EXPLAIN_MAX_OUTPUT_TOKENS_BASE = 2048      # 응답 폭주 방지 (생각 토큰 포함)
EXPLAIN_MAX_OUTPUT_TOKENS_PER_ITEM = 1024  # 특약 1개당 추가 허용량

# 의견 보정: 다수 의견이 "일반"이어도 대분류 F(생활)일 때만 일반으로 둠 (팀 결정에 따라 끄고 켬)
RAG_NORMAL_ONLY_F = True

# 검색·리랭커, 설명 생성 호출이 예외로 실패했을 때 재시도 전 대기(초)
RETRY_WAIT = 1

# 비슷한 판례·사례 카드 (RAG 경로 설명 생성에만 넣음, 등급 의견에는 넣지 않음)
CARD_MAX_DISTANCE = 0.30   # 코사인 거리가 이보다 작은 카드만 후보 (시험에서 관련 없는 특약은 0.32 이상)
CARD_TOP_K = 3             # 특약당 후보 카드 최대 수 (실제로 쓸 카드는 설명 생성 LLM이 고름)

MAJOR_CATEGORY_NAMES = {
    "A": "계약 체결·기간 및 종료",
    "B": "보증금",
    "C": "차임 및 기타 금전",
    "D": "주택의 유지·관리 및 책임",
    "E": "권리관계 및 권리행사 제한",
    "F": "생활",
    "Z": "미분류·별도 검토",
}


# =====================================================================
# 0. 팀원 코드 연결 지점 (규칙표 판정 결과)
# =====================================================================

# 규칙표 판정 결과 입력 형식 (모든 특약에 하나씩 있고, 대분류·세부 유형은 항상 들어 있음)
# 규칙표는 팀원 코드 안에서만 쓰고, 여기서는 판정 결과만 받음
# grade가 있으면 그 등급으로 바로 설명, grade = None이면 RAG 경로로 등급을 정함
class FormValue(TypedDict):
    value: object       # 값 (여러 개 선택 칸이면 목록)


class BasisArticle(TypedDict):
    law_name: str       # 법령명 (예: 민법, 주택임대차보호법)
    law_type: str       # 법령 종류: 법률 | 시행령 | 시행규칙
    article_no: str     # 조 번호 (예: 제623조, 제6조의3)


class Precedent(TypedDict):
    case_no: str        # 사건번호 (예: 94다34692). 제목은 DB case_cards에서 찾음


class RuleResult(TypedDict):
    target_id: str
    major_category: str                                  # 대분류 A~F, Z
    sub_type: str                                        # 세부 유형
    grade: Literal["위험", "주의", "일반"] | None         # 걸린 규칙 중 가장 높은 등급, 안 걸렸으면 None (→ RAG 경로)
    matched_rule_ids: list[str]                          # 걸린 규칙 ID 목록 (경로 판단에는 쓰지 않음)
    basis_articles: list[BasisArticle]                   # 걸린 규칙의 근거 법령 (규칙에 안 걸렸으면 [])
    precedents: list[Precedent]                          # 걸린 규칙의 참고 판례 (없으면 [])
    rule_text: str                                       # 규칙표에 적힌 이 특약에 대한 설명 (없으면 "")
    form_values: dict[str, FormValue]                    # {칸이름: {"value": 값}}


def to_rule_result(raw: dict) -> RuleResult:
    """팀원 규칙표 판정 코드 연결 지점: 팀원 코드 출력 → RuleResult (지금은 그대로 반환)"""
    return raw


# =====================================================================
# 1. 공통 도구
# =====================================================================

# 잘린 JSON에서 끝까지 완성된 객체 중 model 형식에 맞는 것만 꺼냄
def salvage_items(text: str | None, model: type[BaseModel]) -> list[BaseModel]:
    decoder = json.JSONDecoder()
    text = text or ""
    items = []
    pos = text.find("{")

    while pos != -1:
        try:
            obj, end = decoder.raw_decode(text, pos)
            items.append(model.model_validate(obj))
            pos = text.find("{", end)
        except (ValueError, ValidationError):
            pos = text.find("{", pos + 1)

    return items


def is_truncated(response) -> bool:
    return bool(response.candidates) and str(response.candidates[0].finish_reason).endswith("MAX_TOKENS")


def article_title_text(article: dict) -> str:
    title = f"({article['article_title']})" if article.get("article_title") else ""
    return f"{article['law_label']} {article['article_number']}{title}"


def category_text(item: dict) -> str:
    major = item["major_category"]
    return f"{major} {MAJOR_CATEGORY_NAMES.get(major, '')} / {item['sub_type']}"


# =====================================================================
# 2. 근거 가져오기 (판정 결과의 참고 판례 제목은 DB 조회, RAG 경로 조문은 검색·리랭크)
# =====================================================================

# 사건번호 모양만 뽑음 (예: "대법원 94다34692 판결" → 94다34692, "94다34692, 94다34708" → 둘 다)
CASE_NO_RE = re.compile(r"\d{2,4}[가-힣]{1,3}\d+")


# 판정 결과로 받은 참고 판례의 제목·요약을 DB case_cards에서 찾음 (DB에 없거나 조회에 실패하면 사건번호만 씀)
# items: [(target_id, precedents)] → {target_id: [{case_no, title, summary}]}
def fetch_precedents(items: list[tuple[str, list[Precedent]]]) -> dict[str, list[dict]]:
    cards = {}
    db_failed = False

    if any(precedents for _, precedents in items):
        try:
            with psycopg.connect(**psycopg_db) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT case_no, title, summary FROM case_cards WHERE card_type = 'precedent'")
                    for case_no, title, summary in cur.fetchall():
                        for no in CASE_NO_RE.findall(case_no or ""):
                            cards[no] = {"title": title, "summary": summary}
        except Exception as e:
            db_failed = True
            print(f"[경고] 판례 DB 조회 실패, 사건번호만 사용: {e}")

    result = {}

    for target_id, precedents in items:
        found = []

        for p in precedents:
            card = next((cards[no] for no in CASE_NO_RE.findall(p["case_no"]) if no in cards), None)

            if card is None and not db_failed:
                print(f"[경고] DB에 없는 판례, 사건번호만 사용: {target_id} - {p['case_no']}")

            found.append({"case_no": p["case_no"], **(card or {"title": None, "summary": None})})

        result[target_id] = found

    return result


def search_articles(target: dict, legal_query: str) -> tuple[list[dict], bool]:
    """최종 근거 조문과 검색 실패 여부를 반환 (실패하면 1초 쉬고 한 번만 다시 시도)"""

    for attempt in range(2):
        try:
            candidates = rag_search([target["summary_text"], legal_query])
            return rerank(target, candidates), False
        except Exception as e:
            if attempt == 0:
                print(f"검색·리랭크 실패, {RETRY_WAIT}초 후 다시 시도 ({target['target_id']}): {e}")
                time.sleep(RETRY_WAIT)
            else:
                print(f"[경고] 검색·리랭크 실패, 조문 없이 진행 ({target['target_id']}): {e}")

    return [], True


# 요약·원문 두 임베딩 중 더 가까운 거리로 카드를 고름 (<=> 코사인 거리: 작을수록 가까움)
CARD_SQL = """
    SELECT card_type, title, case_no, summary, distance
    FROM (
        SELECT card_type, title, case_no, summary,
               LEAST(embedding <=> %s::vector, embedding <=> %s::vector) AS distance
        FROM case_cards
    ) c
    WHERE distance < %s
    ORDER BY distance
    LIMIT %s
"""


def search_cards(items: list[dict]) -> dict[str, list[dict]]:
    """RAG 경로 특약마다 비슷한 판례·사례 카드 후보를 찾음 (모든 특약을 임베딩 1회로, 실패하면 1초 쉬고 한 번만 다시 시도)"""

    if not items:
        return {}

    # 특약마다 [요약, 원문] 순서로 임베딩
    texts = []

    for item in items:
        texts += [item.get("summary_text") or item["clause_text"], item["clause_text"]]

    for attempt in range(2):
        try:
            embeddings = get_embeddings(texts)
            cards = {}

            with psycopg.connect(**psycopg_db) as conn:
                with conn.cursor() as cur:
                    for i, item in enumerate(items):
                        cur.execute(CARD_SQL, (str(embeddings[2 * i]), str(embeddings[2 * i + 1]),
                                               CARD_MAX_DISTANCE, CARD_TOP_K))
                        cards[item["target_id"]] = [
                            {"card_type": card_type, "title": title, "case_no": case_no, "summary": summary}
                            for card_type, title, case_no, summary, _ in cur.fetchall()
                        ]

            return cards
        except Exception as e:
            if attempt == 0:
                print(f"판례·사례 검색 실패, {RETRY_WAIT}초 후 다시 시도: {e}")
                time.sleep(RETRY_WAIT)
            else:
                print(f"[경고] 판례·사례 검색 실패, 사례 없이 진행: {e}")

    return {}


# =====================================================================
# 3. 등급 의견 (RAG 경로 전용)
# =====================================================================

class Opinion(BaseModel):
    grade: Literal["위험", "주의", "일반"] = Field(
        description="특약 등급"
    )
    reason: str = Field(
        description="어떤 조문과 비교해 왜 그 등급인지 1~2문장"
    )
    basis_article_ids: list[int] = Field(
        description="근거로 쓴 조문의 article_id 목록 (목록에 있는 것만)"
    )


OPINION_PROMPT = """당신은 대학생 임차인을 돕는 주택 월세 계약 검토자입니다.
아래 특약이 임차인에게 어떤지, 제공된 법령 조문을 근거로 등급 의견을 내세요.

[특약]
분류: {category}
원문: {clause_text}
요약: {summary_text}

[관련 법령 조문]
{articles_text}

[등급 정의]
- 위험: 법령·판례에 반해 임차인에게 불리하거나(무효가 될 수 있음), 보증금·주거 안정에 직접 타격을 주는 특약
- 주의: 법 위반은 아니지만 법의 기본값보다 임차인에게 불리하거나, 쓰여 있는 표현이 모호해 분쟁 소지가 있는 특약
- 일반: 법 기본값과 같고 명확한 특약, 또는 임차인에게 유리한 특약

[판단 원칙]
1. 위험은 위 조문 중 하나를 근거로 댈 수 있을 때만 줍니다. 근거 없이 불리하기만 하면 주의입니다.
2. 위험과 주의 사이에서 애매하면 주의, 주의와 일반 사이에서 애매하면 주의입니다.
3. 법이 정한 기한·기간·금액·비율을 줄이거나, 임대인에게 법에 없는 일방적 권한을 주면 불리한 것으로 봅니다.
4. 특약에 쓰여 있지 않은 내용(누락)만으로는 주의로 올리지 않습니다.
5. 양쪽이 함께 정하는 "협의"는 일방적 권한이 아닙니다.

[작성 규칙]
1. basis_article_ids에는 위 목록에 있는 article_id만 씁니다. 관련 없으면 빈 목록으로 둡니다.
2. 목록에 없는 조문이나 판례를 만들지 않습니다.
3. reason은 어떤 조문과 비교해 왜 그 등급인지 1~2문장으로 씁니다.
4. 주택임대차보호법 제10조와 민법 제652조는 단독 근거로 고르지 않습니다. 이 특약이 어긴 구체적인 조문을 함께 고를 수 있을 때만 같이 고릅니다.
"""


# 의견 응답이 잘렸을 때 등급·이유·완성된 article_id만 꺼냄
def salvage_opinion(text: str | None) -> Opinion | None:
    text = text or ""
    grade = re.search(r'"grade"\s*:\s*"(위험|주의|일반)"', text)

    if not grade:
        return None

    reason = re.search(r'"reason"\s*:\s*"((?:[^"\\]|\\.)*)"', text)
    # 목록이 닫혔으면 전부, 잘렸으면 쉼표까지 완성된 숫자만
    ids_part = re.search(r'"basis_article_ids"\s*:\s*\[([^\]]*)(\]?)', text)
    if ids_part:
        body = ids_part.group(1) + ("," if ids_part.group(2) else "")
        ids = re.findall(r"(\d+)\s*,", body)
    else:
        ids = []

    return Opinion(
        grade=grade.group(1),
        reason=json.loads(f'"{reason.group(1)}"') if reason else "",
        basis_article_ids=[int(i) for i in ids]
    )


def get_opinions(target: dict, articles: list[dict]) -> list[dict]:
    """같은 프롬프트로 OPINION_RUNS번(지금은 1번) 의견을 받고, 성공한 의견만 반환"""

    if articles:
        articles_text = "\n".join(
            f"---\n"
            f"article_id: {a['article_id']}\n"
            f"조문: {article_title_text(a)}\n"
            f"본문:\n" + "\n".join(a["content"])
            for a in articles
        ) + "\n---"
    else:
        articles_text = "검색된 관련 조문 없음"

    prompt = OPINION_PROMPT.format(
        category=category_text(target),
        clause_text=target["clause_text"],
        summary_text=target["summary_text"],
        articles_text=articles_text
    )

    # 근거 조문 개수를 후보 수로 제한 (폭주 방지)
    schema = Opinion.model_json_schema()
    schema["properties"]["basis_article_ids"]["maxItems"] = len(articles)

    valid_ids = {a["article_id"] for a in articles}
    opinions = []

    for run in range(1, OPINION_RUNS + 1):
        opinion = None

        # 호출이 실패하거나 응답을 전혀 읽지 못하면 RETRY_WAIT초 쉬고 한 번만 다시 시도
        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=OPINION_MODEL,
                    contents=prompt,
                    config={
                        "temperature": OPINION_TEMPERATURE,
                        "max_output_tokens": OPINION_MAX_OUTPUT_TOKENS,
                        "response_mime_type": "application/json",
                        "response_json_schema": schema
                    }
                )
                print_usage(f"{target['target_id']} 등급 의견 도출", response, OPINION_MODEL)

                if is_truncated(response):
                    print(f"[경고] 의견 출력이 {OPINION_MAX_OUTPUT_TOKENS}토큰 상한에 걸려 잘림")

                try:
                    opinion = Opinion.model_validate_json(response.text)
                except (ValidationError, TypeError):
                    opinion = salvage_opinion(response.text)

                    if opinion is None:
                        raise ValueError("응답 파싱 실패")

                    print(f"[경고] 의견 응답 파싱 실패, 완성된 부분만 사용 ({target['target_id']} {run}회차)")

                break

            except Exception as e:
                if attempt == 0:
                    print(f"의견 호출 실패, {RETRY_WAIT}초 후 다시 시도 ({target['target_id']} {run}회차): {e}")
                    time.sleep(RETRY_WAIT)
                else:
                    print(f"[경고] 의견 호출 실패, 건너뜀 ({target['target_id']} {run}회차): {e}")

        if opinion is None:
            continue

        # 목록에 없는 article_id는 버리고, 중복 제거
        ids = list(dict.fromkeys(i for i in opinion.basis_article_ids if i in valid_ids))
        opinions.append({**opinion.model_dump(), "basis_article_ids": ids})

    return opinions


# =====================================================================
# 4. 의견 종합과 보정 (코드)
# =====================================================================

# 붙인 강행규정은 그것을 붙이게 만든 조문(trigger)도 근거에 남았을 때만 남김
# (조건은 reranker.py의 MANDATORY_RULES를 그대로 씀)
def keep_attached_only_with_trigger(basis_articles: list[dict]) -> list[dict]:
    kept = []

    for a in basis_articles:
        if a.get("attached"):
            rule = next(
                (r for r in MANDATORY_RULES
                 if (r["law_name"], r["law_type"], r["article_no"]) == (a["law_name"], a["law_type"], a["article_number"])),
                None
            )

            has_trigger = rule is not None and any(
                not b.get("attached")
                and b["law_name"] == rule["trigger_law_name"]
                and (rule["trigger_articles"] is None or b["article_number"] in rule["trigger_articles"])
                for b in basis_articles
            )

            if not has_trigger:
                continue

        kept.append(a)

    return kept


def decide_rag_grade(target: dict, opinions: list[dict], articles: list[dict]) -> dict:

    # 성공한 의견이 없으면 주의 + 확인 필요
    if not opinions:
        return {"grade": "주의", "needs_check": True, "basis_articles": [], "reasons": [], "opinion_grades": []}

    grades = [o["grade"] for o in opinions]
    top_grade, top_count = Counter(grades).most_common(1)[0]

    # 과반을 차지한 등급이 다수 등급 (모두 다르면 다수 등급 없음 → 주의)
    majority = top_grade if top_count > len(opinions) / 2 else None

    needs_check = False

    if majority == "위험":
        # RAG 경로는 위험을 확정하지 않음
        grade = "주의"
        needs_check = True
    elif majority == "일반":
        grade = "일반" if (not RAG_NORMAL_ONLY_F or target["major_category"] == "F") else "주의"
    else:
        grade = "주의"

    # 의견이 갈렸거나, 의견 호출 일부가 실패했으면 확인 필요 (OPINION_RUNS = 1이면 둘 다 해당 없음)
    if len(set(grades)) > 1 or len(opinions) < OPINION_RUNS:
        needs_check = True

    # 근거 조문: 성공한 의견의 과반이 고른 article_id만 (많이 고른 순)
    threshold = len(opinions) // 2 + 1
    counts = Counter(i for o in opinions for i in o["basis_article_ids"])
    article_dict = {a["article_id"]: a for a in articles}
    basis_articles = [
        article_dict[i]
        for i, count in counts.most_common()
        if count >= threshold and i in article_dict
    ]

    # 짝이 되는 조문 없이 남은 강행규정은 뺌 (거른 뒤 근거가 0개가 되면 확인 필요)
    filtered = keep_attached_only_with_trigger(basis_articles)

    if basis_articles and not filtered:
        needs_check = True

    basis_articles = filtered

    # 다수 등급을 낸 의견들의 이유 (다수 등급이 없으면 전부)
    reasons = [o["reason"] for o in opinions if majority is None or o["grade"] == majority]

    return {
        "grade": grade,
        "needs_check": needs_check,
        "basis_articles": basis_articles,
        "reasons": reasons,
        "opinion_grades": grades
    }


# =====================================================================
# 5. 설명 (규칙에 걸린 특약은 규칙표 그대로, RAG 경로만 LLM으로 생성)
# =====================================================================

# 근거는 번호(ref)로만 고르게 하고, 법령명·조 번호는 코드가 원래 자료에서 채움
class BasisPoint(BaseModel):
    ref: str = Field(description="그 특약의 근거 자료에 붙은 번호 (예: T12-1)")
    point: str = Field(description="이 조문이 특약과 관련된 핵심을 한 문장으로")


class ExplainItem(BaseModel):
    target_id: str
    headline: str = Field(description="40자 이내 한 줄 요약")
    explanation: str = Field(description="2~4문장 설명")
    basis: list[BasisPoint] = Field(description="근거 자료에 있는 조문만")
    cases: list[str] = Field(description="판례·사례 중 이 특약과 쟁점이 실제로 같은 것의 번호 (예: T12-C1). 없으면 빈 목록")
    tip: str = Field(description="임차인이 할 수 있는 행동. 등급이 일반이면 빈 문자열")


class ExplainResult(BaseModel):
    results: list[ExplainItem]


EXPLAIN_PROMPT = """당신은 법을 잘 모르는 대학생에게 월세 계약서 특약을 설명하는 도우미입니다.
아래 특약들의 등급은 이미 정해졌습니다. 등급을 바꾸지 말고, 그 등급이 나온 이유를 쉽게 설명하세요.

{items_text}

[작성 규칙]
1. 해요체로, 대학생이 바로 이해할 수 있게 씁니다. 법률 용어는 쉬운 말로 풀어 줍니다.
2. 특약에 있는 숫자(금액, 비율, 기간)를 그대로 인용해서 구체적으로 설명합니다.
3. 근거 자료에 있는 조문·판례만 언급합니다. 없는 조문이나 판례를 만들지 않습니다.
   - 근거 자료에 조문이 없는 특약은 조문 이름을 언급하지 않고 basis를 빈 목록으로 둡니다.
4. 확정 등급과 다른 등급을 암시하는 표현을 쓰지 않습니다.
   (예: 확정 등급이 주의인데 "위험해요"라고 쓰지 않습니다.)
5. "불법", "무효"라는 말은 쓰지 않습니다. 효력을 단정하지 말고 "법의 기본 내용보다 불리할 수 있어요",
   "임차인에게 불리할 수 있어요"처럼 씁니다.
   - headline, basis의 point, tip에도 같은 원칙을 적용합니다.
     (예: point에 "효력을 인정받기 어려워요", "효력이 없어요"라고 쓰지 않고
      "임차인에게 불리한 약정을 제한하는 조문이에요"처럼 조문이 정한 내용만 씁니다.)
6. 확인 필요가 "예"면, 계약 전에 임대인이나 중개사에게 뜻을 확인해 보라는 문장을 한 줄 덧붙입니다.
7. tip에는 임차인이 할 수 있는 행동을 씁니다 (특약 삭제 요청, 바꿀 문구 예시 등). 등급이 일반이면 빈 문자열로 둡니다.
8. 모든 target_id에 대해 한 번씩만 씁니다.
9. basis에는 그 특약의 근거 자료에 있는 [특약ID-N] 번호만 ref로 씁니다. 다른 특약의 번호를 쓰지 않습니다.
10. [비슷한 판례·사례]는 검색으로 찾은 후보라 관련 없는 것이 섞여 있을 수 있습니다.
   - cases에는 그 특약의 [특약ID-CN] 번호 중 특약과 쟁점이 실제로 같은 것만 씁니다. 다른 특약의 번호를 쓰지 않습니다.
   - 단어만 비슷하고 쟁점이 다른 것(예: 해지 사유가 다른 사례)은 고르지 않고, 설명에서도 언급하지 않습니다.
   - 고른 판례·사례는 explanation에서 "비슷한 분쟁 사례에서는 ~했어요"처럼 한 문장 정도로 언급할 수 있습니다.
   - 판례·사례 번호는 basis에 쓰지 않습니다.
"""


def ref_key(ref: str) -> str:
    return ref.strip().strip("[]").strip()


# 근거 조문마다 [특약ID-N] 번호를 붙임 (item["refs"]: 번호 목록, item["article_refs"]: (번호, 조문))
# RAG 경로에서 의견 종합으로 남은 근거 조문
# 판례·사례 카드 후보에는 [특약ID-CN] 번호를 붙임 (item["card_refs"]: (번호, 카드))
def assign_refs(item: dict):
    refs = []
    item["article_refs"] = []

    for a in item.get("basis_articles", []):
        ref = f"{item['target_id']}-{len(refs) + 1}"
        refs.append({"ref": ref, "law_label": a["law_label"], "article_no": a["article_number"]})
        item["article_refs"].append((ref, a))

    item["refs"] = refs
    item["card_refs"] = [(f"{item['target_id']}-C{i}", card) for i, card in enumerate(item.get("cards", []), 1)]


# 판례·사례 카드 한 줄 (다음 줄에 요약)
def card_block_line(ref: str, card: dict) -> str:
    kind = f"판례 {card['case_no']}" if card["card_type"] == "precedent" else "사례"
    return f"- [{ref}] {kind}: {card['title']}\n  {card['summary']}"


# 근거 조문 한 줄 (본문이 있으면 다음 줄부터 본문)
def article_block_line(ref: str, article: dict) -> str:
    line = f"- [{ref}] {article_title_text(article)}"
    return line + ("\n  " + "\n  ".join(article["content"]) if article["content"] else " (본문 없음)")


def rag_basis_block(item: dict) -> str:
    lines = ["[법령 검색으로 찾은 근거 조문]"]

    if item["search_failed"]:
        lines.append("- 법령 검색 중 오류가 나서 근거를 확인하지 못했어요")
    elif not item["basis_articles"]:
        lines.append("- 직접 관련된 조문을 찾지 못했어요")
    else:
        lines += [article_block_line(ref, a) for ref, a in item["article_refs"]]

    lines.append("[검토 의견 요약]")
    lines += [f"- {reason}" for reason in item["reasons"]] or ["- 없음"]

    lines.append("[비슷한 판례·사례 (검색 후보, 관련 있는 것만 고름)]")
    lines += [card_block_line(ref, card) for ref, card in item["card_refs"]] or ["- 없음"]

    return "\n".join(lines)


# "위험이에요", "주의예요"처럼 받침에 맞는 어미를 붙임
def with_copula(word: str) -> str:
    last = word[-1]
    has_batchim = "가" <= last <= "힣" and (ord(last) - ord("가")) % 28 != 0
    return f"{word}{'이에요' if has_batchim else '예요'}"


# 설명 생성에 실패하거나 빠진 특약(RAG 경로)의 대체 문구
def fallback_explanation(item: dict) -> dict:
    return {"headline": "", "explanation": "법령 검토 결과를 불러오지 못했어요.", "basis": [], "cases": [], "tip": ""}


# 규칙에 걸린 특약: LLM 없이 규칙표 판정 결과(설명·근거조문)를 그대로 씀
def rule_explanation(item: dict) -> dict:
    basis = []

    for b in item["rule_basis"]:
        law_type = b.get("law_type") or "법률"
        entry = {
            "law_label": b["law_name"] if law_type == "법률" else f"{b['law_name']} {law_type}",
            "article_no": b["article_no"],
            "point": "",
        }

        if entry not in basis:
            basis.append(entry)

    return {
        "headline": "",
        "explanation": item["rule_text"] or f"규칙표 판정 결과 {with_copula(item['grade'])}.",
        "basis": basis,
        "cases": [],
        "tip": "",
    }


# 모델이 고른 번호를 확인하고, 법령명·조 번호는 원래 자료에서 채움
def finalize_explanation(item: dict, result: ExplainItem) -> dict:
    valid = {r["ref"]: r for r in item["refs"]}
    basis = []
    used = set()

    for b in result.basis:
        ref = ref_key(b.ref)

        if ref not in valid:
            print(f"[경고] 근거 자료에 없는 번호 제외: {item['target_id']} - {b.ref}")
            continue

        if ref in used:
            continue

        used.add(ref)
        basis.append({"law_label": valid[ref]["law_label"], "article_no": valid[ref]["article_no"], "point": b.point})

    # 고른 번호가 전부 빠졌는데 근거 자료는 있으면, 원래 자료의 조문을 point 빈칸으로 채움
    if result.basis and not basis and item["refs"]:
        basis = [{"law_label": r["law_label"], "article_no": r["article_no"], "point": ""} for r in item["refs"]]

    # 문장에 나온 "제N조"가 근거 조문에 없으면 경고만 (문장은 고치지 않음)
    known = {r["article_no"] for r in item["refs"]}

    for field in ("headline", "explanation", "tip"):
        for no in re.findall(r"제\d+조(?:의\d+)?", getattr(result, field)):
            if no not in known:
                print(f"[경고] 근거 자료에 없는 조문 언급: {item['target_id']} {field} - {no}")

    # 모델이 고른 판례·사례 번호만 남기고, 카드 내용은 원래 자료(DB)에서 채움
    valid_cards = dict(item["card_refs"])
    cases = []

    for ref in map(ref_key, result.cases):
        if ref not in valid_cards:
            print(f"[경고] 근거 자료에 없는 판례·사례 번호 제외: {item['target_id']} - {ref}")
            continue

        if valid_cards[ref] not in cases:
            cases.append(valid_cards[ref])

    return {"headline": result.headline, "explanation": result.explanation, "basis": basis, "cases": cases,
            "tip": result.tip}


def explain_clauses(items: list[dict]) -> dict[str, dict]:
    """RAG 경로 특약 전체의 설명을 한 번의 호출로 생성 (실패하거나 빠진 특약은 대체 문구)"""

    if not items:
        return {}

    blocks = []

    for item in items:
        assign_refs(item)
        block = rag_basis_block(item)
        blocks.append(
            f"[특약 {item['target_id']}]\n"
            f"분류: {category_text(item)}\n"
            f"원문: {item['clause_text']}\n"
            f"확정 등급: {item['grade']} (확인 필요: {'예' if item['needs_check'] else '아니오'})\n"
            f"[근거 자료]\n"
            f"{block}"
        )

    prompt = EXPLAIN_PROMPT.format(items_text="\n\n".join(blocks))

    # 결과 개수를 특약 수로 제한 (폭주 방지)
    schema = ExplainResult.model_json_schema()
    schema["properties"]["results"]["maxItems"] = len(items)
    max_tokens = EXPLAIN_MAX_OUTPUT_TOKENS_BASE + EXPLAIN_MAX_OUTPUT_TOKENS_PER_ITEM * len(items)

    # 호출 자체가 예외로 실패하면 RETRY_WAIT초 쉬고 한 번만 다시 시도
    response = None

    for attempt in range(2):
        try:
            response = client.models.generate_content(
                model=EXPLAIN_MODEL,
                contents=prompt,
                config={
                    "temperature": EXPLAIN_TEMPERATURE,
                    "max_output_tokens": max_tokens,
                    "response_mime_type": "application/json",
                    "response_json_schema": schema
                }
            )
            break
        except Exception as e:
            if attempt == 0:
                print(f"설명 생성 실패, {RETRY_WAIT}초 후 다시 시도: {e}")
                time.sleep(RETRY_WAIT)
            else:
                print(f"[경고] 설명 생성 실패: {e}")

    # 응답을 받았으면 파싱 (파싱 실패는 재시도하지 않고 완성된 항목만 살림)
    results = []

    if response is not None:
        print_usage(f"특약 {len(items)}개 설명 생성", response, EXPLAIN_MODEL)

        if is_truncated(response):
            print(f"[경고] 설명 출력이 {max_tokens}토큰 상한에 걸려 잘림")

        try:
            results = ExplainResult.model_validate_json(response.text).results
        except (ValidationError, TypeError) as e:
            results = salvage_items(response.text, ExplainItem)
            print(f"[경고] 설명 응답 파싱 실패, 완성된 항목 {len(results)}개만 사용: {e}")

    # 목록에 있는 target_id만, 처음 나온 것만 사용
    item_by_id = {item["target_id"]: item for item in items}
    explanations = {}

    for result in results:
        if result.target_id in item_by_id and result.target_id not in explanations:
            explanations[result.target_id] = finalize_explanation(item_by_id[result.target_id], result)

    missing = [item for item in items if item["target_id"] not in explanations]

    if missing:
        print(f"[경고] 설명 생성 실패, 대체 문구 사용: {[item['target_id'] for item in missing]}")

    for item in missing:
        explanations[item["target_id"]] = fallback_explanation(item)

    return explanations


# =====================================================================
# 6. 전체 실행
# =====================================================================

# RuleResult가 없어 분석하지 못한 특약의 결과 문구
FAILED_EXPLANATION = {
    "headline": "",
    "explanation": "이 특약은 분석 중 문제가 생겨 결과를 보여 드리지 못했어요.",
    "basis": [],
    "cases": [],
    "tip": "",
}

def analyze_clauses(targets: list[dict], rule_results: list[RuleResult]) -> list[dict]:

    rule_by_id = {r["target_id"]: r for r in map(to_rule_result, rule_results)}

    items = []
    rag_items = []

    for target in targets:
        rule_result = rule_by_id.get(target["target_id"])

        # RuleResult가 없으면 이 특약만 분석 실패로 두고 나머지는 계속 진행
        if rule_result is None:
            print(f"[경고] RuleResult가 없어 분석 실패로 처리: {target['target_id']}")
            items.append({"target_id": target["target_id"], "path": "error", "grade": None, "needs_check": True,
                          "opinion_grades": []})
            continue

        item = {
            **target,
            "major_category": rule_result["major_category"],
            "sub_type": rule_result["sub_type"],
        }

        if rule_result["grade"] is not None:
            # 규칙에 걸린 특약: 등급과 설명 모두 규칙표 판정 결과를 그대로 씀 (LLM 쓰지 않음)
            item.update({
                "path": "rule",
                "grade": rule_result["grade"],
                "needs_check": rule_result.get("needs_check", False),   # 판정 결과에 없으면 False
                "form_values": rule_result["form_values"],
                "rule_basis": rule_result.get("basis_articles") or [],
                "rule_precedents": rule_result.get("precedents") or [],
                "rule_text": rule_result.get("rule_text") or "",
            })
        else:
            # 판정 등급이 없으면 RAG 경로로 등급을 정함
            item.update({"path": "rag"})
            rag_items.append(item)

        items.append(item)

    # 규칙에 걸린 특약: 참고 판례의 제목·요약만 DB에서 한 번에 찾음
    rule_items = [item for item in items if item["path"] == "rule"]

    if rule_items:
        precedents = fetch_precedents([(item["target_id"], item["rule_precedents"]) for item in rule_items])

        for item in rule_items:
            item["precedents"] = precedents[item["target_id"]]

    # RAG 경로: 질의 생성(1회) → 특약마다 검색·리랭크 → 의견 → 종합·보정
    if rag_items:
        legal_queries = generate_legal_queries(rag_items)

        for item in rag_items:
            articles, search_failed = search_articles(item, legal_queries.get(item["target_id"], ""))
            opinions = get_opinions(item, articles)
            decision = decide_rag_grade(item, opinions, articles)

            item.update({
                "grade": decision["grade"],
                "needs_check": decision["needs_check"] or search_failed,
                "basis_articles": decision["basis_articles"],
                "reasons": decision["reasons"],
                "search_failed": search_failed,
                "opinion_grades": decision["opinion_grades"],
            })

        # 비슷한 판례·사례 후보 (설명 생성에만 넣음, 모든 RAG 경로 특약을 임베딩 1회로)
        cards = search_cards(rag_items)

        for item in rag_items:
            item["cards"] = cards.get(item["target_id"], [])

    # 설명: RAG 경로만 LLM으로 1회 생성, 규칙에 걸린 특약은 규칙표 그대로 (분석 실패 특약은 제외)
    explanations = explain_clauses(rag_items)

    for item in rule_items:
        explanations[item["target_id"]] = rule_explanation(item)

    return [
        {
            "target_id": item["target_id"],
            "path": item["path"],
            "grade": item["grade"],
            "needs_check": item["needs_check"],
            **explanations.get(item["target_id"], FAILED_EXPLANATION),
            "opinion_grades": item.get("opinion_grades", []),   # RAG 경로의 의견 등급 (규칙표 경로·분석 실패는 [])
            "precedents": [                                       # 규칙표 경로의 참고 판례 (그 외는 [])
                {"case_no": p["case_no"], "title": p["title"], "summary": p["summary"]}
                for p in item.get("precedents", [])
            ],
        }
        for item in items
    ]


# 실행 결과 출력 (__main__ test용)
SAMPLE_DIR = Path(__file__).resolve().parent.parent / "json_data"   # 팀원에게 넘겨받는 JSON 샘플 폴더 (app/json_data)
WRAP_WIDTH = 45   # 긴 문장을 줄바꿈할 글자 수 (한글 기준)


def load_json(path: Path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)
PATH_NAMES = {"rag": "RAG", "rule": "규칙표", "error": "분석 실패"}


def display_width(text: str) -> int:
    return sum(2 if unicodedata.east_asian_width(c) in ("W", "F") else 1 for c in text)


def pad(text: str, width: int) -> str:
    return text + " " * max(width - display_width(text), 0)


# "  설명: 첫 줄" 다음 줄부터는 값이 시작한 위치에 맞춰 들여씀
def print_field(name: str, values: str | list[str]):
    label = "  " + pad(f"{name}:", 6)
    indent = " " * display_width(label)

    for i, value in enumerate([values] if isinstance(values, str) else values):
        for j, line in enumerate(textwrap.wrap(value, WRAP_WIDTH) or [""]):
            print((label if i == 0 and j == 0 else indent) + line)


def print_results(results: list[dict], clause_by_id: dict[str, str]):
    print(f"\n결과 (특약 {len(results)}개)")

    for r in results:
        line = f"  {pad(r['target_id'], 5)}{pad(PATH_NAMES[r['path']], 10)}{pad(r['grade'] or '-', 6)}"
        print((line + ("확인 필요" if r["needs_check"] else "")).rstrip())

    for r in results:
        print()

        if r["path"] == "error":
            print(f"{r['target_id']} [분석 실패]")
            print_field("설명", r["explanation"])
            continue

        print(f"{r['target_id']} [{PATH_NAMES[r['path']]}] {r['grade']}" + (", 확인 필요" if r["needs_check"] else ""))
        print_field("특약", clause_by_id.get(r["target_id"], ""))

        if r["path"] == "rag":
            print_field("의견", ", ".join(r["opinion_grades"]) or "없음")

        print_field("요약", r["headline"] or "없음")
        print_field("설명", r["explanation"] or "없음")
        print_field("근거", [
            f"{b['law_label']} {b['article_no']}".strip() + (f" - {b['point']}" if b["point"] else "")
            for b in r["basis"]
        ] or "없음")

        # 판례·사례는 제목 다음 줄에 요약 (DB에 없는 판례는 사건번호만)
        if r["path"] == "rule":
            lines = []
            for p in r["precedents"]:
                lines.append(p["case_no"] + (f" - {p['title']}" if p["title"] else ""))
                if p["summary"]:
                    lines.append(f"→ {p['summary']}")
            print_field("판례", lines or "없음")

        if r["path"] == "rag":
            lines = []
            for c in r["cases"]:
                lines.append((f"판례 {c['case_no']}" if c["card_type"] == "precedent" else "사례") + f" - {c['title']}")
                lines.append(f"→ {c['summary']}")
            print_field("사례", lines or "없음")

        print_field("팁", r["tip"] or "없음")


# 실행
if __name__ == "__main__":

    # 팀원에게 넘겨받는 데이터 (샘플): 특약 목록(파싱 결과)과 판정 결과(RuleResult)
    targets = load_json(SAMPLE_DIR / "targets.json")
    rule_results = load_json(SAMPLE_DIR / "rule_results.json")

    target_by_id = {t["target_id"]: t for t in targets}
    rule_result_by_id = {r["target_id"]: r for r in rule_results}
    clause_by_id = {t["target_id"]: t["clause_text"] for t in targets}
    reset_usage_cost()

    # 1. 등급 없는 특약 3개(T05, T12, T19 → RAG) + 등급 있는 특약 1개(R01 → 바로 설명)를 계약서 하나로 실행
    print("== test 1: 등급 없는 특약 3개(RAG) + 등급 있는 특약 1개(규칙표) ==")
    print_results(analyze_clauses(targets, rule_results), clause_by_id)

    # 2. 설명 생성 실패 (없는 모델 이름으로 호출) → 대체 문구
    print("\n== test 2: 설명 생성 실패 시 대체 문구 ==")
    EXPLAIN_MODEL = "gemini-없는-모델"
    print_results(
        analyze_clauses(
            [target_by_id["T19"], target_by_id["R01"]],
            [rule_result_by_id["T19"], rule_result_by_id["R01"]]
        ),
        clause_by_id
    )

    print(f"\n이번 실행 비용: 약 ${get_usage_cost():.3f} (임베딩 제외)")
