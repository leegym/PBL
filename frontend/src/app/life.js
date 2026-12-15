// 생활 관리
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { api, dday, shortTime, ymd } from "../constants/api";
import { HOME_ALARM_HOUR, homeEvents, homeEventsOn } from "../constants/homeEvents";
import { remindTimeLabel } from "../constants/notify";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

const days = ["월", "화", "수", "목", "금", "토", "일"];

// 내 집 일정 아이콘 (월세 납입 / 퇴실 / 전입신고)
const HOME_ICONS = { rent: "cash-outline", move_out: "log-out-outline", move_in_report: "home-outline" };

// 메뉴 4칸
const menus = [
  { icon: "recycle", mci: true, name: "분리수거", go: "/recycle" },
  { icon: "notifications-outline", name: "생활알림", go: "/schedules" },
  { icon: "chatbubble-ellipses-outline", name: "통합게시판", go: "/community?part=campus" },
  { icon: "home-outline", name: "내집정보", go: "/mypage" },
];

// 수거 동네
// 임시 고정
const DONG = "가좌동";

// 그날 루틴
function routinesOn(todos, d) {
  const key = ymd(d);
  const dayName = days[(d.getDay() + 6) % 7];
  const list = [];
  for (let i = 0; i < todos.length; i++) {
    const t = todos[i];
    const start = String(t.created_at).slice(0, 10);
    const picks = String(t.repeat_days || "").split(",");
    if (!t.is_active || key < start) {
      continue; // 제외
    }
    if (t.repeat_type === "daily") {
      list.push(t);
    } else if (t.repeat_type === "weekly" && picks.includes(dayName)) {
      list.push(t);
    } else if (t.repeat_type === "monthly" && picks.includes(String(d.getDate()))) {
      list.push(t);
    } else if (t.repeat_type === "none" && key === start) {
      list.push(t);
    }
  }
  return list;
}

// 글자→날짜
function toDate(key) {
  const parts = key.split("-");
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

// 달력 칸
function calendarDays(base, mode) {
  const list = [];
  if (mode === "week") {
    const monday = base.getDate() - (base.getDay() + 6) % 7;
    for (let i = 0; i < 7; i++) {
      list.push(new Date(base.getFullYear(), base.getMonth(), monday + i));
    }
    return list;
  }

  const year = base.getFullYear();
  const month = base.getMonth();
  const blank = (new Date(year, month, 1).getDay() + 6) % 7; // 월 시작
  for (let i = 0; i < blank; i++) {
    list.push(null);
  }
  const last = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= last; d++) {
    list.push(new Date(year, month, d));
  }
  while (list.length % 7 !== 0) {
    list.push(null);
  }
  return list;
}

export default function Life() {
  const { user, isLoggedIn, requireAuth } = useAuth();

  const [todos, setTodos] = useState([]); // 루틴 전체
  const [todayList, setTodayList] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [home, setHome] = useState(null); // 내 집 정보 (월세 납입일·퇴실·전입신고를 캘린더에 표시)
  const [recycle, setRecycle] = useState([]);
  const dong = user && user.campus === "chilam" ? "칠암동" : "가좌동";
  const [error, setError] = useState("");
  

  // 달력 상태
  const [base, setBase] = useState(new Date());
  const [mode, setMode] = useState("month");
  const [selected, setSelected] = useState(ymd(new Date())); // 고른 날

  async function load() {
    try {
      setRecycle(await api("/api/recycle/today?dong=" + encodeURIComponent(dong)));

      // 개인 루틴·알림은 로그인 회원일 때만 조회
      if (!isLoggedIn) {
        setTodos([]);
        setTodayList([]);
        setSchedules([]);
        setHome(null);
        setError("");
        return;
      }
      setTodos(await api("/api/todos"));
      setTodayList(await api("/api/todos/today"));
      setSchedules(await api("/api/schedules"));
      setHome(await api("/api/residences/current"));
      setRecycle(await api("/api/recycle/today?dong=" + encodeURIComponent(dong)));
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. (" + e.message + ")");
    }
  }

  // 보일 때 갱신
  useFocusEffect(useCallback(function () {
    load();
  }, []));

  // 앞뒤 이동
  function move(step) {
    if (mode === "week") {
      setBase(new Date(base.getFullYear(), base.getMonth(), base.getDate() + step * 7));
    } else {
      setBase(new Date(base.getFullYear(), base.getMonth() + step, 1));
    }
  }

  // 주·월 전환
  function changeMode(next) {
    const now = new Date();
    if (next === "week" && base.getFullYear() === now.getFullYear() && base.getMonth() === now.getMonth()) {
      setBase(now);
    }
    setMode(next);
  }

  // 루틴 완료 토글 (서버가 오늘만 지원)
  async function checkRoutine(id) {
    if (!requireAuth("루틴 관리")) return;
    // 누르자마자 화면에 반영
    setTodayList(function (list) {
      return list.map(function (item) { return item.id === id ? { ...item, done: !item.done } : item; });
    });
    try {
      const res = await api("/api/todos/" + id + "/check", "POST");
      // 서버 결과로 맞춤
      setTodayList(function (list) {
        return list.map(function (item) { return item.id === id ? { ...item, done: res.done } : item; });
      });
    } catch (e) {
      Alert.alert("체크 실패", e.message);
      try {
        setTodayList(await api("/api/todos/today")); // 원래대로
      } catch (e2) {}
    }
  }

  // 요약 값
  const todayKey = ymd(new Date());

  // 그날 루틴
  function routinesFor(key, d) {
    if (key === todayKey) {
      return todayList; // 완료 포함
    }
    return routinesOn(todos, d);
  }

  // 그날 일정
  function schedulesOn(key) {
    return schedules.filter(function (item) { return String(item.schedule_date).slice(0, 10) === key; });
  }

  // 그날 내 집 일정 (월세 납입, 퇴실 한 달 전·10일 전·퇴실일, 입실 날 전입신고)
  const homeList = homeEvents(home);
  function homeOn(d) {
    return homeEventsOn(home, d, homeList);
  }

  // 고른 날 값
  const selDate = toDate(selected);
  const pickRoutines = routinesFor(selected, selDate);
  const pickSchedules = schedulesOn(selected);
  const pickHome = homeOn(selDate);
  let selTitle = (selDate.getMonth() + 1) + "월 " + selDate.getDate() + "일 (" + days[(selDate.getDay() + 6) % 7] + ")";
  if (selected === todayKey) {
    selTitle = "오늘 · " + selTitle;
  }
  const doneCount = todayList.filter(function (item) { return item.done; }).length;
  const nextSchedule = schedules.find(function (item) {
    return String(item.schedule_date).slice(0, 10) >= todayKey;
  });

  let todoSub = "오늘은 루틴이 없어요";
  if (todayList.length > 0 && doneCount === todayList.length) {
    todoSub = "오늘의 자취 루틴 완료";
  } else if (todayList.length > 0) {
    todoSub = "오늘 " + (todayList.length - doneCount) + "개 남았어요";
  }

  let routineInfo = "오늘 루틴 없음";
  if (todayList.length > 0) {
    routineInfo = todayList.map(function (item) { return item.title; }).join(", ");
  }

  let recycleInfo = dong + " 오늘: 없음";
  if (recycle.length > 0) {
    recycleInfo = dong + " 오늘: " + recycle.map(function (item) { return item.waste_type; }).join(", ");
  }

  let alarmBadge = "";
  let alarmInfo = "다가오는 일정 없음";
  if (nextSchedule) {
    alarmBadge = dday(nextSchedule.schedule_date);
    alarmInfo = nextSchedule.title;
  }

  const links = [
    { icon: "alarm-outline", name: "루틴 관리", info: routineInfo, go: "/routine" },
    { icon: "recycle", mci: true, name: "분리수거", info: recycleInfo, go: "/recycle" },
    { icon: "notifications-outline", name: "생활알림", badge: alarmBadge, info: alarmInfo, go: "/schedules" },
  ];

  const headerIcons = (
    <View style={s.row}>
      <TouchableOpacity onPress={function () { router.navigate("/mypage"); }} style={{ padding: 4 }}>
        <Ionicons name="settings-outline" size={21} color={color.text} />
      </TouchableOpacity>
      <TouchableOpacity onPress={function () { router.push("/schedules"); }} style={{ padding: 4, marginLeft: 8 }}>
        <Ionicons name="notifications-outline" size={21} color={color.text} />
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header title="생활관리" right={headerIcons} />

      <ScrollView contentContainerStyle={s.content}>
        {error !== "" ? <Text style={{ fontSize: 12, color: color.red, marginBottom: 8 }}>{error}</Text> : null}

        {/* 오늘 루틴 */}
        <TouchableOpacity style={[s.box, { padding: 14 }]} onPress={function () { router.push("/routine"); }}>
          <Text style={{ fontSize: 12, color: color.gray }}>to do list</Text>
          <Text style={{ fontSize: 15, fontWeight: "bold", color: color.text, marginTop: 4 }}>{doneCount}/{todayList.length} 완료</Text>
          <Text style={{ fontSize: 11, color: color.gray, marginTop: 2 }} numberOfLines={1}>{todoSub}</Text>
        </TouchableOpacity>

        {/* 메뉴 4칸 */}
        <View style={[s.row, { justifyContent: "space-between", marginTop: 12 }]}>
          {menus.map(function (menu) {
            return (
              <TouchableOpacity key={menu.name} style={[s.box, { width: "23%", aspectRatio: 1, alignItems: "center", justifyContent: "center" }]}
                onPress={function () { router.navigate(menu.go); }}>
                {menu.mci ? (
                  <MaterialCommunityIcons name={menu.icon} size={22} color={color.text} />
                ) : (
                  <Ionicons name={menu.icon} size={22} color={color.text} />
                )}
                <Text style={{ fontSize: 11, color: color.text, marginTop: 4 }}>{menu.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 루틴 캘린더 */}
        <View style={s.sectionHead}>
          <Text style={s.sectionTitle}>루틴 캘린더</Text>
        </View>
        <View style={[s.box, { padding: 12 }]}>
          <View style={[s.row, { marginBottom: 10 }]}>
            <Text style={{ fontSize: 15, fontWeight: "bold", color: color.text }}>{base.getFullYear()}년 {base.getMonth() + 1}월</Text>
            <TouchableOpacity onPress={function () { move(-1); }} style={{ padding: 4, marginLeft: 6 }}>
              <Ionicons name="chevron-back" size={18} color={color.text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={function () { move(1); }} style={{ padding: 4 }}>
              <Ionicons name="chevron-forward" size={18} color={color.text} />
            </TouchableOpacity>
            <View style={{ flex: 1 }} />

            {/* 주·월 토글 */}
            <View style={[s.row, { backgroundColor: color.soft, borderRadius: 8, padding: 2 }]}>
              {[["week", "주별"], ["month", "월별"]].map(function (pair) {
                const on = mode === pair[0];
                return (
                  <TouchableOpacity key={pair[0]} onPress={function () { changeMode(pair[0]); }}
                    style={[{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 }, on && { backgroundColor: color.bg, borderWidth: 1, borderColor: color.line }]}>
                    <Text style={{ fontSize: 12, color: on ? color.text : color.gray, fontWeight: on ? "bold" : "normal" }}>{pair[1]}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* 요일 줄 */}
          <View style={s.row}>
            {days.map(function (name) {
              return <Text key={name} style={{ width: "14.28%", textAlign: "center", fontSize: 12, color: color.gray }}>{name}</Text>;
            })}
          </View>

          {/* 날짜 칸 */}
          <View style={[s.wrap, { marginTop: 4 }]}>
            {calendarDays(base, mode).map(function (d, i) {
              if (d === null) {
                return <View key={i} style={{ width: "14.28%", height: 44 }} />;
              }
              const key = ymd(d);
              const isToday = key === todayKey;
              const isPick = key === selected;
              const other = d.getMonth() !== base.getMonth(); // 다른 달
              const count = Math.min(routinesFor(key, d).length + schedulesOn(key).length, 2);
              const dots = [];
              for (let n = 0; n < count; n++) {
                dots.push(<View key={n} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color.main, marginHorizontal: 1 }} />);
              }
              if (homeOn(d).length > 0) { // 내 집 일정은 주황 점
                dots.push(<View key="home" style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color.orange, marginHorizontal: 1 }} />);
              }
              let numColor = color.text;
              if (isToday) {
                numColor = "#fff";
              } else if (other) {
                numColor = "#bbb";
              }
              return (
                <TouchableOpacity key={i} style={{ width: "14.28%", height: 44, alignItems: "center", paddingTop: 2 }}
                  onPress={function () { setSelected(key); }}>
                  <View style={[{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" }, isPick && { borderWidth: 1.5, borderColor: color.main }, isToday && { backgroundColor: color.main }]}>
                    <Text style={{ fontSize: 13, color: numColor }}>{d.getDate()}</Text>
                  </View>
                  <View style={[s.row, { marginTop: 3 }]}>{dots}</View>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* 고른 날 할일 */}
        <View style={[s.box, { padding: 14, marginTop: 10 }]}>
          <Text style={{ fontSize: 14, fontWeight: "bold", color: color.text, marginBottom: 4 }}>{selTitle}</Text>
          {pickRoutines.length === 0 && pickSchedules.length === 0 && pickHome.length === 0 ? (
            <Text style={{ fontSize: 13, color: "#aaa", paddingVertical: 6 }}>이 날은 할 일이 없어요</Text>
          ) : null}

          {pickHome.map(function (item) {
            return (
              <TouchableOpacity key={item.key} style={[s.row, { paddingVertical: 7 }]} onPress={function () { router.push("/mypage"); }}>
                <Ionicons name={HOME_ICONS[item.kind] || "home-outline"} size={18} color={color.orange} />
                <Text style={{ flex: 1, fontSize: 14, color: color.text, marginLeft: 8 }}>{item.title}</Text>
                {item.alarm ? <Text style={{ fontSize: 12, color: color.gray }}>알림 {String(HOME_ALARM_HOUR).padStart(2, "0")}:00</Text> : null}
              </TouchableOpacity>
            );
          })}

          {pickRoutines.map(function (item) {
            const isTodayPick = selected === todayKey; // 오늘만 체크 가능
            const done = item.done === true;
            const row = (
              <>
                {isTodayPick ? (
                  <Ionicons name={done ? "checkmark-circle" : "ellipse-outline"} size={18} color={done ? color.main : "#ccc"} />
                ) : (
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color.main, marginHorizontal: 6 }} />
                )}
                <Text style={[{ flex: 1, fontSize: 14, color: color.text, marginLeft: 8 }, done && { color: "#bbb", textDecorationLine: "line-through" }]}>{item.title}</Text>
                {item.remind_time ? <Text style={{ fontSize: 12, color: color.gray }}>{shortTime(item.remind_time)}</Text> : null}
              </>
            );
            if (isTodayPick) {
              return (
                <TouchableOpacity key={"r" + item.id} style={[s.row, { paddingVertical: 7 }]} onPress={function () { checkRoutine(item.id); }}>
                  {row}
                </TouchableOpacity>
              );
            }
            return <View key={"r" + item.id} style={[s.row, { paddingVertical: 7 }]}>{row}</View>;
          })}

          {pickSchedules.map(function (item) {
            return (
              <View key={"s" + item.id} style={[s.row, { paddingVertical: 7 }]}>
                <Ionicons name="notifications-outline" size={18} color={color.main} />
                <Text style={{ flex: 1, fontSize: 14, color: color.text, marginLeft: 8 }}>{item.title}</Text>
                {item.remind_at ? <Text style={{ fontSize: 12, color: color.gray }}>{remindTimeLabel(item.remind_at)}</Text> : null}
              </View>
            );
          })}
        </View>

        {/* 바로가기 */}
        <View style={{ marginTop: 12 }}>
          {links.map(function (link) {
            return (
              <TouchableOpacity key={link.name} style={[s.listItem, s.row]} onPress={function () { router.push(link.go); }}>
                {link.mci ? (
                  <MaterialCommunityIcons name={link.icon} size={20} color={color.text} />
                ) : (
                  <Ionicons name={link.icon} size={20} color={color.text} />
                )}
                <Text style={{ fontSize: 14, color: color.text, marginLeft: 10 }}>{link.name}</Text>
                <View style={{ flex: 1 }} />
                {link.badge ? <Text style={{ fontSize: 12, fontWeight: "bold", color: color.main, marginRight: 4 }}>{link.badge}</Text> : null}
                <Text style={{ fontSize: 12, color: color.gray, maxWidth: "55%" }} numberOfLines={1}>{link.info}</Text>
                <Ionicons name="chevron-forward" size={16} color="#bbb" style={{ marginLeft: 4 }} />
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
      <BottomBar />
    </SafeAreaView>
  );
}
