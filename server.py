# 자취 서버
import os
import json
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
os.makedirs(PREVIEW_DIR, exist_ok=True)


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


# [계약서]

# 계약서 찾기
def find_contract(contract_id):
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT * FROM contracts WHERE id = %s AND user_id = %s", (contract_id, get_user_id()))
        return c.fetchone()


def full_path(contract):
    return os.path.join(BASE_DIR, contract["file_path"])


def count_pages(contract):
    with pymupdf.open(full_path(contract)) as pdf:
        return pdf.page_count


def preview_path(contract, page):
    return os.path.join(PREVIEW_DIR, os.path.basename(contract["file_path"]) + "_" + str(page) + ".png")


def remove_file(path):
    if os.path.exists(path):
        os.remove(path)


# 계약서 목록
@app.route("/api/contracts", methods=["GET"])
def get_contracts():
    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute("SELECT id, file_name, file_path FROM contracts WHERE user_id = %s ORDER BY id DESC", (get_user_id(),))
        rows = c.fetchall()

    result = []
    for row in rows:
        result.append({"id": row["id"], "file_name": row["file_name"], "page_count": count_pages(row)})
    return send(result)


# 계약서 업로드
@app.route("/api/contracts", methods=["POST"])
def add_contract():
    file = request.files.get("file")
    if file is None or file.filename == "":
        return send({"error": "파일이 없어요"}, 400)

    # 원래 이름
    file_name = request.form.get("name") or file.filename

    # PDF만
    if not file_name.lower().endswith(".pdf") and file.mimetype != "application/pdf":
        return send({"error": "PDF 파일만 올릴 수 있어요"}, 400)

    # 고유 이름
    file_path = "uploads/" + uuid.uuid4().hex + ".pdf"
    path = os.path.join(BASE_DIR, file_path)
    file.save(path)

    # PDF 검사
    problem = None
    page_count = 0
    try:
        with pymupdf.open(path, filetype="pdf") as pdf:
            page_count = pdf.page_count
            if pdf.needs_pass:
                problem = "비밀번호가 걸린 PDF는 올릴 수 없어요"
            elif page_count == 0:
                problem = "빈 PDF예요"
    except Exception:
        problem = "PDF 파일을 읽을 수 없어요"
    if problem:
        remove_file(path)
        return send({"error": problem}, 400)

    with conn.cursor(cursor_factory=RealDictCursor) as c:
        c.execute(
            "INSERT INTO contracts (user_id, file_name, file_path) VALUES (%s, %s, %s) RETURNING id, file_name",
            (get_user_id(), file_name, file_path),
        )
        row = c.fetchone()
    return send({"id": row["id"], "file_name": row["file_name"], "page_count": page_count}, 201)


# 계약서 조회
@app.route("/api/contracts/<int:contract_id>", methods=["GET"])
def get_contract(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)
    return send({"id": contract["id"], "file_name": contract["file_name"], "page_count": count_pages(contract)})


# 계약서 삭제
@app.route("/api/contracts/<int:contract_id>", methods=["DELETE"])
def delete_contract(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"deleted": False})

    page_count = count_pages(contract)
    with conn.cursor() as c:
        c.execute("DELETE FROM contracts WHERE id = %s", (contract_id,))
    remove_file(full_path(contract))
    for page in range(1, page_count + 1):
        remove_file(preview_path(contract, page))
    return send({"deleted": True})


# 페이지 그림
@app.route("/api/contracts/<int:contract_id>/pages/<int:page>", methods=["GET"])
def get_contract_page(contract_id, page):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)

    png = preview_path(contract, page)
    if not os.path.exists(png):
        # 캐시 생성
        with pymupdf.open(full_path(contract)) as pdf:
            if page < 1 or page > pdf.page_count:
                return send({"error": "없는 페이지예요"}, 404)
            temp = png + "." + uuid.uuid4().hex + ".tmp"
            pdf[page - 1].get_pixmap(dpi=144).save(temp, output="png")
        os.replace(temp, png)
    return send_file(png, mimetype="image/png")


# 원본 파일
@app.route("/api/contracts/<int:contract_id>/file", methods=["GET"])
def get_contract_file(contract_id):
    contract = find_contract(contract_id)
    if contract is None:
        return send({"error": "삭제되었거나 없는 계약서예요"}, 404)
    return send_file(full_path(contract), mimetype="application/pdf", download_name=contract["file_name"])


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
