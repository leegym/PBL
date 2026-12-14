import Constants from 'expo-constants';

function getBoardServerOrigin() {
  const debuggerHost = Constants.expoConfig?.hostUri;
  if (__DEV__ && debuggerHost) {
    const pcIp = debuggerHost.split(':')[0];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(pcIp)) {
      return `http://${pcIp}:8080`;
    }
  }

  const envUrl = (
    process.env.EXPO_PUBLIC_API_URL ||
    'https://repose-scarecrow-matrix.ngrok-free.dev'
  ).trim().replace(/\/+$/, '');

  return envUrl.replace(/\/api$/, '');
}

const SERVER_ORIGIN = getBoardServerOrigin();
const BASE_URL = `${SERVER_ORIGIN}/api`;

// ngrok HTML 경고 페이지 차단 및 안전한 JSON 파싱 공통 함수
async function requestJson(path, options = {}) {
    const res = await fetch(`${BASE_URL}${path}`, {
        ...options,
        headers: {
            Accept: 'application/json',
            'ngrok-skip-browser-warning': 'true',
            ...(options.headers || {}),
        },
    });

    const text = await res.text();
    const trimmed = text.trim();

    if (trimmed.startsWith('<')) {
        throw new Error(`서버가 JSON 대신 HTML을 반환했습니다 (status: ${res.status}, path: ${path})`);
    }

    let data = null;
    if (trimmed) {
        try {
            data = JSON.parse(trimmed);
        } catch (err) {
            throw new Error(`응답 파싱 실패 (${res.status}): ${trimmed.slice(0, 80)}`);
        }
    }

    return { ok: res.ok, status: res.status, data };
}

export const BOARDS = [
    { id: 'all', name: '통합 게시판', region: '전체' },
    { id: 'gajwa', name: '가좌동 게시판', region: '가좌동' },
    { id: 'chilam', name: '칠암동 게시판', region: '칠암동' },
];

export const MENU = [
    { id: 'scrap', name: '스크랩', icon: 'bookmark' },
    { id: 'myPosts', name: '내가 쓴 글', icon: 'edit-3' },
];

// 현재 로그인한 회원 상태 동기화 (AuthContext와 자동 연동)
// 매물 스크랩은 DB users.scrap_listing_ids에 저장 (게시글 스크랩 scrap_post_ids와 별도)
let currentAuthUser = null;

// 매물 전체 목록 메모리 캐시 (ngrok 중복 요청 및 렉 방지)
let listingsCache = {
    items: null,
    fetchedAt: 0,
    pendingPromise: null,
};
const LISTINGS_CACHE_TTL = 60 * 1000; // 1분간 캐시 유지

export const setApiAuthUser = (userData) => {
    currentAuthUser = userData && userData.id ? userData : null;
};

const getActiveUserId = (explicitUserId) => {
    if (explicitUserId) return Number(explicitUserId);
    return currentAuthUser && currentAuthUser.id ? Number(currentAuthUser.id) : null;
};

const isPostScrappedByUser = (postId) => {
    if (!currentAuthUser || !Array.isArray(currentAuthUser.scrap_post_ids)) return false;
    return currentAuthUser.scrap_post_ids.map(Number).includes(Number(postId));
};

const isPostLikedByUser = (postId) => {
    if (!currentAuthUser || !Array.isArray(currentAuthUser.liked_post_ids)) return false;
    return currentAuthUser.liked_post_ids.map(Number).includes(Number(postId));
};

const isListingScrappedByUser = (listingId) => {
    if (!currentAuthUser || !Array.isArray(currentAuthUser.scrap_listing_ids)) return false;
    return currentAuthUser.scrap_listing_ids.map(Number).includes(Number(listingId));
};

// 글쓴이 표시: 탈퇴해서 user_id가 비면 익명 글이어도 '탈퇴한 회원'
const authorOf = (row) => {
    if (!row.user_id) return '탈퇴한 회원';
    if (row.is_anonymous) return '익명';
    return row.nickname ? String(row.nickname).trim() : '탈퇴한 회원';
};

// 시간 변환 함수
const formatTime = (dateString) => {
    if (!dateString) return '방금';
    const diff = Math.floor((Date.now() - new Date(dateString).getTime()) / 60000);
    if (diff < 1) return '방금';
    if (diff < 60) return `${diff}분 전`;
    if (diff < 1440) return `${Math.floor(diff / 60)}시간 전`;
    return new Date(dateString).toLocaleDateString();
};

// 폰 안에서만 열리는 주소 (다른 사람은 볼 수 없음 → 표시하지 않음)
const LOCAL_URI = /^(file|content|ph|assets-library|blob):/i;

const parseimageURL = (image_path) => {
    if (!image_path) return [];

    let list = [];
    if (Array.isArray(image_path)) {
        list = image_path;
    } else if (typeof image_path === 'string') {
        const trimmed = image_path.trim();
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                list = Array.isArray(parsed) ? parsed : [];
            } catch (e) {
                list = trimmed.replace(/^\[|\]$/g, '').split(',');
            }
        } else {
            list = trimmed.split(',');
        }
    }

    return list
        .map((url) => String(url).trim().replace(/^['"]+|['"]+$/g, ''))
        .filter(Boolean)
        .filter((url) => !LOCAL_URI.test(url))
        .map((url) => {
            if (url.includes('pstatic.net')) {
                return `${BASE_URL}/image-proxy?url=${encodeURIComponent(url)}`;
            }
            if (url.startsWith('/')) {
                return `${SERVER_ORIGIN}${url}`; // 서버에 저장된 사진 (/uploads/images/...)
            }
            return url;
        });
};

// 폰에서 파일 업로드: Expo의 fetch는 FormData의 { uri, name, type } 파일을 못 보내서
// ("Unsupported FormDataPart implementation") React Native 기본 XMLHttpRequest로 보냄 (upload.js와 같은 방식)
const xhrUpload = (path, form, timeout = 60000) =>
    new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${BASE_URL}${path}`);
        xhr.setRequestHeader('Accept', 'application/json');
        xhr.setRequestHeader('ngrok-skip-browser-warning', 'true');
        xhr.timeout = timeout;
        xhr.onload = () => {
            const text = (xhr.responseText || '').trim();
            if (text.startsWith('<')) {
                reject(new Error(`서버가 JSON 대신 HTML을 반환했습니다 (status: ${xhr.status}, path: ${path})`));
                return;
            }
            try {
                resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data: text ? JSON.parse(text) : null });
            } catch (err) {
                reject(new Error(`응답 파싱 실패 (${xhr.status}): ${text.slice(0, 80)}`));
            }
        };
        xhr.onerror = () => reject(new Error(`서버에 요청을 못 보냈어요: ${SERVER_ORIGIN}`));
        xhr.ontimeout = () => reject(new Error('사진 업로드가 너무 오래 걸려요. 다시 시도해 주세요.'));
        xhr.send(form);
    });

// 사진 한 장 업로드 → 누구나 볼 수 있는 주소
const uploadImage = async (img) => {
    const uri = typeof img === 'string' ? img : img && img.uri;
    if (!uri) return null;
    // 이미 서버에 있는 사진이면 그대로
    if (/^https?:\/\//i.test(uri) || uri.startsWith('/uploads/')) return uri;

    const type = (img && img.mimeType) || 'image/jpeg';
    const name = (img && img.fileName) || `photo.${type.split('/')[1] || 'jpg'}`;
    const form = new FormData();
    form.append('file', { uri, name, type });

    const { ok, data } = await xhrUpload('/images', form);
    if (!ok || !data || !data.url) {
        throw new Error((data && data.error) || '사진 업로드에 실패했습니다.');
    }
    return data.url;
};

// 고른 사진들(최대 5장) 업로드 → 저장할 JSON 문자열 (없으면 null)
const uploadImages = async (images) => {
    if (!Array.isArray(images) || images.length === 0) return null;
    const urls = (await Promise.all(images.slice(0, 5).map(uploadImage))).filter(Boolean);
    return urls.length > 0 ? JSON.stringify(urls) : null;
};

// 1. 게시글 / 매물 / 스크랩 / 내가 쓴 글 목록 조회
export const fetchPosts = async (
    category = 'all',
    sortBy = 'latest',
    listingCampus = 'all',
    listingPriceSort = 'none',
    listingSearch = ''
) => {
    try {
        if (category === 'listing') {
            return await fetchListings(listingCampus, listingPriceSort, listingSearch);
        }

        const activeUserId = getActiveUserId();
        if ((category === 'scrap' || category === 'myPosts') && !activeUserId) {
            return [];
        }

        const query_category = category === 'gajwa' || category === 'chilam' ? category : 'all';
        const { ok, data: rows } = await requestJson(
            `/posts?category=${query_category}&sortBy=${sortBy}`
        );
        if (!ok) return [];

        let posts = Array.isArray(rows)
            ? rows.map((row) => {
                  const isMine = Boolean(activeUserId && Number(row.user_id) === activeUserId);
                  return {
                      ...row,
                      images: parseimageURL(row.image_path),
                      boardName: row.campus === 'chilam' ? '칠암동' : '가좌동',
                      author: authorOf(row),
                      createdAt: formatTime(row.created_at),
                      commentCount: Number(row.comment_count) || 0,
                      isScrapped: isPostScrappedByUser(row.id),
                      isLiked: isPostLikedByUser(row.id),
                      isMine,
                  };
              })
            : [];

        if (category === 'scrap') {
            const listings = await fetchListings('all', 'none', '');
            return [...posts, ...listings].filter((p) => p.isScrapped);
        } else if (category === 'myPosts') {
            posts = posts.filter((p) => p.isMine);
        }

        return posts;
    } catch (error) {
        console.error('목록 조회 실패:', error);
        return [];
    }
};

// 대댓글 트리 정렬 함수
const comment_tree = (reply_comments, postAuthorId) => {
    const childrenMap = {};
    const roots = [];
    const anonMap = {};
    let anonSeq = 1;

    const likedCommentIds =
        currentAuthUser && Array.isArray(currentAuthUser.liked_comment_ids)
            ? currentAuthUser.liked_comment_ids.map(Number)
            : [];

    const formatted = reply_comments.map((c, index) => {
        let authorLabel = '탈퇴한 회원';
        if (c.is_deleted) {
            authorLabel = '(삭제)';
        } else if (!c.user_id) {
            authorLabel = '탈퇴한 회원'; // 탈퇴하면 user_id가 비워짐 (익명 댓글도 동일)
        } else if (c.is_anonymous) {
            if (postAuthorId && Number(c.user_id) === Number(postAuthorId)) {
                authorLabel = '익명(글쓴이)';
            } else {
                const key = String(c.user_id);
                if (!anonMap[key]) {
                    anonMap[key] = `익명${anonSeq++}`;
                }
                authorLabel = anonMap[key];
            }
        } else if (c.nickname) {
            authorLabel = String(c.nickname).trim();
        }

        return {
            ...c,
            author: authorLabel,
            content: c.is_deleted ? '삭제된 댓글입니다.' : c.content,
            createdAt: formatTime(c.created_at),
            isDeleted: c.is_deleted,
            like_count: Number(c.like_count) || 0,
            isLiked: likedCommentIds.includes(Number(c.id)),
        };
    });

    formatted.forEach((c) => {
        if (c.parent_id) {
            const pKey = String(c.parent_id);
            if (!childrenMap[pKey]) childrenMap[pKey] = [];
            childrenMap[pKey].push(c);
        } else {
            roots.push(c);
        }
    });

    const result = [];
    const traverse = (comment, depth) => {
        result.push({ ...comment, depth });
        const children = childrenMap[String(comment.id)] || [];
        children.forEach((child) => traverse(child, depth + 1));
    };

    roots.forEach((root) => traverse(root, 0));
    return result;
};

// 2. 게시글 상세 조회
export const postDetail = async (id) => {
    const targetId = Array.isArray(id) ? id[0] : id;
    const { ok, data: row } = await requestJson(`/posts/${targetId}`);
    if (!ok || !row) throw new Error('게시글 조회 실패');

    const activeUserId = getActiveUserId();
    const raw_comments = Array.isArray(row.comments) ? row.comments : [];
    const thread_comments = comment_tree(raw_comments, row.user_id);
    const parsedImages = parseimageURL(row.image_path);

    return {
        ...row,
        image: parsedImages,
        images: parsedImages,
        boardName: row.campus === 'chilam' ? '칠암동' : '가좌동',
        author: authorOf(row),
        createdAt: formatTime(row.created_at),
        commentCount: raw_comments.filter((c) => !c.is_deleted).length,
        isScrapped: isPostScrappedByUser(row.id),
        isLiked: isPostLikedByUser(row.id),
        isMine: Boolean(activeUserId && Number(row.user_id) === activeUserId),
        comments: thread_comments,
    };
};

// 3. 게시글 작성
export const createPost = async ({
    user_id,
    campus,
    boardId,
    post_type,
    postType,
    title,
    content,
    images = [],
    image_path = [],
    is_anonymous,
    isAnonymous,
}) => {
    const finalUserId = getActiveUserId(user_id);
    if (!finalUserId) {
        throw new Error('로그인이 필요한 기능입니다.');
    }

    const raw_campus = campus || boardId;
    const valid_campus = raw_campus === 'chilam' ? 'chilam' : 'gajwa';

    const raw_postType = post_type || postType;
    const valid_postType = raw_postType === 'question' ? 'question' : 'free';

    const valid_IsAnonymous =
        is_anonymous !== undefined ? is_anonymous : isAnonymous !== undefined ? isAnonymous : true;

    const raw_images = images.length > 0 ? images : image_path;
    const imagePath_JSON = await uploadImages(raw_images);

    const { ok, data } = await requestJson('/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            user_id: finalUserId,
            campus: valid_campus,
            post_type: valid_postType,
            title: title.trim(),
            content: content.trim(),
            image_path: imagePath_JSON,
            is_anonymous: Boolean(valid_IsAnonymous),
        }),
    });

    if (!ok) throw new Error((data && data.error) || '글 작성 실패');
    return data;
};

// 4. 게시글 공감 토글
export const likePost = async (postId, userId) => {
    const targetId = Array.isArray(postId) ? postId[0] : postId;
    const finalUserId = getActiveUserId(userId);

    const { ok, data } = await requestJson(`/posts/${targetId}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });

    if (!ok) throw new Error((data && data.error) || '공감 처리에 실패했습니다.');

    if (currentAuthUser && Array.isArray(data.liked_post_ids)) {
        currentAuthUser = { ...currentAuthUser, liked_post_ids: data.liked_post_ids };
    }
    return data;
};

// 5. 게시글 / 매물 스크랩 토글
export const scrap_toggle = async (postId, userId, isListing = false) => {
    const targetId = Array.isArray(postId) ? postId[0] : postId;
    const finalUserId = getActiveUserId(userId);

    if (!finalUserId) {
        throw new Error('로그인이 필요한 기능입니다.');
    }

    if (isListing) {
        const { ok, data } = await requestJson(`/listings/${targetId}/scrap`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: finalUserId }),
        });
        if (!ok) {
            throw new Error((data && data.error) || '스크랩 처리에 실패했습니다.');
        }
        if (currentAuthUser && Array.isArray(data.scrap_listing_ids)) {
            currentAuthUser = { ...currentAuthUser, scrap_listing_ids: data.scrap_listing_ids };
        }
        return data;
    }

    const { ok, data } = await requestJson(`/posts/${targetId}/scrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });

    if (!ok) {
        throw new Error((data && data.error) || '스크랩 처리에 실패했습니다.');
    }

    if (currentAuthUser && Array.isArray(data.scrap_post_ids)) {
        currentAuthUser = { ...currentAuthUser, scrap_post_ids: data.scrap_post_ids };
    }
    return data;
};

// 6. 댓글 및 대댓글 작성
export const add_comment = async (
    postId,
    { user_id, content, isAnonymous = true, parentId = null }
) => {
    const targetId = Array.isArray(postId) ? postId[0] : postId;
    const finalUserId = getActiveUserId(user_id);

    const { ok, data } = await requestJson(`/posts/${targetId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            user_id: finalUserId,
            content: content.trim(),
            is_anonymous: Boolean(isAnonymous),
            parent_id: parentId,
        }),
    });

    if (!ok) throw new Error((data && data.error) || '댓글 작성 실패');
    return data;
};

// 7. 댓글 좋아요 토글
export const toggleCommentLike = async (commentId, userId) => {
    const finalUserId = getActiveUserId(userId);
    const { ok, data } = await requestJson(`/comments/${commentId}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });

    if (!ok) throw new Error((data && data.error) || '댓글 좋아요 실패');

    if (currentAuthUser && Array.isArray(data.liked_comment_ids)) {
        currentAuthUser = { ...currentAuthUser, liked_comment_ids: data.liked_comment_ids };
    }
    return data;
};

// 댓글 삭제 (본인 댓글만)
export const deleteComment = async (commentId, userId) => {
    const finalUserId = getActiveUserId(userId);
    if (!finalUserId) {
        throw new Error('로그인이 필요한 기능입니다.');
    }
    const { ok, data } = await requestJson(`/comments/${commentId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });
    if (!ok) throw new Error((data && data.error) || '댓글 삭제 실패');
    return true;
};

// 8. 게시글 삭제
export const deletePost = async (postId, userId) => {
    const targetId = String(Array.isArray(postId) ? postId[0] : postId);
    const finalUserId = getActiveUserId(userId);

    const { ok } = await requestJson(`/posts/${targetId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });

    if (!ok) throw new Error('게시글 삭제 실패');

    if (currentAuthUser && Array.isArray(currentAuthUser.scrap_post_ids)) {
        currentAuthUser = {
            ...currentAuthUser,
            scrap_post_ids: currentAuthUser.scrap_post_ids.filter(
                (id) => Number(id) !== Number(targetId)
            ),
        };
    }
    return true;
};

const ROOM_TYPE_LABELS = {
    one_room: '원룸',
    two_room: '투룸',
    officetel: '오피스텔',
    etc: '기타',
};

const formatFloor = (floor) => {
    if (floor === null || floor === undefined || floor === '') return '정보 없음';
    const num = Number(floor);
    if (Number.isNaN(num)) return String(floor);
    return num < 0 ? `지하 ${Math.abs(num)}층` : `${num}층`;
};

const formatListing = (row) => {
    const parsedImages = parseimageURL(row.image_path);

    const addrParts = row.address
        ? String(row.address)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : [];
    const roadAddress = addrParts.length >= 2 ? addrParts[0] : '';
    const jibunAddress = addrParts.length >= 2 ? addrParts[1] : addrParts[0] || '';
    const formattedAddr =
        addrParts.length >= 2
            ? `${addrParts[0]} (${addrParts[1]})`
            : addrParts[0] || '주소 정보 없음';

    const optionList = row.options
        ? String(row.options)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : [];

    const cleanName =
        row.building_name && String(row.building_name).trim() !== '일반원룸'
            ? String(row.building_name).trim()
            : '일반 원룸';

    // 검색 및 정렬 시 매번 문자열/날짜를 재가공하지 않도록 최초 1회 미리 계산
    const searchTarget = `${String(row.address || '')}${String(row.building_name || '')}`
        .replace(/\s+/g, '')
        .toLowerCase();
    const createdMs = row.created_at ? new Date(row.created_at).getTime() || 0 : 0;

    return {
        ...row,
        _searchTarget: searchTarget,
        _createdMs: createdMs,
        rawAddress: row.address || '',
        isListing: true,
        images: parsedImages,
        image: parsedImages,
        campusText: row.campus === 'chilam' ? '칠암캠퍼스' : '가좌캠퍼스',
        dongText: row.dong || '정보 없음',
        roadAddress,
        jibunAddress,
        address: formattedAddr,
        buildingName: cleanName,
        roomTypeText: ROOM_TYPE_LABELS[row.room_type] || row.room_type || '원룸',
        areaText:
            row.area_m2 !== null && row.area_m2 !== undefined ? `${row.area_m2}㎡` : '정보 없음',
        floorText: formatFloor(row.floor),
        depositText: `${row.deposit !== null && row.deposit !== undefined ? row.deposit : 0}만원`,
        monthlyRentText: `${
            row.monthly_rent !== null && row.monthly_rent !== undefined ? row.monthly_rent : 0
        }만원`,
        maintenanceFeeText:
            Number(row.maintenance_fee) > 0 ? `${row.maintenance_fee}만원` : '없음 (0원)',
        priceText: `보증금 ${row.deposit} / 월세 ${row.monthly_rent}`,
        optionList,
        descriptionText: row.description || '등록된 상세 설명이 없습니다.',
        boardName: '매물',
        avgRating: Number(row.avg_rating) || 0,
        reviewCount: Number(row.review_count) || 0,
        createdAt: formatTime(row.created_at),
        isScrapped: isListingScrappedByUser(row.id),
        isMine: false,
    };
};

// 전체 매물을 1회 받아와 메모리에 캐시 (동시 중복 호출 합치기 포함)
async function getMasterListings(forceRefresh = false) {
    const now = Date.now();
    if (
        !forceRefresh &&
        listingsCache.items &&
        now - listingsCache.fetchedAt < LISTINGS_CACHE_TTL
    ) {
        return listingsCache.items;
    }

    if (listingsCache.pendingPromise) {
        return listingsCache.pendingPromise;
    }

    listingsCache.pendingPromise = (async () => {
        try {
            const { ok, data: rows } = await requestJson('/listings?campus=all&priceSort=none&search=');
            if (!ok || !Array.isArray(rows)) {
                return listingsCache.items || [];
            }
            const formatted = rows.map(formatListing);
            listingsCache.items = formatted;
            listingsCache.fetchedAt = Date.now();
            return formatted;
        } finally {
            listingsCache.pendingPromise = null;
        }
    })();

    return listingsCache.pendingPromise;
}

export const fetchListings = async (
    campus = 'all',
    priceSort = 'none',
    search = '',
    forceRefresh = false
) => {
    try {
        const master = await getMasterListings(forceRefresh);
        let list = master.map((item) => ({
            ...item,
            isScrapped: isListingScrappedByUser(item.id),
        }));

        if (campus === 'gajwa' || campus === 'chilam') {
            list = list.filter((item) => item.campus && item.campus.trim() === campus);
        }

        if (search && search.trim() !== '') {
            const keywords = search.trim().toLowerCase().split(/\s+/);
            list = list.filter((item) =>
                keywords.every((kw) => item._searchTarget.includes(kw))
            );
        }

        if (priceSort === 'desc') {
            list.sort(
                (a, b) =>
                    Number(b.monthly_rent) - Number(a.monthly_rent) ||
                    Number(b.deposit) - Number(a.deposit)
            );
        } else if (priceSort === 'asc') {
            list.sort(
                (a, b) =>
                    Number(a.monthly_rent) - Number(b.monthly_rent) ||
                    Number(a.deposit) - Number(b.deposit)
            );
        } else {
            // 최신순(DESC) 정렬
            list.sort((a, b) => b._createdMs - a._createdMs || Number(b.id) - Number(a.id));
        }

        return list;
    } catch (error) {
        console.error('매물 목록 조회 실패:', error);
        return [];
    }
};

export const listingDetail = async (id) => {
    const targetId = Array.isArray(id) ? id[0] : id;
    const { ok, data: row } = await requestJson(`/listings/${targetId}`);
    if (!ok || !row) throw new Error('매물 상세 조회 실패');

    return {
        ...formatListing(row),
        comments: [],
    };
};

const formatBuildingTitle = (buildingName, buildingAddress) => {
    const name =
        buildingName && String(buildingName).trim() && String(buildingName).trim() !== '일반원룸'
            ? String(buildingName).trim()
            : '일반 원룸';
    const addr = buildingAddress ? String(buildingAddress).trim() : '';
    if (name && addr) return `${name}(${addr})`;
    return name || addr || '주소 정보 없음';
};

export const fetchBuildingReviews = async (buildingKey) => {
    try {
        const { ok, data } = await requestJson(
            `/reviews?building_key=${encodeURIComponent(buildingKey)}`
        );
        if (!ok || !data) throw new Error('리뷰 조회 실패');

        const reviews = Array.isArray(data.reviews)
            ? data.reviews.map((row) => ({
                  ...row,
                  displayPlace: formatBuildingTitle(row.building_name, row.building_address),
                  author: row.nickname ? String(row.nickname).trim() : '탈퇴한 회원',
                  images: parseimageURL(row.image_path),
                  createdAt: formatTime(row.created_at),
                  rating: Math.min(5, Math.max(1, Number(row.rating) || 1)),
                  like_count: Number(row.like_count) || 0,
              }))
            : [];

        return {
            avgRating: Number(data.avg_rating) || 0,
            reviewCount: Number(data.review_count) || 0,
            reviews,
        };
    } catch (error) {
        console.error('건물 리뷰 목록 조회 실패:', error);
        return { avgRating: 0, reviewCount: 0, reviews: [] };
    }
};

export const toggleReviewLike = async (reviewId, userId) => {
    const finalUserId = getActiveUserId(userId);
    const { ok, data } = await requestJson(`/reviews/${reviewId}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });
    if (!ok) throw new Error((data && data.error) || '리뷰 좋아요 실패');
    if (currentAuthUser && Array.isArray(data.liked_review_ids)) {
        currentAuthUser = { ...currentAuthUser, liked_review_ids: data.liked_review_ids };
    }
    return data;
};

export const checkReviewPermission = async (targetAddress, userId) => {
    const finalUserId = getActiveUserId(userId);
    if (!finalUserId) {
        return { canWrite: false, message: '로그인이 필요한 기능입니다.' };
    }
    try {
        const query = `user_id=${encodeURIComponent(finalUserId)}&target_address=${encodeURIComponent(
            targetAddress || ''
        )}`;
        const { ok, data } = await requestJson(`/reviews/check-permission?${query}`);
        if (!ok || !data) {
            return { canWrite: false, message: '계약서 정보를 확인할 수 없습니다.' };
        }
        return data;
    } catch (err) {
        console.error('리뷰 권한 확인 실패 : ', err);
        return { canWrite: false, message: '계약서 정보를 확인할 수 없습니다.' };
    }
};

export const createBuildingReview = async ({
    building_key,
    building_name = '일반 원룸',
    building_address,
    target_address,
    user_id,
    rating,
    content,
    images = [],
}) => {
    const finalUserId = getActiveUserId(userIdOrActive(user_id));
    const imagePath_JSON = await uploadImages(images);

    const { ok, data } = await requestJson('/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            building_key,
            building_name: building_name || '일반 원룸',
            building_address,
            target_address: target_address || building_address,
            user_id: finalUserId,
            rating: Number(rating),
            content: content.trim(),
            image_path: imagePath_JSON,
        }),
    });

    if (!ok) {
        throw new Error((data && data.error) || '리뷰 작성 실패');
    }
    if (data && data.canWrite === false) {
        throw new Error(data.message || '해당 주소로 된 계약서가 필요합니다.');
    }
    listingsCache.fetchedAt = 0;
    return data;
};

// 건물 리뷰 삭제 (본인 리뷰만)
export const deleteBuildingReview = async (reviewId, userId) => {
    const finalUserId = getActiveUserId(userId);
    if (!finalUserId) {
        throw new Error('로그인이 필요한 기능입니다.');
    }
    const { ok, data } = await requestJson(`/reviews/${reviewId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId }),
    });
    if (!ok) {
        throw new Error((data && data.error) || '리뷰 삭제 실패');
    }
    if (currentAuthUser && Array.isArray(currentAuthUser.liked_review_ids)) {
        currentAuthUser = {
            ...currentAuthUser,
            liked_review_ids: currentAuthUser.liked_review_ids.filter(
                (id) => Number(id) !== Number(reviewId)
            ),
        };
    }
    listingsCache.fetchedAt = 0;
    return true;
};

// 저장된 로그인 정보를 DB 기준으로 새로고침 (스크랩·좋아요 목록)
export const fetchMe = async (userId) => {
    const { ok, status, data } = await requestJson(`/auth/me?user_id=${encodeURIComponent(userId)}`);
    if (!ok || !data || !data.user) {
        const err = new Error((data && data.error) || '회원 정보 조회 실패');
        err.status = status; // 404면 탈퇴한 계정
        throw err;
    }
    return data.user;
};

// 회원탈퇴 (비밀번호 확인)
export const withdrawUser = async ({ user_id, password }) => {
    const finalUserId = getActiveUserId(user_id);
    if (!finalUserId) throw new Error('로그인이 필요한 기능입니다.');
    const { ok, data } = await requestJson('/auth/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: finalUserId, password }),
    });
    if (!ok) throw new Error((data && data.error) || '회원탈퇴에 실패했습니다.');
    setApiAuthUser(null);
    return true;
};

function userIdOrActive(userId) {
    return userId !== undefined ? userId : null;
}

export const loginUser = async ({ email, password }) => {
    const { ok, data } = await requestJson('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    if (!ok) {
        throw new Error((data && data.error) || '로그인에 실패했습니다.');
    }
    setApiAuthUser(data.user);
    return data.user;
};

export const signupUser = async ({ email, password, nickname, campus }) => {
    const { ok, data } = await requestJson('/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, nickname, campus }),
    });
    if (!ok) {
        throw new Error((data && data.error) || '회원가입에 실패했습니다.');
    }
    setApiAuthUser(data.user);
    return data.user;
};