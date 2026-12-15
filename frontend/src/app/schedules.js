// 생활 알림
import { useEffect, useState } from "react";
import { Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import DateField from "../components/DateField";
import TimeField from "../components/TimeField";
import { BottomBar, Header, Text, TextInput } from "../components/ui";
import { api, dday } from "../constants/api";
import { remindTimeLabel, syncAlarms, typeNames } from "../constants/notify";
import { color, ls as s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";
// 종류 추정
function guessType(title) {
  if (title.includes("월세")) {
    return "rent";
  } else if (title.includes("전입")) {
    return "move_in_report";
  } else if (title.includes("분리수거") || title.includes("쓰레기")) {
    return "recycle";
  } else if (title.includes("공과금") || title.includes("전기") || title.includes("가스") || title.includes("수도")) {
    return "utility";
  } else {
    return "etc";
  }
}

export default function ScheduleScreen() {
  const { isLoggedIn, requireAuth } = useAuth();
  const [list, setList] = useState([]);
  const [error, setError] = useState("");

  // 입력값
  const [title, setTitle] = useState("");
  const [memo, setMemo] = useState("");
  const [date, setDate] = useState(""); // 날짜
  const [time, setTime] = useState(""); // "10:00"

  async function load() {
    if (!isLoggedIn) {
      setList([]);
      setError("");
      return;
    }
    try {
      setList(await api("/api/schedules"));
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. (" + e.message + ")");
    }
  }

  useEffect(function () {
    load();
    if (isLoggedIn) {
      syncAlarms();
    }
  }, [isLoggedIn]);

  async function add() {
    if (!requireAuth("생활 알림")) return;
    if (title.trim() === "") {
      Alert.alert("일정 이름을 적어주세요");
      return;
    }
    // 날짜 검사
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      Alert.alert("날짜를 골라주세요");
      return;
    }

    // 날짜+시각 (기기 로컬 타임존 오프셋을 명시해 DB가 UTC여도 시각이 밀리지 않게 전송)
    let remindAt = null;
    if (time.trim() !== "") {
      const [y, mo, da] = date.trim().split("-").map(Number);
      const [hh, mm] = time.trim().split(":").map(Number);
      const localDt = new Date(y, mo - 1, da, hh, mm, 0, 0);
      const offMin = -localDt.getTimezoneOffset();
      const sign = offMin >= 0 ? "+" : "-";
      const absOff = Math.abs(offMin);
      const offStr =
        sign +
        String(Math.floor(absOff / 60)).padStart(2, "0") +
        ":" +
        String(absOff % 60).padStart(2, "0");
      remindAt = date.trim() + "T" + time.trim() + ":00" + offStr;
    }

    let memoText = null;
    if (memo.trim() !== "") {
      memoText = memo.trim();
    }

    try {
      await api("/api/schedules", "POST", {
        type: guessType(title),
        title: title.trim(),
        memo: memoText,
        schedule_date: date.trim(),
        remind_at: remindAt,
      });
      setTitle("");
      setMemo("");
      setDate("");
      setTime("");
      await load();
      await syncAlarms({ interactive: true }); // 폰 예약
    } catch (e) {
      Alert.alert("추가 실패", e.message);
    }
  }

  function remove(item) {
    if (!requireAuth("생활 알림")) return;
    Alert.alert("삭제할까요?", item.title, [
      { text: "취소" },
      {
        text: "삭제",
        style: "destructive",
        onPress: async function () {
          try {
            await api("/api/schedules/" + item.id, "DELETE");
            load();
            syncAlarms(); // 예약 취소
          } catch (e) {
            Alert.alert("삭제 실패", e.message);
          }
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="생활 알림" />
    <ScrollView style={s.page} contentContainerStyle={s.content}>
      {error !== "" ? <Text style={s.error}>{error}</Text> : null}

      <Text style={s.title}>다가오는 일정</Text>
      {list.length === 0 ? <Text style={s.empty}>등록된 일정이 없어요</Text> : null}
      {list.map(function (item) {
        let info = String(item.schedule_date).slice(0, 10);
        if (item.remind_at) {
          info = info + " · 알림 " + remindTimeLabel(item.remind_at);
        }
        return (
          <View key={item.id} style={[s.card, s.row]}>
            <Text style={{ width: 56, fontWeight: "bold", color: color.main,includeFontPadding:false}}>{dday(item.schedule_date)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.big}>[{typeNames[item.type]}] {item.title}</Text>
              <Text style={s.small}>{info}</Text>
              {item.memo ? <Text style={s.small}>{item.memo}</Text> : null}
            </View>
            <TouchableOpacity onPress={function () { remove(item); }}>
              <Text style={s.del}>삭제</Text>
            </TouchableOpacity>
          </View>
        );
      })}

      <Text style={[s.title, { marginTop: 24 }]}>일정 추가</Text>
      <TextInput style={s.input} placeholder="예: 11월 월세 내기" value={title} onChangeText={setTitle} />
      <TextInput style={s.input} placeholder="메모 (선택)" value={memo} onChangeText={setMemo} />
      <DateField style={s.input} placeholder="날짜 고르기" value={date} onChange={setDate} />
      <TimeField style={s.input} placeholder="알림 시각 (선택)" value={time} onChange={setTime} defaultTime="10:00" />

      <TouchableOpacity style={s.button} onPress={add}>
        <Text style={s.buttonText}>＋ 추가하기</Text>
      </TouchableOpacity>
    </ScrollView>
      <BottomBar />
    </SafeAreaView>
  );
}
