# 전공종합설계 PBL 1 - 대학생 자취 지원 서비스 (E조)

경상국립대학교 가좌·칠암 캠퍼스 주변 자취생을 위한 임대차 계약서·등기부 분석, 전월세 시세 비교, 매물·후기 조회 및 자취 생활 관리 모바일 애플리케이션 프로젝트입니다.

## 1. 프로젝트 폴더 구성

- `frontend/` : Expo (React Native) 모바일 앱 클라이언트
- `board_server/` : 회원 인증, 캠퍼스 커뮤니티 게시판, 매물 목록 및 실거주 후기 서버 (Node.js / Express, 기본 포트 `8080`)
- `life_server/` : 계약서·등기부 업로드 및 분석 연동, 시세 분석, 루틴·분리수거·생활 알림·FAQ 서버 (Python / Flask, 기본 포트 `3000`)
- `ocr/` : Upstage Document Parse · Solar Pro 4 기반 계약서·등기부 구조화 추출 및 교차 점검 모듈
- `contract_analysis_final/src/` : 규칙표(146개 규칙) 및 법령·사례 RAG(`pgvector` + Gemini) 기반 특약 위험 분석 파이프라인
- `preAnalyze_최종.py` : 국토교통부 실거래가 통계(`rent_prices`) 기반 실질 월주거비 시세 비교 모듈
- `Crawling.py`, `law_api.py`, `DB_save.py` : 매물·법령 데이터 수집 및 DB 적재 스크립트
- `DB.sql`, `LAWDB.sql` : PostgreSQL(`pgvector`) 테이블 스키마 정의

## 2. 환경변수 설정 (`.env`)

프로젝트 루트 경로에 `.env.example`을 복사하여 `.env` 파일을 생성한 뒤 아래 항목을 입력합니다.

```env
DB_HOST=...
DB_PORT=5432
DB_NAME=postgres
DB_USER=...
DB_PASSWORD=...
DATABASE_URL=postgresql://...

SUPABASE_URL=https://...
SUPABASE_SECRET_KEY=...

GOOGLE_API_KEY=...
UPSTAGE_API_KEY=...
```

## 3. 필수 라이브러리 설치

### Python 패키지 (Python 3.11 이상)
```bash
pip install -r requirements.txt
```

### Node.js 게시판 서버 (Node.js 18 이상)
```bash
cd board_server
npm install
```

### 모바일 앱 프론트엔드
```bash
cd frontend
npm install
```

## 4. 실행 방법

1. **백엔드 서버 실행**
   - `board_server` 실행: `cd board_server` 후 `node server.js`
   - `life_server` 실행: `cd life_server` 후 `python server.py`
   - (Windows 환경에서는 루트의 `start_all.bat`으로 동시 실행 가능)

2. **모바일 앱 실행**
   - `frontend/.env` 또는 실행 환경의 `EXPO_PUBLIC_API_URL`에 서버 주소를 지정한 뒤 아래 명령으로 실행합니다.
   ```bash
   cd frontend
   npx expo start
   ```
