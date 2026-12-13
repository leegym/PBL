import os
import shutil
import re
import json
import tempfile
from datetime import datetime
import requests
import psycopg2
from psycopg2.extras import Json
from dotenv import load_dotenv
import fitz
from openai import OpenAI

# ==========================================
# 1. 환경 설정 및 초기화
# ==========================================
for env_path in ["board_server/.env", "life_server/.env", ".env"]:
    if os.path.exists(env_path):
        load_dotenv(env_path)
        print(f"로드된 설정 파일: {env_path}")
        break

API_KEY = os.getenv("UPSTAGE_API_KEY")

DB_HOST = os.getenv("DB_HOST", "aws-1-ap-south-1.pooler.supabase.com")
DB_PORT = int(os.getenv("DB_PORT", 5432))
DB_NAME = os.getenv("DB_NAME", "postgres")
DB_USER = os.getenv("DB_USER", "postgres.xfeqkajapauraxqouycf")
DB_PASSWORD = os.getenv("DB_PASSWORD")

if not DB_PASSWORD or not API_KEY:
    raise ValueError("❌ .env 파일에 DB_PASSWORD 또는 UPSTAGE_API_KEY가 누락되었습니다.")

client = OpenAI(api_key=API_KEY, base_url="https://api.upstage.ai/v1")


def get_db_connection():
    return psycopg2.connect(
        host=DB_HOST,
        port=DB_PORT,
        dbname=DB_NAME,
        user=DB_USER,
        password=DB_PASSWORD,
        sslmode="require",
        connect_timeout=10,
    )


# ==========================================
# 2. 추출 스키마 (DB 명세서 반영)
# ==========================================
CONTRACT_SCHEMA = {
    "type": "json_schema",
    "json_schema": {
        "name": "lease_contract",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "계약구분": {
                    "type": ["string", "null"],
                    "description": (
                        "임대차 유형. 체크박스(☑/■/V/동그라미 등) 표시를 우선 확인하고, "
                        "표시가 불명확하면 차임(월세) 유무를 기준으로 '전세' 또는 '월세'로 판단. "
                        "판단 불가 시 null."
                    ),
                },
                "계약체결일": {
                    "type": ["string", "null"],
                    "description": (
                        "계약서 말미(서명·날인란 부근) 또는 본문에 기재된 계약 작성/체결일. "
                        "일·월·년이 일부 누락되거나 불명확하면 원문 그대로 표기하고, 없으면 null."
                    ),
                },
                "소재지": {
                    "type": ["string", "null"],
                    "description": (
                        "임대할 부동산의 전체 주소. 표에서 줄바꿈되거나 여러 칸에 나뉜 "
                        "도로명/지번 주소, 동·층·호수 정보를 공백으로 자연스럽게 이어 하나의 문자열로 추출."
                    ),
                },
                "구조_용도": {
                    "type": ["string", "null"],
                    "description": (
                        "건물의 구조 및 용도(예: '철근콘크리트·공동주택(원룸)', '근린생활시설'). "
                        "임대할 부분의 용도나 층·호수 정보가 함께 있으면 참고하되 건물 구조·용도를 중심으로 추출."
                    ),
                },
                "면적": {
                    "type": ["string", "null"],
                    "description": (
                        "면적 정보. '임대할 부분' 면적을 우선 포함하고, "
                        "건물·토지 면적이 있으면 구분이 드러나게 함께 기재(원문 단위 유지)."
                    ),
                },
                "보증금": {
                    "type": ["string", "null"],
                    "description": (
                        "임차보증금 금액만 추출(날짜, 납부 조건, 부가 설명 제외). "
                        "반드시 아라비아 숫자로 변환하여 표기(예: '150000000' 또는 '1억 5000만원'). "
                        "금액이 '없음'으로 명시된 경우 '없음', 문서에 없으면 null."
                    ),
                },
                "월세": {
                    "type": ["string", "null"],
                    "description": (
                        "월세(차임) 금액만 추출(선불/후불, 지불일, 관리비 등 부가 설명은 제외하고 "
                        "'월세_지불일' 필드로 분리). "
                        "반드시 아라비아 숫자로 변환하여 표기(예: '1500000' 또는 '150만원'). "
                        "전세 등으로 월세가 없거나 '없음'이면 '없음' 또는 null."
                    ),
                },
                "월세_지불일": {
                    "type": ["string", "null"],
                    "description": (
                        "월세(차임) 지불일 또는 납부 주기 정보(예: '매월 20일', '매월 15일'). "
                        "선불/후불 정보가 함께 있으면 간결히 포함할 수 있으나 금액 자체는 생략. "
                        "지불일 정보가 없으면 null."
                    ),
                },
                "계약금": {
                    "type": ["string", "null"],
                    "description": (
                        "계약금 금액만 추출(지급 시점, 영수자, 부가 문장 제외). "
                        "반드시 아라비아 숫자로 변환하여 표기(예: '5000000' 또는 '500만원'). "
                        "금액이 '없음'이면 '없음', 금액이 명시되지 않았거나 없으면 null."
                    ),
                },
                "중도금": {
                    "type": ["string", "null"],
                    "description": (
                        "중도금 금액만 추출(지급일, 부가 문장 제외). "
                        "반드시 아라비아 숫자로 변환하여 표기(예: '20000000' 또는 '2000만원'). "
                        "문서에 '없음'으로 적힌 경우 '없음', 금액이 없거나 '추후 결정'이면 null."
                    ),
                },
                "잔금": {
                    "type": ["string", "null"],
                    "description": (
                        "잔금 금액만 추출(지급일, 부가 문장 제외). "
                        "반드시 아라비아 숫자로 변환하여 표기(예: '25000000' 또는 '2500만원'). "
                        "문서에 '없음'으로 적힌 경우 '없음', 금액이 없거나 '추후 결정'이면 null."
                    ),
                },
                "임대차기간": {
                    "type": ["string", "null"],
                    "description": (
                        "인도일(명도일)과 임대차 계약 기간/만료일. "
                        "원문의 날짜와 기간을 누락 없이 기재 "
                        "(예: '인도일 2026-12-05, 기간: 인도일로부터 2028-12-04까지')."
                    ),
                },
                "임대인_계좌": {
                    "type": ["string", "null"],
                    "description": (
                        "임대료/보증금 입금용 계좌 정보. 차임 조항, 특약사항, 별도 메모 등에 있는 "
                        "은행명, 계좌번호, 예금주(및 마스킹 여부)를 추출. "
                        "계좌가 미정/미기재('입금계좌:'만 있거나 '별도 통보' 등)이면 해당 상태 또는 null."
                    ),
                },
                "임대인_성명": {
                    "type": ["string", "null"],
                    "description": (
                        "임대인 성명. 계약서 당사자란, 본문, 영수자란 등에서 확인되는 성명을 추출. "
                        "'HASH_'로 시작하는 익명화/해시 토큰이면 변형 없이 그대로 추출. "
                        "손글씨/스캔 판독이 불확실하면 가장 유력한 문자열을 추출."
                    ),
                },
                "임차인_성명": {
                    "type": ["string", "null"],
                    "description": (
                        "임차인 성명. 계약서 당사자란 또는 본문에서 확인되는 성명을 추출. "
                        "임차인 성명. '김*수'처럼 마스킹된 형태나 'HASH_' 토큰이 있으면 "
                        "변형 없이 그대로 추출."
                    ),
                },
                "특약사항": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": (
                        "특약사항 조항 목록. 번호가 건너뛰거나 순서가 불규칙하더라도 문서에 나온 순서대로 "
                        "각 항목을 문자열로 추출하고, 특약사항 영역 하단이나 인근에 '※' 등으로 덧붙여진 "
                        "부연/주의 메모가 있으면 별도 항목으로 포함. 특약사항이 없으면 빈 배열 []."
                    ),
                },
            },
            "required": [
                "계약구분",
                "계약체결일",
                "소재지",
                "구조_용도",
                "면적",
                "보증금",
                "월세",
                "월세_지불일",
                "계약금",
                "중도금",
                "잔금",
                "임대차기간",
                "임대인_계좌",
                "임대인_성명",
                "임차인_성명",
                "특약사항",
            ],
            "additionalProperties": False,
        },
    },
}

REGISTRY_SCHEMA = {
    "type": "json_schema",
    "json_schema": {
        "name": "real_estate_registry",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "발급일": {"type": ["string", "null"], "description": "등기부등본 열람/발급 일자 (예: 2026-03-01)"},
                "표제부_주소": {"type": ["string", "null"], "description": "표제부의 소재지번, 건물명칭 및 번호"},
                "표제부_도로명주소": {"type": ["string", "null"], "description": "표제부에 병기된 [도로명주소] 전체"},
                "건물내역_용도": {"type": ["string", "null"], "description": "표제부의 건물 내역 및 건물 용도"},
                "소유자_목록": {
                    "type": "array",
                    "description": "갑구의 현재 유효한 소유권자 정보",
                    "items": {
                        "type": "object",
                        "properties": {
                            "소유자이름": {"type": ["string", "null"], "description": "소유자 이름 (HASH_xxx 형태면 그대로 추출)"},
                            "지분": {"type": ["string", "null"]},
                            "권리자_및_기타사항": {"type": ["string", "null"]}
                        },
                        "required": ["소유자이름", "지분", "권리자_및_기타사항"],
                        "additionalProperties": False
                    }
                },
                "갑구_위험권리": {
                    "type": "object",
                    "properties": {
                        "가압류": {"type": "boolean"},
                        "압류": {"type": "boolean"},
                        "경매개시결정": {"type": "boolean"},
                        "가처분": {"type": "boolean"},
                        "가등기": {"type": "boolean"},
                        "예고등기": {"type": "boolean"},
                        "상세내역": {"type": "array", "items": {"type": "string"}}
                    },
                    "required": ["가압류", "압류", "경매개시결정", "가처분", "가등기", "예고등기", "상세내역"],
                    "additionalProperties": False
                },
                "신탁등기": {
                    "type": "object",
                    "properties": {
                        "신탁등기_여부": {"type": "boolean"},
                        "상세내역": {"type": ["string", "null"]}
                    },
                    "required": ["신탁등기_여부", "상세내역"],
                    "additionalProperties": False
                },
                "근저당_채권최고액_목록": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "순위번호": {"type": ["string", "null"]},
                            "채권최고액": {"type": ["string", "null"]},
                            "근저당권자": {"type": ["string", "null"]}
                        },
                        "required": ["순위번호", "채권최고액", "근저당권자"],
                        "additionalProperties": False
                    }
                },
                "임차권등기명령_이력": {
                    "type": "object",
                    "properties": {
                        "이력_존재_여부": {"type": "boolean"},
                        "상세목록": {"type": "array", "items": {"type": "string"}}
                    },
                    "required": ["이력_존재_여부", "상세목록"],
                    "additionalProperties": False
                }
            },
            "required": [
                "발급일", "표제부_주소", "표제부_도로명주소", "건물내역_용도", "소유자_목록",
                "갑구_위험권리", "신탁등기", "근저당_채권최고액_목록", "임차권등기명령_이력"
            ],
            "additionalProperties": False
        }
    }
}


# ==========================================
# 3. 데이터 파싱 유틸리티
# ==========================================
def parse_krw(money_str: str | None) -> int | None:
    if not money_str:
        return None
    s = re.sub(r'[^0-9억만천백십.]', '', money_str)
    if not s:
        return None
    if s.isdigit():
        return int(s)

    big_units = {'억': 10**8, '만': 10**4}
    small_units = {'천': 10**3, '백': 10**2, '십': 10**1}
    total, sub_total, num, pre_unit = 0.0, 0.0, '', ""

    for char in s:
        if char.isdigit() or char == ".":
            num += char
        elif char in small_units:
            sub_total += (float(num) if num else 1.0) * small_units[char]
            num = ''
        elif char in big_units:
            if num:
                sub_total += float(num)
                num = ''
            total += (sub_total if sub_total > 0 else 1.0) * big_units[char]
            sub_total = 0.0
            pre_unit = char

    if num:
        sub_total += float(num)
    if sub_total > 0:
        if pre_unit == "억" and '원' not in money_str:
            total += sub_total * big_units["만"]
        else:
            total += sub_total
    return int(total)


def parse_single_date(date_str: str | None) -> str | None:
    if not date_str:
        return None
    match = re.search(r'(\d{4})[.\-년\s]+(\d{1,2})[.\-월\s]+(\d{1,2})', date_str)
    if match:
        y, m, d = match.groups()
        try:
            return datetime(int(y), int(m), int(d)).strftime('%Y-%m-%d')
        except ValueError:
            return None
    return None


def parse_lease_dates(period_str: str | None) -> tuple[str | None, str | None]:
    if not period_str:
        return None, None
    matches = re.findall(r'(\d{4})[.\-년\s]+(\d{1,2})[.\-월\s]+(\d{1,2})', period_str)
    dates = []
    for y, m, d in matches:
        try:
            dates.append(datetime(int(y), int(m), int(d)).strftime('%Y-%m-%d'))
        except ValueError:
            continue
    start_date = dates[0] if len(dates) >= 1 else None
    end_date = dates[1] if len(dates) >= 2 else None
    if start_date and end_date and end_date <= start_date:
        end_date = None
    return start_date, end_date


# ==========================================
# 4. 이미지 준비 및 Upstage Document Parse
# ==========================================
def prepare_images(file_path: str, temp_dir: str) -> list[str]:
    ext = os.path.splitext(file_path)[1].lower()
    image_paths = []

    if ext == ".pdf":
        doc = fitz.open(file_path)
        for idx, page in enumerate(doc):
            pix = page.get_pixmap(dpi=150)
            img_path = os.path.join(temp_dir, f"page_{idx + 1}.png")
            pix.save(img_path)
            image_paths.append(img_path)
        doc.close()
    else:
        img_path = os.path.join(temp_dir, f"page_1{ext}")
        shutil.copy(file_path, img_path)
        image_paths.append(img_path)

    return image_paths


def parse_to_markdown_from_images(image_paths: list[str]) -> str:
    url = "https://api.upstage.ai/v1/document-digitization"
    headers = {"Authorization": f"Bearer {API_KEY}"}
    markdown_pages = []

    for idx, img_path in enumerate(image_paths):
        with open(img_path, "rb") as f:
            files = {"document": f}
            data = {
                "model": "document-parse",
                "ocr": "auto",
                "output_formats": '["markdown"]'
            }
            response = requests.post(url, headers=headers, files=files, data=data)
            response.raise_for_status()
            page_md = response.json()["content"]["markdown"]
            markdown_pages.append(f"--- [Page {idx + 1}] ---\n{page_md}")

    return "\n\n".join(markdown_pages)


def solar_organize(markdown_text: str, doc_type: str = "contract") -> dict:
    schema = CONTRACT_SCHEMA if doc_type == "contract" else REGISTRY_SCHEMA

    system_prompt = (
        "당신은 한국 부동산 등기부등본 및 임대차계약서 데이터 추출 전문가입니다. "
        "제공된 Markdown 문서의 구조를 정확히 분석해 지정된 JSON 스키마에 맞춰 값을 추출하세요. "
        "문서에서 해당 칸이 비어 있거나 내용이 없으면 추측하지 말고 반드시 null을 반환하세요. "
        "문서 내에 'HASH_'로 시작하는 해시 토큰(예: HASH_1a2b3c4d5e6f7g8h)이 있다면 절대 수정하거나 생략하지 말고 그 문자열 그대로 추출하세요. "
        "등기부등본의 소유자, 갑구 위험권리, 신탁등기, 근저당권은 취소선(말소사항)을 제외하고 현재 유효한 권리만 추출하되, "
        "'임차권등기명령_이력'만큼은 말소(취소선)된 과거 이력까지 모두 포함해 추출하세요."
    )

    completion = client.chat.completions.create(
        model="solar-pro4",
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": f"다음 문서에서 정보를 추출해 주세요:\n\n{markdown_text}"}
        ],
        response_format=schema,
        temperature=0.0
    )

    return json.loads(completion.choices[0].message.content)


def build_contract_structured_payload(data: dict) -> dict:
    """스키마 추출 결과를 structured_text 저장 구조로 정규화·연결"""
    raw_terms = data.get("특약사항") or []
    return {
        "special_terms": [
            {"no": idx + 1, "text": term}
            for idx, term in enumerate(raw_terms)
            if term is not None
        ],
        "etc": {
            "contract_type": data.get("계약구분"),
            "structure_usage": data.get("구조_용도"),
            "area": data.get("면적"),
            "deposit_raw": data.get("보증금"),
            "monthly_rent_raw": data.get("월세"),
            "monthly_rent_payday": data.get("월세_지불일"),
            "down_payment_raw": data.get("계약금"),
            "down_payment": parse_krw(data.get("계약금")),
            "interim_payment_raw": data.get("중도금"),
            "interim_payment": parse_krw(data.get("중도금")),
            "balance_payment_raw": data.get("잔금"),
            "balance_payment": parse_krw(data.get("잔금")),
            "lease_period_raw": data.get("임대차기간"),
            "landlord_account": data.get("임대인_계좌"),
            "tenant_name": data.get("임차인_성명"),
        },
        "raw_extraction": data,
    }


def save_contract_to_db(
    user_id: int,
    file_name: str,
    file_path: str,
    raw_markdown: str,
    data: dict
) -> int:
    """contracts 테이블 저장 (추출된 계약서 필드 및 월세_지불일 연결)"""
    deposit = parse_krw(data.get("보증금"))
    monthly_rent = parse_krw(data.get("월세"))
    landlord_raw = data.get("임대인") or data.get("임대인_성명")
    landlord_name = landlord_raw.get("성명") if isinstance(landlord_raw, dict) else landlord_raw
    prop_addr = data.get("소재지") or data.get("주소") or data.get("목적물_소재지")
    contract_dt = parse_single_date(data.get("계약체결일"))
    lease_start, lease_end = parse_lease_dates(data.get("임대차기간"))

    status = "completed" if contract_dt else "waiting_input"
    structured_payload = build_contract_structured_payload(data)

    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            sql = """
                INSERT INTO contracts (
                    user_id, file_name, file_path,
                    raw_text, structured_text, contract_date,
                    deposit, monthly_rent, lease_start, lease_end,
                    landlord_name, property_address, status
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id;
            """
            cur.execute(sql, (
                user_id,
                file_name,
                file_path,
                raw_markdown,
                Json(structured_payload),
                contract_dt,
                deposit,
                monthly_rent,
                lease_start,
                lease_end,
                landlord_name,
                prop_addr,
                status
            ))
            contract_id = cur.fetchone()[0]
        conn.commit()
        print(f"✅ [contracts 저장 완료] ID: {contract_id}")
        return contract_id
    except Exception as e:
        conn.rollback()
        print(f"❌ [contracts 저장 실패] {e}")
        raise
    finally:
        conn.close()


def save_registry_to_db(
    user_id: int,
    file_name: str,
    file_path: str,
    raw_markdown: str,
    data: dict,
    contract_id: int | None = None
) -> int:
    """registries 테이블 저장 및 근저당 합계 계산"""
    issued_dt = parse_single_date(data.get("발급일"))
    prop_addr = data.get("표제부_도로명주소") or data.get("표제부_주소")

    owners = data.get("소유자_목록") or []
    owner_names = [o["소유자이름"] for o in owners if o.get("소유자이름")]
    owner_name_str = ", ".join(owner_names) if owner_names else None

    mortgages = data.get("근저당_채권최고액_목록") or []
    mortgage_total = sum(parse_krw(m.get("채권최고액")) or 0 for m in mortgages)

    risks = data.get("갑구_위험권리") or {}
    risk_keys = ["가압류", "압류", "경매개시결정", "가처분", "가등기", "예고등기"]
    has_seizure = any(risks.get(k) for k in risk_keys)

    has_trust = (data.get("신탁등기") or {}).get("신탁등기_여부", False)

    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            sql = """
                INSERT INTO registries (
                    user_id, contract_id, file_name, file_path,
                    raw_text, structured_text, property_address, issued_at,
                    owner_name, mortgage_total, has_seizure, has_trust, status
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id;
            """
            cur.execute(sql, (
                user_id,
                contract_id,
                file_name,
                file_path,
                raw_markdown,
                Json(data),
                prop_addr,
                issued_dt,
                owner_name_str,
                mortgage_total,
                has_seizure,
                has_trust,
                "completed"
            ))
            registry_id = cur.fetchone()[0]
        conn.commit()
        print(f"✅ [registries 저장 완료] ID: {registry_id} / 소유자: {owner_name_str} / 근저당합계: {mortgage_total:,}원")
        return registry_id
    except Exception as e:
        conn.rollback()
        print(f"❌ [registries 저장 실패] {e}")
        raise
    finally:
        conn.close()

def process_and_save(
    file_path: str,
    doc_type: str,
    user_id: int,
    storage_path: str | None = None,
    contract_id: int | None = None
):
    file_name = os.path.basename(file_path)
    saved_file_path = storage_path or file_path
    temp_dir = tempfile.mkdtemp(prefix="doc_parse_")

    try:
        print("1. PDF/이미지 페이지 변환 중...")
        target_paths = prepare_images(file_path, temp_dir)
        
        print("2. Upstage Document Parse로 원문 추출 중...")
        markdown_content = parse_to_markdown_from_images(target_paths)

        print("3. Solar Pro 4로 스키마 기반 구조화 중...")
        extracted_data = solar_organize(markdown_content, doc_type=doc_type)

        print("\n[추출 결과]")
        print(json.dumps(extracted_data, ensure_ascii=False, indent=2))

        print("\n4. Supabase DB 저장 중...")
        if doc_type == "contract":
            return save_contract_to_db(user_id, file_name, saved_file_path, markdown_content, extracted_data)
        else:
            return save_registry_to_db(user_id, file_name, saved_file_path, markdown_content, extracted_data, contract_id)

    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


if __name__ == "__main__":
    input_path = input("파일 주소를 입력하세요: ").strip(" '\"")
    ext = os.path.splitext(input_path)[1].lower()
    supported_exts = [".png", ".jpg", ".jpeg", ".pdf"]

    if ext in supported_exts and os.path.exists(input_path):
        choice = input("문서 종류를 선택하세요 (1: 임대차계약서, 2: 등기부등본): ").strip()
        target_type = "contract" if choice == "1" else "registry"

        user_id_input = input("업로드한 회원 ID(users.id)를 입력하세요 (예: 1): ").strip()
        uid = int(user_id_input) if user_id_input.isdigit() else 1

        linked_contract_id = None
        if target_type == "registry":
            cid_input = input("연결할 계약서 ID(contracts.id, 없으면 엔터): ").strip()
            if cid_input.isdigit():
                linked_contract_id = int(cid_input)

        process_and_save(
            file_path=input_path,
            doc_type=target_type,
            user_id=uid,
            contract_id=linked_contract_id
        )
    else:
        print("지원하지 않는 파일 형식이거나 파일이 존재하지 않습니다.")