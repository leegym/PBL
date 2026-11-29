// 분석 결과
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ScrollView, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { BottomBar, Header, Text, TextInput } from "../components/ui";
import { color, s } from "../constants/styles";

const tabs = ["결과", "계약", "채팅"];

// 예시 데이터
const risks = [
  { level: "위험", text: "월세를 1회라도 연체하면 계약을 해지할 수 있다.", why: "2기(2달치) 이상 연체해야 해지할 수 있어요. 무효가 될 수 있는 조항이에요." },
  { level: "위험", text: "보증금은 새 임차인이 입주한 후 반환한다.", why: "계약이 끝나면 새 세입자와 상관없이 돌려받아야 해요." },
  { level: "주의", text: "청소비는 전입·전출 시 각각 받는다.", why: "금액이 적혀 있지 않아요. 얼마인지 확인하세요." },
  { level: "안전", text: "임대인은 잔금 지급 전까지 근저당을 말소한다.", why: "세입자를 보호하는 조항이에요." },
];
const contract = [
  ["주소", "경상남도 진주시 가좌동 ○○-○ 203호"],
  ["보증금", "300만 원"],
  ["월세", "40만 원 (매월 25일)"],
  ["관리비", "5만 원"],
  ["계약 기간", "2026.03.01 ~ 2027.02.28 (1년)"],
  ["임대인", "김○○"],
];
const chats = [
  { me: false, text: "계약서 분석이 끝났어요. 궁금한 점을 물어보세요!" },
  { me: true, text: "연체 1번에 해지된다는 특약 괜찮아요?" },
  { me: false, text: "주택임대차보호법상 2기 이상 연체해야 해지할 수 있어서, 이 특약은 무효가 될 수 있어요. 수정을 요청해 보세요." },
];

function levelColor(level) {
  if (level === "위험") {
    return color.red;
  } else if (level === "주의") {
    return color.orange;
  } else {
    return color.green;
  }
}

export default function Result() {
  const width = useWindowDimensions().width; // 화면 너비
  const [page, setPage] = useState(0);
  const pagerRef = useRef(null);
  const params = useLocalSearchParams(); // 주소 값

  // 시작 탭
  useEffect(function () {
    if (params.tab) {
      const start = Number(params.tab);
      setPage(start);
      setTimeout(function () {
        pagerRef.current.scrollTo({ x: width * start, animated: false });
      }, 50);
    }
  }, [params.tab]);

  // 탭 이동
  function goTab(i) {
    setPage(i);
    pagerRef.current.scrollTo({ x: width * i });
  }

  // 현재 쪽 계산
  function onSwipe(e) {
    setPage(Math.round(e.nativeEvent.contentOffset.x / width));
  }

  // 설정 버튼
  const settingButton = (
    <TouchableOpacity style={{ padding: 6 }}>
      <Ionicons name="settings-outline" size={22} color={color.text} />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="가좌동 원룸 계약서" right={settingButton} />

      {/* 탭 줄 */}
      <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: color.line }]}>
        {tabs.map(function (name, i) {
          const on = page === i;
          return (
            <TouchableOpacity key={name} onPress={function () { goTab(i); }}
              style={{ flex: 1, alignItems: "center", paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: on ? color.main : "transparent" }}>
              <Text style={{ fontSize: 15, color: on ? color.main : color.gray, fontWeight: on ? "bold" : "normal" }}>{name}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* 페이지 3장 */}
      <ScrollView ref={pagerRef} horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={onSwipe}>
        {/* 1) 결과 */}
        <ScrollView style={{ width: width }} contentContainerStyle={s.content}>
          <View style={[s.row, { marginBottom: 8 }]}>
            <Text style={{ color: color.red, fontWeight: "bold", marginRight: 12 }}>위험 2</Text>
            <Text style={{ color: color.orange, fontWeight: "bold", marginRight: 12 }}>주의 1</Text>
            <Text style={{ color: color.green, fontWeight: "bold" }}>안전 1</Text>
          </View>
          {risks.map(function (r, i) {
            return (
              <View key={i} style={s.listItem}>
                <Text style={{ color: levelColor(r.level), fontWeight: "bold", fontSize: 13 }}>{r.level}</Text>
                <Text style={[s.itemTitle, { marginTop: 4 }]}>{r.text}</Text>
                <Text style={s.itemSub}>{r.why}</Text>
              </View>
            );
          })}
        </ScrollView>

        {/* 2) 계약 */}
        <ScrollView style={{ width: width }} contentContainerStyle={s.content}>
          {contract.map(function (c) {
            return (
              <View key={c[0]} style={[s.listItem, s.row]}>
                <Text style={{ width: 80, color: color.gray }}>{c[0]}</Text>
                <Text style={[s.itemTitle, { flex: 1 }]}>{c[1]}</Text>
              </View>
            );
          })}
        </ScrollView>

        {/* 3) 채팅 */}
        <View style={{ width: width, flex: 1 }}>
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            {chats.map(function (c, i) {
              return (
                <View key={i} style={{ alignSelf: c.me ? "flex-end" : "flex-start", maxWidth: "80%", backgroundColor: c.me ? color.main : color.soft, borderRadius: 14, padding: 12, marginBottom: 10 }}>
                  <Text style={{ color: c.me ? "#fff" : color.text }}>{c.text}</Text>
                </View>
              );
            })}
          </ScrollView>
          <View style={[s.row, { padding: 10, borderTopWidth: 1, borderTopColor: color.line }]}>
            <TextInput style={[s.input, { flex: 1, marginBottom: 0 }]} placeholder="궁금한 점을 물어보세요" />
            <Text style={{ color: color.main, fontWeight: "bold", marginLeft: 10 }}>전송</Text>
          </View>
        </View>
      </ScrollView>

      <BottomBar />
    </SafeAreaView>
  );
}
