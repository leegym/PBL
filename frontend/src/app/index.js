// 홈 화면
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { Modal, Pressable, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { BottomBar, Text } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";
import { fetchListings } from "../api/boardApi";

// 표시 개수
const FAVORITE_COUNT = 2;

// 메뉴 4칸
const menus = [
  { icon: "document-text-outline", name: "계약서\n분석", go: "/analysis" },
  { icon: "search-outline", name: "등기부\n분석", go: "/registry" },
  { icon: "home-outline", name: "매물\n게시판", go: "/listings" },
  { icon: "trending-up-outline", name: "실거래가\n분석", go: "/community" },
];

// 메뉴 목록
const menuGroups = [
  {
    title: "분석",
    items: [
      { icon: "document-text-outline", name: "계약서 분석", go: "/analysis" },
      { icon: "search-outline", name: "등기부 분석", go: "/registry" },
      { icon: "cloud-upload-outline", name: "파일 올리기", go: "/upload" },
    ],
  },
  {
    title: "커뮤니티",
    items: [
      { icon: "chatbox-ellipses-outline", name: "캠퍼스 게시판", go: "/community?part=campus" },
      { icon: "home-outline", name: "매물 게시판", go: "/listings" },
      { icon: "chatbubbles-outline", name: "채팅", go: "/chat" },
    ],
  },
  {
    title: "생활 관리",
    items: [
      { icon: "calendar-outline", name: "생활 관리", go: "/life" },
      { icon: "checkbox-outline", name: "루틴", go: "/routine" },
      { icon: "leaf-outline", name: "분리수거", go: "/recycle" },
      { icon: "notifications-outline", name: "생활 알림", go: "/schedules" },
    ],
  },
  {
    title: "내 정보",
    items: [
      { icon: "person-outline", name: "마이페이지", go: "/mypage" },
    ],
  },
];

// ☰ 메뉴판
function MenuPanel(props) {
  const insets = useSafeAreaInsets(); // 안전 영역

  function go(path) {
    props.onClose();
    router.push(path);
  }

  return (
    <Modal visible={props.visible} transparent animationType="fade" statusBarTranslucent onRequestClose={props.onClose}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        {/* 배경 닫기 */}
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }} onPress={props.onClose} />

        {/* 메뉴판 */}
        <View style={{ width: "78%", backgroundColor: color.bg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
          <View style={[s.row, { height: 52, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: color.line }]}>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: "bold", color: color.text }}>메뉴</Text>
            <TouchableOpacity onPress={props.onClose} style={{ padding: 4 }}>
              <Ionicons name="close" size={24} color={color.text} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 20 }}>
            {menuGroups.map(function (group) {
              return (
                <View key={group.title}>
                  <Text style={{ fontSize: 12, color: color.gray, marginTop: 20, marginBottom: 2 }}>{group.title}</Text>
                  {group.items.map(function (item) {
                    return (
                      <TouchableOpacity key={item.go} style={[s.row, { paddingVertical: 13 }]} onPress={function () { go(item.go); }}>
                        <Ionicons name={item.icon} size={20} color={color.main} style={{ marginRight: 12 }} />
                        <Text style={[s.itemTitle, { flex: 1 }]}>{item.name}</Text>
                        <Ionicons name="chevron-forward" size={16} color="#bbb" />
                      </TouchableOpacity>
                    );
                  })}
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export default function Home() {
  const { isLoggedIn, requireAuth } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [contracts, setContracts] = useState([]); // 내 계약서
  const [recentListings, setRecentListings] = useState([]);
  const [error, setError] = useState("");

  async function loadHomeData() {
    // 1. 매물 미리보기 로드 (게스트도 열람 가능)
    try {
      const list = await fetchListings("all", "none", "");
      setRecentListings(Array.isArray(list) ? list.slice(0, 6) : []);
    } catch (e) {
      setRecentListings([]);
    }

    // 2. 내 계약서 목록 로드 (로그인 회원만 호출)
    if (!isLoggedIn) {
      setContracts([]);
      setError("");
      return;
    }

    try {
      setContracts(await api("/api/contracts"));
      setError("");
    } catch (e) {
      setError("계약서를 불러오지 못했어요. (" + e.message + ")");
    }
  }

  // 보일때 갱신
  useFocusEffect(
    useCallback(function () {
      loadHomeData();
    }, [isLoggedIn])
  );

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      {/* 상단 바 */}
      <View style={[s.row, { paddingHorizontal: 16, height: 52 }]}>
        <Text style={{ flex: 1, fontSize: 18, fontWeight: "bold", color: color.text }}>에타 자취</Text>
        <TouchableOpacity onPress={function () { setMenuOpen(true); }}>
          <Ionicons name="menu-outline" size={24} color={color.text} style={{ marginLeft: 14 }} />
        </TouchableOpacity>
        <TouchableOpacity onPress={function () { router.push("/schedules"); }}>
          <Ionicons name="notifications-outline" size={22} color={color.text} style={{ marginLeft: 14 }} />
        </TouchableOpacity>
        <TouchableOpacity onPress={function () { router.navigate("/mypage"); }}>
          <Ionicons name="settings-outline" size={22} color={color.text} style={{ marginLeft: 14 }} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={[s.content, { paddingTop: 0 }]}>
        {/* 분석 */}
        <View style={[s.sectionHead, { marginTop: 8 }]}>
          <Text style={s.sectionTitle}>분석</Text>
          <TouchableOpacity onPress={function () { router.push("/analysis"); }}>
            <Text style={s.more}>더보기 ›</Text>
          </TouchableOpacity>
        </View>
        {error !== "" ? <Text style={{ fontSize: 12, color: color.red, marginBottom: 8 }}>{error}</Text> : null}
        {contracts.slice(0, FAVORITE_COUNT).map(function (item) {
          return (
            <TouchableOpacity key={item.id} style={[s.box, s.row, { padding: 14, marginBottom: 8 }]}
              onPress={function () { router.push("/contract/" + item.id); }}>
              <Text style={{ flex: 1, fontSize: 14, fontWeight: "bold", color: color.text }} numberOfLines={1}>{item.file_name}</Text>
              <View style={{ backgroundColor: color.soft, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, marginLeft: 8 }}>
                <Text style={{ fontSize: 11, color: color.gray }}>{item.page_count}쪽</Text>
              </View>
            </TouchableOpacity>
          );
        })}

        {/* 올리기 카드 */}
        {error === "" && contracts.length === 0 ? (
          <TouchableOpacity style={[s.box, s.row, { padding: 14, borderStyle: "dashed", borderColor: "#ccc" }]} onPress={function () { if (!requireAuth("계약서 업로드")) return; router.push("/upload"); }}>
            <Ionicons name="cloud-upload-outline" size={22} color="#9aa6c2" style={{ marginRight: 10 }} />
            <Text style={{ flex: 1, fontSize: 13, color: color.gray }}>계약서·등기부 PDF를 올려 보세요</Text>
          </TouchableOpacity>
        ) : null}

        {/* 메뉴 4칸 */}
        <View style={[s.row, { justifyContent: "space-between", marginTop: 12 }]}>
          {menus.map(function (menu) {
            return (
              <TouchableOpacity key={menu.name} style={[s.box, { width: "23%", aspectRatio: 1, alignItems: "center", justifyContent: "center" }]}
                onPress={function () { router.push(menu.go); }}>
                <Ionicons name={menu.icon} size={22} color={color.text} />
                <Text style={{ fontSize: 11, color: color.text, marginTop: 4, textAlign: "center", lineHeight: 14 }}>{menu.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 매물 게시판 */}
        <View style={s.sectionHead}>
          <Text style={s.sectionTitle}>매물 게시판</Text>
          <TouchableOpacity onPress={function () { router.push("/listings"); }}>
            <Text style={s.more}>더보기 ›</Text>
          </TouchableOpacity>
        </View>
        {recentListings.length === 0 ? (
          <Text style={{ color: "#aaa", marginVertical: 20, textAlign: "center" }}>아직 올라온 매물이 없어요</Text>
        ) : (
          recentListings.map(function (item) {
            return (
              <TouchableOpacity key={item.id} style={[s.box, { padding: 14, marginBottom: 8 }]}
                onPress={function () {
                  router.push({ pathname: "/post/" + item.id, params: { type: "listing" } });
                }}>
                <View style={s.row}>
                  <Text style={{ flex: 1, fontSize: 15, fontWeight: "bold", color: color.text }} numberOfLines={1}>{item.buildingName}</Text>
                  <Text style={{ fontSize: 13, fontWeight: "bold", color: color.main }}>{item.priceText}</Text>
                </View>
                <Text style={{ fontSize: 12, color: color.gray, marginTop: 4 }} numberOfLines={1}>{item.campusText} · {item.dongText} · {item.areaText}</Text>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>
      <BottomBar />

      <MenuPanel visible={menuOpen} onClose={function () { setMenuOpen(false); }} />
    </SafeAreaView>
  );
}
