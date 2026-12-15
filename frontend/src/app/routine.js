// 루틴 화면
import { useEffect, useState } from "react";
import { Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import TimeField from "../components/TimeField";
import { BottomBar, Header, Text, TextInput } from "../components/ui";
import { api, shortTime } from "../constants/api";
import { syncAlarms } from "../constants/notify";
import { ls as s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

const days = ["월", "화", "수", "목", "금", "토", "일"];
const repeatNames = { none: "한 번", daily: "매일", weekly: "요일마다", monthly: "매월" };

export default function RoutineScreen() {
  const { isLoggedIn, requireAuth } = useAuth();
  const [todayList, setTodayList] = useState([]);
  const [allList, setAllList] = useState([]);
  const [error, setError] = useState("");

  // 입력값
  const [title, setTitle] = useState("");
  const [repeatType, setRepeatType] = useState("daily");
  const [pickDays, setPickDays] = useState([]); // 요일 선택
  const [monthDays, setMonthDays] = useState(""); // 매달 날짜
  const [remindTime, setRemindTime] = useState(""); // "09:00"

  // 목록 로드
  async function load() {
    if (!isLoggedIn) {
      setTodayList([]);
      setAllList([]);
      setError("");
      return;
    }
    try {
      setTodayList(await api("/api/todos/today"));
      setAllList(await api("/api/todos"));
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. constants/api.js의 주소를 확인하세요.\n(" + e.message + ")");
    }
  }

  useEffect(function () {
    load();
    if (isLoggedIn) {
      syncAlarms();
    }
  }, [isLoggedIn]);

  // 완료 토글
  async function check(id) {
    if (!requireAuth("루틴 관리")) return;
    try {
      await api("/api/todos/" + id + "/check", "POST");
      load();
    } catch (e) {
      Alert.alert("체크 실패", e.message);
    }
  }

  // 요일 토글
  function toggleDay(day) {
    if (pickDays.includes(day)) {
      setPickDays(pickDays.filter(function (d) { return d !== day; }));
    } else {
      setPickDays(pickDays.concat(day));
    }
  }

  // 루틴 추가
  async function add() {
    if (!requireAuth("루틴 관리")) return;
    if (title.trim() === "") {
      Alert.alert("루틴 이름을 적어주세요");
      return;
    }

    let repeatDays = null;
    if (repeatType === "weekly") {
      if (pickDays.length === 0) {
        Alert.alert("요일을 하나 이상 골라주세요");
        return;
      }
      // 요일순 정렬
      const sorted = days.filter(function (d) { return pickDays.includes(d); });
      repeatDays = sorted.join(",");
    }
    if (repeatType === "monthly") {
      if (monthDays.trim() === "") {
        Alert.alert("날짜를 적어주세요 (예: 1,15)");
        return;
      }
      repeatDays = monthDays.replace(/ /g, "");
    }

    let time = null;
    if (remindTime.trim() !== "") {
      time = remindTime.trim();
    }

    try {
      await api("/api/todos", "POST", {
        title: title.trim(),
        repeat_type: repeatType,
        repeat_days: repeatDays,
        remind_time: time,
      });
      setTitle("");
      setPickDays([]);
      setMonthDays("");
      setRemindTime("");
      await load();
      await syncAlarms({ interactive: true }); // 루틴 알림 폰 예약
    } catch (e) {
      Alert.alert("추가 실패", e.message);
    }
  }

  // 루틴 삭제
  function remove(item) {
    if (!requireAuth("루틴 관리")) return;
    Alert.alert("삭제할까요?", item.title, [
      { text: "취소" },
      {
        text: "삭제",
        style: "destructive",
        onPress: async function () {
          try {
            await api("/api/todos/" + item.id, "DELETE");
            await load();
            await syncAlarms(); // 루틴 알림 예약 취소
          } catch (e) {
            Alert.alert("삭제 실패", e.message);
          }
        },
      },
    ]);
  }

  // 반복 설명
  function repeatText(item) {
    let text = repeatNames[item.repeat_type];
    if (item.repeat_days) {
      text = text + " (" + item.repeat_days + ")";
    }
    if (item.remind_time) {
      text = text + " · " + shortTime(item.remind_time);
    }
    return text;
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="루틴" />
    <ScrollView style={s.page} contentContainerStyle={s.content}>
      {error !== "" ? <Text style={s.error}>{error}</Text> : null}

      {/* 오늘 루틴 */}
      <Text style={s.title}>오늘 할 루틴</Text>
      {todayList.length === 0 ? <Text style={s.empty}>오늘은 할 루틴이 없어요</Text> : null}
      {todayList.map(function (item) {
        return (
          <TouchableOpacity key={item.id} style={[s.plain, s.row]} onPress={function () { check(item.id); }}>
            <View style={[s.check, item.done && s.checkOn]}>
              {item.done ? <Text style={{ color: "#fff" }}>✓</Text> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.big}>{item.title}</Text>
              {item.remind_time ? <Text style={s.small}>{shortTime(item.remind_time)}</Text> : null}
            </View>
          </TouchableOpacity>
        );
      })}

      {/* 루틴 추가 */}
      <Text style={[s.title, { marginTop: 24 }]}>루틴 추가</Text>
      <TextInput style={s.input} placeholder="예: 물 마시기" value={title} onChangeText={setTitle} />

      <View style={s.wrap}>
        {Object.keys(repeatNames).map(function (type) {
          const on = repeatType === type;
          return (
            <TouchableOpacity key={type} style={[s.chip, on && s.chipOn]} onPress={function () { setRepeatType(type); }}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{repeatNames[type]}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {repeatType === "weekly" ? (
        <View style={s.wrap}>
          {days.map(function (day) {
            const on = pickDays.includes(day);
            return (
              <TouchableOpacity key={day} style={[s.chip, on && s.chipOn]} onPress={function () { toggleDay(day); }}>
                <Text style={[s.chipText, on && s.chipTextOn]}>{day}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {repeatType === "monthly" ? (
        <TextInput style={s.input} placeholder="매달 며칠? 예: 1,15" value={monthDays}
          onChangeText={setMonthDays} keyboardType="numbers-and-punctuation" />
      ) : null}

      <TimeField style={s.input} placeholder="알림 시각 (선택)" value={remindTime} onChange={setRemindTime} defaultTime="09:00" />

      <TouchableOpacity style={s.button} onPress={add}>
        <Text style={s.buttonText}>＋ 추가하기</Text>
      </TouchableOpacity>

      {/* 루틴 전체 */}
      <Text style={[s.title, { marginTop: 28 }]}>내 루틴 전체</Text>
      {allList.length === 0 ? <Text style={s.empty}>아직 루틴이 없어요</Text> : null}
      {allList.map(function (item) {
        return (
          <View key={item.id} style={[s.card, s.row]}>
            <View style={{ flex: 1 }}>
              <Text style={s.big}>{item.title}</Text>
              <Text style={s.small}>{repeatText(item)}</Text>
            </View>
            <TouchableOpacity onPress={function () { remove(item); }}>
              <Text style={s.del}>삭제</Text>
            </TouchableOpacity>
          </View>
        );
      })}
    </ScrollView>
      <BottomBar />
    </SafeAreaView>
  );
}
