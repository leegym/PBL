import { Ionicons } from "@expo/vector-icons";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, ScrollView, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import CompareCard from "../components/CompareCard";
import { BottomBar, Header, Text } from "../components/ui";
import { api } from "../constants/api";
import { isAnalyzed, isAnalyzing, statusName } from "../constants/analysis";
import { day, text, won } from "../constants/format";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";
import { withdrawUser } from "../api/boardApi";

const CAMPUS = { gajwa: "가좌캠퍼스", chilam: "칠암캠퍼스" };
const ROOM_TYPE = { one_room: "원룸", two_room: "투룸", officetel: "오피스텔", etc: "기타" };

// 내 집 정보 한 칸 → 보여 줄 글자
function homeValue(home, key) {
  if (!home) return "-";
  const value = home[key];
  if (key === "campus") return CAMPUS[value] || "-";
  if (key === "room_type") return ROOM_TYPE[value] || "-";
  if (key === "area_m2") return value ? parseFloat(value) + "㎡" : "-";
  if (key === "deposit" || key === "monthly_rent" || key === "maintenance_fee") return won(value);
  if (key === "rent_pay_day") return value ? "매월 " + value + "일" : "-";
  if (key === "lease_start" || key === "lease_end" || key === "move_in_date") return day(value);
  if (key === "move_in_reported") return value ? "했어요" : "아직 안 했어요";
  if (key === "contract_id") return value ? text(home.contract_file_name) : "-";
  return text(value);
}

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
  },{
    title: "FAQ",
  }
];

// 파일 하나의 분석 진행 카드
function AnalysisCard(props) {
  const item = props.item;
  const analyzing = isAnalyzing(item.status);
  const done = isAnalyzed(item.status);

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
      onPress={function () { router.push("/contract-info/" + item.id); }}>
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
  const { user, isLoggedIn, logout, requireAuth } = useAuth();
  const [analyses, setAnalyses] = useState([]); // 분석 요청한 계약서
  const [comparisons, setComparisons] = useState([]); // 계약서·등기부 비교 현황
  const [home, setHome] = useState(null); // 내 집 정보 (계약서 읽은 결과에서 "넣기"를 누르거나 직접 입력)
  const analyzingRef = useRef(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false); // 회원탈퇴 창
  const [withdrawPw, setWithdrawPw] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState("");

  function closeWithdraw() {
    if (withdrawing) return;
    setWithdrawOpen(false);
    setWithdrawPw("");
    setWithdrawError("");
  }

  async function submitWithdraw() {
    if (withdrawing) return;
    if (!withdrawPw) {
      setWithdrawError("비밀번호를 입력해 주세요.");
      return;
    }
    setWithdrawing(true);
    setWithdrawError("");
    try {
      await withdrawUser({ user_id: user.id, password: withdrawPw });
      setWithdrawing(false);
      setWithdrawOpen(false);
      setWithdrawPw("");
      await logout();
      Alert.alert("탈퇴 완료", "회원탈퇴가 완료되었어요");
    } catch (e) {
      setWithdrawing(false);
      setWithdrawError(e.message || "회원탈퇴에 실패했어요.");
    }
  }

  async function loadAnalyses() {
    if (!isLoggedIn) {
      setAnalyses([]);
      setComparisons([]);
      setHome(null);
      return;
    }
    try {
      const list = await api("/api/contracts");
      const comp = await api("/api/registries/comparisons");
      // 분석을 요청한 것만 (분석 전 제외)
      const requested = list.filter(function (item) { return item.status && item.status !== "pending"; });
      const compList = Array.isArray(comp) ? comp : [];
      analyzingRef.current =
        requested.some(function (item) { return isAnalyzing(item.status); }) ||
        compList.some(function (item) { return item.status === "processing"; });
      setAnalyses(requested);
      setComparisons(compList);
      const current = await api("/api/residences/current");
      setHome(current && current.id ? current : null);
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
            {isLoggedIn ? null : (
              <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }}>
                로그인하면 모든 기능을 이용할 수 있어요
              </Text>
            )}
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

        <View style={ {height: 0.3, backgroundColor: '#111010', marginVertical: 16}} />
        {/* 파일별 분석 진행 현황 */}
        {isLoggedIn ? (
          <View style={{ marginBottom: 12 }}>
            <View style={[s.row, { marginTop: 10, marginBottom: 10 }]}>
              <Ionicons name="clipboard-outline" size={18} color={color.text} />
              <Text style={[s.sectionTitle, { fontSize: 15, marginLeft: 6 }]}>파일별 분석 진행 현황</Text>
            </View>
            {analyses.length === 0 ? (
              <Text style={{ fontSize: 13, color: "#aaa", marginBottom: 4 }}>{"분석을 요청한 파일이 없어요. 계약서 미리보기에서 '분석하기'를 눌러 보세요."}</Text>
            ) : null}
            {analyses.map(function (item) {
              return <AnalysisCard key={item.id} item={item} />;
            })}
            <View style={ {height: 0.3, backgroundColor: '#111010', marginVertical: 16}} />
            <View style={[s.row, { marginTop: 16, marginBottom: 10 }]}>
              <Ionicons name="git-compare-outline" size={18} color={color.text} />
              <Text style={[s.sectionTitle, { fontSize: 15, marginLeft: 6 }]}>계약서·등기부 비교 내역</Text>
            </View>
            {comparisons.length === 0 ? (
              <Text style={{ fontSize: 13, color: "#aaa", marginBottom: 4 }}>{"비교를 요청한 내역이 없어요. 등기부 비교 메뉴에서 '비교하기'를 눌러 보세요."}</Text>
            ) : null}
            {comparisons.map(function (item) {
              return <CompareCard key={item.id} item={item} />;
            })}
          </View>
        ) : null}

        <View style={ {height: 0.3, backgroundColor: '#111010', marginVertical: 16}} />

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
            <Text style={{ fontSize: 16, fontWeight: "bold", color: color.text, marginTop: 2 }} numberOfLines={2}>
              {home ? home.address || "주소를 읽지 못했어요 (수정에서 적어 주세요)" : "등록된 집이 없어요"}
            </Text>
            {!home && isLoggedIn ? (
              <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }}>계약서 분석 결과에서 넣거나 직접 입력할 수 있어요</Text>
            ) : null}
          </View>
          {/* 수정 / 직접 입력 */}
          <TouchableOpacity
            onPress={function () {
              if (requireAuth("내 집 정보")) router.push("/home-edit");
            }}
            style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: color.main, marginLeft: 8 }}
          >
            <Text style={{ fontSize: 12, fontWeight: "bold", color: color.main }}>{home ? "수정" : "직접 입력"}</Text>
          </TouchableOpacity>
        </View>

        {groups.map(function (group) {
          return (
            <View key={group.title}>
              <Text style={[s.sectionTitle, { fontSize: 15, marginTop: 22, marginBottom: 2 }]}>
                {group.title}
              </Text>
              {group.title != "FAQ" && group.rows.map(function (row) {
                return (
                  <View key={row.key} style={[s.listItem, s.row, { paddingVertical: 12 }]}>
                    <Text style={{ width: 100, fontSize: 14, color: color.gray }}>{row.label}</Text>
                    <Text style={{ flex: 1, fontSize: 14, color: color.text, textAlign: "right" }}>
                      {homeValue(home, row.key)}
                    </Text>
                  </View>
                );
              })}
            </View>
          );
        })}

        {/* 자주 묻는 질문 (FAQ) */}
        <TouchableOpacity
          style={[s.box, s.row, { padding: 14, marginBottom: 4 }]}
          onPress={function () { router.push("/faq"); }}
          activeOpacity={0.7}
        >
          <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: color.soft, alignItems: "center", justifyContent: "center", marginRight: 12 }}>
            <Ionicons name="help-circle-outline" size={21} color={color.main} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: "bold", color: color.text }}>자주 묻는 질문 (FAQ)</Text>
            <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }}>계약서 · 등기부 · 자취 생활 · 앱 이용 안내</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={color.gray} />
        </TouchableOpacity>

        {/* 회원탈퇴 */}
        {isLoggedIn ? (
          <TouchableOpacity onPress={function () { setWithdrawOpen(true); }} style={{ alignSelf: "center", marginTop: 28, marginBottom: 8, padding: 8 }}>
            <Text style={{ fontSize: 12, color: color.gray, textDecorationLine: "underline" }}>회원탈퇴</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      <Modal visible={withdrawOpen} transparent animationType="fade" onRequestClose={closeWithdraw}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", padding: 24 }}>
          <View style={{ backgroundColor: "#fff", borderRadius: 16, padding: 20 }}>
            <Text style={{ fontSize: 17, fontWeight: "bold", color: color.text, marginBottom: 10 }}>회원탈퇴</Text>
            <Text style={{ fontSize: 13, color: color.gray, lineHeight: 20, marginBottom: 14 }}>
              {"탈퇴하면 계정 정보와 계약서·등기부, 내 집 정보, 루틴, 일정이 모두 삭제되고 되돌릴 수 없어요.\n작성한 게시글·댓글·리뷰는 남고 작성자는 '탈퇴한 회원'으로 표시돼요."}
            </Text>
            <TextInput
              value={withdrawPw}
              onChangeText={setWithdrawPw}
              placeholder="비밀번호 확인"
              placeholderTextColor="#A6A6A6"
              secureTextEntry
              autoCapitalize="none"
              editable={!withdrawing}
              style={{ borderWidth: 1, borderColor: "#E0E0E0", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: color.text }}
            />
            {withdrawError ? <Text style={{ fontSize: 12, color: color.red, marginTop: 8 }}>{withdrawError}</Text> : null}
            <View style={[s.row, { marginTop: 18, justifyContent: "flex-end" }]}>
              <TouchableOpacity onPress={closeWithdraw} style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
                <Text style={{ fontSize: 14, color: color.gray }}>취소</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={submitWithdraw} style={{ paddingHorizontal: 16, paddingVertical: 10, backgroundColor: color.red, borderRadius: 10, marginLeft: 8, minWidth: 72, alignItems: "center" }}>
                {withdrawing ? <ActivityIndicator size="small" color="#fff" /> : <Text style={{ fontSize: 14, fontWeight: "bold", color: "#fff" }}>탈퇴하기</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <BottomBar />
    </SafeAreaView>
  );
}