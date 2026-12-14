// 내 집 정보로 정해지는 생활 일정: 월세 납입일, 퇴실 한 달 전·10일 전·퇴실일, 입실 날 전입신고 (퇴실일 말고는 폰 알림도)
// 생활관리 캘린더(life.js)와 폰 알림(notify.js)에서 같이 씀
// DB에 따로 저장하지 않고 내 집 정보(/api/residences/current)에서 바로 계산 → 내 집 정보를 고치면 일정도 따라 바뀜
import { ymd } from "./api";

export const HOME_ALARM_HOUR = 9; // 폰 알림 시각 (그날 오전 9시)
const RENT_ALARM_MONTHS = 12; // 월세 알림을 미리 예약하는 달 수 (아이폰은 앱당 예약 알림 64개까지라 너무 많이 잡지 않음, 앱을 켤 때마다 다시 예약)

// "2026-03-01" → Date (없거나 모양이 다르면 null)
function toDay(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text || ""));
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

// 그 달의 day일 (그 달에 그날이 없으면 마지막 날, 예: 31일 → 4월 30일)
function dayInMonth(year, month, day) {
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(day, last));
}

// n달 전·후 같은 날
function addMonths(d, n) {
  return dayInMonth(d.getFullYear(), d.getMonth() + n, d.getDate());
}

// "2026년 3월 1일"
function korDate(d) {
  return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일";
}

// 하루에 한 번 있는 일정 (월세 제외)
// [{ key, date: "YYYY-MM-DD", kind: "move_out" | "move_in_report", title, body, alarm: 폰 알림 여부 }]
export function homeEvents(home) {
  if (!home) return [];
  const list = [];

  const end = toDay(home.lease_end);
  if (end) {
    list.push({
      key: "move-out-30", date: ymd(addMonths(end, -1)), kind: "move_out", alarm: true,
      title: "퇴실 한 달 전",
      body: korDate(end) + "에 계약이 끝나요. 이사·보증금 반환 일정을 미리 챙겨 주세요.",
    });
    list.push({
      key: "move-out-10", date: ymd(addDays(end, -10)), kind: "move_out", alarm: true,
      title: "퇴실 10일 전",
      body: korDate(end) + " 퇴실이에요. 짐 정리와 보증금 반환 날짜를 확인해 주세요.",
    });
    list.push({ key: "move-out", date: ymd(end), kind: "move_out", alarm: false, title: "퇴실일", body: "" });
  }

  // 입실 날: 입주일, 없으면 계약 시작일 (전입신고를 이미 했으면 표시 안 함)
  const moveIn = toDay(home.move_in_date) || toDay(home.lease_start);
  if (moveIn && !home.move_in_reported) {
    list.push({
      key: "move-in-report", date: ymd(moveIn), kind: "move_in_report", alarm: true,
      title: "입실 날 · 전입신고",
      body: "오늘 입실하는 날이에요. 전입신고를 하고 확정일자도 받아 두세요.",
    });
  }
  return list;
}

// 월세 납입일 (매달, 계약 기간 안): 내 집 정보의 월세 내는 날(DB rent_pay_day, 비어 있으면 서버가 계약서의 월세_지불일로 채워 줌)
// 월세 내는 날을 모르거나 월세가 0원(전세)이면 없음
export function rentDayOf(home) {
  if (!home || !(Number(home.monthly_rent) > 0)) return null;
  const day = Number(home.rent_pay_day);
  if (!(day >= 1 && day <= 31)) return null;
  return { day: day, start: toDay(home.lease_start), end: toDay(home.lease_end) };
}

// 그날(Date)의 내 집 일정 목록 (캘린더용, 월세 납입 포함)
export function homeEventsOn(home, d, events) {
  const key = ymd(d);
  const list = (events || homeEvents(home)).filter(function (e) { return e.date === key; });

  const rent = rentDayOf(home);
  const inLease = rent && (!rent.start || d >= rent.start) && (!rent.end || d <= rent.end);
  if (inLease && ymd(dayInMonth(d.getFullYear(), d.getMonth(), rent.day)) === key) {
    const won = Number(home.monthly_rent).toLocaleString("ko-KR");
    list.unshift({ key: "rent-" + key, date: key, kind: "rent", alarm: true, title: "월세 납입 (" + won + "원)", body: "" });
  }
  return list;
}

// 폰 알림으로 예약할 일정 (지금보다 뒤인 것만) → [{ id, date: Date, title, body }]
// 퇴실 한 달 전·10일 전, 입실 날 전입신고 + 앞으로 12달 치 월세 납입일 (계약 기간 안)
export function homeAlarms(home) {
  const now = new Date();
  const list = homeEvents(home)
    .filter(function (e) { return e.alarm; })
    .map(function (e) {
      const day = toDay(e.date);
      return { id: e.key, date: new Date(day.getFullYear(), day.getMonth(), day.getDate(), HOME_ALARM_HOUR), title: e.title, body: e.body };
    });

  const rent = rentDayOf(home);
  if (rent) {
    const won = Number(home.monthly_rent).toLocaleString("ko-KR");
    for (let n = 0; n < RENT_ALARM_MONTHS; n++) {
      const day = dayInMonth(now.getFullYear(), now.getMonth() + n, rent.day);
      if ((rent.start && day < rent.start) || (rent.end && day > rent.end)) continue;
      list.push({
        id: "rent-" + ymd(day),
        date: new Date(day.getFullYear(), day.getMonth(), day.getDate(), HOME_ALARM_HOUR),
        title: "월세 납입일",
        body: "오늘은 월세 " + won + "원 내는 날이에요.",
      });
    }
  }
  return list.filter(function (a) { return a.date.getTime() > now.getTime(); });
}
