// 공용 컴포넌트
import { Ionicons } from "@expo/vector-icons";
import { Image, StyleSheet, Text as RNText, TextInput as RNTextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, usePathname } from "expo-router";
import { fileUrl } from "../constants/api";
import { color } from "../constants/styles";

// [글씨체]
function fontOf(style) {
  const flat = StyleSheet.flatten(style) || {};
  const weight = String(flat.fontWeight || "400");
  if (weight === "bold" || weight === "700" || weight === "800" || weight === "900") {
    return { fontFamily: "NotoSansKR_700Bold", fontWeight: "normal" };
  }
  return { fontFamily: "NotoSansKR_400Regular", fontWeight: "normal" };
}

export function Text(props) {
  return <RNText {...props} style={[props.style, fontOf(props.style), { includeFontPadding: false }]} />;
}

export function TextInput(props) {
  return <RNTextInput placeholderTextColor="#aaa" {...props} style={[props.style, fontOf(props.style)]} />;
}

// [제목줄]
export function Header(props) {
  function handleBack() {
    if (props.onBack) {
      props.onBack();
    } else {
      router.back();
    }
  }

  return (
    <View style={{ flexDirection: "row", alignItems: "center", height: 52, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: color.line, backgroundColor: color.bg }}>
      {props.back ? (
        <TouchableOpacity onPress={handleBack} style={{ padding: 4 }}>
          <Ionicons name="chevron-back" size={24} color={color.text} />
        </TouchableOpacity>
      ) : null}
      <Text style={{ flex: 1, fontSize: 17, fontWeight: "bold", color: color.text, marginLeft: 6 }} numberOfLines={1}>{props.title}</Text>
      {props.right}
    </View>
  );
}

// [미리보기]
// A4 비율
export function DocPages(props) {
  let total = Number(props.count);
  if (!total || total < 0) {
    total = 0;
  }
  if ((!props.id && !props.token) || total === 0) {
    return null;
  }

  let kind = "contracts"; // contracts | registries
  if (props.kind) {
    kind = props.kind;
  }

  let basePath = "/api/" + kind + "/" + props.id;
  if (props.token) {
    basePath = "/api/" + kind + "/preview/" + props.token;
  }

  const pages = [];
  for (let n = 1; n <= total; n++) {
    pages.push(n);
  }

  return (
    <View>
      {pages.map(function (n) {
        return (
          <View key={n} style={{ marginBottom: 14 }}>
            <View style={{ width: "100%", aspectRatio: 1 / 1.414, backgroundColor: color.soft, borderWidth: 1, borderColor: color.line, borderRadius: 8, overflow: "hidden" }}>
              <Image
                source={{ uri: fileUrl(basePath + "/pages/" + n), headers: { "ngrok-skip-browser-warning": "true" } }}
                style={{ width: "100%", height: "100%" }}
                resizeMode="contain"
                resizeMethod="resize"
                fadeDuration={0}
              />
            </View>
            {total > 1 ? (
              <Text style={{ textAlign: "center", fontSize: 12, color: color.gray, marginTop: 4 }}>{n} / {total}쪽</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

// [하단 탭]
const tabs = [
  { name: "에타자취", icon: "document-text", go: "/" },
  { name: "홈", icon: "home", go: "/life" }, // 생활관리
  { name: "게시판", icon: "reader", go: "/community" },
  { name: "내정보", icon: "person", go: "/mypage" },
];

export function BottomBar() {
  const insets = useSafeAreaInsets(); // 홈 바 여백
  const path = usePathname(); // 현재 주소

  return (
    <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: color.line, backgroundColor: color.bg, paddingTop: 7, paddingBottom: insets.bottom + 5 }}>
      {tabs.map(function (tab) {
        const on = path === tab.go;
        let tint = "#555";
        let iconName = tab.icon + "-outline";
        let weight = "normal";
        if (on) {
          tint = color.main;
          iconName = tab.icon;
          weight = "bold";
        }

        return (
          <TouchableOpacity key={tab.name} style={{ flex: 1, alignItems: "center" }}
            onPress={function () { router.navigate(tab.go); }}>
            <Ionicons name={iconName} size={23} color={tint} />
            <Text style={{ fontSize: 10, color: tint, fontWeight: weight, marginTop: 3 }}>{tab.name}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}