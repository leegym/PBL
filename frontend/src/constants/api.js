import Constants from "expo-constants";

// 서버 주소
const SERVER_PORT = 3001;

function serverAddress() {
  let host = "localhost"; // PC 웹용
  const hostUri = Constants.expoConfig && Constants.expoConfig.hostUri;
  if (hostUri) {
    host = hostUri.split(":")[0];
  }
  return "http://" + host + ":" + SERVER_PORT;
}

export const SERVER = serverAddress();

// 사용자 번호
const USER_ID = "1";

// API 요청
export async function api(path, method, body) {
  if (method === undefined) {
    method = "GET";
  }
  const isFile = typeof FormData !== "undefined" && body instanceof FormData;

  const options = {
    method: method,
    headers: {
      "X-User-Id": USER_ID,
    },
  };
  if (isFile) {
    options.body = body; // 자동 헤더
  } else if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  // 타임아웃
  let waitTime = 8000;
  if (isFile) {
    waitTime = 60000;
  }
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, waitTime);
  options.signal = controller.signal;

  let res;
  try {
    res = await fetch(SERVER + path, options);
  } catch (e) {
    // 원인 표시
    if (e.name === "AbortError") {
      throw new Error("서버가 응답하지 않아요 (" + waitTime / 1000 + "초 넘게 기다림): " + SERVER);
    }
    throw new Error("서버에 요청을 못 보냈어요: " + SERVER + "\n(" + e.message + ")");
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error);
  }
  return data;
}

// 파일 주소
export function fileUrl(path) {
  return SERVER + path + "?user_id=" + USER_ID;
}

// 초 제거
export function shortTime(text) {
  if (!text) {
    return "";
  }
  return String(text).slice(0, 5);
}

// [공용]

// 시각 표시
export function postTime(text) {
  const t = String(text);
  const now = new Date();
  const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  if (t.slice(0, 10) === today) {
    return t.slice(11, 16);
  }
  return t.slice(5, 7) + "/" + t.slice(8, 10);
}

// D-day
export function dday(dateText) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const parts = String(dateText).slice(0, 10).split("-");
  const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  const diff = Math.round((target - today) / 86400000);
  if (diff === 0) {
    return "D-day";
  } else if (diff > 0) {
    return "D-" + diff;
  } else {
    return "D+" + -diff;
  }
}

// 날짜 글자
export function ymd(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
