# 자취 서버
import io
import os
import re
import sys
import json
import time
import shutil
import tempfile
import threading
import traceback
import unicodedata
import uuid

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

import psycopg2
import pymupdf  # PDF→그림
from psycopg2.extras import Json, RealDictCursor
from dotenv import load_dotenv
from flask import Flask, request, Response, send_file

import analysis_runner  # 계약서 특약 위험 분석 (진철 님 contract_analysis_final 연결, 분석하기에서 씀)
import compare_runner  # 등기부·계약서 교차 비교 (루트 OCRcomparison_최종 연결)
import parse_runner  # 계약서 읽기(OCR·파싱) + 내 집 정보 채우기
import price_runner  # 시세 분석 (루트 preAnalyze_최종 연결)

# DB 연결 (.env 값이 바뀌어 서버가 자동 재시작될 때도 새 값을 덮어쓰도록 override=True)
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"), override=True)
conn = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
conn.autocommit = True
cur = conn.cursor(cursor_factory=RealDictCursor)  # dict 결과

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024  # 최대 20MB
days = ["월", "화", "수", "목", "금", "토", "일"]  # 요일(월=0)

# 저장 폴더
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
TMP_DIR = os.path.join(UPLOAD_DIR, "tmp")  # 완료 전 임시 계약서
os.makedirs(TMP_DIR, exist_ok=True)

# 계약서 PDF 공용 저장소 (Supabase Storage)
# .env에 SUPABASE_URL, SUPABASE_SECRET_KEY가 없으면 예전처럼 이 PC에만 저장
SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
SUPABASE_SECRET_KEY = (os.getenv("SUPABASE_SECRET_KEY") or "").strip()
BUCKET = os.getenv("SUPABASE_BUCKET") or "contracts"
USE_STORAGE = bool(SUPABASE_URL and SUPABASE_SECRET_KEY)
if not USE_STORAGE:
    print("[알림] .env에 SUPABASE_URL / SUPABASE_SECRET_KEY가 없어서 계약서 PDF를 이 PC에만 저장해요")


# 저장소 요청 → (상태코드, 응답)
def storage(method, path, data=None, content_type=None):
    headers = {"apikey": SUPABASE_SECRET_KEY}
    if SUPABASE_SECRET_KEY.startswith("eyJ"):  # 예전 service_role 키는 Authorization도 필요
        headers["Authorization"] = "Bearer " + SUPABASE_SECRET_KEY
    if content_type:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(SUPABASE_URL + "/storage/v1/" + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


DOC_MIMES = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
PIL_DOC_EXTS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}
_doc_bucket_checked = False
_doc_bucket_lock = threading.Lock()


def doc_mime(path):
    return DOC_MIMES.get(os.path.splitext(path)[1].lower(), "application/octet-stream")


# 기존 contracts 버킷이 PDF만 허용하게 만들어져 있어도 사진(JPG·PNG·WEBP)까지 허용하도록 한 번 갱신
def ensure_doc_bucket_mimes():
    global _doc_bucket_checked
    with _doc_bucket_lock:
        if _doc_bucket_checked:
            return
        body = json.dumps({
            "public": False,
            "file_size_limit": 20 * 1024 * 1024,
            "allowed_mime_types": ["application/pdf", "image/jpeg", "image/png", "image/webp"],
        }).encode()
        storage("PUT", "bucket/" + BUCKET, body, "application/json")
        _doc_bucket_checked = True


# 저장소에 올리기 (이름은 uploads/ 뺀 파일 이름, 원본 형식 그대로)
def upload_to_storage(path):
    ensure_doc_bucket_mimes()
    with open(path, "rb") as f:
        status, body = storage("POST", "object/" + BUCKET + "/" + urllib.parse.quote(os.path.basename(path)), f.read(), doc_mime(path))
    if status >= 300:
        raise Exception("저장소에 올리지 못했어요 (" + str(status) + "): " + body.decode("utf-8", "replace")[:200])


# 저장소에서 받기 → 성공 여부
def download_from_storage(path):
    status, body = storage("GET", "object/" + BUCKET + "/" + urllib.parse.quote(os.path.basename(path)))
    if status != 200:
        return False
    temp = path + "." + uuid.uuid4().hex + ".tmp"
    with open(temp, "wb") as f:
        f.write(body)
    os.replace(temp, path)
    return True


# 저장소에서 지우기
def delete_from_storage(path):
    body = json.dumps({"prefixes": [os.path.basename(path)]}).encode()
    status, res = storage("DELETE", "object/" + BUCKET, body, "application/json")
    if status >= 300:
        print("저장소 삭제 실패:", status, res.decode("utf-8", "replace")[:200])


# CORS 허용
@app.after_request
def allow_web(res):
    res.headers["Access-Control-Allow-Origin"] = "*"
    res.headers["Access-Control-Allow-Headers"] = "Content-Type, X-User-Id"
    res.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    return res


# JSON 응답
def send(data, status=200):
    text = json.dumps(data, default=str, ensure_ascii=False)
    return Response(text, status=status, content_type="application/json")


# 사용자 ID
def get_user_id():
    return request.headers.get("X-User-Id") or request.args.get("user_id") or 1


# API 목록
@app.route("/")
def home():
    return send({
        "message": "자취 생활 관리 서버가 실행 중이에요",
        "api": ["/api/todos", "/api/todos/today", "/api/recycle?dong=가좌동", "/api/recycle/today?dong=가좌동",
                "/api/schedules", "/api/schedules/alarms", "/api/contracts", "/api/faqs"],
    })


# [루틴]

# 루틴 전체
@app.route("/api/todos", methods=["GET"])
def get_todos():
    cur.execute("SELECT * FROM todos WHERE user_id = %s ORDER BY id", (get_user_id(),))
    return send(cur.fetchall())


# 오늘 루틴
@app.route("/api/todos/today", methods=["GET"])
def get_today_todos():
    today = date.today()
    today_name = days[today.weekday()]

    cur.execute("SELECT * FROM todos WHERE user_id = %s AND is_active = true ORDER BY remind_time", (get_user_id(),))
    rows = cur.fetchall()

    result = []
    for todo in rows:
        # 오늘 것만
        if todo["repeat_type"] == "weekly" and today_name not in todo["repeat_days"].split(","):
            continue
        if todo["repeat_type"] == "monthly" and str(today.day) not in todo["repeat_days"].split(","):
            continue

        # 완료 여부
        cur.execute("SELECT * FROM todo_logs WHERE todo_id = %s AND done_date = CURRENT_DATE", (todo["id"],))
        if cur.fetchone():
            todo["done"] = True
        else:
            todo["done"] = False
        result.append(todo)

    return send(result)


# 루틴 추가
@app.route("/api/todos", methods=["POST"])
def add_todo():
    data = request.get_json()
    cur.execute(
        "INSERT INTO todos (user_id, title, repeat_type, repeat_days, remind_time) VALUES (%s, %s, %s, %s, %s) RETURNING *",
        (get_user_id(), data.get("title"), data.get("repeat_type", "none"), data.get("repeat_days"), data.get("remind_time")),
    )
    return send(cur.fetchone(), 201)


# 루틴 삭제
@app.route("/api/todos/<todo_id>", methods=["DELETE"])
def delete_todo(todo_id):
    cur.execute("DELETE FROM todos WHERE id = %s AND user_id = %s", (todo_id, get_user_id()))
    return send({"deleted": True})


# 완료 토글 (내 루틴만)
@app.route("/api/todos/<todo_id>/check", methods=["POST"])
def check_todo(todo_id):
    cur.execute("SELECT id FROM todos WHERE id = %s AND user_id = %s", (todo_id, get_user_id()))
    if cur.fetchone() is None:
        return send({"error": "삭제되었거나 없는 루틴이에요"}, 404)
    cur.execute("DELETE FROM todo_logs WHERE todo_id = %s AND done_date = CURRENT_DATE", (todo_id,))
    if cur.rowcount == 0:
        cur.execute("INSERT INTO todo_logs (todo_id, done_date) VALUES (%s, CURRENT_DATE)", (todo_id,))
        return send({"done": True})
    else:
        return send({"done": False})


# [분리수거]

# 수거 일정
@app.route("/api/recycle", methods=["GET"])
def get_recycle():
    cur.execute("SELECT * FROM recycle_schedules WHERE dong = %s", (request.args.get("dong"),))
    return send(cur.fetchall())


# 오늘 수거
@app.route("/api/recycle/today", methods=["GET"])
def get_today_recycle():
    today_name = days[date.today().weekday()]
    cur.execute("SELECT * FROM recycle_schedules WHERE dong = %s", (request.args.get("dong"),))
    rows = cur.fetchall()

    result = []
    for row in rows:
        if today_name in row["days"].split(","):
            result.append(row)
    return send(result)


# [생활 알림]

# 일정 전체
@app.route("/api/schedules", methods=["GET"])
def get_schedules():
    cur.execute("SELECT * FROM schedules WHERE user_id = %s ORDER BY schedule_date", (get_user_id(),))
    return send(cur.fetchall())


# 일정 추가
@app.route("/api/schedules", methods=["POST"])
def add_schedule():
    data = request.get_json()
    cur.execute(
        "INSERT INTO schedules (user_id, type, title, memo, schedule_date, remind_at) VALUES (%s, %s, %s, %s, %s, %s) RETURNING *",
        (get_user_id(), data.get("type", "etc"), data.get("title"), data.get("memo"), data.get("schedule_date"), data.get("remind_at")),
    )
    return send(cur.fetchone(), 201)


# 일정 삭제
@app.route("/api/schedules/<schedule_id>", methods=["DELETE"])
def delete_schedule(schedule_id):
    cur.execute("DELETE FROM schedules WHERE id = %s AND user_id = %s", (schedule_id, get_user_id()))
    return send({"deleted": True})


# 폰 예약 완료
@app.route("/api/schedules/sent", methods=["POST"])
def mark_sent():
    ids = []
    for value in request.get_json().get("ids") or []:
        ids.append(int(value))
    if len(ids) == 0:
        return send({"updated": 0})  # 빈 배열

    with conn.cursor() as c:
        c.execute("UPDATE schedules SET is_sent = true WHERE user_id = %s AND id = ANY(%s)", (get_user_id(), ids))
        count = c.rowcount
    return send({"updated": count})


# 보낼 알림
@app.route("/api/schedules/alarms", methods=["GET"])
def get_alarms():
    cur.execute(
        "UPDATE schedules SET is_sent = true WHERE user_id = %s AND is_sent = false AND remind_at <= now() RETURNING *",
        (get_user_id(),),
    )
    rows = cur.fetchall()

    names = {"rent": "월세", "recycle": "분리수거", "move_in_report": "전입신고", "utility": "공과금", "etc": "기타"}
    alarms = []
    for row in rows:
        alarms.append({"title": "[" + names[row["type"]] + "] " + row["title"], "body": row["memo"], "date": row["schedule_date"]})
    return send(alarms)


# [자주 묻는 질문 (FAQ)]
@app.route("/api/faqs", methods=["GET"])
def get_faqs():
    category = (request.args.get("category") or "").strip()
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        if category and category != "all":
            c.execute(
                "SELECT id, category, question, answer, source FROM faqs WHERE category = %s ORDER BY sort_order, id",
                (category,),
            )
        else:
            c.execute("SELECT id, category, question, answer, source FROM faqs ORDER BY sort_order, id")
        return send(c.fetchall())


# [계약서]

# 계약서 찾기
def find_contract(contract_id):
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT * FROM contracts WHERE id = %s AND user_id = %s", (contract_id, get_user_id()))
        return c.fetchone()


# 이 PC 안의 PDF 위치
def local_path(contract):
    return os.path.join(BASE_DIR, contract["file_path"])


# 읽을 PDF 위치 (이 PC에 없으면 저장소에서 받아 둠)
def full_path(contract):
    path = local_path(contract)
    if not os.path.exists(path) and USE_STORAGE:
        download_from_storage(path)
    if not os.path.exists(path):
        raise FileNotFoundError("PDF 파일을 찾을 수 없어요. 저장소가 생기기 전에 다른 PC에서 올린 계약서일 수 있어요")
    return path


def count_pages(contract):
    path = full_path(contract)
    if not path.lower().endswith(".pdf"):
        return 1
    with pymupdf.open(path) as pdf:
        return pdf.page_count


def remove_file(path):
    if os.path.exists(path):
        os.remove(path)


# 계약서 목록
@app.route("/api/contracts", methods=["GET"])
def get_contracts():
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT id, file_name, file_path, status FROM contracts WHERE user_id = %s ORDER BY id DESC", (get_user_id(),))
        rows = c.fetchall()

    result = []
    for row in rows:
        try:
            page_count = count_pages(row)
        except Exception:
            page_count = 0  # 파일 하나를 못 찾아도 목록은 보여줌
        result.append({"id": row["id"], "file_name": row["file_name"], "page_count": page_count, "status": row["status"]})
    return send(result)


# 올린 파일 1개(PDF 또는 JPG·PNG·WEBP 사진) 검사 (변환·보정 없이 원본 그대로 사용)
# 반환: (파일이름, 확장자, 쪽수, 원본바이트, 에러문구)
def read_single_doc(pdf_only=False):
    from PIL import Image

    files = [f for f in request.files.getlist("file") if f is not None and (f.filename or "") != ""]
    if not files:
        return None, None, 0, None, "파일이 없어요"
    if len(files) > 1:
        return None, None, 0, None, "파일은 1장(1개)만 올릴 수 있어요"

    f = files[0]
    file_name = unicodedata.normalize("NFC", (request.form.get("name") or "").strip() or f.filename)
    raw = f.read()
    if not raw:
        return None, None, 0, None, "빈 파일이에요"

    # PDF인 경우
    if raw[:5] == b"%PDF-":
        try:
            with pymupdf.open(stream=raw, filetype="pdf") as pdf:
                if pdf.needs_pass:
                    return None, None, 0, None, "비밀번호가 걸린 PDF는 올릴 수 없어요"
                if pdf.page_count == 0:
                    return None, None, 0, None, "빈 PDF예요"
                return file_name, ".pdf", pdf.page_count, raw, None
        except Exception:
            return None, None, 0, None, "PDF 파일을 읽을 수 없어요"

    if pdf_only:
        lower = (f.filename or "").lower()
        if lower.endswith(".pdf") or f.mimetype == "application/pdf":
            return None, None, 0, None, "PDF 파일을 읽을 수 없어요"
        return None, None, 0, None, "등기부는 PDF 파일만 올릴 수 있어요"

    # 사진(JPG·PNG·WEBP)인 경우 — 변환 없이 형식만 확인
    try:
        with Image.open(io.BytesIO(raw)) as img:
            fmt = img.format
            img.verify()
    except Exception:
        lower = (f.filename or "").lower()
        if lower.endswith(".pdf") or f.mimetype == "application/pdf":
            return None, None, 0, None, "PDF 파일을 읽을 수 없어요"
        return None, None, 0, None, "PDF나 사진(JPG, PNG, WEBP) 파일만 올릴 수 있어요"

    ext = PIL_DOC_EXTS.get(fmt)
    if not ext:
        return None, None, 0, None, "PDF나 사진(JPG, PNG, WEBP) 파일만 올릴 수 있어요"
    return file_name, ext, 1, raw, None


# 올린 문서 저장 (원본 그대로 저장 + 공용 저장소) → (정보, 에러응답)
def save_pdf():
    file_name, ext, page_count, raw, problem = read_single_doc()
    if problem:
        return None, send({"error": problem}, 400)

    file_path = "uploads/" + uuid.uuid4().hex + ext
    path = os.path.join(BASE_DIR, file_path)
    with open(path, "wb") as out:
        out.write(raw)

    # 공용 저장소에 올림 (이 PC 파일은 캐시로 남김)
    if USE_STORAGE:
        try:
            upload_to_storage(path)
        except Exception as e:
            remove_file(path)
            return None, send({"error": str(e)}, 502)

    return {"file_name": file_name, "file_path": file_path, "page_count": page_count}, None


# 올린 문서 지우기 (저장소 + 이 PC)
def remove_pdf(row):
    if USE_STORAGE:
        delete_from_storage(local_path(row))
    remove_file(local_path(row))


# 페이지 그림을 폰이 저장해 두는 시간 (같은 번호의 문서는 내용이 안 바뀜)
PAGE_CACHE_SECONDS = 60 * 60 * 24  # 하루


# 문서 한 쪽 그림 응답 (PDF는 페이지 렌더링, 사진은 원본 그대로 반환)
def send_doc_page(path, page, cache=False):
    if path.lower().endswith(".pdf"):
        with pymupdf.open(path) as pdf:
            if page < 1 or page > pdf.page_count:
                return send({"error": "없는 페이지예요"}, 404)
            png_bytes = pdf[page - 1].get_pixmap(dpi=144).tobytes("png")
        res = send_file(io.BytesIO(png_bytes), mimetype="image/png")
    else:
        if page != 1:
            return send({"error": "없는 페이지예요"}, 404)
        res = send_file(path, mimetype=doc_mime(path))
    if cache:
        res.headers["Cache-Control"] = "private, max-age=" + str(PAGE_CACHE_SECONDS)
    return res


def page_image(row, page):
    return send_doc_page(full_path(row), page, cache=True)


# [계약서 임시 업로드] 완료 버튼을 눌러야 DB·저장소에 저장
# 임시 파일은 uploads/tmp 에만 두고, 1시간 지나면 자동 정리

def preview_meta_path(token):
    return os.path.join(TMP_DIR, token + ".json")


def remove_preview_files(token):
    meta_path = preview_meta_path(token)
    if os.path.exists(meta_path):
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                ext = json.load(f).get("ext", ".pdf")
            remove_file(os.path.join(TMP_DIR, token + ext))
        except Exception:
            pass
    for ext in DOC_MIMES:
        remove_file(os.path.join(TMP_DIR, token + ext))
    remove_file(meta_path)


def cleanup_stale_previews(max_age_seconds=3600):
    now = time.time()
    for name in os.listdir(TMP_DIR):
        path = os.path.join(TMP_DIR, name)
        try:
            if os.path.isfile(path) and now - os.path.getmtime(path) > max_age_seconds:
                os.remove(path)
        except OSError:
            pass


# 임시 파일 찾기 (본인 것 + 같은 종류만)
def find_preview(kind, token):
    if not re.fullmatch(r"[0-9a-f]{32}", token or ""):
        return None, None
    meta_path = preview_meta_path(token)
    if not os.path.exists(meta_path):
        return None, None
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
    except Exception:
        return None, None
    doc_path = os.path.join(TMP_DIR, token + meta.get("ext", ".pdf"))
    if not os.path.exists(doc_path):
        return None, None
    if str(meta.get("user_id")) != str(get_user_id()):
        return None, None
    if meta.get("kind", "contracts") != kind:
        return None, None
    return doc_path, meta


PREVIEW_KIND_PATH = "/api/<any(contracts, registries):kind>/preview"


# 계약서·등기부 임시 업로드 (계약서: PDF·사진 1개, 등기부: PDF 1개)
@app.route(PREVIEW_KIND_PATH, methods=["POST"])
def preview_contract(kind):
    cleanup_stale_previews()

    file_name, ext, page_count, raw, problem = read_single_doc(pdf_only=(kind == "registries"))
    if problem:
        return send({"error": problem}, 400)

    token = uuid.uuid4().hex
    doc_path = os.path.join(TMP_DIR, token + ext)
    with open(doc_path, "wb") as out:
        out.write(raw)
    with open(preview_meta_path(token), "w", encoding="utf-8") as f:
        json.dump({"user_id": str(get_user_id()), "kind": kind, "ext": ext, "file_name": file_name, "page_count": page_count}, f, ensure_ascii=False)
    return send({"token": token, "file_name": file_name, "page_count": page_count}, 201)


# 임시 파일 페이지 그림
@app.route(PREVIEW_KIND_PATH + "/<token>/pages/<int:page>", methods=["GET"])
def get_preview_contract_page(kind, token, page):
    doc_path, _ = find_preview(kind, token)
    if doc_path is None:
        label = "등기부" if kind == "registries" else "계약서"
        return send({"error": "임시 " + label + "를 찾을 수 없어요"}, 404)
    return send_doc_page(doc_path, page)


OCR_LOCK = threading.Lock()
BG_OCR_LOCK = threading.Lock()
CONTRACT_OCR_RUNNING = set()
CONTRACT_OCR_FAILED = set()
REGISTRY_OCR_RUNNING = set()
REGISTRY_OCR_REQUIRED_ENV = ["UPSTAGE_API_KEY", "DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"]


def missing_registry_ocr_env():
    load_dotenv(os.path.join(BASE_DIR, ".env"), override=True)
    return [name for name in REGISTRY_OCR_REQUIRED_ENV if not (os.getenv(name) or "").strip()]


def has_valid_contract_ocr(raw_text, structured_text):
    if not structured_text:
        return False
    # 이미지 경로 배열이 raw_text로 잘못 저장된 이전 행은 다시 읽도록 처리
    if isinstance(raw_text, str) and raw_text.startswith("{") and "page_1" in raw_text:
        return False
    return True


# 뒤에서 계약서 비교용 내용만 미리 추출 (계약서 분석 status나 마이페이지 내 집 정보는 건드리지 않음)
def run_contract_ocr(contract_id, pdf_full_path, file_name):
    temp_dir = tempfile.mkdtemp(prefix="doc_hash_")
    try:
        db = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
        try:
            with db.cursor(cursor_factory=RealDictCursor) as c:
                c.execute("SELECT raw_text, structured_text FROM contracts WHERE id = %s", (contract_id,))
                row = c.fetchone()
        finally:
            db.close()
        if row is None or has_valid_contract_ocr(row["raw_text"], row["structured_text"]):
            return

        print("[계약서 사전 OCR 시작] ID:", contract_id, file_name)
        ocr_mod = parse_runner.ocr_module()
        raw_images = ocr_mod.prepare_images(pdf_full_path, temp_dir)
        # with PARSE_SLOTS:
        #     with OCR_LOCK:
        #         masked_images = [ocr_mod.mask_and_hash_image(img, "contract") for img in raw_images]
        # markdown = ocr_mod.parse_to_markdown_from_images(masked_images)
        markdown = ocr_mod.parse_to_markdown_from_images(raw_images)
        data = ocr_mod.solar_organize(markdown, doc_type="contract")
        columns = parse_runner.contract_columns(data)

        db = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
        try:
            with db, db.cursor() as c:
                c.execute(
                    "UPDATE contracts SET raw_text = %s, structured_text = %s, contract_date = %s, deposit = %s, "
                    "monthly_rent = %s, lease_start = %s, lease_end = %s, landlord_name = %s, property_address = %s "
                    "WHERE id = %s",
                    (markdown, Json(data), columns["contract_date"], columns["deposit"], columns["monthly_rent"],
                     columns["lease_start"], columns["lease_end"], columns["landlord_name"], columns["property_address"],
                     contract_id),
                )
        finally:
            db.close()
        print("[계약서 사전 OCR 완료] ID:", contract_id)
    except Exception as e:
        print("[계약서 사전 OCR 실패] ID:", contract_id, ":", e)
        traceback.print_exc()
        with BG_OCR_LOCK:
            CONTRACT_OCR_FAILED.add(contract_id)
    finally:
        with BG_OCR_LOCK:
            CONTRACT_OCR_RUNNING.discard(contract_id)
        shutil.rmtree(temp_dir, ignore_errors=True)


def start_contract_ocr(contract_id, pdf_full_path, file_name):
    with BG_OCR_LOCK:
        if contract_id in CONTRACT_OCR_RUNNING:
            return
        CONTRACT_OCR_RUNNING.add(contract_id)
        CONTRACT_OCR_FAILED.discard(contract_id)
    threading.Thread(target=run_contract_ocr, args=(contract_id, pdf_full_path, file_name), daemon=True).start()


def start_registry_ocr(registry_id, pdf_full_path, file_name):
    with BG_OCR_LOCK:
        if registry_id in REGISTRY_OCR_RUNNING:
            return
        REGISTRY_OCR_RUNNING.add(registry_id)
    with conn.cursor() as c:
        c.execute("UPDATE registries SET status = 'processing' WHERE id = %s", (registry_id,))
    threading.Thread(target=run_registry_ocr, args=(registry_id, pdf_full_path, file_name), daemon=True).start()


# 뒤에서 OCRfinally_최종으로 등기부 내용 추출 후 해당 registries 행 UPDATE
def run_registry_ocr(registry_id, pdf_full_path, file_name):
    temp_dir = tempfile.mkdtemp(prefix="doc_hash_")
    try:
        print("[등기부 OCR 시작] ID:", registry_id, file_name)
        ocr_mod = parse_runner.ocr_module()
        raw_images = ocr_mod.prepare_images(pdf_full_path, temp_dir)
        # with PARSE_SLOTS:
        #     with OCR_LOCK:
        #         masked_images = [ocr_mod.mask_and_hash_image(img, "registry") for img in raw_images]
        markdown_content = ocr_mod.parse_to_markdown_from_images(raw_images)
        data = ocr_mod.solar_organize(markdown_content, doc_type="registry")

        issued_dt = ocr_mod.parse_single_date(data.get("발급일"))
        prop_addr = data.get("표제부_도로명주소") or data.get("표제부_주소")

        owners = data.get("소유자_목록") or []
        owner_hashes = [o["소유자이름"] for o in owners if o.get("소유자이름")]
        owner_name_str = ", ".join(owner_hashes) if owner_hashes else None

        mortgages = data.get("근저당_채권최고액_목록") or []
        mortgage_total = max(0, sum(ocr_mod.parse_krw(m.get("채권최고액")) or 0 for m in mortgages))

        risks = data.get("갑구_위험권리") or {}
        risk_keys = ["가압류", "압류", "경매개시결정", "가처분", "가등기", "예고등기"]
        has_seizure = any(risks.get(k) for k in risk_keys)
        has_trust = bool((data.get("신탁등기") or {}).get("신탁등기_여부", False))

        db = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
        try:
            with db, db.cursor() as c:
                c.execute(
                    """
                    UPDATE registries
                       SET raw_text = %s,
                           structured_text = %s,
                           property_address = %s,
                           issued_at = %s,
                           owner_name = %s,
                           mortgage_total = %s,
                           has_seizure = %s,
                           has_trust = %s,
                           status = 'completed'
                     WHERE id = %s
                    """,
                    (
                        markdown_content,
                        Json(data),
                        prop_addr,
                        issued_dt,
                        owner_name_str,
                        mortgage_total,
                        has_seizure,
                        has_trust,
                        registry_id,
                    ),
                )
        finally:
            db.close()
        print(f"[등기부 OCR 완료] ID: {registry_id} / 소유자해시: {owner_name_str} / 근저당합계: {mortgage_total:,}원")
    except Exception as e:
        print(f"[등기부 OCR 실패] ID: {registry_id} :", e)
        traceback.print_exc()
        try:
            db = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
            try:
                with db, db.cursor() as c:
                    c.execute("UPDATE registries SET status = 'failed' WHERE id = %s", (registry_id,))
            finally:
                db.close()
        except Exception:
            pass
    finally:
        with BG_OCR_LOCK:
            REGISTRY_OCR_RUNNING.discard(registry_id)
        shutil.rmtree(temp_dir, ignore_errors=True)


# 임시 파일 확정 저장 (완료 버튼) → 저장 직후 사용자에게 안 보이게 백그라운드 사전 OCR 시작
@app.route(PREVIEW_KIND_PATH + "/<token>/confirm", methods=["POST"])
def confirm_preview_contract(kind, token):
    doc_path, meta = find_preview(kind, token)
    if doc_path is None:
        label = "등기부" if kind == "registries" else "계약서"
        return send({"error": "만료되었거나 없는 임시 " + label + "예요"}, 404)

    ext = meta.get("ext", ".pdf")
    file_path = "uploads/" + uuid.uuid4().hex + ext
    dest_path = os.path.join(BASE_DIR, file_path)
    os.replace(doc_path, dest_path)
    remove_file(preview_meta_path(token))

    saved = {"file_name": meta["file_name"], "file_path": file_path, "page_count": meta["page_count"]}

    # 공용 저장소에 올림 (이 PC 파일은 캐시로 남김)
    if USE_STORAGE:
        try:
            upload_to_storage(dest_path)
        except Exception as e:
            remove_file(dest_path)
            return send({"error": str(e)}, 502)

    table = "registries" if kind == "registries" else "contracts"
    try:
        with conn.cursor() as c:
            c.execute(
                "INSERT INTO " + table + " (user_id, file_name, file_path) VALUES (%s, %s, %s) RETURNING id",
                (get_user_id(), saved["file_name"], saved["file_path"]),
            )
            doc_id = c.fetchone()[0]
    except Exception:
        remove_pdf(saved)  # DB 저장 실패하면 올린 파일도 정리
        raise

    if not parse_runner.setup_problem():
        if kind == "registries":
            if not missing_registry_ocr_env():
                start_registry_ocr(doc_id, dest_path, saved["file_name"])
        else:
            start_contract_ocr(doc_id, dest_path, saved["file_name"])

    return send({"saved": True}, 201)


# 임시 파일 삭제 (취소/이탈 시)
@app.route(PREVIEW_KIND_PATH + "/<token>", methods=["DELETE"])
def delete_preview_contract(kind, token):
    pdf_path, _ = find_preview(kind, token)
    if pdf_path is None:
        return send({"deleted": False})
    remove_preview_files(token)
    return send({"deleted": True})


# 계약서 업로드
@app.route("/api/contracts", methods=["POST"])
def add_contract():
    saved, error_res = save_pdf()
    if error_res:
        return error_res

    try:
        with conn.cursor(cursor_factory=RealDictCursor) as c:
            c.execute(
                "INSERT INTO contracts (user_id, file_name, file_path) VALUES (%s, %s, %s) RETURNING id, file_name",
                (get_user_id(), saved["file_name"], saved["file_path"]),
            )
            row = c.fetchone()
    except Exception:
        remove_pdf(saved)  # DB 저장 실패하면 올린 파일도 정리
        raise
    if not parse_runner.setup_problem():
        start_contract_ocr(row["id"], os.path.join(BASE_DIR, saved["file_path"]), row["file_name"])
    return send({"id": row["id"], "file_name": row["file_name"], "page_count": saved["page_count"]}, 201)


# 계약서 조회
@app.route("/api/contracts/<int:contract_id>", methods=["GET"])
def get_contract(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)
    return send({"id": contract["id"], "file_name": contract["file_name"], "page_count": count_pages(contract), "status": contract["status"]})


# [계약서 분석]
# "분석하기" = 계약서 읽기(OCR·파싱) → 특약 위험 분석 (run_analysis)
#   1) 앱에서 "분석하기" → status를 'processing'(분석 중)으로 바꾸고, 이 서버가 뒤에서 분석 시작
#   2) 읽기: 채희 님 OCR 코드(루트 OCRfinally_최종.py)로 읽음 → contracts에 보증금·월세·기간·특약사항 등 저장
#      마이페이지 '내 집 정보'(residences)는 자동으로 안 채움 → 읽은 결과 화면에서 사용자가 "넣기"를 누르면 채움 (/residence)
#      계약서를 올릴 때 사전 OCR(run_contract_ocr)로 미리 읽어 뒀으면 그 결과를 씀 (돌고 있으면 끝날 때까지 기다림)
#   3) 위험 분석: analysis_runner가 진철 님 코드(contract_analysis_final)로 특약사항 분석 → contract_findings 저장
#   4) 끝나면 status는 'completed'(계약일 못 읽으면 'waiting_input'), contracts.overall_level에 종합 위험도
#      실패하면 status='failed' (이유는 서버 창에 출력)
#   5) 앱은 /parsed로 읽은 내용을, /analysis로 위험 분석 결과를, /api/residences/current로 내 집 정보를 보여줌
#   ※ 읽기만 하고 위험 분석은 안 한 계약서(예전에 읽은 계약서, overall_level 없음)도 "분석하기"로 위험 분석만 함
#   ※ 분석 중에 서버를 끄거나 .py 파일이 바뀌어 자동 재시작되면 그 계약서는 '분석 중'으로 멈춤
# run_parse(읽기만)는 지금 분석하기에서는 안 씀

PARSE_SLOTS = threading.Semaphore(1)  # 동시에 읽는 계약서 수 (easyocr가 무거워서 1개씩)
ANALYSIS_SLOTS = threading.Semaphore(2)  # 동시에 위험 분석하는 계약서 수


def new_db():
    return psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")


def mark_failed(contract_id):
    db = new_db()
    try:
        with db, db.cursor() as c:
            c.execute("UPDATE contracts SET status = 'failed' WHERE id = %s", (contract_id,))
    finally:
        db.close()


# 계약서 읽기 → contracts 저장, 반환: 읽은 뒤 상태(completed / waiting_input) (run_analysis에서 씀)
# 사전 OCR이 돌고 있으면 기다렸다가 그 결과를 씀 (run_parse와 같은 방식)
# 이어서 위험 분석을 하니 저장한 뒤에도 status는 'processing'(분석 중)으로 둠
def parse_contract(contract):
    contract_id = contract["id"]
    while True:
        with BG_OCR_LOCK:
            if contract_id not in CONTRACT_OCR_RUNNING:
                break
        time.sleep(0.3)

    print("[읽기 시작] 계약서", contract_id, contract["file_name"])
    db = new_db()
    try:
        with db, db.cursor(cursor_factory=RealDictCursor) as c:
            c.execute("SELECT raw_text, structured_text FROM contracts WHERE id = %s", (contract_id,))
            saved = c.fetchone()
        if saved and has_valid_contract_ocr(saved["raw_text"], saved["structured_text"]):
            print("[읽기] 계약서", contract_id, "사전 OCR 결과 사용")
            markdown, data = saved["raw_text"] or "", saved["structured_text"]
        else:
            markdown, data = parse_runner.read_document(full_path(contract), "contract")

        with db, db.cursor(cursor_factory=RealDictCursor) as c:  # 한 번에 저장 (중간에 실패하면 전부 취소)
            status, _ = parse_runner.save(c, contract_id, contract["user_id"], markdown, data)
            c.execute("UPDATE contracts SET status = 'processing' WHERE id = %s", (contract_id,))
    finally:
        db.close()
    print("[읽기 완료] 계약서", contract_id, "상태", status)
    return status


# 뒤에서 계약서 읽기 (요청 처리와 별도 스레드, DB 연결도 따로)
# 뒤에서 계약서 읽기 (요청 처리와 별도 스레드, DB 연결도 따로)
def run_parse(contract):
    contract_id = contract["id"]
    # 이미 사전 OCR이 돌고 있으면 끝날 때까지 기다려서 결과 재사용
    while True:
        with BG_OCR_LOCK:
            if contract_id not in CONTRACT_OCR_RUNNING:
                break
        time.sleep(0.3)

    temp_dir = None
    try:
        print("[읽기 시작] 계약서", contract_id, contract["file_name"])
        db = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
        try:
            with db.cursor(cursor_factory=RealDictCursor) as c:
                c.execute("SELECT raw_text, structured_text FROM contracts WHERE id = %s", (contract_id,))
                saved = c.fetchone()
            if saved and has_valid_contract_ocr(saved["raw_text"], saved["structured_text"]):
                markdown, data = saved["raw_text"] or "", saved["structured_text"]
            else:
                temp_dir = tempfile.mkdtemp(prefix="parse_")
                ocr_mod = parse_runner.ocr_module()
                raw_images = ocr_mod.prepare_images(full_path(contract), temp_dir)
                # with PARSE_SLOTS:
                #     with OCR_LOCK:
                #         masked_images = [ocr_mod.mask_and_hash_image(img, "contract") for img in raw_images]
                markdown = ocr_mod.parse_to_markdown_from_images(raw_images)
                data = ocr_mod.solar_organize(markdown, doc_type="contract")
            with db, db.cursor(cursor_factory=RealDictCursor) as c:  # 한 번에 저장 (중간에 실패하면 전부 취소)
                status, reason = parse_runner.save(c, contract_id, contract["user_id"], markdown, data)
        finally:
            db.close()
        print("[읽기 완료] 계약서", contract_id, "상태", status, "/ 내 집 정보 채움" + ("" if reason is None else " (" + reason + " 기본값으로 넣음)"))
    except Exception as e:
        print("[읽기 실패] 계약서", contract_id, ":", e)
        traceback.print_exc()
        err_db = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
        try:
            with err_db, err_db.cursor() as c:
                c.execute("UPDATE contracts SET status = 'failed' WHERE id = %s", (contract_id,))
        finally:
            err_db.close()
    finally:
        if temp_dir:
            shutil.rmtree(temp_dir, ignore_errors=True)


# 뒤에서 분석하기: 읽기(이미 읽었으면 건너뜀) → AI 위험 분석 (요청 처리와 별도 스레드, DB 연결도 따로)
# before: 분석하기 누르기 전 status (completed·waiting_input이면 이미 읽은 계약서라 위험 분석만)
def run_analysis(contract, before):
    contract_id = contract["id"]
    try:
        if before in ("completed", "waiting_input"):
            status = before
        else:
            status = parse_contract(contract)

        with ANALYSIS_SLOTS:
            print("[위험 분석 시작] 계약서", contract_id, contract["file_name"])
            db = new_db()
            try:
                with db:  # 저장과 상태 변경을 한 번에 (중간에 실패하면 전부 취소)
                    overall, count = analysis_runner.analyze(db, contract_id)
                    with db.cursor() as c:
                        c.execute("UPDATE contracts SET status = %s, overall_level = %s WHERE id = %s", (status, overall, contract_id))
            finally:
                db.close()
        print("[위험 분석 완료] 계약서", contract_id, "특약", count, "개, 종합", overall)
    except Exception as e:
        print("[분석 실패] 계약서", contract_id, ":", e)
        traceback.print_exc()
        mark_failed(contract_id)


# 분석 요청 (읽기 → 특약 위험 분석)
@app.route("/api/contracts/<int:contract_id>/analyze", methods=["POST"])
def analyze_contract(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)

    status = contract["status"]
    read_only = status in ("completed", "waiting_input") and contract["overall_level"] is None  # 읽기만 하고 위험 분석은 안 한 계약서
    if status in ("pending", "failed") or read_only:  # 처음 요청, 실패 후 다시 요청, 위험 분석만 남은 계약서
        problem = analysis_runner.setup_problem() or ("" if read_only else parse_runner.setup_problem())
        if problem:
            return send({"error": problem}, 503)
        if not read_only:
            full_path(contract)  # 파일 존재 확인

        with conn.cursor() as c:  # 같은 요청이 두 번 와도 한 번만 시작
            c.execute("UPDATE contracts SET status = 'processing' WHERE id = %s AND status = %s"
                      + (" AND overall_level IS NULL" if read_only else ""), (contract_id, status))
            started = c.rowcount == 1
        if started:
            threading.Thread(target=run_analysis, args=(contract, status), daemon=True).start()
        status = "processing"
    return send({"id": contract_id, "status": status})


# 계약서에서 읽은 내용
@app.route("/api/contracts/<int:contract_id>/parsed", methods=["GET"])
def get_contract_parsed(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)

    # 이 계약서로 채운 내 집 정보 (없으면 None) + 지금 내 집 정보가 다른 집인지 (넣으면 그 집 대신 이 계약서 집이 됨)
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT id, address, is_current FROM residences WHERE user_id = %s AND contract_id = %s ORDER BY id DESC LIMIT 1",
                  (get_user_id(), contract_id))
        home = c.fetchone()
        c.execute("SELECT contract_id FROM residences WHERE user_id = %s AND is_current ORDER BY id DESC LIMIT 1", (get_user_id(),))
        current = c.fetchone()

    return send({
        "id": contract_id,
        "file_name": contract["file_name"],
        "status": contract["status"],
        "overall_level": contract["overall_level"],  # 특약 위험 분석 종합 위험도 (위험 분석 전이면 None)
        "contract_date": contract["contract_date"],
        "deposit": contract["deposit"],
        "monthly_rent": contract["monthly_rent"],
        "lease_start": contract["lease_start"],
        "lease_end": contract["lease_end"],
        "property_address": contract["property_address"],
        "details": contract["structured_text"] or {},  # 채희 님 코드가 뽑은 항목 전체 (계약구분, 면적, 특약사항 …)
        "residence": home,
        "other_home": current is not None and current["contract_id"] != contract_id,
        # 계약서에서 못 읽은 내 집 정보 항목 (예: "월세를 읽지 못해서", 다 읽었으면 None)
        # 내 집 정보에 넣었으면 그 항목은 기본값으로 넣은 것, 안 넣었으면 넣을 때 기본값으로 들어갈 것
        "home_problem": parse_runner.home_problem(contract, (contract["structured_text"] or {}).get("계약구분")),
    })


# 계약서에서 읽은 내용을 내 집 정보에 넣기 (읽은 결과 화면의 "넣기" 버튼, 자동으로는 안 넣음)
@app.route("/api/contracts/<int:contract_id>/residence", methods=["POST"])
def fill_home_from_contract(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)
    if contract["status"] not in ("completed", "waiting_input") or not contract["structured_text"]:
        return send({"error": "계약서를 다 읽은 뒤에 넣을 수 있어요"}, 409)

    db = new_db()
    try:
        with db, db.cursor(cursor_factory=RealDictCursor) as c:  # 한 번에 저장 (중간에 실패하면 전부 취소)
            reason = parse_runner.fill_home(c, contract_id, contract["user_id"], contract["structured_text"])
    finally:
        db.close()
    return send({"residence": current_residence(), "home_problem": reason})


# 내 집 정보 (지금 사는 집, 없으면 null)
def current_residence():
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute(
            "SELECT r.*, c.file_name AS contract_file_name, c.structured_text->>'월세_지불일' AS contract_pay_day "
            "FROM residences r LEFT JOIN contracts c ON c.id = r.contract_id "
            "WHERE r.user_id = %s AND r.is_current ORDER BY r.id DESC LIMIT 1",
            (get_user_id(),),
        )
        home = c.fetchone()
    if home is None:
        return None
    # 월세 내는 날이 비어 있으면 연결된 계약서에서 읽은 월세_지불일(예: "매월 25일")로 채움 (예전에 읽은 계약서용)
    pay_text = home.pop("contract_pay_day")
    if home["rent_pay_day"] is None:
        home["rent_pay_day"] = parse_runner.pay_day_of(pay_text)
    return home


@app.route("/api/residences/current", methods=["GET"])
def get_current_residence():
    return send(current_residence())


# "보증금" → "보증금은", "월세" → "월세는" (받침 따라 은/는)
def topic(word):
    code = ord(word[-1]) - 0xAC00
    return word + ("은" if 0 <= code < 11172 and code % 28 else "는")


# 내 집 정보 입력값 검사 → (DB에 넣을 값, 오류 문구)
def residence_input(body):
    def number(name, label, whole=True, low=0, high=2147483647):
        value = body.get(name)
        if value is None or str(value).strip() == "":
            return None
        try:
            n = float(str(value).replace(",", "").strip())
        except ValueError:
            raise ValueError(topic(label) + " 숫자로 적어 주세요")
        if whole:
            n = int(n)
        if n < low or n > high:
            raise ValueError(topic(label) + " " + str(low) + "~" + format(high, ",") + " 사이로 적어 주세요")
        return n

    def day(name, label):
        value = (body.get(name) or "").strip()
        if not value:
            return None
        try:
            return date.fromisoformat(value)
        except ValueError:
            raise ValueError(topic(label) + " 2026-07-20처럼 적어 주세요")

    try:
        address = (body.get("address") or "").strip()
        if not address:
            raise ValueError("주소를 적어 주세요")
        values = {
            "address": address,
            "dong": (body.get("dong") or "").strip() or parse_runner.dong_of(address),
            "campus": body.get("campus") if body.get("campus") in ("gajwa", "chilam") else None,
            "room_type": body.get("room_type") if body.get("room_type") in ("one_room", "two_room", "officetel", "etc") else None,
            "area_m2": number("area_m2", "전용 면적", whole=False, high=9999.99),
            "deposit": number("deposit", "보증금") or 0,
            "monthly_rent": number("monthly_rent", "월세"),
            "maintenance_fee": number("maintenance_fee", "관리비") or 0,
            "rent_pay_day": number("rent_pay_day", "월세 내는 날", low=1, high=31),
            "lease_start": day("lease_start", "계약 시작일"),
            "lease_end": day("lease_end", "계약 종료일"),
            "move_in_date": day("move_in_date", "입주일"),
            "move_in_reported": bool(body.get("move_in_reported")),
        }
        if values["monthly_rent"] is None:
            raise ValueError("월세를 적어 주세요 (전세면 0)")
        if not values["lease_start"] or not values["lease_end"]:
            raise ValueError("계약 시작일과 종료일을 적어 주세요")
        if values["lease_end"] <= values["lease_start"]:
            raise ValueError("계약 종료일은 시작일보다 뒤여야 해요")
        return values, None
    except ValueError as e:
        return None, str(e)


# 내 집 정보 직접 입력·수정 (지금 사는 집이 있으면 고치고, 없으면 새로 만듦)
@app.route("/api/residences/current", methods=["PUT"])
def save_current_residence():
    body = request.get_json(silent=True) or {}
    home = current_residence()
    if home and (home["address"] or "").strip():
        body = dict(body, address=home["address"])  # 주소가 있는 집은 주소를 못 고침 → 원래 주소 그대로
    values, problem = residence_input(body)
    if problem:
        return send({"error": problem}, 400)

    names = list(values)
    with conn.cursor() as c:
        if home:
            c.execute("UPDATE residences SET " + ", ".join(name + " = %s" for name in names) + " WHERE id = %s",
                      [values[name] for name in names] + [home["id"]])
        else:
            c.execute("INSERT INTO residences (user_id, " + ", ".join(names) + ", is_current) VALUES (%s, "
                      + ", ".join(["%s"] * len(names)) + ", true)",
                      [get_user_id()] + [values[name] for name in names])
    return send(current_residence())


# [시세 분석] 앱에서 받은 조건(보증금·월세 만 원 등)으로 채희 님 preAnalyze_최종 실행 → 나온 JSON 그대로 보냄
@app.route("/api/price-analysis/regions", methods=["GET"])
def get_price_regions():
    try:
        return send({"regions": price_runner.regions()})
    except Exception as e:
        traceback.print_exc()
        return send({"error": "분석할 수 있는 동 목록을 못 불러왔어요: " + str(e)}, 500)


@app.route("/api/price-analysis", methods=["POST"])
def run_price_analysis():
    try:
        values = price_runner.read_input(request.get_json(silent=True) or {})
    except ValueError as e:
        return send({"error": str(e)}, 400)
    try:
        return send(price_runner.analyze(values))
    except ValueError as e:  # 그 동의 시세 통계가 없을 때
        return send({"error": str(e)}, 404)
    except Exception as e:
        traceback.print_exc()
        return send({"error": "시세 분석 실패: " + str(e)}, 500)


# 분석 결과
@app.route("/api/contracts/<int:contract_id>/analysis", methods=["GET"])
def get_contract_analysis(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)

    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute(
            "SELECT id, order_no, clause_no, level, title, body, fix_suggestion, target_clause, evidence "
            "FROM contract_findings WHERE contract_id = %s ORDER BY order_no",
            (contract_id,),
        )
        findings = c.fetchall()

    counts = {"risk": 0, "caution": 0, "normal": 0}
    for f in findings:
        counts[f["level"]] += 1

    # 종합 위험도 (없으면 특약 중 가장 높은 등급)
    overall = contract["overall_level"]
    if overall is None and findings:
        overall = "risk" if counts["risk"] else ("caution" if counts["caution"] else "normal")

    return send({
        "id": contract_id,
        "file_name": contract["file_name"],
        "status": contract["status"],
        "overall_level": overall,
        "counts": counts,
        "findings": findings,
    })


# 계약서 삭제
@app.route("/api/contracts/<int:contract_id>", methods=["DELETE"])
def delete_contract(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"deleted": False})

    with conn.cursor() as c:
        c.execute("DELETE FROM contracts WHERE id = %s", (contract_id,))
    remove_pdf(contract)
    return send({"deleted": True})


# 페이지 그림
@app.route("/api/contracts/<int:contract_id>/pages/<int:page>", methods=["GET"])
def get_contract_page(contract_id, page):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)
    return page_image(contract, page)


# 원본 파일
@app.route("/api/contracts/<int:contract_id>/file", methods=["GET"])
def get_contract_file(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)
    path = full_path(contract)
    return send_file(path, mimetype=doc_mime(path), download_name=contract["file_name"])


# [등기부]

# 등기부 찾기
def find_registry(registry_id):
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT * FROM registries WHERE id = %s AND user_id = %s", (registry_id, get_user_id()))
        return c.fetchone()


# 연결할 계약서 번호 (내 계약서일 때만, 아니면 None)
def my_contract_id(value):
    if value is None or value == "":
        return None
    try:
        contract = find_contract(int(value))
    except (TypeError, ValueError):
        return None
    if contract is None:
        return None
    return contract["id"]


def registry_info(row, page_count):
    return {"id": row["id"], "contract_id": row["contract_id"], "file_name": row["file_name"], "page_count": page_count}


# 등기부 목록 (최신순)
@app.route("/api/registries", methods=["GET"])
def get_registries():
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT id, contract_id, file_name, file_path FROM registries WHERE user_id = %s ORDER BY id DESC", (get_user_id(),))
        rows = c.fetchall()

    result = []
    for row in rows:
        try:
            page_count = count_pages(row)
        except Exception:
            page_count = 0  # 파일 하나를 못 찾아도 목록은 보여줌
        result.append(registry_info(row, page_count))
    return send(result)


# 등기부 조회
@app.route("/api/registries/<int:registry_id>", methods=["GET"])
def get_registry(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"error": "삭제되었거나 없는 등기부예요"}, 404)
    return send(registry_info(registry, count_pages(registry)))


def contract_compare_status(contract_id, contract_status, has_data):
    if has_data:
        return "completed"
    with BG_OCR_LOCK:
        running = contract_id in CONTRACT_OCR_RUNNING
        failed = contract_id in CONTRACT_OCR_FAILED
    if running or contract_status == "processing":
        return "processing"
    if failed:
        return "failed"
    return "pending"


def registry_compare_status(registry_id, registry_status, has_data):
    if has_data or registry_status == "completed":
        return "completed"
    with BG_OCR_LOCK:
        running = registry_id in REGISTRY_OCR_RUNNING
    if running:
        return "processing"
    if registry_status == "failed":
        return "failed"
    return "pending"


# 계약서·등기부 비교 현황 목록 (최신순)
@app.route("/api/registries/comparisons", methods=["GET"])
def get_registry_comparisons():
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute(
            "SELECT r.id AS registry_id, r.file_name AS registry_file_name, r.status AS registry_status, "
            "r.structured_text IS NOT NULL AS registry_has_data, "
            "c.id AS contract_id, c.file_name AS contract_file_name, c.status AS contract_status, "
            "(c.structured_text IS NOT NULL AND LEFT(COALESCE(c.raw_text, ''), 1) <> '{') AS contract_has_data "
            "FROM registries r JOIN contracts c ON c.id = r.contract_id "
            "WHERE r.user_id = %s AND c.user_id = %s ORDER BY r.id DESC",
            (get_user_id(), get_user_id()),
        )
        rows = c.fetchall()

    result = []
    for row in rows:
        c_status = contract_compare_status(row["contract_id"], row["contract_status"], bool(row["contract_has_data"]))
        r_status = registry_compare_status(row["registry_id"], row["registry_status"], bool(row["registry_has_data"]))
        if c_status == "completed" and r_status == "completed":
            status = "completed"
        elif c_status == "processing" or r_status == "processing":
            status = "processing"
        elif c_status == "failed" or r_status == "failed":
            status = "failed"
        else:
            status = "pending"
        result.append({
            "id": str(row["contract_id"]) + "-" + str(row["registry_id"]),
            "contract_id": row["contract_id"],
            "contract_file_name": row["contract_file_name"],
            "registry_id": row["registry_id"],
            "registry_file_name": row["registry_file_name"],
            "status": status,
        })
    return send(result)


# 등기부 ↔ 계약서 연결 (body: {"contract_id": 번호 또는 null})
@app.route("/api/registries/<int:registry_id>/contract", methods=["POST"])
def link_registry(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"error": "삭제되었거나 없는 등기부예요"}, 404)

    value = (request.get_json(silent=True) or {}).get("contract_id")
    contract_id = my_contract_id(value)
    if value not in (None, "") and contract_id is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)

    with conn.cursor() as c:
        c.execute("UPDATE registries SET contract_id = %s WHERE id = %s", (contract_id, registry_id))
    return send({"id": registry_id, "contract_id": contract_id})


def compare_progress_payload(contract, registry):
    c_has_data = has_valid_contract_ocr(contract["raw_text"], contract["structured_text"])
    c_status = contract_compare_status(contract["id"], contract["status"], c_has_data)
    r_status = registry_compare_status(registry["id"], registry["status"], bool(registry["structured_text"]))
    if c_status == "completed" and r_status == "completed":
        return compare_runner.compare(conn, contract["id"], registry["id"])

    if c_status == "processing" or r_status == "processing":
        status = "processing"
    elif c_status == "failed" or r_status == "failed":
        status = "failed"
    else:
        status = "pending"
    return {
        "status": status,
        "contract": {"id": contract["id"], "file_name": contract["file_name"], "status": c_status},
        "registry": {"id": registry["id"], "file_name": registry["file_name"], "status": r_status},
    }


# 등기부 ↔ 계약서 비교 시작 (사전 OCR이 이미 돌고 있으면 그대로 연동, 안 읽힌 문서는 비교용 OCR만 실행)
@app.route("/api/registries/<int:registry_id>/compare", methods=["POST"])
def start_registry_compare(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"error": "삭제되었거나 없는 등기부예요"}, 404)

    value = (request.get_json(silent=True) or {}).get("contract_id")
    if value is None:
        value = registry["contract_id"]
    contract_id = my_contract_id(value)
    if contract_id is None:
        return send({"error": "비교할 계약서를 찾을 수 없어요"}, 404)
    contract = find_contract(contract_id)

    with conn.cursor() as c:
        c.execute("UPDATE registries SET contract_id = %s WHERE id = %s", (contract_id, registry_id))

    c_has_data = has_valid_contract_ocr(contract["raw_text"], contract["structured_text"])
    c_status = contract_compare_status(contract_id, contract["status"], c_has_data)
    r_status = registry_compare_status(registry_id, registry["status"], bool(registry["structured_text"]))
    need_contract_ocr = c_status not in ("completed", "processing")
    need_registry_ocr = r_status not in ("completed", "processing")

    if need_contract_ocr or need_registry_ocr:
        problem = parse_runner.setup_problem()
        if problem:
            return send({"error": problem}, 503)
    if need_registry_ocr:
        missing = missing_registry_ocr_env()
        if missing:
            return send({"error": "등기부 OCR 설정이 아직 안 돼 있어요. life_server/.env에 " + ", ".join(missing) + " 값을 넣어 주세요"}, 503)

    if need_contract_ocr:
        contract_pdf_path = full_path(contract)
    if need_registry_ocr:
        reg_pdf_path = full_path(registry)

    if need_contract_ocr:
        start_contract_ocr(contract_id, contract_pdf_path, contract["file_name"])

    if need_registry_ocr:
        registry["status"] = "processing"
        start_registry_ocr(registry_id, reg_pdf_path, registry["file_name"])

    return send(compare_progress_payload(contract, registry))


# 등기부 ↔ 계약서 비교 결과 조회
@app.route("/api/registries/<int:registry_id>/compare", methods=["GET"])
def get_registry_compare(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"error": "삭제되었거나 없는 등기부예요"}, 404)

    value = request.args.get("contract_id") or registry["contract_id"]
    contract_id = my_contract_id(value)
    if contract_id is None:
        return send({"error": "비교할 계약서를 찾을 수 없어요"}, 404)
    contract = find_contract(contract_id)

    return send(compare_progress_payload(contract, registry))


# 등기부 ↔ 계약서 비교 내역 삭제 (원본 PDF는 유지하고 비교 연결만 해제)
@app.route("/api/registries/<int:registry_id>/compare", methods=["DELETE"])
def delete_registry_compare(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"deleted": False})

    with conn.cursor() as c:
        c.execute("UPDATE registries SET contract_id = NULL WHERE id = %s", (registry_id,))
    return send({"deleted": True})


# 등기부 삭제
@app.route("/api/registries/<int:registry_id>", methods=["DELETE"])
def delete_registry(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"deleted": False})

    with conn.cursor() as c:
        c.execute("DELETE FROM registries WHERE id = %s", (registry_id,))
    remove_pdf(registry)
    return send({"deleted": True})


# 등기부 페이지 그림
@app.route("/api/registries/<int:registry_id>/pages/<int:page>", methods=["GET"])
def get_registry_page(registry_id, page):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"error": "삭제되었거나 없는 등기부예요"}, 404)
    return page_image(registry, page)


# 등기부 원본 파일
@app.route("/api/registries/<int:registry_id>/file", methods=["GET"])
def get_registry_file(registry_id):
    registry = find_registry(registry_id)
    if registry is None:
        return send({"error": "삭제되었거나 없는 등기부예요"}, 404)
    path = full_path(registry)
    return send_file(path, mimetype=doc_mime(path), download_name=registry["file_name"])


# [게시글·리뷰 사진]
# 폰에서 고른 사진을 서버에 올려 누구나 볼 수 있는 주소를 돌려줌
#   - Supabase Storage가 있으면 공개 버킷(images)에 올리고 https 주소 반환
#   - 없으면 life_server/uploads/images에 저장하고 /uploads/images/... 반환 (board_server가 정적 파일로 제공)
IMAGE_BUCKET = os.getenv("SUPABASE_IMAGE_BUCKET") or "images"
IMAGE_DIR = os.path.join(UPLOAD_DIR, "images")
IMAGE_MAX_BYTES = 10 * 1024 * 1024
IMAGE_TYPES = {"JPEG": ("jpg", "image/jpeg"), "PNG": ("png", "image/png"), "GIF": ("gif", "image/gif"), "WEBP": ("webp", "image/webp")}
_image_bucket_ready = False
_image_bucket_lock = threading.Lock()


# 공개 사진 버킷 준비 (없으면 만듦, 처음 한 번만)
def ensure_image_bucket():
    global _image_bucket_ready
    with _image_bucket_lock:
        if _image_bucket_ready:
            return
        status, _ = storage("GET", "bucket/" + IMAGE_BUCKET)
        if status != 200:
            data = json.dumps({
                "id": IMAGE_BUCKET,
                "name": IMAGE_BUCKET,
                "public": True,  # 게시글·리뷰 사진은 누구나 볼 수 있어야 함
                "file_size_limit": IMAGE_MAX_BYTES,
                "allowed_mime_types": [mime for _, mime in IMAGE_TYPES.values()],
            }).encode()
            status, body = storage("POST", "bucket", data, "application/json")
            if status >= 300 and b"already exists" not in body:
                raise Exception("사진 저장소를 만들지 못했어요 (" + str(status) + "): " + body.decode("utf-8", "replace")[:200])
        _image_bucket_ready = True


@app.route("/api/images", methods=["POST"])
def upload_image():
    from PIL import Image

    file = request.files.get("file")
    if file is None or file.filename == "":
        return send({"error": "사진 파일이 없어요"}, 400)
    data = file.read()
    if len(data) == 0:
        return send({"error": "빈 파일이에요"}, 400)
    if len(data) > IMAGE_MAX_BYTES:
        return send({"error": "사진이 너무 커요 (10MB까지 올릴 수 있어요)"}, 413)

    # 진짜 그림인지 내용으로 확인 (확장자만 믿지 않음)
    try:
        with Image.open(io.BytesIO(data)) as img:
            kind = img.format
            img.verify()
    except Exception:
        return send({"error": "그림 파일만 올릴 수 있어요"}, 400)
    if kind not in IMAGE_TYPES:
        return send({"error": "JPG, PNG, GIF, WEBP 사진만 올릴 수 있어요"}, 400)
    ext, mime = IMAGE_TYPES[kind]
    name = uuid.uuid4().hex + "." + ext

    if USE_STORAGE:
        ensure_image_bucket()
        status, body = storage("POST", "object/" + IMAGE_BUCKET + "/" + name, data, mime)
        if status >= 300:
            return send({"error": "사진을 올리지 못했어요 (" + str(status) + "): " + body.decode("utf-8", "replace")[:200]}, 502)
        url = SUPABASE_URL + "/storage/v1/object/public/" + IMAGE_BUCKET + "/" + name
    else:
        os.makedirs(IMAGE_DIR, exist_ok=True)
        with open(os.path.join(IMAGE_DIR, name), "wb") as f:
            f.write(data)
        url = "/uploads/images/" + name
    return send({"url": url}, 201)


# 용량 초과
@app.errorhandler(413)
def too_big(e):
    return send({"error": "파일이 너무 커요 (20MB까지 올릴 수 있어요)"}, 413)


# 에러 처리
@app.errorhandler(Exception)
def error(e):
    print("오류:", e)
    return send({"error": str(e)}, 400)


if __name__ == "__main__":
    port = int(os.getenv("PORT", 3000))  # 기본 3000
    print(f"서버 실행 중: http://localhost:{port}")
    # 폰 접속 허용
    # 자동 재시작
    app.run(host="0.0.0.0", port=port, use_reloader=True)