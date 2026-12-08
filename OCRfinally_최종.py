import os
import shutil
import re
import json
import hmac
import hashlib
import tempfile
import platform
from datetime import datetime
import cv2
import numpy as np
import requests
import psycopg2
from psycopg2.extras import Json
from dotenv import load_dotenv
from PIL import Image, ImageDraw, ImageFont
import pymupdf
import easyocr
from openai import OpenAI

# ==========================================
# 1. 환경 설정 및 초기화
# ==========================================
for env_path in ["life_server/.env", "board_server/.env", ".env"]:
    if os.path.exists(env_path):
        load_dotenv(env_path)
        print(f"로드된 설정 파일: {env_path}")
        break

API_KEY = os.getenv("UPSTAGE_API_KEY")
HASH_SALT = os.getenv("HASH_SALT", "default_secret_salt_change_in_prod").encode("utf-8")

DB_HOST = os.getenv("DB_HOST", "aws-1-ap-south-1.pooler.supabase.com")
DB_PORT = int(os.getenv("DB_PORT", 5432))
DB_NAME = os.getenv("DB_NAME", "postgres")
DB_USER = os.getenv("DB_USER", "postgres.xfeqkajapauraxqouycf")
DB_PASSWORD = os.getenv("DB_PASSWORD")

if not DB_PASSWORD or not API_KEY:
    raise ValueError("❌ .env 파일에 DB_PASSWORD 또는 UPSTAGE_API_KEY가 누락되었습니다.")

client = OpenAI(api_key=API_KEY, base_url="https://api.upstage.ai/v1")
local_ocr = easyocr.Reader(['ko', 'en'], gpu=False)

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

def hash_name(raw_name: str) -> str:
    """이름 공백 제거 후 일관된 SHA-256 해시 토큰 생성 (계약서-등기부 비교용)"""
    clean = re.sub(r'\s+', '', raw_name)
    digest = hmac.new(HASH_SALT, clean.encode("utf-8"), hashlib.sha256).hexdigest()[:16]
    return f"HASH_{digest}"

def get_korean_font(size: int = 16):
    sys_name = platform.system()
    font_paths = []
    if sys_name == "Windows":
        font_paths = ["C:/Windows/Fonts/malgun.ttf", "C:/Windows/Fonts/gulim.ttc"]
    elif sys_name == "Darwin":
        font_paths = ["/System/Library/Fonts/AppleSDGothicNeo.ttc", "/Library/Fonts/AppleGothic.ttf"]
    else:
        font_paths = ["/usr/share/fonts/truetype/nanum/NanumGothic.ttf"]

    for path in font_paths:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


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
                "계약구분": {"type": ["string", "null"], "description": "전세 또는 월세"},
                "계약체결일": {"type": ["string", "null"], "description": "계약서 작성(체결) 날짜 (예: 2026-03-01)"},
                "소재지": {"type": ["string", "null"], "description": "부동산 주소"},
                "구조_용도": {"type": ["string", "null"], "description": "건물 구조 및 용도"},
                "면적": {"type": ["string", "null"], "description": "전용면적 또는 계약면적(m2, 평)"},
                "보증금": {"type": ["string", "null"], "description": "임차보증금 금액 (반드시 아라비아 숫자로 변환하여 표기. 예: '150000000' 또는 '1억 5000만원')"},
                "월세": {"type": ["string", "null"], "description": "월세(차임) 금액"},
                "계약금": {"type": ["string", "null"], "description": "계약금 금액"},
                "중도금": {"type": ["string", "null"], "description": "중도금 금액"},
                "잔금": {"type": ["string", "null"], "description": "잔금 금액"},
                "임대차기간": {"type": ["string", "null"], "description": "명도일 및 계약 기간"},
                "임대인_계좌": {"type": ["string", "null"], "description": "은행명, 예금주, 계좌번호 (마스킹된 경우 그대로 표기)"},
                "임대인_성명": {"type": ["string", "null"], "description": "임대인 성명 (HASH_xxx 형태면 그대로 추출)"},
                "임차인_성명": {"type": ["string", "null"], "description": "임차인 성명 (HASH_xxx 형태면 그대로 추출)"},
                "특약사항": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "단서조항 및 특약사항 목록 (조항 순서대로)"
                }
            },
            "required": [
                "계약구분", "계약체결일", "소재지", "구조_용도", "면적", "보증금", "월세",
                "계약금", "중도금", "잔금", "임대차기간", "임대인_계좌",
                "임대인_성명", "임차인_성명", "특약사항"
            ],
            "additionalProperties": False
        }
    }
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
# 4. 이미지 전처리: 민감정보 마스킹 & 이름 해싱 치환
# ==========================================
def prepare_images(file_path: str, temp_dir: str) -> list[str]:
    ext = os.path.splitext(file_path)[1].lower()
    image_paths = []

    if ext == ".pdf":
        doc = pymupdf.open(file_path)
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

def mask_and_hash_image(image_path: str, doc_type: str) -> str:
    """
    - 주민번호/연락처/계좌번호: 검은색 사각형으로 영구 삭제
    - 성명/소유자: 일관된 SHA-256 해시값(HASH_xxxx)을 이미지에 덮어써서
      DB에 해시값 그대로 저장하고 계약서-등기부 대조가 가능하도록 처리
    """
    # 1. EasyOCR로 텍스트 및 좌표 추출
    results = local_ocr.readtext(image_path)
    if not results:
        return image_path

    img_cv = cv2.imread(image_path)
    img_pil = Image.fromarray(cv2.cvtColor(img_cv, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(img_pil)

    ocr_items = []
    for box, text, conf in results:
        text = text.strip()
        x_min, y_min = int(min(p[0] for p in box)), int(min(p[1] for p in box))
        x_max, y_max = int(max(p[0] for p in box)), int(max(p[1] for p in box))
        ocr_items.append({
            "text": text,
            "x_min": x_min, "y_min": y_min,
            "x_max": x_max, "y_max": y_max,
            "y_center": (y_min + y_max) / 2,
            "height": y_max - y_min
        })

    # 2. 이름 위치 탐색 (가로 배치: 계약서 / 세로 배치: 등기부등본 모두 지원)
    # 2. 이름 위치 탐색 (분리된 박스 + 한 박스에 '소유자 박말숙'처럼 같이 들어온 경우 모두 처리)
    name_target_indices = set()
    inline_name_map = {}  # 한 박스 안에 '키워드 + 이름'이 같이 있는 경우 저장
    anchor_keywords = ["성명", "임대인", "임차인", "소유자", "등기명의인", "대표자"]
    exclude_words = [
        "성명", "주소", "전화", "날인", "서명", "임대인", "임차인",
        "소유자", "등기명의인", "공유자", "단독소유", "지분", "권리자",
        "채무자", "근저당권자", "소유권이전", "소유권보존", "가압류", "접수", "원인"
    ]

    for i, item in enumerate(ocr_items):
        raw_text = item["text"]
        clean_text = re.sub(r'\s+', '', raw_text)

        # 패턴 1: 한 박스 안에 '소유자 박말숙' 또는 '임대인 홍길동' 형태로 같이 인식된 경우
        m = re.search(r'(성명|임대인|임차인|소유자|등기명의인|대표자)\s*[:：]?\s*([가-힣]{2,5})(?=$|\s|\(|[0-9])', raw_text)
        if m:
            extracted_name = m.group(2)
            if not any(ex in extracted_name for ex in exclude_words):
                hashed_token = hash_name(extracted_name)
                inline_name_map[i] = raw_text.replace(extracted_name, hashed_token, 1)
                continue

        # 패턴 2: '소유자' 키워드 박스 옆(오른쪽)이나 아래쪽에 이름 박스가 따로 있는 경우
        if any(kw in clean_text for kw in anchor_keywords):
            item_x_center = (item["x_min"] + item["x_max"]) / 2
            for j, candidate in enumerate(ocr_items):
                if i == j:
                    continue
                cand_clean = re.sub(r'\s+', '', candidate["text"])
                if not re.fullmatch(r'[가-힣]{2,5}', cand_clean):
                    continue
                if any(ex in cand_clean for ex in exclude_words):
                    continue

                is_same_row = abs(item["y_center"] - candidate["y_center"]) < max(item["height"], 22)
                is_right = candidate["x_min"] > item["x_min"] and (candidate["x_min"] - item["x_max"]) < 350

                cand_x_center = (candidate["x_min"] + candidate["x_max"]) / 2
                is_same_col = abs(item_x_center - cand_x_center) < 120
                is_below = candidate["y_min"] > item["y_min"] and (candidate["y_min"] - item["y_max"]) < 150

                if (is_same_row and is_right) or (is_same_col and is_below):
                    name_target_indices.add(j)

    # 3. 영구 삭제할 민감정보 패턴 (주민번호, 전화번호, 계좌번호)
    redact_patterns = [
        r'\d{6}\s*[-]\s*\d{7}',                            # 주민등록번호
        r'01[016789]\s*[-\s.]?\s*\d{3,4}\s*[-\s.]?\s*\d{4}', # 휴대폰번호
        r'0\d{1,2}\s*[-]\s*\d{3,4}\s*[-]\s*\d{4}',         # 일반 전화번호
    ]
    if doc_type == "contract":
        redact_patterns.append(r'\d{2,4}\s*[-]\s*\d{2,6}\s*[-]\s*\d{2,6}')

    for idx, item in enumerate(ocr_items):
        text = item["text"]
        x_min, y_min, x_max, y_max = item["x_min"], item["y_min"], item["x_max"], item["y_max"]

        # A. 영구 삭제 (검은 박스)
        if any(re.search(pat, text) for pat in redact_patterns):
            draw.rectangle([x_min, y_min, x_max, y_max], fill=(0, 0, 0))
            continue

        # B-1. 한 박스 내 이름 치환 ('소유자 박말숙' -> '소유자 HASH_xxxx')
        if idx in inline_name_map:
            replaced_text = inline_name_map[idx]
            font_size = max(12, int(item["height"] * 0.65))
            font = get_korean_font(font_size)
            box_width = max(x_max - x_min, len(replaced_text) * (font_size // 2 + 2))
            draw.rectangle([x_min, y_min, x_min + box_width, y_max], fill=(255, 255, 255))
            draw.text((x_min, y_min), replaced_text, fill=(0, 0, 0), font=font)
            continue

        # B-2. 단독 이름 박스 해시 치환 (HASH_xxxx)
        if idx in name_target_indices:
            hashed_token = hash_name(text)
            font_size = max(12, int(item["height"] * 0.65))
            font = get_korean_font(font_size)
            box_width = max(x_max - x_min, len(hashed_token) * (font_size // 2 + 2))
            draw.rectangle([x_min, y_min, x_min + box_width, y_max], fill=(255, 255, 255))
            draw.text((x_min, y_min), hashed_token, fill=(0, 0, 0), font=font)

    masked_path = re.sub(r'(\.[a-zA-Z]+)$', r'_masked\1', image_path)
    img_result = cv2.cvtColor(np.array(img_pil), cv2.COLOR_RGB2BGR)
    cv2.imwrite(masked_path, img_result)
    return masked_path

def parse_to_markdown_from_images(masked_image_paths: list[str]) -> str:
    url = "https://api.upstage.ai/v1/document-digitization"
    headers = {"Authorization": f"Bearer {API_KEY}"}
    markdown_pages = []

    for idx, img_path in enumerate(masked_image_paths):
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

def save_contract_to_db(
    user_id: int,
    file_name: str,
    file_path: str,
    raw_markdown: str,
    data: dict
) -> int:
    """contracts 테이블 저장 (해시화된 landlord_name 및 structured_text 구조 반영)"""
    deposit = parse_krw(data.get("보증금"))
    monthly_rent = parse_krw(data.get("월세"))
    landlord_raw = data.get("임대인") or data.get("임대인_성명")
    landlord_name = landlord_raw.get("성명") if isinstance(landlord_raw, dict) else landlord_raw
    prop_addr = data.get("소재지") or data.get("주소") or data.get("목적물_소재지")
    contract_dt = parse_single_date(data.get("계약체결일"))
    lease_start, lease_end = parse_lease_dates(data.get("임대차기간"))

    # DB 명세서 규칙: 계약일을 못 찾으면 '입력 대기', 찾으면 '완료' (3년 초과 여부는 별도 비즈니스 로직에서 체크 가능)
    status = "completed" if contract_dt else "waiting_input"

    # 명세서: special_terms는 번호(no)와 원문(text) 목록, etc는 기타 정보
    raw_terms = data.get("특약사항") or []
    structured_text = {
        "special_terms": [{"no": idx + 1, "text": term} for idx, term in enumerate(raw_terms)],
        "etc": {
            "contract_type": data.get("계약구분"),
            "structure_usage": data.get("구조_용도"),
            "area": data.get("면적"),
            "down_payment": parse_krw(data.get("계약금")),
            "interim_payment": parse_krw(data.get("중도금")),
            "balance_payment": parse_krw(data.get("잔금")),
            "landlord_account": data.get("임대인_계좌"),
            "tenant_name_hash": data.get("임차인_성명")
        }
    }

    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            # 1. 컬럼 목록에 contract_id가 있다면 반드시 지워주세요
            sql = """
                INSERT INTO contracts (
                    user_id, file_name, file_path,
                    raw_text, structured_text, contract_date,
                    deposit, monthly_rent, lease_start, lease_end,
                    landlord_name, property_address, status
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id;
            """
            # 2. 아래 괄호 안에서도 contract_id를 지워주세요 (총 13개 값)
            cur.execute(sql, (
                user_id,
                file_name,
                file_path,
                raw_markdown,
                Json(data),          # Json(structured_payload) -> Json(data) 로 수정
                contract_dt,
                deposit,
                monthly_rent,
                lease_start,
                lease_end,
                landlord_name,
                prop_addr,
                status
            ))
            contract_id = cur.fetchone()[0]  # 여기서 DB가 생성한 새 ID를 받아옵니다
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
    """registries 테이블 저장 (해시화된 owner_name 및 근저당 합계 계산)"""
    issued_dt = parse_single_date(data.get("발급일"))
    prop_addr = data.get("표제부_도로명주소") or data.get("표제부_주소")

    owners = data.get("소유자_목록") or []
    owner_hashes = [o["소유자이름"] for o in owners if o.get("소유자이름")]
    owner_name_str = ", ".join(owner_hashes) if owner_hashes else None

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
                Json(data),               # 갑구·을구 구조화 JSON 전체 저장
                prop_addr,
                issued_dt,
                owner_name_str,           # HASH_xxxx 형태로 저장
                mortgage_total,
                has_seizure,
                has_trust,
                "completed"
            ))
            registry_id = cur.fetchone()[0]
        conn.commit()
        print(f"✅ [registries 저장 완료] ID: {registry_id} / 소유자해시: {owner_name_str} / 근저당합계: {mortgage_total:,}원")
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
    temp_dir = tempfile.mkdtemp(prefix="doc_hash_")

    try:
        print("1. PDF/이미지 페이지 변환 중...")
        raw_images = prepare_images(file_path, temp_dir)

        print(f"2. 로컬 OCR 마스킹 중... (총 {len(raw_images)}페이지)")
        masked_images = []
        for idx, img in enumerate(raw_images, 1):
            print(f"   - {idx}/{len(raw_images)} 페이지 처리 중...")
            masked_images.append(mask_and_hash_image(img, doc_type))

        print("3. Upstage Document Parse로 원문 추출 중...")
        markdown_content = parse_to_markdown_from_images(masked_images)

        print("4. Solar Pro 4로 스키마 기반 구조화 중...")
        extracted_data = solar_organize(markdown_content, doc_type=doc_type)

        print("\n[추출 결과 (이름 해시 상태 유지)]")
        print(json.dumps(extracted_data, ensure_ascii=False, indent=2))

        print("\n5. Supabase DB 저장 중...")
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