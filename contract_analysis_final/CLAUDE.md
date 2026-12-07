# 자취방 월세 계약 서비스 — Claude Code 작업 안내

## 서비스 개요
- 대학생이 자취방을 구하고 사는 과정의 수고를 줄이는 앱 서비스 (대학 PBL 4인 팀 프로젝트, 웹이 아닌 앱)
- 주요 기능: 월세 계약서 분석(특약 위험도 판정), 등기부등본 분석, 시세 분석, 계약 후 에프터케어, 리뷰·댓글(좋아요 수, 리뷰 스크랩)
- 개발 기간이 짧아 완성을 최우선으로 함. 완성도를 조금 낮추더라도 동작하는 코드를 먼저 만든다.

## 특약 위험도 판정
- 판정 대상은 특약만. 계약서 본문 항목(보증금, 계약 기간 등)은 파싱만 해서 다른 기능에 사용한다.
- 등급: 위험 / 주의 / 일반
- 판정 흐름: 준비 단계(특약 파싱) → 규칙표 판정(src/judgeRules.py) → 규칙에 안 걸렸거나 애매한 특약(grade = None)만 RAG 검색 + LLM 등급 의견·보정 → 사용자 설명(판정이 아닌 설명 생성 단계)
- 규칙표 판정에서 등급은 LLM 없이 src/rules.json의 규칙 조건과 양식 값을 코드로 비교해서만 정한다. LLM은 특약에서 양식 값을 읽는 데(extract_slots)만 쓰고, 등급을 정하거나 바꾸지 않는다.
- 규칙에 걸린 특약은 등급과 설명 모두 규칙표 JSON(설명, 근거조문, 참고판례)을 그대로 쓴다. LLM 등급 의견과 LLM 설명 생성은 grade = None인 특약(RAG 경로)에만 쓴다. 규칙에 걸린 특약에는 LLM이 요약(headline)·팁(tip)·근거 조문 설명(point)만 보충하며, 코드 검사와 검증 LLM을 통과한 것만 쓴다 (아래 "규칙표 경로 보충").
- 규칙에 걸린 특약(path = "rule")에는 needs_check를 붙이지 않는다. 판정 코드 결과에는 needs_check를 넣지 않으므로 규칙표 경로는 needs_check = False다. needs_check는 RAG 경로와 분석 실패(path = "error")에서만 생긴다.
- 수식 기준(예: 청소비 > 계약.월세 × 0.5)에 필요한 계약 정보가 context에 없으면 그 규칙은 안 걸린 것으로 본다. 다른 규칙도 안 걸리면 grade = None으로 RAG 경로에 간다.
- extract_slots가 is_ambiguous = true(세부유형 분류나 값이 애매함)로 표시하면, 걸린 규칙이 있어도 grade = None으로 RAG 경로에 보낸다. 이때 basis_articles·precedents·rule_text는 비우고, matched_rule_ids는 확인용으로 남긴다.
- 강행규정 목록이나 법률 위반 검사 단계는 두지 않는다. 임차인에게 불리한 특약은 빼도록 권고하는 방식이다. 규칙에 걸린 특약의 법령 근거는 규칙표 JSON의 근거조문을 쓰고, 규칙에 안 걸렸거나 애매한 특약(grade = None)만 아래 법령 RAG 검색으로 근거를 찾아 등급을 정한다.
- 규칙표: 대분류 A 계약 체결·기간 및 종료 / B 보증금 / C 차임 및 기타 금전 / D 주택의 유지·관리 및 책임 / E 권리관계 및 권리행사 제한 / F 생활 / Z 미분류·별도 검토. JSON으로 관리하며, 여러 개 선택 칸 조건의 비교 연산자는 in을 쓴다.

## 특약 파싱 결과 형식 (검색·리랭커의 입력)
- DB contracts.structured_text의 "특약사항" 목록에서 target_id(T01, T02 …, 특약 순번)와 clause_text(특약 원문)만 받는다 (judge_rule_final.py의 fetch_special_terms_from_db). summary_text·category는 들어오지 않는다.
- category는 pipeline.py가 판정 결과의 대분류로 채우고, summary_text(쉬운 말 요약)는 RAG 경로 특약만 검색 질의 생성 때 함께 만든다 (아래 "검색·리랭크 설계" 0번). 규칙표 경로 특약의 summary_text는 원문이다.

## 법령 RAG
- DB: PostgreSQL + pgvector. 법령 데이터는 팀원 DB(contract_analysis)에 있다. 접속 정보는 .env(DB_NAME, DB_USER, DB_PASSWORD, DB_HOST, DB_PORT)에서 읽는다.
- 테이블: laws(id, law_name, law_type) → articles(id, law_id, article_no, article_title) → article_chunks(article_id, chunk_index, content, embedding vector(1024))
  - law_name은 법령명, law_type은 시행령/시행규칙 같은 법령 종류. 법률과 시행령의 같은 조 번호를 구분하려면 둘 다 표시해야 한다.
  - content는 팀원 DB 형식으로 저장되어 "[법령명 제N조(제목)] " 대괄호 머리말은 없고, 대괄호 없는 "법령명 제N조[(제목)] [제N항 [제N호]] " 머리말로 시작한다. 시행령 청크에는 법률 이름만 붙어 있으므로(예: 주택임대차보호법 시행령 제6조 → "주택임대차보호법 제6조 ..."), 법령명·조 번호·제목은 laws, articles 테이블에서 가져온다.
  - strip_header()는 맨 앞의 "법령명 제N조(제목)" 부분(대괄호 머리말이 남아 있으면 그것도)만 제거하고 "제N항 제N호" 위치 표기와 본문은 남긴다. 본문 속 "[본조신설 ...]" 같은 대괄호는 건드리지 않는다. 제목만 있던 청크는 제거 후 비어서 결과에서 뺀다.
- 저장된 법령: 주택임대차보호법, 같은 법 시행령, 민법(임대차 제618조~제654조 + 제103·104·147·374·379·390·393·396·397·398·492·536·565·567·610·615·616·617·741조), 공인중개사법, 같은 법 시행령, 공인중개사법 시행규칙 제20조
- 민간임대주택법은 넣지 않는다 (서비스가 임대인의 등록임대사업자 여부를 판정하지 않음).

## 검색·리랭크 설계
0. 검색 질의 생성: 계약서 하나의 특약 전체를 LLM(QUERY_MODEL = gemini-3.8-flash, temperature 0, JSON 스키마 출력)에 한 번에 넣어 특약마다 summary_text와 legal_query를 만든다 (generate_legal_queries → ({id: legal_query}, {id: summary_text})).
   - summary_text: 특약 내용을 쉬운 말로 1문장 요약한 것. 숫자는 그대로 쓰고 유효·불리 판단은 쓰지 않는다. 이후 검색·등급 의견·설명·DB target_summary에 쓴다.
   - legal_query: 특약의 유효성과 유불리를 판단할 근거가 될 법 내용을 법조문 말투로 1~3문장 쓴 것. 조문 번호와 법령명은 쓰지 않는다. 특약이 제한하거나 바꾸려는 권리·의무를 포함한다. 떠오르는 법 내용이 없으면 빈 문자열.
   - 호출이나 파싱에 실패하면 한 번 재시도한다. 그래도 실패하거나 일부 특약이 빠지면 해당 특약의 legal_query·summary_text는 빈 문자열로 두고 경고를 출력한다 (summary_text는 원문으로 대신하고, 검색은 그것만으로 계속 진행).
1. 검색: summary_text와 legal_query를 한 번의 API 호출로 임베딩(gemini-embedding-001, 1024차원)하고, 쿼리마다 가까운 청크 60개를 가져와 합친다. legal_query가 비어 있으면 summary_text만 쓴다. hnsw.ef_search는 쿼리당 청크 수와 같게 설정한다.
2. 묶기: 청크를 article_id로 묶는다. 조문 거리 = 가장 가까운 청크의 거리. 검색에 걸린 청크(hit_chunks)를 기록한다. 조문 개수는 SQL에서 제한하지 않는다.
3. 후보 제한: 묶인 조문이 60개를 넘으면 거리순 60개만 남기고 경고를 출력한다.
4. 리랭커: Gemini(RERANK_MODEL = gemini-3.1-flash-lite, temperature 0, JSON 스키마 출력, max_output_tokens = RERANK_MAX_OUTPUT_TOKENS(4096))가 조문마다 0~10점을 매긴다. 프롬프트에는 조문당 검색에 걸린 청크를 최대 3개만 넣는다. 리랭커 프롬프트에 legal_query는 넣지 않는다 (LLM이 자기가 만든 문장에 끌려가지 않게). 스키마 필드 순서는 article_id → reason → score이고, 5점 이하는 reason을 빈 문자열로 둔다. 분쟁조정위원회 같은 기관·절차 조문은 0~3점, 특약 내용이 다른 제도의 요건·사유로만 언급된 조문(예: 갱신 거절 사유 목록)은 3~5점으로 안내한다. 스키마의 results에는 maxItems = 후보 수를 넣는다 (후보를 다 쓴 뒤 처음부터 다시 쓰는 폭주 방지).
   - 강행규정 조문(MANDATORY_RULES: 주택임대차보호법 제10조, 민법 제652조)은 리랭커 후보에서 뺀다. 리랭커가 모든 특약에 일반 원칙처럼 높은 점수를 주기 때문이다.
5. 선택: 점수 내림차순, 동점이면 거리순. MIN_SCORE(6) 미만은 버리고 최대 TOP_N(5)개. 결과가 0개일 수 있으며 정상이다 (관련 법령 근거 없음).
6. 강행규정 붙이기: 최종 결과에 관련 조문이 있을 때만 코드로 강행규정을 TOP_N과 별도로 뒤에 붙인다 (rerank_score 없음, attached = True, rerank_reason은 정해진 문장). 검색에 걸리지 않았으면 DB에서 가져온다(get_articles). 이것은 근거 법령을 붙이는 단계이며 등급 판정에는 쓰지 않는다.
   - 주택임대차보호법 제10조: 최종 결과에 주택임대차보호법 조문(법률·시행령)이 있을 때
   - 민법 제652조: 최종 결과에 민법 제627·628·631·635·638·640·641·643~647조가 있을 때 (제652조 본문에 나열된 조문)
7. 리랭커 응답 파싱에 실패하면(출력 상한에 걸려 잘린 경우 포함) 끝까지 완성된 항목만 꺼내 쓰고(salvage_results), 그것도 없으면 거리순 상위 TOP_N개로 대체한다. 둘 다 경고를 출력하고, 6번을 적용한다.
8. 다음 단계로는 최종 조문(붙인 강행규정 포함)의 전체 본문(content)과 rerank_reason을 넘긴다.
- 호출 수: 계약서 1건당 질의 생성 LLM 1회 + 규칙에 안 걸렸거나 애매한 특약(grade = None, RAG 경로) 1개당 임베딩 1회와 리랭커 LLM 1회

## 등급 의견·설명 생성 (src/explainer.py)
- 입력: 특약 목록(targets)과 팀원 규칙표 판정 코드가 넘기는 판정 결과 목록(RuleResult)뿐이다. **규칙표 자체는 팀원 코드 안에서만 쓰고, 여기서는 다루지 않는다** (규칙 조건 같은 규칙 상세 내용은 받지 않고, 걸린 규칙의 근거 법령(basis_articles), 참고 판례(precedents), 규칙표 설명(rule_text)만 받음).
- 모든 특약에 RuleResult가 있어야 하며(원칙), 대분류(major_category)·세부 유형(sub_type)은 항상 들어 있다. 대분류·세부 유형은 RuleResult에서만 가져온다 (target의 category로 추측하지 않음). RuleResult가 없는 특약은 경고 후 그 특약만 분석 실패(path = "error", grade = None, needs_check = True, 고정 문구 FAILED_EXPLANATION)로 처리하고 설명 생성에서 뺀다. 나머지 특약은 정상 분석한다.
- RuleResult 형식 (TypedDict): target_id, major_category(A~F, Z), sub_type, grade("위험" | "주의" | "일반" | None, 걸린 규칙 중 가장 높은 등급, 안 걸렸거나 애매하면(is_ambiguous) None), matched_rule_ids(list[str]), basis_articles([{law_name, law_type(법률 | 시행령 | 시행규칙), article_no}], 걸린 규칙의 근거 법령, 안 걸렸거나 애매하면 []), precedents([{case_no}], 참고 판례 사건번호, 없으면 []), rule_text(규칙표에 적힌 그 특약에 대한 설명, 없으면 ""), form_values({칸이름: {"value": 값}})
  - 경로는 grade만 보고 나눈다: grade가 있으면 규칙표 판정 결과를 그대로 씀(path = "rule", LLM 호출 없음), grade = None이면 RAG 경로(path = "rag")로 등급을 정한 뒤 설명. matched_rule_ids는 경로 판단에 쓰지 않는다.
- 팀원 코드 연결 지점: to_rule_result(raw) — 팀원 판정 코드의 출력 → RuleResult. 지금은 그대로 반환한다.
1. 전체 실행 analyze_clauses(targets, rule_results)
   - grade가 있는 특약은 등급과 설명 모두 규칙표 판정 결과를 그대로 쓴다(rule_explanation, LLM 호출 없음): explanation = rule_text(없으면 "규칙표 판정 결과 {등급}이에요/예요."), basis = basis_articles(law_label = 법령명, 시행령·시행규칙이면 "법령명 종류", point = 검증을 통과한 보충 또는 ""), headline·tip = 검증을 통과한 보충 또는 "" (아래 5번). 판정 결과에 needs_check가 없으므로 규칙표 경로는 항상 needs_check = False다. 받은 precedents는 fetch_precedents()가 DB case_cards(card_type = 'precedent')에서 사건번호 모양(예: 94다34692, 2005가합100279, 90다카12035)으로 맞춰 제목·요약을 찾는다(SELECT만, DB의 case_no 한 칸에 번호가 여러 개 있어도 됨). 없는 판례는 경고 후 사건번호만 쓴다. basis_articles·precedents·rule_text 키가 없으면 [] / ""로 본다.
   - RAG 경로 특약만 모아 generate_legal_queries()를 1회 호출하고, 특약마다 rag_search() → rerank()로 최종 근거 조문을 얻는다.
   - rag_search()나 rerank()가 예외로 실패하면 RETRY_WAIT(1초) 쉬고 1회 재시도한다. 그래도 실패하면 경고를 출력하고, 조문 0개로 계속 진행한다(search_failed = True, needs_check = True). rag_search.py, reranker.py는 고치지 않고 explainer.py에서 감싼다.
   - search_cards()로 RAG 경로 특약마다 비슷한 판례·사례 카드(case_cards, 판례·사례 모두) 후보를 찾는다: 모든 RAG 경로 특약의 summary_text와 clause_text를 임베딩 1회로 만들고, 카드마다 둘 중 가까운 거리를 써서 CARD_MAX_DISTANCE(0.30) 미만 최대 CARD_TOP_K(3)개. 카드는 설명 생성에만 넣고 등급 의견에는 넣지 않는다. 실패하면 RETRY_WAIT 쉬고 1회 재시도, 그래도 실패하면 경고 후 카드 없이 진행한다.
   - 규칙에 걸린 특약은 fetch_rule_articles()가 근거 조문 본문을 DB에서 가져온다(get_articles, SELECT만, "제6조의3 제1항"처럼 항이 붙어도 조 단위로 찾음). 실패하면 RETRY_WAIT 쉬고 1회 재시도, 그래도 실패하면 본문 없이 진행한다.
   - 마지막에 explain_clauses(rag_items, rule_items)로 RAG 경로 특약의 설명과 규칙표 경로 특약의 보충을 1회 호출로 생성하고, supplement_rule_notes()로 보충을 검사·검증한다.
   - 반환: 특약마다 {target_id, path("rule" | "rag" | "error"), grade, needs_check, summary_text(RAG 경로는 쉬운 요약, 분석 실패는 None), headline, explanation, basis, cases, tip, opinion_grades(RAG 경로의 의견 등급 목록, 등급이 있던 특약·분석 실패는 []), cases([{card_type, title, case_no, summary}], RAG 경로에서 설명 생성 LLM이 고른 비슷한 판례·사례, 그 외는 []), precedents([{case_no, title, summary}], 등급이 있던 특약의 참고 판례, 그 외는 [])}
2. 등급 의견 get_opinions(target, articles) (RAG 경로 전용): OPINION_MODEL = gemini-3.8-flash(등급을 정하는 핵심 판단), OPINION_RUNS = 1번 호출, OPINION_TEMPERATURE = 0 (temperature 0이면 여러 번 물어도 같은 답이라 1번만). 호출이 실패하거나 응답을 전혀 읽지 못하면 RETRY_WAIT(1초) 쉬고 1회 재시도한다. 출력은 {grade, reason, basis_article_ids}. 목록에 없는 article_id는 버리고, 실패한 호출은 건너뛴다. 프롬프트에는 최종 근거 조문의 전체 본문을 넣는다. 작성 규칙에 "주택임대차보호법 제10조와 민법 제652조는 단독 근거로 고르지 않음"을 둔다. LLM이 완전히 지키지는 않으므로 최종 방어는 3번의 코드 거르기다.
3. 의견 종합·보정 decide_rag_grade(target, opinions, articles) (코드)
   - 과반을 차지한 등급이 다수 등급. 과반이 없으면(모두 다르면) 주의.
   - 다수 등급이 위험 → 주의 + needs_check = True (RAG 경로는 위험을 확정하지 않음)
   - 다수 등급이 일반 → 대분류 F일 때만 일반, 나머지는 주의 (RAG_NORMAL_ONLY_F = True로 켜고 끔)
   - 의견이 갈렸거나 의견 호출 일부가 실패했으면(성공한 의견 수 < OPINION_RUNS) needs_check = True (OPINION_RUNS = 1이면 둘 다 해당 없음). 성공한 의견이 없으면 주의 + needs_check = True. 강행규정을 거른 뒤 근거가 0개가 되면(거르기 전에는 있었음) needs_check = True.
   - 근거 조문은 성공한 의견의 과반이 고른 article_id만 남긴다. 그다음 keep_attached_only_with_trigger()로, 붙인 강행규정은 그것을 붙이게 만든 조문(reranker.py의 MANDATORY_RULES 조건)도 근거에 남았을 때만 남긴다. 다수 등급을 낸 의견들의 reason을 모은다(다수 등급이 없으면 전부).
4. 설명 생성 explain_clauses(items, rule_items) (RAG 경로 설명, 규칙표 경로는 5번 보충만 같은 호출에서 받음): EXPLAIN_MODEL = gemini-3.8-flash, EXPLAIN_TEMPERATURE = 0. 계약서 하나의 RAG 경로 특약 전체를 1회 호출로 보내 특약마다 {target_id, headline(40자 이내), explanation(2~4문장), basis[{law_label, article_no, point}], tip}을 받는다. 등급은 바꾸지 않고 설명만 한다. "불법·무효"라는 말은 쓰지 않고 "법의 기본 내용보다 불리할 수 있어요"처럼 단정하지 않게 쓰며, 이 표현 규칙은 headline, basis의 point, tip에도 적용한다.
   - 등급 보정 이유(adjust_note): decide_rag_grade가 다수 의견과 다른 등급으로 정하면(위험 → 주의, F가 아닌 일반 → 주의, 의견이 갈림, 의견 없음) 그 이유 문장을 남기고, 설명 프롬프트에 "[등급 보정]"으로 넣는다. 작성 규칙 4: 보정이 있으면 검토 의견의 결론을 옮기지 말고 확정 등급에 맞게 설명한다.
   - 근거 블록: 근거 조문 전체 본문, 검토 의견 요약, 비슷한 판례·사례 후보([특약ID-CN] 번호, 제목, 요약. 없으면 "없음"). 검색 실패면 "법령 검색 중 오류가 나서 근거를 확인하지 못했어요", 검색은 됐지만 근거 조문이 없으면 "직접 관련된 조문을 찾지 못했어요".
   - 호출 자체가 예외로 실패하면 RETRY_WAIT(1초, 검색과 같은 상수) 쉬고 1회 재시도한다. 그래도 실패하면 대체 문구로 넘어간다. 응답은 받았는데 파싱에 실패한 경우는 재시도하지 않고 완성된 항목만 살린다.
   - 근거 번호 고르기(assign_refs): 의견 종합으로 남은 근거 조문마다 특약 ID를 붙인 번호([T12-1], [T12-2] …)를 붙인다. 모델은 basis에 {ref, point}만 쓰고(작성 규칙 9: 그 특약의 번호만, 다른 특약 번호 금지), 법령명·조 번호는 코드가 원래 자료에서 채워 {law_label, article_no, point}로 반환한다(finalize_explanation).
     - 목록에 없는 ref(다른 특약 번호 포함)는 빼고 "[경고] 근거 자료에 없는 번호 제외"를 출력한다. 고른 번호가 전부 빠졌는데 번호 목록이 있으면 원래 자료의 조문을 point = ""로 채운다.
     - headline, explanation, tip에 나온 "제N조"가 그 특약의 근거 조문에 없으면 경고만 출력하고 문장은 고치지 않는다 특약 원문에 나오는 "제N조"(계약서 자체의 조항, 예: "제7조의 손해배상액")는 검사에서 뺀다 (규칙표 경로 보충의 조문 검사도 같음).
     - 금지 표현 코드 검사(phrase_problems, 규칙표 경로 보충과 같은 목록·등급 표현 규칙): headline·tip·point는 걸리면 그 칸을 비우고, explanation은 걸린 문장만 뺀다(문장이 다 빠지면 대체 문구). 모두 "[경고] RAG 설명 금지 표현 …"을 출력한다.
     - 판례·사례 카드 후보에는 [T12-C1], [T12-C2] … 번호를 붙인다. 모델은 쟁점이 실제로 같은 카드 번호만 cases에 쓰고(작성 규칙 10: 단어만 비슷한 카드는 고르지도 언급하지도 않음, basis에 쓰지 않음), 코드가 카드 내용을 채워 {card_type, title, case_no, summary}로 반환한다. 목록에 없는 번호는 빼고 "[경고] 근거 자료에 없는 판례·사례 번호 제외"를 출력한다.
   - 실패하거나 빠진 특약은 대체 문구 "법령 검토 결과를 불러오지 못했어요."(basis·cases·headline·tip 비움). 규칙에 걸린 특약은 이 대체 문구를 쓰지 않고, 보충만 빈칸이 된다.
5. 규칙표 경로 보충 (규칙에 걸린 특약): 등급·설명(rule_text)·근거 조문 목록은 그대로 두고, headline·tip·근거 조문별 point만 LLM으로 보충한다. 신뢰도를 위해 4단계를 거친다.
   - (1) 근거 제한: 프롬프트 [B. 규칙표 판정 특약]에 근거 자료만 넣는다. [T05-R] 규칙표 설명, [T05-1] 근거 조문 본문(DB에 없으면 "본문 없음", 같은 조문이 반복되면 앞 번호와 같다고 표시), [T05-P1] 참고 판례 제목·요약. 작성 규칙 11: 자료에 없는 사실·숫자·조문·판례 금지, 숫자 계산 금지, 규칙표 설명과 같은 방향, "효력이 없어요" 그대로 옮기지 않기, 일반 등급은 tip 비움, 그 특약 번호만.
   - (2) 출력 형식: rule_notes에 {target_id, headline, headline_refs, points[{ref, point}], tip, tip_refs}. 모든 문장에 근거 번호를 쓴다.
   - (3) 코드 검사 check_rule_note() (필드별로 버리고 "[경고] 규칙표 보충 버림" 출력): 숫자+단위(number_units, "1개월분·한 달·1기 → 개월", "10분의 1·10퍼센트 → %", "50만 원 → 원", "번 → 회", 조·항·호·날짜·사건번호는 빼고, 말버릇 "한 번"은 숫자로 안 봄)가 특약 원문·요약·규칙표 설명·조문 본문·판례에 있는지, "제N조"가 근거 조문에 있는지, 사건번호가 참고 판례에 있는지, 금지 표현(무효, 불법, 위법, 효력이 없, 효력을 인정받기 어렵, 효력이 인정되지 않, 효력을 잃 — "효력이 제한될 수"는 허용), 등급 표현(위험·주의는 안심 표현 금지, 주의는 "위험해요" 등 금지, 일반은 tip 비움·headline에 위험·불리 금지), 근거 번호가 비었거나 그 특약 자료에 없는지, point는 본문 있는 조문 번호인지.
   - 긴 요약: headline이 HEADLINE_MAX_LEN(40자)을 넘기만 하면 버리지 않고 shorten_headlines()로 모아 1회 줄여 달라고 다시 요청한다(뜻·등급 표현 유지, 새 내용 금지). 줄인 요약도 같은 코드 검사를 거치고, 그래도 40자를 넘거나 걸리면 버린다.
   - (4) 검증 LLM verify_rule_notes(): VERIFY_MODEL = gemini-3.8-flash, VERIFY_TEMPERATURE = 0. 코드 검사를 통과한 문장과 같은 근거 자료를 1회 호출로 보내 문장마다 {target_id, field, reason, verdict(통과 | 버림)}를 받는다. 근거 자료로 뒷받침되는지·어긋나는지만 보고 자기 법률 지식으로 판단하지 않는다. 답이 없는 문장은 버린다. 호출이 실패하면 RETRY_WAIT 쉬고 1회 재시도, 그래도 실패하면 보충 문장을 모두 버린다.
   - 보충을 받지 못하거나 다 버려지면 headline·tip·point는 빈칸이고 규칙표 설명만 나간다. needs_check는 그대로 False.
- 응답 폭주 대비(리랭커와 같음): 출력 토큰 상한(의견 4096 — 3.8-flash는 생각 토큰도 포함, 설명 2048 + 특약당 1024(규칙표 경로 보충 특약 포함), 요약 줄이기 2048, 검증 2048 + 문장당 256), 결과 개수 상한(maxItems), 잘린 JSON에서 완성된 항목만 살리기(salvage_items, salvage_opinion).
- 호출 수: 계약서 1건당 질의 생성 1회 + 판례·사례 카드 검색 임베딩 1회 + 설명 생성 1회(규칙표 경로 보충 포함) + 보충 검증 1회 + (40자 넘는 요약이 있을 때만) 요약 줄이기 1회, RAG 경로 특약 1개당 임베딩 1회·리랭커 1회·의견 1회 (규칙에 걸린 특약은 특약별 LLM 호출 없음, 근거 조문 본문·참고 판례 제목·요약만 DB 조회)

## 기술 스택
- Python, google-genai SDK, psycopg(3), pydantic, python-dotenv
- 서비스의 LLM과 임베딩은 모두 Gemini API를 사용한다.
- 모델 이름은 각 파일 상단 상수(QUERY_MODEL, RERANK_MODEL)로 관리한다. API 크레딧(약 10달러)이 한정되어 있어, 토큰을 가장 많이 쓰는 리랭커는 gemini-3.1-flash-lite를 쓴다. 모든 LLM 호출의 temperature는 0으로 둔다(교수님 피드백). 단, gemini-3.6 이상(3.8-flash)은 temperature 설정을 무시하고, Google은 Gemini 3 계열에 기본값 1.0을 권장하며 1.0 미만에서 반복 루프가 생길 수 있다고 안내한다(리랭커 폭주 대비 장치는 그래서 유지). LLM 호출마다 무엇을 요청했는지 한 줄(`LLM 요청: …`, rag_search.py의 print_usage)로 출력하고, 토큰 수는 화면에 찍지 않고 비용(rag_search.py의 MODEL_PRICES, 출력 단가는 생각 토큰 포함)으로 누적한다. explainer.py 실행 끝에 이번 실행 비용(달러, 임베딩 제외)을 출력한다.

## 파일 구조와 실행
- 패키지 관리: uv (pyproject.toml, uv.lock). 패키지 추가는 `uv add`로 하고, pip는 쓰지 않는다.
- 코드는 src/ 안에 있고, 파일끼리 `from rag_search import rag_search`처럼 모듈 이름으로 import한다.
- 실행: app 폴더에서 `cd src && uv run python reranker.py`
- src/rag_search.py: 검색 질의 생성, 임베딩, 법령 벡터 검색, 조 번호로 조문 조회(get_articles)
- src/reranker.py: LLM 리랭커와 강행규정 붙이기
- src/judgeRules.py: 규칙표 판정. src/rules.json(규칙 158개, 세부유형 20개)을 읽고, LLM으로 특약의 양식 값을 채운 뒤 규칙 조건을 코드로 비교해 가장 높은 등급과 RuleResult를 돌려준다. 등급 결정에는 LLM을 쓰지 않는다.
- src/judge_rule_final.py: 팀원 최종 규칙표 판정 + DB 저장 코드(judgeRules.py와 판정 로직 같음, pipeline.py가 사용). contracts 목록에서 계약 선택(select_contract_id_from_db), structured_text의 특약사항을 (T01, 원문) 목록으로 읽기(fetch_special_terms_from_db), 규칙표 행 저장(save_rule_results_to_db: rule_id = 등급을 정한 규칙, 근거 조문 없으면 경고 후 건너뜀, 참고 판례는 등급과 상관없이 case_refs, 다툼 태그는 주의일 때만, commit=False면 커밋하지 않음). DB 접속은 psycopg2.
- json_data/: 팀원에게 넘겨받는 JSON. targets.json(특약 파싱 결과 샘플), rule_results.json(규칙표 판정 결과 샘플, RuleResult 형식), rules_json/(새 형식 규칙표, 지금은 판정 코드가 읽지 않음). explainer.py의 __main__ test가 targets.json·rule_results.json을 읽어서 쓴다(SAMPLE_DIR, load_json).
- src/explainer.py: 팀원 판정 결과(RuleResult)를 받아, 규칙에 걸린 특약(등급 있음)은 규칙표 결과(설명·근거조문·참고판례)를 그대로 쓰고 요약·팁·근거 설명만 검사·검증한 LLM 보충을 붙이며, 등급이 없으면 RAG(검색·리랭크·등급 의견 1회·보정)로 등급을 정한 뒤 LLM으로 설명 생성 (실행: `cd src && uv run python explainer.py`)
- src/pipeline.py: 규칙표 판정과 explainer를 잇는 실행 파일. judge_rule_final.py의 judge_clause를 특약마다(동시 5개) 실행해 RuleResult를 만들고(실패하면 RETRY_WAIT 쉬고 1회 재시도, 그래도 실패한 특약은 넣지 않아 explainer가 분석 실패로 처리), fill_rag_fields()로 summary_text(원문)·category(판정 결과의 대분류)를 채운 뒤 analyze_clauses로 설명까지 출력. 실행: `cd src && uv run python pipeline.py`(json_data/targets.json으로 분석만), `--db`(DB contracts에서 계약을 골라 structured_text의 특약사항을 분석하고 저장은 미리보기: 넣어 본 뒤 되돌림), `--db --run`(contract_findings에 저장).
  - 저장(save_results): 한 트랜잭션으로 ① 팀원 save_rule_results_to_db(commit=False, 그 계약의 기존 결과를 지우고 규칙표 행 저장) ② RAG 경로(decided_by = llm_adjust)와 판정 실패(decided_by = error) 행 추가. order_no는 특약 순번(팀원 함수에는 판정 실패 특약을 grade = None 자리표시로 넘겨 순번을 맞춤), clause_no·unit_index는 팀원 _parse_target_id. RAG 행: title = headline(없으면 "{세부유형} 특약 검토"), body = explanation, fix_suggestion = tip, target_summary = 쉬운 요약, evidence = basis, case_refs = 고른 판례·사례(등급과 상관없이), precedent_dispute = 주의이면서 판례·사례가 있을 때, review_priority = 주의이면서 대분류 A·B·E, extracted = {form_values, needs_check, opinion_grades}. 판정 실패 행: category_major = Z, level = unknown, title = "분석하지 못한 특약", body = 분석 실패 문구.
- src/extract_targets.py: LLM(llm.py)으로 계약서 OCR 텍스트에서 법률 검토가 필요한 조항(본문 조항 포함, 특약만이 아님)을 추출해 target_id·category·clause_text·summary_text로 구조화
- src/law_DB_embedding.py: 법령 PDF를 LLM(gemini-3.1-flash-lite)으로 조·항·호 단위로 추출하고, 청크를 임베딩해 articles·article_chunks에 적재
- src/aiOcr.py: Upstage API로 계약서 파일을 읽음 (이미지는 OCR, PDF는 문서 파싱 후 HTML로 출력)
- src/analyzer.py: 특약과 RAG 근거(현재는 코드 안 샘플 데이터)를 LLM(llm.py)에 넣어 재검토 필요 여부·등급(risk/warning/info/ok)·이유·권고를 생성하는 시험 코드
- src/case_cards_embedding.py: 판례·사례 카드 CSV를 읽어 제목+요약을 임베딩(gemini-embedding-001, 1024차원)하고 case_cards 테이블에 저장
- src/gse_check.py: .env의 고객번호·생년월일로 도시가스 요금 사이트(yesgse.com)를 조회해 고지년월·사용량·미납금액·입금계좌를 출력
- src/llm.py: .env의 MODEL_NAME·TEMPERATURE로 LangChain 채팅 모델을 한 번 만들어 get_llm()으로 제공 (extract_targets.py, analyzer.py가 사용)

## 작업 규칙
- 요청받은 범위만 최소한으로 수정한다. 요청하지 않은 파일·스크립트는 만들지 말고, 필요해 보이면 먼저 물어본다.
- DB는 팀원과 함께 쓰므로 스키마 변경, INSERT/UPDATE/DELETE는 하지 않는다. 필요하면 먼저 물어본다. 확인용 SELECT는 해도 된다.
- API 키, 비밀번호는 코드에 쓰지 않고 .env에서 읽는다.
- 주석과 출력 메시지는 한국어로 쓰고, 기존 파일의 스타일(섹션 구분 주석 등)을 따른다.
- 작업이 끝나면 바꾼 파일과 위치별로 무엇을 바꿨는지(수정 전 → 수정 후) 한국어로 짧게 보고한다.