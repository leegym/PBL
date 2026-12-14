const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const util = require('util');
const { Client } = require('pg');
const https = require('https');
const app = express();
const http = require("http");
const zlib = require('zlib');
const path = require('path');
require('dotenv').config();


app.use(cors());

app.use(
  '/uploads/images',
  express.static(path.join(__dirname, '../life_server/uploads/images'))
);

const NODE_PREFIXES = ['/api/auth', '/api/posts', '/api/listings', '/api/reviews', '/api/comments', '/api/image-proxy'];
app.use((req, res, next) => {
    if (NODE_PREFIXES.some((prefix) => req.originalUrl.startsWith(prefix))) {
        return next();
    }
    const proxyReq = http.request(
        {
            hostname: '127.0.0.1',
            port: Number(process.env.LIFE_PORT) || 3000,
            path: req.originalUrl,
            method: req.method,
            headers: { ...req.headers, host: '127.0.0.1:' + (Number(process.env.LIFE_PORT) || 3000) }
        },
        (proxyRes) => {
            res.writeHead(proxyRes.statusCode, proxyRes.headers);
            proxyRes.pipe(res);
        }
    );
    proxyReq.on('error', (err) => {
        console.error('Python 서버 연결 에러:', err.message);
        if (!res.headersSent) {
            res.status(502).json({ error: '생활·계약서 서버가 실행 중인지 확인.' });
        }
    });
    req.pipe(proxyReq);
});
app.use(express.json());

// 비밀번호 해시 생성 및 검증
const randomBytesPromise = util.promisify(crypto.randomBytes);
const pbkdf2Promise = util.promisify(crypto.pbkdf2);

// Postgress 연결 설정
const client = new Client({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT) || 5432
});

const PROVINCE_MAP = [
    [/^경상남도/, '경남'], [/^경상북도/, '경북'],
    [/^전라남도/, '전남'], [/^(전라북도|전북특별자치도)/, '전북'],
    [/^충청남도/, '충남'], [/^충청북도/, '충북'],
    [/^(강원특별자치도|강원도)/, '강원'], [/^(제주특별자치도|제주도)/, '제주'],
    [/^경기도/, '경기'],
    [/^서울(특별시|시)/, '서울'], [/^부산(광역시|시)/, '부산'],
    [/^대구(광역시|시)/, '대구'], [/^인천(광역시|시)/, '인천'],
    [/^광주(광역시|시)/, '광주'], [/^대전(광역시|시)/, '대전'],
    [/^울산(광역시|시)/, '울산'], [/^세종(특별자치시|시)/, '세종'],
];

// 주소 비교용 정규화 (시·도 약칭 통일, '번지' 제거, 건물번호와 호수 사이 숫자 경계 공백만 유지)
const normalizeAddrForMatch = (addr) => {
    let s = String(addr || '').trim();
    if (!s) return '';
    s = s.replace(/[(),[\]]+/g, ' ').trim();
    for (const [pattern, shortName] of PROVINCE_MAP) {
        s = s.replace(pattern, shortName);
    }
    s = s.replace(/(\d)번지(?=\s|$|[가-힣])/g, '$1');
    s = s.replace(/\s+/g, ' ').replace(/(?<!\d) | (?!\d)/g, '');
    return s;
};

// 매물 건물 주소(도로명 또는 지번)와 계약서 소재지(층·호수 포함 가능)가 같은 건물인지 판별
const isSameBuildingAddress = (listingAddr, contractAddr) => {
    const target = normalizeAddrForMatch(listingAddr);
    const contract = normalizeAddrForMatch(contractAddr);
    if (!target || !contract) return false;

    // 계약서에 도 이름('경남' 등)이 생략되고 '진주시 ...'부터 적힌 경우도 허용
    const targetNoDo = target.replace(/^(경남|경북|전남|전북|충남|충북|강원|제주|경기)(?=[가-힣]+(시|군))/, '');
    const candidates = targetNoDo !== target ? [target, targetNoDo] : [target];

    for (const cand of candidates) {
        const idx = contract.indexOf(cand);
        if (idx !== -1) {
            const nextChar = contract[idx + cand.length] || '';
            // 뒤에 숫자나 '-'가 이어지면 다른 번지(예: 14 vs 140, 8 vs 8-3)이므로 제외
            if (!/[\d-]/.test(nextChar)) {
                return true;
            }
        }
    }
    return false;
};

const extractContractAddresses = (row) => {
    const list = [];
    if (row.property_address) list.push(String(row.property_address));

    let st = row.structured_text;
    if (typeof st === 'string') {
        try {
            st = JSON.parse(st);
        } catch (e) {
            st = null;
        }
    }
    if (st && typeof st === 'object') {
        if (st['소재지']) list.push(String(st['소재지']));
        if (st.raw_extraction && st.raw_extraction['소재지']) list.push(String(st.raw_extraction['소재지']));
        if (st.etc && st.etc.property_address) list.push(String(st.etc.property_address));
    }
    return list.map((s) => s.trim()).filter(Boolean);
};

const hasContractAddress = async(userId, targetAddress) => {
    if (!userId || !targetAddress) return false;

    const contractRes = await client.query(
        'SELECT property_address, structured_text FROM contracts WHERE user_id = $1',
        [userId]
    );

    const targetList = String(targetAddress).split(/[(),]/).map((addr) => addr.trim()).filter(Boolean);
    if (targetList.length === 0) return false;

    for (const row of contractRes.rows) {
        const contractAddrs = extractContractAddresses(row);
        for (const cAddr of contractAddrs) {
            if (targetList.some((tAddr) => isSameBuildingAddress(tAddr, cAddr))) {
                return true;
            }
        }
    }
    return false;
};

// 비밀번호 해시 반복 횟수
const ITERATION = 104906;

// 비밀번호 해시 생성 및 검증
const createSalt = async() => {
    const buf = await randomBytesPromise(64);
    return buf.toString("base64");
};

const createHashedPassword = async(password) => {
    const salt = await createSalt();
    const key = await pbkdf2Promise(password, salt, ITERATION, 64, "sha512");
    const hashedPassword = key.toString("base64");
    return `${salt}:${hashedPassword}`;
};

const verifyPassword = async(password, storedPasswordHash) => {
    if (!storedPasswordHash || !storedPasswordHash.includes(':')) return false;

    const parts = storedPasswordHash.split(':');
    const userSalt = parts[0];
    const userPassword = parts[1];

    const key = await pbkdf2Promise(password, userSalt, ITERATION, 64, 'sha512');
    const hashedPassword = key.toString('base64');

    if (hashedPassword === userPassword) return true;
    return false;
};

// 로그인 응답 등에 내려주는 회원 칸
const USER_FIELDS = `id, email, provider, nickname, campus, scrap_post_ids, scrap_listing_ids, liked_post_ids, liked_review_ids, liked_comment_ids, created_at`;

const publicUser = (row) => ({
    id: row.id,
    email: row.email,
    provider: row.provider,
    nickname: row.nickname,
    campus: row.campus,
    scrap_post_ids: row.scrap_post_ids || [],
    scrap_listing_ids: row.scrap_listing_ids || [],
    liked_post_ids: row.liked_post_ids || [],
    liked_review_ids: row.liked_review_ids || [],
    liked_comment_ids: row.liked_comment_ids || [],
});

client
    .connect()
    .then(async () => {
        console.log('PostgreSQL 데이터베이스 연결 성공');
        await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS scrap_listing_ids integer[] DEFAULT '{}'::integer[]");
    })
    .catch((err) => console.error('DB 연결 실패:', err));


// 회원가입 api
app.post('/api/auth/signup', async(req, res) => {
    try {
        const { email, password, nickname, campus } = req.body;

        if (!email || !password || !nickname || !campus) {
            return res.status(400).json({ error: '모든 항목을 입력해주세요.' });
        }

        if (campus !== 'gajwa' && campus !== 'chilam') {
            return res.status(400).json({ error: '가좌/칠암 캠퍼스를 선택해주세요.' });
        }

        // 이메일 형식: 아이디@도메인.최상위
        if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(String(email).trim())) {
            return res.status(400).json({ error: '이메일을 example@gmail.com 형식으로 입력해주세요.' });
        }

        const check = await client.query('SELECT email,nickname FROM users WHERE email = $1 OR nickname = $2', [email.trim(), nickname.trim()]);

        if (check.rows.length > 0) {
            const exists = check.rows[0];
            if (exists.email == email.trim()) {
                return res.status(400).json({ error: '이미 사용중인 이메일입니다.' });
            }
            return res.status(400).json({ error: '이미 사용중인 닉네임입니다' });
        };

        const passwordHash = await createHashedPassword(password);

        const result = await client.query(
            `INSERT INTO users (email, password_hash, provider, provider_user_id, nickname, campus) VALUES ($1, $2, 'local', NULL, $3, $4)
            RETURNING ${USER_FIELDS}`, [email.trim(), passwordHash, nickname.trim(), campus]
        );

        res.status(201).json({ user: publicUser(result.rows[0]) });
    } catch (err) {
        console.error('회원가입 에러:', err);
        res.status(500).json({ error: '회원가입 처리중 오류 발생' });
    }
});

app.post('/api/auth/login', async(req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요.' });
        }

        const result = await client.query(
            'SELECT * FROM users WHERE email = $1 AND provider = $2', [email.trim(), 'local']
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지않음' });
        }

        const userRow = result.rows[0];
        // 비동기 비밀번호 검증
        const is_valid = await verifyPassword(password, userRow.password_hash);

        if (!is_valid) {
            return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지않음' });
        }

        res.json({ user: publicUser(userRow) });
    } catch (err) {
        console.error('로그인 에러:', err);
        res.status(500).json({ error: '로그인 처리 중 서버 오류가 발생' });
    }
});

// 회원탈퇴: 비밀번호 확인 → 계약서·등기부 파일 삭제 → 회원 삭제
// DB 외래키 설정에 따라 게시글·댓글·리뷰는 user_id가 NULL로 남아 '탈퇴한 회원'으로 표시되고,
// 계약서·등기부·내 집 정보·루틴·일정·푸시토큰은 함께 삭제됨
const lifeDelete = (path, userId) =>
    new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port: Number(process.env.LIFE_PORT) || 3000,
            path,
            method: 'DELETE',
            headers: { 'X-User-Id': String(userId) },
            timeout: 30000
        }, (res) => {
            res.resume();
            res.on('end', () => (res.statusCode < 300 ? resolve() : reject(new Error('생활 서버 응답 ' + res.statusCode))));
        });
        req.on('timeout', () => req.destroy(new Error('생활 서버 응답 없음')));
        req.on('error', reject);
        req.end();
    });

app.post('/api/auth/withdraw', async(req, res) => {
    const { user_id, password } = req.body || {};
    const userId = Number(user_id);
    if (!userId) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        const found = await client.query('SELECT id, password_hash FROM users WHERE id = $1', [userId]);
        if (found.rows.length === 0) {
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }
        const hash = found.rows[0].password_hash;
        if (hash && !(await verifyPassword(String(password || ''), hash))) {
            return res.status(401).json({ error: '비밀번호가 올바르지 않습니다.' });
        }

        // 계약서·등기부 PDF는 생활 서버가 저장소에서까지 지움
        const regs = await client.query('SELECT id FROM registries WHERE user_id = $1', [userId]);
        const cons = await client.query('SELECT id FROM contracts WHERE user_id = $1', [userId]);
        try {
            for (const r of regs.rows) await lifeDelete(`/api/registries/${r.id}`, userId);
            for (const c of cons.rows) await lifeDelete(`/api/contracts/${c.id}`, userId);
        } catch (err) {
            console.error('탈퇴 중 파일 삭제 실패:', err.message);
            return res.status(503).json({ error: '계약서 파일을 지우지 못했어요. 잠시 후 다시 시도해 주세요.' });
        }

        await client.query('DELETE FROM users WHERE id = $1', [userId]);
        res.json({ success: true });
    } catch (err) {
        console.error('회원탈퇴 에러:', err);
        res.status(500).json({ error: '회원탈퇴 처리 중 오류가 발생했습니다.' });
    }
});

// 저장된 로그인 정보 새로고침
app.get('/api/auth/me', async(req, res) => {
    try {
        const userId = Number(req.query.user_id || req.headers['x-user-id']);
        if (!userId) {
            return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
        }
        const result = await client.query(`SELECT ${USER_FIELDS} FROM users WHERE id = $1`, [userId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }
        res.json({ user: publicUser(result.rows[0]) });
    } catch (err) {
        console.error('회원 정보 조회 에러:', err);
        res.status(500).json({ error: '회원 정보 조회 실패' });
    }
});


// 게시글 조회
app.get('/api/posts', async(req, res) => {
    try {

        const { category, sortBy } = req.query;
        // is_deleted가 false인 댓글의 갯수만
        let query = ''
        const param = [];

        if (category === 'gajwa' || category === 'chilam') {
            query += ' WHERE p.campus = $1';
            param.push(category);
        }

        // likes수가 같으면 created_at 내림차순으로
        if (sortBy === 'likes') {
            query += ' ORDER BY p.like_count DESC, p.created_at DESC';
        } else {
            query += ' ORDER BY p.created_at DESC';
        }

        const result = await client.query(
            `SELECT p.*,u.nickname, (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id AND c.is_deleted = false) AS comment_count
             FROM posts p LEFT JOIN users u ON p.user_id = u.id ${query}`, param
        );
        res.json(result.rows);
    } catch (err) {
        console.error('목록 조회 에러:', err);
        res.status(500).json({ error: '목록 조회 서버 에러' });
    }
});

// 2. 특정 게시글 상세 조회 API (해당 글의 댓글 목록까지 함께 조회)
app.get('/api/posts/:id', async(req, res) => {
    try {
        const postId = Number(req.params.id);
        const postResult = await client.query('SELECT p.*,u.nickname FROM posts p LEFT JOIN users u ON p.user_id = u.id WHERE p.id = $1', [postId]);
        if (postResult.rows.length === 0) {
            return res.status(404).json({ error: '게시글 없음' });
        }

        const commentsResult = await client.query('SELECT c.*,u.nickname FROM comments c LEFT JOIN users u ON c.user_id = u.id WHERE c.post_id = $1 ORDER BY c.created_at ASC,c.id ASC', [postId]);

        res.json({
            ...postResult.rows[0],
            comments: commentsResult.rows,
        });
    } catch (err) {
        console.error('상세 조회 DB 에러:', err);
        res.status(500).json({ error: '서버 에러' });
    }
});


// 글 쓸 수 있는 캠퍼스 게시판: 내 집 정보(지금 사는 집)의 캠퍼스, 없으면 가입할 때 고른 캠퍼스 (모르면 null → 막지 않음)
// 앱(frontend/src/constants/boardCampus.js)도 같은 기준
const boardCampusOf = async(userId) => {
    const isCampus = (value) => value === 'gajwa' || value === 'chilam';
    const home = await client.query('SELECT campus FROM residences WHERE user_id = $1 AND is_current ORDER BY id DESC LIMIT 1', [userId]);
    if (home.rows[0] && isCampus(home.rows[0].campus)) return home.rows[0].campus;
    const user = await client.query('SELECT campus FROM users WHERE id = $1', [userId]);
    if (user.rows[0] && isCampus(user.rows[0].campus)) return user.rows[0].campus;
    return null;
};

app.post('/api/posts', async(req, res) => {
    try {
        const { user_id, campus = 'gajwa', post_type = 'free', title, content, image_path = null, is_anonymous = true, } = req.body;
        if (!user_id) {
            return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
        }
        const validCampus = campus === 'chilam' ? 'chilam' : 'gajwa';
        const myCampus = await boardCampusOf(Number(user_id));
        if (myCampus && myCampus !== validCampus) {
            const name = myCampus === 'chilam' ? '칠암' : '가좌';
            return res.status(403).json({ error: `내 집 정보가 ${name}캠퍼스라 ${name}동 게시판에만 글을 쓸 수 있어요` });
        }
        const validPostType = post_type === 'question' ? 'question' : 'free';
        const dbImage = Array.isArray(image_path) ? JSON.stringify(image_path.slice(0, 5)) : image_path;
        const result = await client.query(`INSERT INTO posts (user_id, campus, post_type, title, content, image_path, is_anonymous) VALUES ($1, $2, $3, $4, $5, $6,$7) RETURNING *`, [Number(user_id), validCampus, validPostType, title, content, dbImage, is_anonymous]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('글 작성 DB 에러:', err);
        res.status(500).json({ error: '글 작성 실패' });
    }
});

// 좋아요
// 6. 게시글 공감 토글 (users.liked_post_ids와 posts.like_count 트랜잭션 처리)
app.post('/api/posts/:id/like', async(req, res) => {
    const postId = Number(req.params.id);
    const { user_id } = req.body || {};

    if (!user_id) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        await client.query('BEGIN');

        const userRes = await client.query(
            'SELECT liked_post_ids FROM users WHERE id = $1 FOR UPDATE', [Number(user_id)]
        );
        if (userRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }

        const likedIds = (userRes.rows[0].liked_post_ids || []).map(Number);
        let nextUserRes;
        let postRes;
        let liked;

        if (likedIds.includes(postId)) {
            nextUserRes = await client.query(
                'UPDATE users SET liked_post_ids = array_remove(liked_post_ids, $1) WHERE id = $2 RETURNING liked_post_ids', [postId, Number(user_id)]
            );
            postRes = await client.query(
                'UPDATE posts SET like_count = GREATEST(like_count - 1, 0) WHERE id = $1 RETURNING like_count', [postId]
            );
            liked = false;
        } else {
            nextUserRes = await client.query(
                "UPDATE users SET liked_post_ids = array_append(COALESCE(liked_post_ids, '{}'), $1) WHERE id = $2 RETURNING liked_post_ids", [postId, Number(user_id)]
            );
            postRes = await client.query(
                'UPDATE posts SET like_count = like_count + 1 WHERE id = $1 RETURNING like_count', [postId]
            );
            liked = true;
        }

        await client.query('COMMIT');
        res.json({
            liked,
            like_count: postRes.rows[0] ? postRes.rows[0].like_count : 0,
            liked_post_ids: nextUserRes.rows[0].liked_post_ids || [],
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('게시글 공감 에러:', err);
        res.status(500).json({ error: '공감 처리 실패' });
    }
});

app.post('/api/posts/:id/scrap', async(req, res) => {
    const postId = Number(req.params.id);
    const { user_id } = req.body || {};

    if (!user_id) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        const userRes = await client.query(
            'SELECT scrap_post_ids FROM users WHERE id = $1', [Number(user_id)]
        );

        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }

        const scrapIds = (userRes.rows[0].scrap_post_ids || []).map(Number);
        let updateRes;
        let scrapped;

        if (scrapIds.includes(postId)) {
            updateRes = await client.query(
                'UPDATE users SET scrap_post_ids = array_remove(scrap_post_ids, $1) WHERE id = $2 RETURNING scrap_post_ids', [postId, Number(user_id)]
            );
            scrapped = false;
        } else {
            updateRes = await client.query(
                "UPDATE users SET scrap_post_ids = array_append(COALESCE(scrap_post_ids, '{}'), $1) WHERE id = $2 RETURNING scrap_post_ids", [postId, Number(user_id)]
            );
            scrapped = true;
        }

        res.json({
            scrapped,
            scrap_post_ids: updateRes.rows[0].scrap_post_ids || [],
        });
    } catch (err) {
        console.error('게시글 스크랩 에러:', err);
        res.status(500).json({ error: '스크랩 처리 실패' });
    }
});

// 5. 댓글 및 대댓글 작성 
app.post('/api/posts/:id/comments', async(req, res) => {
    try {
        const postId = Number(req.params.id);
        const { content, is_anonymous = true, parent_id = null, user_id } = req.body;

        const result = await client.query(
            `INSERT INTO comments (post_id, parent_id, user_id, content, is_anonymous)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`, [postId, parent_id ? Number(parent_id) : null, Number(user_id), content.trim(), Boolean(is_anonymous)]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('댓글 작성 DB 에러:', err);
        res.status(500).json({ error: '댓글 작성 실패' });
    }
});

// 댓글 삭제 (본인 댓글만, 대댓글 흐름이 깨지지 않도록 '삭제된 댓글입니다'로 남김)
app.delete('/api/comments/:id', async(req, res) => {
    const commentId = Number(req.params.id);
    const userId = Number((req.body && req.body.user_id) || req.query.user_id || req.headers['x-user-id']);

    if (!userId) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        const found = await client.query('SELECT user_id, is_deleted FROM comments WHERE id = $1', [commentId]);
        if (found.rows.length === 0 || found.rows[0].is_deleted) {
            return res.status(404).json({ error: '삭제되었거나 없는 댓글입니다.' });
        }
        if (Number(found.rows[0].user_id) !== userId) {
            return res.status(403).json({ error: '본인이 쓴 댓글만 삭제할 수 있습니다.' });
        }

        await client.query(
            "UPDATE comments SET is_deleted = true, content = '' WHERE id = $1 AND user_id = $2", [commentId, userId]
        );
        res.json({ success: true });
    } catch (err) {
        console.error('댓글 삭제 에러:', err);
        res.status(500).json({ error: '댓글 삭제 실패' });
    }
});

// delete 부분

app.delete('/api/posts/:id', async(req, res) => {
    const postId = Number(req.params.id);
    const userId = Number((req.body && req.body.user_id) || req.query.user_id || req.headers['x-user-id']);

    if (!userId) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        const owner = await client.query('SELECT user_id FROM posts WHERE id = $1', [postId]);
        if (owner.rows.length === 0) {
            return res.status(404).json({ error: '게시글 없음' });
        }
        if (Number(owner.rows[0].user_id) !== userId) {
            return res.status(403).json({ error: '본인이 쓴 글만 삭제할 수 있습니다.' });
        }
    } catch (err) {
        console.error('게시글 삭제 권한 확인 에러:', err);
        return res.status(500).json({ error: '게시글 삭제 실패' });
    }

    try {
        await client.query('BEGIN');

        const commentIdsRes = await client.query(
            'SELECT id FROM comments WHERE post_id = $1', [postId]
        );
        const commentIds = commentIdsRes.rows.map((r) => Number(r.id));

        await client.query('DELETE FROM posts WHERE id = $1 AND user_id = $2', [postId, userId]);

        await client.query(
            `UPDATE users
             SET scrap_post_ids = array_remove(scrap_post_ids, $1),
                 liked_post_ids = array_remove(liked_post_ids, $1)
             WHERE $1 = ANY(scrap_post_ids) OR $1 = ANY(liked_post_ids)`, [postId]
        );

        for (const cid of commentIds) {
            await client.query(
                'UPDATE users SET liked_comment_ids = array_remove(liked_comment_ids, $1) WHERE $1 = ANY(liked_comment_ids)', [cid]
            );
        }

        await client.query('COMMIT');
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('게시글 삭제 에러:', err);
        res.status(500).json({ error: '게시글 삭제 실패' });
    }
});


// 매물 목록 조회 (캠퍼스 필터 + 주소/건물명 검색 + 최신순/비용순 정렬)
// 매물 목록 조회 (Gzip 압축 + ETag 캐시 + 선택적 페이지네이션 지원)
app.get('/api/listings', async (req, res) => {
    const { campus, priceSort, search, page, limit } = req.query;

    try {
        let query = 'SELECT * FROM listings';
        const conditions = [];
        const params = [];

        // 1. 캠퍼스 필터
        if (campus === 'gajwa' || campus === 'chilam') {
            params.push(campus);
            conditions.push(`campus = $${params.length}`);
        }

        // 2. 도로명주소 / 지번주소 / 건물명 검색 (띄어쓰기 무관 부분일치)
        if (search && search.trim() !== '') {
            const keywords = search.trim().split(/\s+/);
            keywords.forEach((word) => {
                params.push(`%${word}%`);
                conditions.push(
                    `(REPLACE(COALESCE(address, ''), ' ', '') ILIKE $${params.length} OR REPLACE(COALESCE(building_name, ''), ' ', '') ILIKE $${params.length})`
                );
            });
        }

        if (conditions.length > 0) {
            query += ' WHERE ' + conditions.join(' AND ');
        }

        // 3. 정렬 조건 (최신순 DESC 보정 및 NULL 값 후순위 처리)
        if (priceSort === 'desc') {
            query += ' ORDER BY monthly_rent DESC NULLS LAST, deposit DESC NULLS LAST, created_at DESC';
        } else if (priceSort === 'asc') {
            query += ' ORDER BY monthly_rent ASC NULLS LAST, deposit ASC NULLS LAST, created_at DESC';
        } else {
            query += ' ORDER BY created_at DESC NULLS LAST, id DESC';
        }

        // 4. 선택적 페이지네이션 (프론트에서 limit 미전달 시 기존처럼 전체 반환)
        const limitNum = parseInt(limit, 10);
        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        if (!Number.isNaN(limitNum) && limitNum > 0) {
            params.push(limitNum);
            query += ` LIMIT $${params.length}`;
            params.push((pageNum - 1) * limitNum);
            query += ` OFFSET $${params.length}`;
        }

        const result = await client.query(query, params);
        const jsonStr = JSON.stringify(result.rows);

        // 5. ETag 검사: 이전 응답과 동일하면 본문 전송 없이 304 반환 (ngrok 용량 절약)
        const etag = `"${crypto.createHash('md5').update(jsonStr).digest('hex')}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'private, max-age=30');

        if (req.headers['if-none-match'] === etag) {
            return res.status(304).end();
        }

        // 6. Gzip 압축 전송: JSON 크기를 약 1/8 수준으로 줄여 전송
        const acceptEncoding = req.headers['accept-encoding'] || '';
        if (acceptEncoding.includes('gzip')) {
            const compressed = zlib.gzipSync(jsonStr);
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            return res.send(compressed);
        }

        res.type('application/json; charset=utf-8').send(jsonStr);
    } catch (err) {
        console.error('매물 목록 조회 에러:', err);
        res.status(500).json({ error: '매물 목록 조회 서버 에러' });
    }
});

// 매물 스크랩 토글 (users.scrap_listing_ids에 저장 → 앱 재실행·다른 기기에서도 유지)
app.post('/api/listings/:id/scrap', async(req, res) => {
    const listingId = Number(req.params.id);
    const { user_id } = req.body || {};

    if (!user_id) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        const listingRes = await client.query('SELECT id FROM listings WHERE id = $1', [listingId]);
        if (listingRes.rows.length === 0) {
            return res.status(404).json({ error: '매물 없음' });
        }

        const userRes = await client.query('SELECT scrap_listing_ids FROM users WHERE id = $1', [Number(user_id)]);
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }

        const scrapIds = (userRes.rows[0].scrap_listing_ids || []).map(Number);
        let updateRes;
        let scrapped;

        if (scrapIds.includes(listingId)) {
            updateRes = await client.query(
                'UPDATE users SET scrap_listing_ids = array_remove(scrap_listing_ids, $1) WHERE id = $2 RETURNING scrap_listing_ids', [listingId, Number(user_id)]
            );
            scrapped = false;
        } else {
            updateRes = await client.query(
                "UPDATE users SET scrap_listing_ids = array_append(COALESCE(scrap_listing_ids, '{}'), $1) WHERE id = $2 RETURNING scrap_listing_ids", [listingId, Number(user_id)]
            );
            scrapped = true;
        }

        res.json({
            scrapped,
            scrap_listing_ids: updateRes.rows[0].scrap_listing_ids || [],
        });
    } catch (err) {
        console.error('매물 스크랩 에러:', err);
        res.status(500).json({ error: '스크랩 처리 실패' });
    }
});

// 매물 상세 조회
app.get('/api/listings/:id', async(req, res) => {
    try {
        const { id } = req.params;
        const result = await client.query(
            `SELECT l.*,
                    COALESCE((SELECT ROUND(AVG(r.rating)::numeric, 1) FROM reviews r WHERE r.building_key = l.building_key), 0) AS avg_rating,
                    COALESCE((SELECT COUNT(*)::int FROM reviews r WHERE r.building_key = l.building_key), 0) AS review_count
             FROM listings l
             WHERE l.id = $1`, [id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: '매물 없음' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('매물 상세 조회 에러:', err);
        res.status(500).json({ error: '서버 에러' });
    }
});

// 특정 building_key의 리뷰 목록(닉네임 포함) + 평균 점수 조회
app.get('/api/reviews', async(req, res) => {
    const { building_key } = req.query;

    try {
        const listRes = await client.query(
            `SELECT r.*, u.nickname
             FROM reviews r
             LEFT JOIN users u ON r.user_id = u.id
             WHERE r.building_key = $1
             ORDER BY r.created_at DESC, r.id DESC`, [building_key]
        );
        const statRes = await client.query(
            `SELECT COALESCE(ROUND(AVG(rating)::numeric, 1), 0) AS avg_rating,
                    COUNT(*)::int AS review_count
             FROM reviews
             WHERE building_key = $1`, [building_key]
        );

        res.json({
            avg_rating: Number(statRes.rows[0].avg_rating) || 0,
            review_count: statRes.rows[0].review_count || 0,
            reviews: listRes.rows,
        });
    } catch (err) {
        console.error('리뷰 목록 조회 에러:', err);
        res.status(500).json({ error: '리뷰 목록 조회 서버 에러' });
    }
});

// 리뷰 좋아요 토글 (users.liked_review_ids와 reviews.like_count 트랜잭션 처리)
app.post('/api/reviews/:id/like', async(req, res) => {
    const reviewId = Number(req.params.id);
    const { user_id } = req.body || {};

    if (!user_id) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        await client.query('BEGIN');

        const reviewRes = await client.query('SELECT id FROM reviews WHERE id = $1 FOR UPDATE', [reviewId]);
        if (reviewRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: '리뷰를 찾을 수 없습니다.' });
        }

        const userRes = await client.query(
            'SELECT liked_review_ids FROM users WHERE id = $1 FOR UPDATE', [Number(user_id)]
        );
        if (userRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }

        const likedIds = (userRes.rows[0].liked_review_ids || []).map(Number);
        let nextUserRes;
        let likeRes;
        let liked;

        if (likedIds.includes(reviewId)) {
            nextUserRes = await client.query(
                'UPDATE users SET liked_review_ids = array_remove(liked_review_ids, $1) WHERE id = $2 RETURNING liked_review_ids', [reviewId, Number(user_id)]
            );
            likeRes = await client.query(
                'UPDATE reviews SET like_count = GREATEST(COALESCE(like_count, 0) - 1, 0) WHERE id = $1 RETURNING like_count', [reviewId]
            );
            liked = false;
        } else {
            nextUserRes = await client.query(
                "UPDATE users SET liked_review_ids = array_append(COALESCE(liked_review_ids, '{}'), $1) WHERE id = $2 RETURNING liked_review_ids", [reviewId, Number(user_id)]
            );
            likeRes = await client.query(
                'UPDATE reviews SET like_count = COALESCE(like_count, 0) + 1 WHERE id = $1 RETURNING like_count', [reviewId]
            );
            liked = true;
        }

        await client.query('COMMIT');
        res.json({
            liked,
            like_count: likeRes.rows[0] ? likeRes.rows[0].like_count : 0,
            liked_review_ids: nextUserRes.rows[0].liked_review_ids || [],
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('리뷰 좋아요 에러:', err);
        res.status(500).json({ error: '리뷰 좋아요 실패' });
    }
});

app.post('/api/comments/:id/like', async(req, res) => {
    const commentId = Number(req.params.id);
    const { user_id } = req.body || {};

    if (!user_id) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        await client.query('BEGIN');

        const userRes = await client.query(
            'SELECT liked_comment_ids FROM users WHERE id = $1 FOR UPDATE', [Number(user_id)]
        );
        if (userRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
        }

        const likedIds = (userRes.rows[0].liked_comment_ids || []).map(Number);
        let nextUserRes;
        let commentRes;
        let liked;

        if (likedIds.includes(commentId)) {
            nextUserRes = await client.query(
                'UPDATE users SET liked_comment_ids = array_remove(liked_comment_ids, $1) WHERE id = $2 RETURNING liked_comment_ids', [commentId, Number(user_id)]
            );
            commentRes = await client.query(
                'UPDATE comments SET like_count = GREATEST(like_count - 1, 0) WHERE id = $1 RETURNING like_count', [commentId]
            );
            liked = false;
        } else {
            nextUserRes = await client.query(
                "UPDATE users SET liked_comment_ids = array_append(COALESCE(liked_comment_ids, '{}'), $1) WHERE id = $2 RETURNING liked_comment_ids", [commentId, Number(user_id)]
            );
            commentRes = await client.query(
                'UPDATE comments SET like_count = like_count + 1 WHERE id = $1 RETURNING like_count', [commentId]
            );
            liked = true;
        }

        await client.query('COMMIT');
        res.json({
            liked,
            like_count: commentRes.rows[0] ? commentRes.rows[0].like_count : 0,
            liked_comment_ids: nextUserRes.rows[0].liked_comment_ids || [],
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('댓글 좋아요 에러:', err);
        res.status(500).json({ error: '댓글 좋아요 실패' });
    }
});

// 네이버 부동산 썸네일 차단 우회 프록시
app.get('/api/image-proxy', (req, res) => {
    const imageUrl = req.query.url;
    if (!imageUrl) return res.status(400).end();

    https
        .get(
            imageUrl, {
                headers: {
                    Referer: 'https://m.land.naver.com/',
                    'User-Agent': 'Mozilla/5.0',
                },
            },
            (imgRes) => {
                if (imgRes.statusCode !== 200) {
                    return res.status(imgRes.statusCode || 500).end();
                }
                res.setHeader('Content-Type', imgRes.headers['content-type'] || 'image/jpeg');
                res.setHeader('Cache-Control', 'public, max-age=86400');
                imgRes.pipe(res);
            }
        )
        .on('error', (err) => {
            console.error('이미지 프록시 에러:', err);
            res.status(500).end();
        });
});

app.get('/api/reviews/check-permission', async(req, res) => {
    const { user_id, target_address } = req.query;

    if (!user_id) {
        return res.json({ canWrite: false, message: '로그인이 필요합니다' });
    }

    try {
        const isMatch = await hasContractAddress(Number(user_id), target_address);

        if (!isMatch) {
            return res.json({ canWrite: false, message: '해당 주소로 된 계약서가 필요합니다' });
        }

        res.json({ canWrite: true });
    } catch (err) {
        console.error("계약서 확인 애러 : ", err);
        res.status(500).json({ canWrite: false, message: "계약서 확인 중 서버 오류 발생" });
    }
})

app.post('/api/reviews', async(req, res) => {
    try {
        const { building_key, building_name, building_address, target_address, user_id, rating, content, image_path = null } = req.body;

        if (!user_id) {
            return res.status(401).json({ error: '로그인이 필요한 기능' });
        }
        const numRating = Number(rating);
        if (!building_key || !building_address || !content || numRating < 1 || numRating > 5) {
            return res.status(400).json({ error: '평점(1~5)과 리뷰 내용을 확인' });
        }
        const isMatch = await hasContractAddress(Number(user_id), target_address || building_address);

        if (!isMatch) {
            return res.status(403).json({ canWrite: false, error: '해당 주소로 된 계약서가 필요합니다', message: '해당 주소로 된 계약서가 필요합니다' });
        }

        const DB_image = Array.isArray(image_path) ? JSON.stringify(image_path.slice(0, 5)) : image_path;

        const result = await client.query('INSERT INTO reviews (building_key, building_name, building_address, user_id, rating, content, image_path) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [building_key, building_name || '일반원룸', building_address, Number(user_id), numRating, content.trim(), DB_image]);

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('리뷰 작성 에러:', err);
        res.status(500).json({ error: '리뷰 작성 실패' });
    }
})

// 건물 리뷰 삭제 (본인이 작성한 리뷰만 삭제 가능)
app.delete('/api/reviews/:id', async(req, res) => {
    const reviewId = Number(req.params.id);
    const userId = Number((req.body && req.body.user_id) || req.query.user_id || req.headers['x-user-id']);

    if (!userId) {
        return res.status(401).json({ error: '로그인이 필요한 기능입니다.' });
    }

    try {
        const found = await client.query('SELECT user_id FROM reviews WHERE id = $1', [reviewId]);
        if (found.rows.length === 0) {
            return res.status(404).json({ error: '삭제되었거나 없는 리뷰입니다.' });
        }
        if (Number(found.rows[0].user_id) !== userId) {
            return res.status(403).json({ error: '본인이 쓴 리뷰만 삭제할 수 있습니다.' });
        }
    } catch (err) {
        console.error('리뷰 삭제 권한 확인 에러:', err);
        return res.status(500).json({ error: '리뷰 삭제 실패' });
    }

    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM reviews WHERE id = $1 AND user_id = $2', [reviewId, userId]);
        await client.query(
            'UPDATE users SET liked_review_ids = array_remove(liked_review_ids, $1) WHERE $1 = ANY(liked_review_ids)',
            [reviewId]
        );
        await client.query('COMMIT');
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('리뷰 삭제 에러:', err);
        res.status(500).json({ error: '리뷰 삭제 실패' });
    }
});

app.listen(Number(process.env.BOARD_PORT) || 8080, () => {
    console.log("백엔드 서버가 실행중");
});