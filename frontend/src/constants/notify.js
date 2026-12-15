// 폰 예약 알림
import * as Notifications from "expo-notifications";
import {
  AndroidImportance,
  AndroidNotificationPriority,
  AndroidNotificationVisibility,
} from "expo-notifications";
import { Alert, AppState, Linking, Platform } from "react-native";
import { api } from "./api";
import { homeAlarms } from "./homeEvents";

const PREFIX = "schedule-"; // 예약 이름
const HOME_PREFIX = "home-"; // 내 집 정보 알림 예약 이름 (월세 납입일, 퇴실 한 달 전·10일 전, 입실 날 전입신고)
const ROUTINE_PREFIX = "routine-"; // 루틴 알림 예약 이름
// 기존 "default" 채널이 낮은 중요도로 굳어 있으면 안드로이드가 배너·소리를 막으므로 새 HIGH/MAX 채널 ID 사용
const CHANNEL = "life-alarms-high-v2";

const KOR_DAYS = ["일", "월", "화", "수", "목", "금", "토"];
const firedImmediateIds = new Set();
const firedImmediateRoutines = new Set();
const firedExactKeys = new Set();
let pendingExactAlarms = [];
let exactTimerId = null;
let appStateSubscribed = false;
let syncChain = Promise.resolve();

export const typeNames = {
  rent: "월세",
  utility: "공과금",
  move_in_report: "전입신고",
  recycle: "분리수거",
  etc: "기타",
};

// 앱이 켜져 있을 때도 상단 헤드업 배너 + 소리 표시
Notifications.setNotificationHandler({
  handleNotification: async function () {
    return {
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      priority: AndroidNotificationPriority?.MAX ?? "max",
    };
  },
});

// 알림 채널 생성 및 권한 확인 (interactive=true일 때 권한이 꺼져 있으면 설정 이동 안내)
async function allowed(interactive = false) {
  if (Platform.OS === "web") {
    return false;
  }

  if (Platform.OS === "android") {
    try {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "생활 알림",
        importance: AndroidImportance?.MAX ?? AndroidImportance?.HIGH ?? 6,
        description: "월세·공과금·분리수거 등 생활 일정 알림",
        sound: "default",
        enableVibrate: true,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#FF231F7C",
        lockscreenVisibility: AndroidNotificationVisibility?.PUBLIC ?? 1,
      });
    } catch (_) {
      // 일부 SDK 버전의 채널 반환값 직렬화 버그 무시 (채널 생성은 정상 처리됨)
    }
  }

  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) {
    perm = await Notifications.requestPermissionsAsync();
  }

  if (!perm.granted) {
    if (interactive) {
      Alert.alert(
        "알림 권한이 꺼져 있어요",
        "휴대폰 설정에서 앱 알림을 허용해야 생활 알림이 울립니다.",
        [
          { text: "취소", style: "cancel" },
          { text: "설정 열기", onPress: function () { Linking.openSettings(); } },
        ]
      );
    }
    return false;
  }

  // 안드로이드 12+ 정확한 알람 권한 확인 (개발 빌드 APK에서 SCHEDULE_EXACT_ALARM 선언 시 설정 화면 연결)
  if (Platform.OS === "android" && interactive && Notifications.getExactAlarmPermissionsAsync) {
    try {
      const exact = await Notifications.getExactAlarmPermissionsAsync();
      if (!exact.granted && exact.canAskAgain && Notifications.requestExactAlarmPermissionsAsync) {
        await Notifications.requestExactAlarmPermissionsAsync();
      }
    } catch (_) {
      // Expo Go 등 매니페스트에 SCHEDULE_EXACT_ALARM이 없는 환경에서는 무시
    }
  }

  return true;
}

// 안드로이드 배터리 최적화 지연을 피하는 정각 알람 트리거 생성
function dateTrigger(date) {
  const trigger = {
    type: Notifications.SchedulableTriggerInputTypes.DATE,
    date: date,
    channelId: CHANNEL,
  };
  if (Platform.OS === "android") {
    // canScheduleExactAlarms()가 허용된 환경에서는 setAlarmClock()으로 지연 없이 정각 실행되고,
    // 미허용 환경에서는 네이티브 모듈이 안전하게 setAndAllowWhileIdle()로 폴백함
    trigger.delivery = "alarmClock";
  }
  return trigger;
}

// 즉시 발송 트리거 (정각 도달 또는 현재 분 알림용)
function immediateTrigger() {
  if (Platform.OS === "android") {
    return { channelId: CHANNEL };
  }
  return null;
}

function clearExactTimers() {
  pendingExactAlarms = [];
  if (exactTimerId !== null) {
    clearTimeout(exactTimerId);
    exactTimerId = null;
  }
}

async function checkExactAlarms() {
  if (exactTimerId !== null) {
    clearTimeout(exactTimerId);
    exactTimerId = null;
  }

  const now = Date.now();
  const due = [];
  const remaining = [];

  for (let i = 0; i < pendingExactAlarms.length; i++) {
    const item = pendingExactAlarms[i];
    // 정각 50ms 전부터 도달로 판정해 시계가 분 단위로 바뀌는 즉시 울리게 처리
    if (item.targetMs <= now + 50) {
      due.push(item);
    } else {
      remaining.push(item);
    }
  }

  pendingExactAlarms = remaining;
  armExactTimer();

  for (let i = 0; i < due.length; i++) {
    const item = due[i];
    const dedupKey = item.identifier + "@" + item.targetMs;
    if (firedExactKeys.has(dedupKey)) {
      continue;
    }
    firedExactKeys.add(dedupKey);

    // OS AlarmManager 백업 예약을 먼저 취소해 뒤늦게 중복 알림이 뜨지 않도록 차단
    try {
      await Notifications.cancelScheduledNotificationAsync(item.identifier);
    } catch (_) {}

    // 너무 오래전에 지나간 알림(5분 초과)은 무시하고, 최근 도래 알림만 즉시 표시
    if (now - item.targetMs <= 5 * 60 * 1000) {
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: item.identifier + "-exact",
          content: item.content,
          trigger: immediateTrigger(),
        });
      } catch (e) {
        console.log("정각 알림 표시 실패:", e.message);
      }
    }
  }
}

function armExactTimer() {
  if (exactTimerId !== null) {
    clearTimeout(exactTimerId);
    exactTimerId = null;
  }
  if (pendingExactAlarms.length === 0) {
    return;
  }

  let earliest = pendingExactAlarms[0].targetMs;
  for (let i = 1; i < pendingExactAlarms.length; i++) {
    if (pendingExactAlarms[i].targetMs < earliest) {
      earliest = pendingExactAlarms[i].targetMs;
    }
  }

  // 32비트 setTimeout 오버플로(24.8일) 및 시계 변경 오차를 막기 위해 최대 30초 단위로 깨어나 재계산
  const waitMs = Math.min(Math.max(0, earliest - Date.now()), 30 * 1000);
  exactTimerId = setTimeout(checkExactAlarms, waitMs);
}

function ensureAppStateListener() {
  if (appStateSubscribed || Platform.OS === "web") {
    return;
  }
  appStateSubscribed = true;
  AppState.addEventListener("change", function (nextState) {
    if (nextState === "active") {
      checkExactAlarms();
    }
  });
}

// 앱 실행 중에는 JS 정밀 타이머가 00.0초 정각에 즉시 울리고,
// 앱 완전 종료 시에는 OS AlarmManager(+2초 백업)가 울리도록 이중 예약
async function scheduleHybridExactAlarm(identifier, targetDate, content) {
  const targetMs = targetDate instanceof Date ? targetDate.getTime() : Number(targetDate);
  const dedupKey = identifier + "@" + targetMs;
  if (!isNaN(targetMs) && !firedExactKeys.has(dedupKey)) {
    pendingExactAlarms.push({
      identifier: identifier,
      targetMs: targetMs,
      content: content,
    });
  }

  // JS 정밀 타이머가 정각(0초)에 먼저 취소할 수 있도록 OS 백업 알람은 2초 뒤로 등록
  const osBackupDate = new Date(targetMs + 2000);
  await Notifications.scheduleNotificationAsync({
    identifier: identifier,
    content: content,
    trigger: dateTrigger(osBackupDate),
  });
}

// "09:00" / "09:00:00" → { hour, minute } (없거나 모양이 다르면 null)
function toHourMinute(text) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(text || "").trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

// PostgreSQL TIMESTAMPTZ 문자열("2026-12-15 00:20:00+09:00", "+09", "Z", 오프셋 없음 등)을
// Hermes 엔진에서도 NaN 없이 정확한 밀리초 타임스탬프로 변환
export function toTime(text) {
  if (!text) return NaN;
  const raw = String(text).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(raw);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = Number(m[6] || 0);
    const tz = m[7];

    if (!tz) {
      return new Date(year, month, day, hour, minute, second, 0).getTime();
    }
    if (tz === "Z" || tz === "z") {
      return Date.UTC(year, month, day, hour, minute, second, 0);
    }
    const sign = tz[0] === "-" ? -1 : 1;
    const cleanTz = tz.slice(1).replace(":", "");
    const tzHours = Number(cleanTz.slice(0, 2));
    const tzMins = Number(cleanTz.slice(2, 4) || 0);
    const offsetMs = sign * (tzHours * 60 + tzMins) * 60 * 1000;
    return Date.UTC(year, month, day, hour, minute, second, 0) - offsetMs;
  }

  return new Date(raw).getTime();
}

// 화면 표시용 로컬 "HH:mm" (서버가 UTC로 내려주든 +09:00으로 내려주든 폰 로컬 시각으로 표시)
export function remindTimeLabel(text) {
  const ms = toTime(text);
  if (isNaN(ms)) {
    const slice = String(text || "").slice(11, 16);
    return slice || "";
  }
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function localYmd(d) {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

function isRoutineDayMatch(item, d) {
  const repeatType = item.repeat_type || "none";
  const picks = String(item.repeat_days || "")
    .split(",")
    .map(function (s) { return s.trim(); })
    .filter(Boolean);

  if (repeatType === "daily" || repeatType === "none") {
    return true;
  }
  if (repeatType === "weekly") {
    return picks.length === 0 || picks.includes(KOR_DAYS[d.getDay()]);
  }
  if (repeatType === "monthly") {
    return picks.length === 0 || picks.includes(String(d.getDate()));
  }
  return false;
}

// 루틴 반복 조건(daily / weekly / monthly / none)에 맞는 다가오는 알림 시각 목록 계산
function upcomingRoutineDates(item, hm, skipOneShot) {
  const now = Date.now();
  const repeatType = item.repeat_type || "none";
  if (repeatType === "none" && skipOneShot) {
    return [];
  }

  const maxCount = repeatType === "none" ? 1 : repeatType === "monthly" ? 2 : 7;
  const maxOffset = repeatType === "none" ? 1 : 62;
  const createdMs = toTime(item.created_at);
  const dates = [];

  for (let offset = 0; offset <= maxOffset && dates.length < maxCount; offset++) {
    const candidate = new Date();
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(hm.hour, hm.minute, 0, 0);

    if (candidate.getTime() <= now) continue;

    // '한 번(none)' 루틴은 생성일(또는 오늘 지났으면 내일) 한 번만 울리고 지난 옛 루틴은 제외
    if (repeatType === "none" && !isNaN(createdMs) && candidate.getTime() - createdMs > 36 * 60 * 60 * 1000) {
      continue;
    }

    if (isRoutineDayMatch(item, candidate)) {
      dates.push(candidate);
    }
  }
  return dates;
}

// 루틴(todos.remind_time) 알림 예약
async function scheduleRoutines() {
  const todos = await api("/api/todos");
  if (!Array.isArray(todos)) return;

  const now = Date.now();
  const today = new Date();

  for (let i = 0; i < todos.length; i++) {
    const item = todos[i];
    if (item.is_active === false) continue;
    const hm = toHourMinute(item.remind_time);
    if (!hm) continue;

    const content = {
      title: "[루틴] " + item.title,
      body: "루틴 할 시간이에요",
      sound: true,
      priority: AndroidNotificationPriority?.MAX ?? "max",
    };

    // 방금 추가한 루틴의 알림 시각이 현재 '분'과 같으면 내일로 넘기지 않고 즉시 발송
    const createdMs = toTime(item.created_at);
    const justCreated = !isNaN(createdMs) && Math.abs(now - createdMs) < 90 * 1000;
    const todayTarget = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hm.hour, hm.minute, 0, 0).getTime();
    const todayKey = localYmd(today);
    const immKey = item.id + ":" + todayKey + ":" + hm.hour + ":" + hm.minute;
    const exactTodayKey = ROUTINE_PREFIX + item.id + "-" + todayKey + "@" + todayTarget;
    let firedNow = false;

    if (
      justCreated &&
      isRoutineDayMatch(item, today) &&
      todayTarget <= now &&
      now - todayTarget < 60 * 1000 &&
      !firedImmediateRoutines.has(immKey) &&
      !firedExactKeys.has(exactTodayKey)
    ) {
      firedImmediateRoutines.add(immKey);
      firedNow = true;
      await Notifications.scheduleNotificationAsync({
        identifier: ROUTINE_PREFIX + item.id + "-now",
        content: content,
        trigger: immediateTrigger(),
      });
    }

    const dates = upcomingRoutineDates(item, hm, firedNow);
    for (let j = 0; j < dates.length; j++) {
      const d = dates[j];
      await scheduleHybridExactAlarm(
        ROUTINE_PREFIX + item.id + "-" + localYmd(d),
        d,
        content
      );
    }
  }
}

async function runSyncAlarms(options = {}) {
  const interactive = Boolean(options && options.interactive);
  try {
    if (!(await allowed(interactive))) {
      return;
    }
    ensureAppStateListener();

    const list = await api("/api/schedules");
    if (!Array.isArray(list)) {
      return;
    }

    clearExactTimers();

    // 옛 예약 취소
    const old = await Notifications.getAllScheduledNotificationsAsync();
    for (let i = 0; i < old.length; i++) {
      const id = old[i].identifier;
      if (id.startsWith(PREFIX) || id.startsWith(HOME_PREFIX) || id.startsWith(ROUTINE_PREFIX)) {
        await Notifications.cancelScheduledNotificationAsync(id);
      }
    }

    // 미래 예약 (+ 방금 현재 '분'으로 추가한 미발송 알림은 스킵하지 않고 즉시 발송)
    const now = Date.now();
    const newIds = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const time = item.remind_at ? toTime(item.remind_at) : NaN;
      if (isNaN(time)) {
        continue;
      }

      const isCurrentMinuteUnsent =
        !item.is_sent &&
        !firedImmediateIds.has(item.id) &&
        !firedExactKeys.has(PREFIX + item.id + "@" + time) &&
        time <= now &&
        now - time < 60 * 1000;

      if (time <= now && !isCurrentMinuteUnsent) {
        continue;
      }

      const label = typeNames[item.type] || "일정";
      const content = {
        title: "[" + label + "] " + item.title,
        body: item.memo || String(item.schedule_date).slice(0, 10) + " 일정이에요",
        sound: true,
        priority: AndroidNotificationPriority?.MAX ?? "max",
      };

      if (isCurrentMinuteUnsent) {
        firedImmediateIds.add(item.id);
        await Notifications.scheduleNotificationAsync({
          identifier: PREFIX + item.id + "-now",
          content: content,
          trigger: immediateTrigger(),
        });
      } else {
        await scheduleHybridExactAlarm(
          PREFIX + item.id,
          new Date(time),
          content
        );
      }

      if (!item.is_sent) {
        newIds.push(item.id);
      }
    }

    // 보냄 표시 (실패해도 나머지 알림 예약은 계속 진행)
    if (newIds.length > 0) {
      try {
        await api("/api/schedules/sent", "POST", { ids: newIds });
      } catch (e) {
        console.log("알림 예약 상태 전송 실패:", e.message);
      }
    }

    // 내 집 정보 알림 (월세 납입일, 퇴실 한 달 전·10일 전, 입실 날 전입신고 / 그날 오전 9시)
    try {
      const home = await api("/api/residences/current");
      const alarms = homeAlarms(home);
      for (let i = 0; i < alarms.length; i++) {
        await scheduleHybridExactAlarm(
          HOME_PREFIX + alarms[i].id,
          alarms[i].date,
          {
            title: "[내 집] " + alarms[i].title,
            body: alarms[i].body,
            sound: true,
            priority: AndroidNotificationPriority?.MAX ?? "max",
          }
        );
      }
    } catch (e) {
      console.log("내 집 알림 예약 실패:", e.message);
    }

    // 루틴 알림
    try {
      await scheduleRoutines();
    } catch (e) {
      console.log("루틴 알림 예약 실패:", e.message);
    }

    armExactTimer();
  } catch (e) {
    console.log("알림 예약 실패:", e.message);
  }
}

// 동시에 여러 번 호출되어도 이전 취소가 새 예약을 지우지 않도록 직렬 실행
export function syncAlarms(options) {
  syncChain = syncChain.then(
    function () { return runSyncAlarms(options); },
    function () { return runSyncAlarms(options); }
  );
  return syncChain;
}
