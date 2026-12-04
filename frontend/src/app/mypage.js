import { Ionicons } from "@expo/vector-icons";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { api } from "../constants/api";
import { isAnalyzing, statusName } from "../constants/analysis";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

const groups = [
  {
    title: "집 정보",
    rows: [
      { key: "address", label: "주소" },
      { key: "dong", label: "법정동" },
      { key: "campus", label: "캠퍼스" },
      { key: "room_type", label: "방 종류" },
      { key: "area_m2", label: "전용 면적" },
    ],
  },
  {
    title: "보증금 · 월세",
    rows: [
      { key: "deposit", label: "보증금" },
      { key: "monthly_rent", label: "월세" },
      { key: "maintenance_fee", label: "관리비" },
      { key: "rent_pay_day", label: "월세 내는 날" },
    ],
  },
  {
    title: "계약",
    rows: [
      { key: "lease_start", label: "계약 시작일" },
      { key: "lease_end", label: "계약 종료일" },
      { key: "move_in_date", label: "입주일" },
      { key: "move_in_reported", label: "전입신고" },
      { key: "contract_id", label: "분석한 계약서" },
    ],
  },
];

// 파일 하나의 분석 진행 카드
function AnalysisCard(props) {
  const item = props.item;
  const analyzing = isAnalyzing(item.status);
  const done = item.status === "completed";

  let right = null;
  if (analyzing) {
    right = <ActivityIndicator size="small" color={color.gray} />;
  } else if (done) {
    right = (
      <View style={{ backgroundColor: "#fde8e9", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: "bold", color: color.main }}>결과 보기</Text>
      </View>
    );
  }

  let statusColor = color.gray;
  if (done) {
    statusColor = color.main;
  } else if (item.status === "failed") {
    statusColor = color.red;
  }

  return (
    <TouchableOpacity style={[s.box, { padding: 14, marginBottom: 10 }]}
      onPress={function () { router.push("/analysis-result/" + item.id); }}>
      <View style={s.row}>
        <Ionicons name="document-text-outline" size={18} color={color.text} />
        <Text style={{ flex: 1, fontSize: 14, fontWeight: "bold", color: color.text, marginLeft: 6 }} numberOfLines={1}>{item.file_name}</Text>
        {right}
      </View>
      <View style={[s.row, { marginTop: 8 }]}>
        <Text style={{ fontSize: 13, fontWeight: done ? "bold" : "normal", color: statusColor }}>{statusName(item.status)}</Text>
        {done ? <Ionicons name="checkmark-circle" size={15} color={color.main} style={{ marginLeft: 4 }} /> : null}
      </View>
    </TouchableOpacity>
  );
}

export default function MyPage() {
  const { user, isLoggedIn, logout } = useAuth();
  const [analyses, setAnalyses] = useState([]); // 분석 요청한 계약서
  const analyzingRef = useRef(false);

  async function loadAnalyses() {
    if (!isLoggedIn) {
      setAnalyses([]);
      return;
    }
    try {
      const list = await api("/api/contracts");
      // 분석을 요청한 것만 (분석 전 제외)
      const requested = list.filter(function (item) { return item.status && item.status !== "pending"; });
      analyzingRef.current = requested.some(function (item) { return isAnalyzing(item.status); });
      setAnalyses(requested);
    } catch (e) {
      console.log("분석 현황 불러오기 실패:", e.message);
    }
  }

  // 보일 때 갱신 + 분석 중인 게 있으면 10초마다 확인
  useFocusEffect(useCallback(function () {
    loadAnalyses();
    const timer = setInterval(function () {
      if (analyzingRef.current) loadAnalyses();
    }, 10000);
    return function () { clearInterval(timer); };
  }, [isLoggedIn]));

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header title="마이페이지" />

      <ScrollView contentContainerStyle={s.content}>
        {/* 내 계정 정보 및 로그인/로그아웃 */}
        <View style={[s.box, s.row, { padding: 14, marginBottom: 12 }]}>
          <View
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: color.soft,
              alignItems: "center",
              justifyContent: "center",
              marginRight: 12,
            }}
          >
            <Ionicons name="person" size={24} color={color.main} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: "bold", color: color.text }}>
              {isLoggedIn ? user.nickname : "게스트 모드"}
            </Text>
            <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }}>
              {isLoggedIn
                ? `${user.email} · ${user.campus === "chilam" ? "칠암캠퍼스" : "가좌캠퍼스"}`
                : "로그인하면 모든 기능을 이용할 수 있어요"}
            </Text>
          </View>
          <TouchableOpacity
            onPress={function () {
              if (isLoggedIn) {
                logout();
              } else {
                router.push("/login");
              }
            }}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: color.main,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "bold", color: color.main }}>
              {isLoggedIn ? "로그아웃" : "로그인"}
            </Text>
          </TouchableOpacity>
        </View>

        {/* 파일별 분석 진행 현황 */}
        {isLoggedIn ? (
          <View style={{ marginBottom: 12 }}>
            <View style={[s.row, { marginTop: 10, marginBottom: 10 }]}>
              <Ionicons name="clipboard-outline" size={18} color={color.text} />
              <Text style={[s.sectionTitle, { fontSize: 15, marginLeft: 6 }]}>파일별 분석 진행 현황</Text>
            </View>
            {analyses.length === 0 ? (
              <Text style={{ fontSize: 13, color: "#aaa", marginBottom: 4 }}>분석을 요청한 파일이 없어요. 계약서 미리보기에서 '분석하기'를 눌러 보세요.</Text>
            ) : null}
            {analyses.map(function (item) {
              return <AnalysisCard key={item.id} item={item} />;
            })}
          </View>
        ) : null}

        {/* 내 집 요약 */}
        <View style={[s.box, s.row, { padding: 14 }]}>
          <View
            style={{
              width: 48,
              height: 48,
              borderRadius: 14,
              backgroundColor: color.soft,
              alignItems: "center",
              justifyContent: "center",
              marginRight: 12,
            }}
          >
            <Ionicons name="home" size={24} color={color.main} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12, color: color.gray }}>지금 사는 집</Text>
            <Text style={{ fontSize: 16, fontWeight: "bold", color: color.text, marginTop: 2 }}>
              등록된 집이 없어요
            </Text>
          </View>
        </View>

        {groups.map(function (group) {
          return (
            <View key={group.title}>
              <Text style={[s.sectionTitle, { fontSize: 15, marginTop: 22, marginBottom: 2 }]}>
                {group.title}
              </Text>
              {group.rows.map(function (row) {
                return (
                  <View key={row.key} style={[s.listItem, s.row, { paddingVertical: 12 }]}>
                    <Text style={{ width: 100, fontSize: 14, color: color.gray }}>{row.label}</Text>
                    <Text style={{ flex: 1, fontSize: 14, color: color.text, textAlign: "right" }}>
                      -
                    </Text>
                  </View>
                );
              })}
            </View>
          );
        })}
      </ScrollView>

      <BottomBar />
    </SafeAreaView>
  );
}