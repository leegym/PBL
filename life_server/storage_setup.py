# 계약서 PDF 저장소 준비 (PC마다 한 번만 실행: cd life_server → python storage_setup.py)
# 1) Supabase Storage에 contracts 버킷이 없으면 만듦
# 2) 이 PC에 있는 계약서·등기부 PDF 중 DB에 등록된 것을 저장소에 올림
#    → 팀원마다 자기 PC에서 한 번씩 실행하면 예전 파일도 모두 공유됨 (여러 번 실행해도 괜찮음)
import json
import os

from psycopg2.extras import RealDictCursor

import server  # .env 읽기, DB 연결, 저장소 함수 재사용

if not server.USE_STORAGE:
    print("life_server/.env에 SUPABASE_URL, SUPABASE_SECRET_KEY를 먼저 넣어주세요")
    raise SystemExit(1)

# 1) 버킷 확인·생성
status, body = server.storage("GET", "bucket/" + server.BUCKET)
if status == 200:
    print("버킷 있음:", server.BUCKET)
else:
    data = json.dumps({
        "id": server.BUCKET,
        "name": server.BUCKET,
        "public": False,  # 비공개 (서버만 읽음)
        "file_size_limit": 20 * 1024 * 1024,
        "allowed_mime_types": ["application/pdf", "image/jpeg", "image/png", "image/webp"],
    }).encode()
    status, body = server.storage("POST", "bucket", data, "application/json")
    if status >= 300:
        print("버킷 만들기 실패:", status, body.decode("utf-8", "replace"))
        raise SystemExit(1)
    print("버킷 만듦:", server.BUCKET)

# 2) 예전 계약서·등기부 올리기
with server.conn.cursor(cursor_factory=RealDictCursor) as c:
    c.execute("SELECT '계약서' AS kind, id, file_name, file_path FROM contracts"
              " UNION ALL SELECT '등기부' AS kind, id, file_name, file_path FROM registries ORDER BY kind, id")
    rows = c.fetchall()

for row in rows:
    path = server.local_path(row)
    label = row["kind"] + " [" + str(row["id"]) + "] " + row["file_name"]
    if not os.path.exists(path):
        print(label, "→ 이 PC에 파일 없음 (올린 사람 PC에서 실행해야 해요)")
        continue
    try:
        server.upload_to_storage(path)
        print(label, "→ 올림")
    except Exception as e:
        if "Duplicate" in str(e) or "already exists" in str(e):
            print(label, "→ 이미 저장소에 있음")
        else:
            print(label, "→ 실패:", e)
