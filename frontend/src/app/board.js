// 자취 게시판
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { api, postTime } from "../constants/api";
import { color, s } from "../constants/styles";

export default function Board() {
  const [list, setList] = useState([]);
  const [error, setError] = useState("");

  async function load() {
    try {
      setList(await api("/api/posts"));
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. (" + e.message + ")");
    }
  }

  // 보일 때 갱신
  useFocusEffect(useCallback(function () {
    load();
  }, []));

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header title="자취 게시판" />

      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 90 }}>
          {error !== "" ? <Text style={{ color: color.red, marginTop: 10 }}>{error}</Text> : null}
          {error === "" && list.length === 0 ? (
            <Text style={{ color: "#aaa", marginTop: 40, textAlign: "center" }}>아직 글이 없어요. 첫 글을 써 보세요!</Text>
          ) : null}

          {list.map(function (post) {
            return (
              <TouchableOpacity key={post.id} style={s.listItem} onPress={function () { router.push("/post/" + post.id); }}>
                <Text style={s.itemTitle} numberOfLines={1}>{post.title}</Text>
                <Text style={{ fontSize: 13, color: "#555", marginTop: 4, lineHeight: 19 }} numberOfLines={2}>{post.content}</Text>
                <View style={[s.row, { marginTop: 8 }]}>
                  <Text style={{ flex: 1, fontSize: 12, color: color.gray }}>{postTime(post.created_at)} · 익명</Text>
                  <Ionicons name="heart-outline" size={13} color={color.main} />
                  <Text style={{ fontSize: 12, color: color.main, marginLeft: 3, marginRight: 10 }}>{post.like_count}</Text>
                  <Ionicons name="chatbubble-outline" size={13} color="#3a8bc9" />
                  <Text style={{ fontSize: 12, color: "#3a8bc9", marginLeft: 3 }}>{post.comment_count}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* 글쓰기 버튼 */}
        <TouchableOpacity
          style={{ position: "absolute", bottom: 16, alignSelf: "center", flexDirection: "row", alignItems: "center", backgroundColor: color.main, borderRadius: 22, paddingHorizontal: 18, paddingVertical: 11, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 }}
          onPress={function () { router.push("/write"); }}>
          <Ionicons name="create-outline" size={17} color="#fff" />
          <Text style={{ color: "#fff", fontSize: 14, fontWeight: "bold", marginLeft: 5 }}>글쓰기</Text>
        </TouchableOpacity>
      </View>

      <BottomBar />
    </SafeAreaView>
  );
}
