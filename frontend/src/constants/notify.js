// 폰 예약 알림
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";
import { homeAlarms } from "./homeEvents";

const PREFIX = "schedule-"; // 예약 이름
const HOME_PREFIX = "home-"; // 내 집 정보 알림 예약 이름 (월세 납입일, 퇴실 한 달 전·10일 전, 입실 날 전입신고)
const CHANNEL = "default"; // 안드 채널

export const typeNames = {
  rent: "월세",
  utility: "공과금",
  move_in_report: "전입신고",
  recycle: "분리수거",
  etc: "기타",
};

// 켜져도 표시
Notifications.setNotificationHandler({
  handleNotification: async function () {
    return {
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    };
  },
});

// 알림 허용
// 안드 13+는 알림 채널이 하나라도 있어야 권한 팝업이 뜸 → 채널을 먼저 만들고 권한 요청
async function allowed() {
  if (Platform.OS === "android") {
    try {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "생활 알림",
        importance: Notifications.AndroidImportance?.HIGH ?? 4,
        description: "월세·공과금·분리수거 등 생활 일정 알림",
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#FF231F7C",
      });
    } catch (_) {
      // SDK 53 Android 채널 반환값 직렬화 NPE 버그 무시 (채널 생성은 정상 처리됨)
    }
  }

  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) {
    perm = await Notifications.requestPermissionsAsync();
  }
  return !!perm.granted;
}

// "09:00" / "09:00:00" → { hour, minute } (없거나 모양이 다르면 null)
function toHourMinute(text) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(text || "").trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

const ROUTINE_PREFIX = "routine-"; // 루틴 알림 예약 이름

// 루틴(todos.remind_time) 알림 예약: 반복 설정과 상관없이 다음에 오는 그 시각에 한 번
async function scheduleRoutines() {
  const todos = await api("/api/todos");
  if (!Array.isArray(todos)) return;

  for (let i = 0; i < todos.length; i++) {
    const item = todos[i];
    if (item.is_active === false) continue; // 꺼진 루틴은 알림 안 함
    const hm = toHourMinute(item.remind_time);
    if (!hm) continue;

    const next = new Date();
    next.setHours(hm.hour, hm.minute, 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1); // 오늘 지났으면 내일

    await Notifications.scheduleNotificationAsync({
      identifier: ROUTINE_PREFIX + item.id,
      content: { title: "[루틴] " + item.title, body: "루틴 할 시간이에요" },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: next, channelId: CHANNEL },
    });
  }
}

// 시각 해석
function toTime(text) {
  const raw = String(text).trim();
  // "2026-12-01 10:00:00" 형태일 때만 공백을 T로 변환
  const normalized = /^\d{4}-\d{2}-\d{2}\s/.test(raw)
    ? raw.replace(/\s+/, "T").replace(/\.\d+/, "")
    : raw;
  return new Date(normalized).getTime();
}

// 알림 동기화
export async function syncAlarms() {
  try {
    if (!(await allowed())) {
      return;
    }
    const list = await api("/api/schedules");
    if (!Array.isArray(list)) {
      return;
    }

    // 옛 예약 취소
    const old = await Notifications.getAllScheduledNotificationsAsync();
    for (let i = 0; i < old.length; i++) {
      const id = old[i].identifier;
      if (id.startsWith(PREFIX) || id.startsWith(HOME_PREFIX) || id.startsWith(ROUTINE_PREFIX)) {
        await Notifications.cancelScheduledNotificationAsync(old[i].identifier);
      }
    }

    // 미래만 예약
    const now = Date.now();
    const newIds = []; // 새로 예약
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const time = item.remind_at ? toTime(item.remind_at) : NaN;
      if (isNaN(time) || time <= now) {
        continue;
      }

      const label = typeNames[item.type] || "일정";
      await Notifications.scheduleNotificationAsync({
        identifier: PREFIX + item.id,
        content: {
          title: "[" + label + "] " + item.title,
          body: item.memo || String(item.schedule_date).slice(0, 10) + " 일정이에요",
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(time),
          channelId: CHANNEL,
        },
      });

      if (!item.is_sent) {
        newIds.push(item.id);
      }
    }

    // 보냄 표시
    if (newIds.length > 0) {
      await api("/api/schedules/sent", "POST", { ids: newIds });
    }

    // 내 집 정보 알림 (월세 납입일, 퇴실 한 달 전·10일 전, 입실 날 전입신고 / 그날 오전 9시)
    try {
      const home = await api("/api/residences/current");
      const alarms = homeAlarms(home);
      for (let i = 0; i < alarms.length; i++) {
        await Notifications.scheduleNotificationAsync({
          identifier: HOME_PREFIX + alarms[i].id,
          content: { title: "[내 집] " + alarms[i].title, body: alarms[i].body },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: alarms[i].date,
            channelId: CHANNEL,
          },
        });
      }
    } catch (e) {
      console.log("내 집 알림 예약 실패:", e.message);
    }

    // 루틴 알림 (매일·요일마다·매월·한 번)
    try {
      await scheduleRoutines();
    } catch (e) {
      console.log("루틴 알림 예약 실패:", e.message);
    }
  } catch (e) {
    console.log("알림 예약 실패:", e.message);
  }
}