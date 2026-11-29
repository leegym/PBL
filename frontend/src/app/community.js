// 게시판
// 화면만
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { color, s } from "../constants/styles";

// 위쪽 탭
const parts = [
  { key: "campus", name: "캠퍼스 게시판", empty: "아직 올라온 글이 없어요" },
  { key: "room", name: "매물 게시판", empty: "아직 올라온 매물이 없어요" },
];
const campuses = ["통합", "가좌캠퍼스", "칠암캠퍼스"];

export default function Community() {
  const params = useLocalSearchParams(); // 시작 탭
  const [part, setPart] = useState(params.part === "room" ? "room" : "campus");
  const [campus, setCampus] = useState("통합");

  // 주소 따라
  useEffect(function () {
    if (params.part === "room" || params.part === "campus") {
      setPart(params.part);
    }
  }, [params.part]);

  const current = parts.find(function (p) { return p.key === part; });

  const headerIcons = (
    <View style={s.row}>
      <Ionicons name="search-outline" size={22} color={color.text} />
      <Ionicons name="options-outline" size={22} color={color.text} style={{ marginLeft: 12 }} />
    </View>
  );

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header title="게시판" right={headerIcons} />

      {/* 캠퍼스·매물 */}
      <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: color.line }]}>
        {parts.map(function (p) {
          const on = part === p.key;
          return (
            <TouchableOpacity key={p.key} onPress={function () { setPart(p.key); }}
              style={{ flex: 1, alignItems: "center", paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: on ? color.main : "transparent" }}>
              <Text style={{ fontSize: 15, color: on ? color.main : color.gray, fontWeight: on ? "bold" : "normal" }}>{p.name}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={[s.content, { paddingTop: 12 }]}>
        {/* 캠퍼스 칩 */}
        {part === "campus" ? (
          <View style={s.wrap}>
            {campuses.map(function (name) {
              const on = campus === name;
              return (
                <TouchableOpacity key={name} style={[s.chip, on && { backgroundColor: color.text, borderColor: color.text }]}
                  onPress={function () { setCampus(name); }}>
                  <Text style={[s.chipText, on && s.chipTextOn]}>{name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        <Text style={{ color: "#aaa", marginTop: 40, textAlign: "center" }}>{current.empty}</Text>
      </ScrollView>

      <BottomBar />
    </SafeAreaView>
  );
}
