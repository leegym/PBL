import { Ionicons } from "@expo/vector-icons";
import { ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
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

export default function MyPage() {
  const { user, isLoggedIn, logout } = useAuth();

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