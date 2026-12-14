# 계약서 읽기(파싱) 실행 (life_server ↔ 채희 님 OCR 코드 연결)
# 채희 님 코드: 프로젝트 루트의 ocr/OCRfinally_마스킹.py (함수만 빌려 씀, 파일은 안 고침)
# 흐름: PDF → 페이지 그림 → (가리기: OCR 코드에 mask_and_hash_image가 있을 때만, 지금은 꺼 둠)
#       → Upstage Document Parse로 글자 읽기 → Solar로 항목 뽑기
#       → contracts에 저장
# 마이페이지 '내 집 정보'(residences)는 자동으로 안 채움: 계약서 읽은 결과 화면에서 "넣기"를 누르면 fill_home으로 채움
import importlib.util
import os
import re
import shutil
import tempfile
import threading
from datetime import date, timedelta

from psycopg2.extras import Json

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OCR_FILE = os.path.join(ROOT_DIR, "ocr/OCRfinally_마스킹.py")

# 꼭 필요한 .env 값 (life_server/.env) — 채희 님 코드가 불러올 때 확인함
REQUIRED_ENV = ["UPSTAGE_API_KEY", "DB_PASSWORD"]
# 꼭 필요한 파이썬 패키지 (불러오는 이름: 설치하는 이름)
REQUIRED_PACKAGES = {"fitz": "pymupdf", "requests": "requests", "openai": "openai"}

INT_MAX = 2147483647  # DB 금액 칸(INT) 최대값

_ocr = None
_ocr_lock = threading.Lock()


# 준비 안 된 것 → 안내 문구 (준비됐으면 "")
def setup_problem():
    env = [name for name in REQUIRED_ENV if not (os.getenv(name) or "").strip()]
    packages = [pkg for module, pkg in REQUIRED_PACKAGES.items() if importlib.util.find_spec(module) is None]
    if env:
        return "계약서 읽기 설정이 아직 안 돼 있어요. life_server/.env에 " + ", ".join(env) + " 값을 넣어 주세요"
    if packages:
        return "계약서 읽기에 필요한 프로그램이 없어요. pip install " + " ".join(packages) + " 를 실행해 주세요"
    if not os.path.exists(OCR_FILE):
        return "OCR 코드(ocr/OCRfinally_마스킹.py)를 찾을 수 없어요"
    return ""


# 채희 님 코드 불러오기 (처음 한 번만)
def ocr_module():
    global _ocr
    with _ocr_lock:
        if _ocr is None:
            spec = importlib.util.spec_from_file_location("ocr_final", OCR_FILE)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            _ocr = module
    return _ocr


# 문서 읽기 → (Upstage가 읽은 글자(markdown), 뽑은 항목(dict))
def read_document(path, doc_type="contract"):
    ocr = ocr_module()
    temp_dir = tempfile.mkdtemp(prefix="parse_")
    try:
        images = ocr.prepare_images(path, temp_dir)
        mask = getattr(ocr, "mask_and_hash_image", None)  # 가리기 (OCR 코드에서 지금 꺼 둠 → 있을 때만)
        if mask:
            images = [mask(image, doc_type) for image in images]
        markdown = ocr.parse_to_markdown_from_images(images)
        data = ocr.solar_organize(markdown, doc_type=doc_type)
        return markdown, data
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


# 금액 글자 → 원 (못 읽으면 None)
def won(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        number = int(value)
    else:
        number = ocr_module().parse_krw(str(value))
    if number is None or number < 0 or number > INT_MAX:
        return None
    return number


# 뽑은 항목 → contracts 칸 (채희 님 save_contract_to_db와 같은 규칙)
def contract_columns(data):
    ocr = ocr_module()
    contract_date = ocr.parse_single_date(data.get("계약체결일"))
    lease_start, lease_end = ocr.parse_lease_dates(data.get("임대차기간"))
    return {
        "contract_date": contract_date,
        "deposit": won(data.get("보증금")),
        "monthly_rent": won(data.get("월세")),
        "lease_start": lease_start,
        "lease_end": lease_end,
        "landlord_name": data.get("임대인_성명"),  # HASH_xxx (이름은 가려서 저장)
        "property_address": data.get("소재지"),
        "status": "completed" if contract_date else "waiting_input",  # 계약일을 못 읽으면 '확인 필요'
    }


# 주소 → 법정동 (예: "... 사창로 36, 702호 (사창동)" → 사창동, "진주시 가좌동 900" → 가좌동)
def dong_of(address):
    for token in re.split(r"[\s,()]+", address or ""):
        if re.fullmatch(r"[가-힣]+[0-9]*(동|가|읍|면|리)", token):
            return token
    return ""


# 구조·용도 → 방 종류
def room_type_of(text):
    if not text:
        return None
    text = text.replace(" ", "")
    if "오피스텔" in text:
        return "officetel"
    if "투룸" in text or "2룸" in text:
        return "two_room"
    if "원룸" in text:
        return "one_room"
    return "etc"


# 월세 내는 날 글자 → 날짜 1~31 (예: "매월 25일" → 25, "매월 말일" → 31, 못 읽으면 None)
# 31은 그 달 마지막 날로 봄 (앱 캘린더·알림에서 30일까지 있는 달은 30일)
def pay_day_of(text):
    if not text:
        return None
    text = str(text)
    if "말일" in text:
        return 31
    match = re.search(r"(\d{1,2})\s*일", text)
    if match and 1 <= int(match.group(1)) <= 31:
        return int(match.group(1))
    return None


# 면적 글자 → ㎡ (평이면 ㎡로 바꿈)
def area_of(text):
    if not text:
        return None
    match = re.search(r"(\d+(?:\.\d+)?)\s*(㎡|m2|m²|제곱미터|평)?", str(text))
    if not match:
        return None
    value = float(match.group(1))
    if match.group(2) == "평":
        value *= 3.3058
    if 0 < value < 10000:
        return round(value, 2)
    return None


LEASE_YEARS = 2  # 계약 기간을 못 읽었을 때 채우는 기간 (주택 임대차 기본 2년)


# n년 뒤 같은 날 (2월 29일 → 28일)
def years_later(day, years):
    try:
        return day.replace(year=day.year + years)
    except ValueError:
        return day.replace(year=day.year + years, day=28)


# 받침 따라 을/를 ("월세" → "월세를", "계약 기간" → "계약 기간을")
def object_of(word):
    code = ord(word[-1]) - 0xAC00
    return word + ("을" if 0 <= code < 11172 and code % 28 else "를")


# 내 집 정보 중 못 읽은 항목 (다 읽었으면 빈 목록)
# columns: contract_columns 결과나 contracts 행 (property_address, lease_start, lease_end, monthly_rent)
def unread_fields(columns, kind):
    fields = []
    if not columns["property_address"]:
        fields.append("주소")
    start, end = columns["lease_start"], columns["lease_end"]
    if not (start and end and end > start):
        fields.append("계약 기간")
    if columns["monthly_rent"] is None and kind != "전세":
        fields.append("월세")
    return fields


# 못 읽어서 기본값으로 넣은 항목 안내 (다 읽었으면 None), 예: "월세를 읽지 못해서"
def home_problem(columns, kind):
    fields = unread_fields(columns, kind)
    if not fields:
        return None
    return ", ".join(fields[:-1] + [object_of(fields[-1])]) + " 읽지 못해서"


# 계약 기간 (못 읽은 쪽은 2년 기준으로 채움, 둘 다 없으면 계약일(없으면 오늘)부터 2년)
def lease_of(columns):
    start, end = columns["lease_start"], columns["lease_end"]
    if start and end and end > start:
        return start, end
    if not start and end:
        return years_later(end, -LEASE_YEARS) + timedelta(days=1), end
    start = start or columns.get("contract_date") or date.today()
    return start, years_later(start, LEASE_YEARS) - timedelta(days=1)


# 내 집 정보 값 + 못 읽어서 기본값으로 넣은 항목 안내 (다 읽었으면 None)
# 못 읽은 값: 주소는 빈칸, 월세는 0원, 계약 기간은 2년으로 채움 (DB에서 비울 수 없는 칸이라)
def residence_values(data, columns, campus):
    address = columns["property_address"] or ""
    lease_start, lease_end = lease_of(columns)
    values = {
        "address": address,
        "dong": dong_of(address),
        "campus": campus if campus in ("gajwa", "chilam") else None,
        "room_type": room_type_of(data.get("구조_용도")),
        "area_m2": area_of(data.get("면적")),
        "deposit": columns["deposit"] or 0,
        "monthly_rent": columns["monthly_rent"] or 0,  # 전세이거나 못 읽으면 0
        "lease_start": lease_start,
        "lease_end": lease_end,
    }
    # 월세 내는 날: 계약서에서 읽었을 때만 넣음 (못 읽으면 내 집 정보에 적어 둔 값을 그대로 둠)
    pay_day = pay_day_of(data.get("월세_지불일"))
    if pay_day:
        values["rent_pay_day"] = pay_day
    return values, home_problem(columns, data.get("계약구분"))


# DB 저장: 계약서 칸 채우기 (내 집 정보는 안 건드림, 커밋은 부르는 쪽에서)
# 반환: (contracts.status, 내 집 정보에 넣으면 기본값으로 들어갈 항목 안내 또는 None)
def save(cur, contract_id, user_id, markdown, data):
    columns = contract_columns(data)
    cur.execute(
        "UPDATE contracts SET raw_text = %s, structured_text = %s, contract_date = %s, deposit = %s, monthly_rent = %s, "
        "lease_start = %s, lease_end = %s, landlord_name = %s, property_address = %s, status = %s WHERE id = %s",
        (markdown, Json(data), columns["contract_date"], columns["deposit"], columns["monthly_rent"],
         columns["lease_start"], columns["lease_end"], columns["landlord_name"], columns["property_address"],
         columns["status"], contract_id),
    )
    if cur.rowcount == 0:
        raise ValueError("읽는 동안 계약서가 삭제됐어요")
    return columns["status"], home_problem(columns, data.get("계약구분"))


# 계약서에서 읽은 내용으로 내 집 정보 채우기 (사용자가 "넣기"를 눌렀을 때만, 커밋은 부르는 쪽에서)
# 못 읽은 값이 있어도 기본값으로 채움, 반환: 못 읽어서 기본값으로 넣은 항목 안내 또는 None
def fill_home(cur, contract_id, user_id, data):
    columns = contract_columns(data)
    cur.execute("SELECT campus FROM users WHERE id = %s", (user_id,))
    user = cur.fetchone()
    campus = user["campus"] if user else None

    home, reason = residence_values(data, columns, campus)

    # 이 계약서로 만든 집이 있으면 고치고, 없으면 새로 (넣은 집이 '지금 사는 집'이 됨)
    cur.execute("SELECT id FROM residences WHERE user_id = %s AND contract_id = %s ORDER BY id DESC LIMIT 1",
                (user_id, contract_id))
    existing = cur.fetchone()
    cur.execute("UPDATE residences SET is_current = false WHERE user_id = %s AND is_current", (user_id,))
    names = list(home)
    if existing:
        cur.execute("UPDATE residences SET " + ", ".join(name + " = %s" for name in names) + ", is_current = true WHERE id = %s",
                    [home[name] for name in names] + [existing["id"]])
    else:
        cur.execute("INSERT INTO residences (user_id, contract_id, " + ", ".join(names) + ", is_current) VALUES (%s, %s, "
                    + ", ".join(["%s"] * len(names)) + ", true)",
                    [user_id, contract_id] + [home[name] for name in names])
    return reason
