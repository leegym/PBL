# 계약서 읽기(파싱) 실행 (life_server ↔ 채희 님 OCR 코드 연결)
# 채희 님 코드: 프로젝트 루트의 OCRfinally_최종.py (함수만 빌려 씀, 파일은 안 고침)
# 흐름: PDF → 페이지 그림 → 이름은 HASH_로 바꾸고 주민번호·연락처·계좌는 가림(easyocr)
#       → Upstage Document Parse로 글자 읽기 → Solar로 항목 뽑기
#       → contracts에 저장 + 마이페이지 '내 집 정보'(residences) 자동 채우기
import importlib.util
import os
import re
import shutil
import tempfile
import threading

from psycopg2.extras import Json

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OCR_FILE = os.path.join(ROOT_DIR, "OCRfinally_최종.py")

# 꼭 필요한 .env 값 (life_server/.env) — 채희 님 코드가 불러올 때 확인함
REQUIRED_ENV = ["UPSTAGE_API_KEY", "DB_PASSWORD"]
# 꼭 필요한 파이썬 패키지 (불러오는 이름: 설치하는 이름)
REQUIRED_PACKAGES = {"easyocr": "easyocr", "cv2": "opencv-python", "openai": "openai", "PIL": "pillow"}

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
        return "OCR 코드(OCRfinally_최종.py)를 찾을 수 없어요"
    return ""


# 채희 님 코드 불러오기 (처음 한 번만, easyocr 모델을 읽느라 처음엔 오래 걸림)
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
        masked = [ocr.mask_and_hash_image(image, doc_type) for image in images]
        markdown = ocr.parse_to_markdown_from_images(masked)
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


# 내 집 정보를 못 채우는 이유 (채울 수 있으면 None)
# columns: contract_columns 결과나 contracts 행 (property_address, lease_start, lease_end, monthly_rent)
def home_problem(columns, kind):
    if not columns["property_address"]:
        return "주소를 읽지 못해서"
    if not (columns["lease_start"] and columns["lease_end"]):
        return "계약 기간을 읽지 못해서"
    if columns["monthly_rent"] is None and kind != "전세":  # 월세인데 금액을 못 읽으면 0원으로 넣지 않음
        return "월세 금액을 읽지 못해서"
    return None


# 내 집 정보 값 (못 채우면 None과 이유)
def residence_values(data, columns, campus):
    problem = home_problem(columns, data.get("계약구분"))
    if problem:
        return None, problem
    return {
        "address": columns["property_address"],
        "dong": dong_of(columns["property_address"]),
        "campus": campus if campus in ("gajwa", "chilam") else None,
        "room_type": room_type_of(data.get("구조_용도")),
        "area_m2": area_of(data.get("면적")),
        "deposit": columns["deposit"] or 0,
        "monthly_rent": columns["monthly_rent"] or 0,  # 전세면 0
        "lease_start": columns["lease_start"],
        "lease_end": columns["lease_end"],
    }, None


# DB 저장: 계약서 칸 채우기 + 내 집 정보 자동 채우기 (커밋은 부르는 쪽에서)
# 반환: (contracts.status, 내 집 정보를 못 채운 이유 또는 None)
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

    cur.execute("SELECT campus FROM users WHERE id = %s", (user_id,))
    user = cur.fetchone()
    campus = user["campus"] if user else None

    home, reason = residence_values(data, columns, campus)
    if home is None:
        return columns["status"], reason

    # 이 계약서로 만든 집이 있으면 고치고, 없으면 새로 (가장 최근에 읽은 계약서가 '지금 사는 집')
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
    return columns["status"], None
