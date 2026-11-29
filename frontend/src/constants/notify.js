// 폰 예약 알림
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

const PREFIX = "schedule-"; // 예약 이름
const CHANNEL = "default"; // 안드 채널

export const typeNames = { rent: "월세", utility: "공과금", move_in_report: "전입신고", recycle: "분리수거", etc: "기타" };

// 켜져도 표시
if (Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async function () {
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    },
  });
}

// 알림 허용
async function allowed() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: "생활 알림", importance: Notifications.AndroidImportance.HIGH });
  }
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) {
    perm = await Notifications.requestPermissionsAsync();
  }
  return perm.granted;
}

// 시각 해석
function toTime(text) {
  return new Date(String(text).replace(" ", "T").replace(/\.\d+/, "")).getTime();
}

// 알림 동기화
export async function syncAlarms() {
  if (Platform.OS === "web") {
    return; // 웹 제외
  }
  try {
    if (!(await allowed())) {
      return;
    }
    const list = await api("/api/schedules");

    // 옛 예약 취소
    const old = await Notifications.getAllScheduledNotificationsAsync();
    for (let i = 0; i < old.length; i++) {
      if (old[i].identifier.startsWith(PREFIX)) {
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
      await Notifications.scheduleNotificationAsync({
        identifier: PREFIX + item.id,
        content: {
          title: "[" + typeNames[item.type] + "] " + item.title,
          body: item.memo || String(item.schedule_date).slice(0, 10) + " 일정이에요",
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: time, channelId: CHANNEL },
      });
      if (!item.is_sent) {
        newIds.push(item.id);
      }
    }

    // 보냄 표시
    if (newIds.length > 0) {
      await api("/api/schedules/sent", "POST", { ids: newIds });
    }
  } catch (e) {
    console.log("알림 예약 실패:", e.message);
  }
}
