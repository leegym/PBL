# 자취 서버
import io
import os
import re
import json
import time
import uuid
from datetime import date

import psycopg2
import pymupdf  # PDF→그림
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv
from flask import Flask, request, Response, send_file

# DB 연결
load_dotenv()
conn = psycopg2.connect(os.getenv("DATABASE_URL"), options="-c timezone=Asia/Seoul")
conn.autocommit = True
cur = conn.cursor(cursor_factory=RealDictCursor)  # dict 결과

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024  # 최대 20MB
days = ["월", "화", "수", "목", "금", "토", "일"]  # 요일(월=0)

# 저장 폴더
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
PREVIEW_DIR = os.path.join(UPLOAD_DIR, "previews")
TMP_DIR = os.path.join(UPLOAD_DIR, "tmp")
os.makedirs(PREVIEW_DIR, exist_ok=True)
os.makedirs(TMP_DIR, exist_ok=True)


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
                "/api/schedules", "/api/schedules/alarms", "/api/contracts"],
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


# 완료 토글
@app.route("/api/todos/<todo_id>/check", methods=["POST"])
def check_todo(todo_id):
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


# [계약서·등기부]
# 같은 API 모양을 쓰고, 주소의 kind 로 테이블을 나눔
#   /api/contracts/...  → contracts 테이블
#   /api/registries/... → registries 테이블
KINDS = {
    "contracts": {"table": "contracts", "label": "계약서"},
    "registries": {"table": "registries", "label": "등기부"},
}
KIND_PATH = "/api/<any(contracts, registries):kind>"


def table_of(kind):
    return KINDS[kind]["table"]


def label_of(kind):
    return KINDS[kind]["label"]


# 문서 찾기
def find_doc(kind, doc_id):
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT * FROM " + table_of(kind) + " WHERE id = %s AND user_id = %s", (doc_id, get_user_id()))
        return c.fetchone()


def full_path(doc):
    return os.path.join(BASE_DIR, doc["file_path"])


def count_pages(doc):
    with pymupdf.open(full_path(doc)) as pdf:
        return pdf.page_count


def preview_path(doc, page):
    return os.path.join(PREVIEW_DIR, os.path.basename(doc["file_path"]) + "_" + str(page) + ".png")


def remove_file(path):
    if os.path.exists(path):
        os.remove(path)


def save_and_validate_pdf(dest_path):
    file = request.files.get("file")
    if file is None or file.filename == "":
        return None, 0, ("파일이 없어요", 400)

    file_name = request.form.get("name") or file.filename
    if not file_name.lower().endswith(".pdf") and file.mimetype != "application/pdf":
        return None, 0, ("PDF 파일만 올릴 수 있어요", 400)

    file.save(dest_path)

    problem = None
    page_count = 0
    try:
        with pymupdf.open(dest_path, filetype="pdf") as pdf:
            page_count = pdf.page_count
            if pdf.needs_pass:
                problem = "비밀번호가 걸린 PDF는 올릴 수 없어요"
            elif page_count == 0:
                problem = "빈 PDF예요"
    except Exception:
        problem = "PDF 파일을 읽을 수 없어요"

    if problem:
        remove_file(dest_path)
        return None, 0, (problem, 400)

    return file_name, page_count, None


def preview_paths(token):
    return (
        os.path.join(TMP_DIR, token + ".pdf"),
        os.path.join(TMP_DIR, token + ".json"),
    )


def remove_preview_files(token):
    pdf_path, meta_path = preview_paths(token)
    remove_file(pdf_path)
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
    pdf_path, meta_path = preview_paths(token)
    if not os.path.exists(pdf_path) or not os.path.exists(meta_path):
        return None, None
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
    except Exception:
        return None, None
    if str(meta.get("user_id")) != str(get_user_id()):
        return None, None
    if meta.get("kind", "contracts") != kind:
        return None, None
    return pdf_path, meta


def insert_doc(kind, file_name, file_path):
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute(
            "INSERT INTO " + table_of(kind) + " (user_id, file_name, file_path) VALUES (%s, %s, %s) RETURNING id, file_name",
            (get_user_id(), file_name, file_path),
        )
        return c.fetchone()


# 목록
@app.route(KIND_PATH, methods=["GET"])
def get_docs(kind):
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT id, file_name, file_path FROM " + table_of(kind) + " WHERE user_id = %s ORDER BY id DESC", (get_user_id(),))
        rows = c.fetchall()

    result = []
    for row in rows:
        result.append({"id": row["id"], "file_name": row["file_name"], "page_count": count_pages(row)})
    return send(result)


# 임시 업로드 (미리보기용, DB 저장 전)
@app.route(KIND_PATH + "/preview", methods=["POST"])
def preview_doc(kind):
    cleanup_stale_previews()
    token = uuid.uuid4().hex
    pdf_path, meta_path = preview_paths(token)

    file_name, page_count, err = save_and_validate_pdf(pdf_path)
    if err:
        return send({"error": err[0]}, err[1])

    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(
            {"user_id": str(get_user_id()), "kind": kind, "file_name": file_name, "page_count": page_count},
            f,
            ensure_ascii=False,
        )
    return send({"token": token, "file_name": file_name, "page_count": page_count}, 201)


# 임시 파일 페이지 그림 (메모리 렌더링)
@app.route(KIND_PATH + "/preview/<token>/pages/<int:page>", methods=["GET"])
def get_preview_page(kind, token, page):
    pdf_path, _ = find_preview(kind, token)
    if pdf_path is None:
        return send({"error": "임시 " + label_of(kind) + "를 찾을 수 없어요"}, 404)

    with pymupdf.open(pdf_path) as pdf:
        if page < 1 or page > pdf.page_count:
            return send({"error": "없는 페이지예요"}, 404)
        png_bytes = pdf[page - 1].get_pixmap(dpi=144).tobytes("png")
    return send_file(io.BytesIO(png_bytes), mimetype="image/png")


# 임시 파일 확정 저장 (완료 버튼)
@app.route(KIND_PATH + "/preview/<token>/confirm", methods=["POST"])
def confirm_preview(kind, token):
    pdf_path, meta = find_preview(kind, token)
    if pdf_path is None:
        return send({"error": "만료되었거나 없는 임시 " + label_of(kind) + "예요"}, 404)

    file_path = "uploads/" + uuid.uuid4().hex + ".pdf"
    dest_path = os.path.join(BASE_DIR, file_path)
    os.replace(pdf_path, dest_path)
    _, meta_path = preview_paths(token)
    remove_file(meta_path)

    row = insert_doc(kind, meta["file_name"], file_path)
    return send({"id": row["id"], "file_name": row["file_name"], "page_count": meta["page_count"]}, 201)


# 임시 파일 삭제 (취소/이탈 시)
@app.route(KIND_PATH + "/preview/<token>", methods=["DELETE"])
def delete_preview(kind, token):
    pdf_path, _ = find_preview(kind, token)
    if pdf_path is None:
        return send({"deleted": False})
    remove_preview_files(token)
    return send({"deleted": True})


# 바로 업로드
@app.route(KIND_PATH, methods=["POST"])
def add_doc(kind):
    file_path = "uploads/" + uuid.uuid4().hex + ".pdf"
    path = os.path.join(BASE_DIR, file_path)

    file_name, page_count, err = save_and_validate_pdf(path)
    if err:
        return send({"error": err[0]}, err[1])

    row = insert_doc(kind, file_name, file_path)
    return send({"id": row["id"], "file_name": row["file_name"], "page_count": page_count}, 201)


# 조회
@app.route(KIND_PATH + "/<int:doc_id>", methods=["GET"])
def get_doc(kind, doc_id):
    doc = find_doc(kind, doc_id)
    if doc is None:
        return send({"error": "삭제되었거나 없는 " + label_of(kind) + "예요"}, 404)
    return send({"id": doc["id"], "file_name": doc["file_name"], "page_count": count_pages(doc)})


# 삭제
@app.route(KIND_PATH + "/<int:doc_id>", methods=["DELETE"])
def delete_doc(kind, doc_id):
    doc = find_doc(kind, doc_id)
    if doc is None:
        return send({"deleted": False})

    page_count = count_pages(doc)
    with conn.cursor() as c:
        c.execute("DELETE FROM " + table_of(kind) + " WHERE id = %s", (doc_id,))
    remove_file(full_path(doc))
    for page in range(1, page_count + 1):
        remove_file(preview_path(doc, page))
    return send({"deleted": True})


# 페이지 그림
@app.route(KIND_PATH + "/<int:doc_id>/pages/<int:page>", methods=["GET"])
def get_doc_page(kind, doc_id, page):
    doc = find_doc(kind, doc_id)
    if doc is None:
        return send({"error": "삭제되었거나 없는 " + label_of(kind) + "예요"}, 404)

    png = preview_path(doc, page)
    if not os.path.exists(png):
        # 캐시 생성
        with pymupdf.open(full_path(doc)) as pdf:
            if page < 1 or page > pdf.page_count:
                return send({"error": "없는 페이지예요"}, 404)
            temp = png + "." + uuid.uuid4().hex + ".tmp"
            pdf[page - 1].get_pixmap(dpi=144).save(temp, output="png")
        os.replace(temp, png)
    return send_file(png, mimetype="image/png")


# 원본 파일
@app.route(KIND_PATH + "/<int:doc_id>/file", methods=["GET"])
def get_doc_file(kind, doc_id):
    doc = find_doc(kind, doc_id)
    if doc is None:
        return send({"error": "삭제되었거나 없는 " + label_of(kind) + "예요"}, 404)
    return send_file(full_path(doc), mimetype="application/pdf", download_name=doc["file_name"])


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