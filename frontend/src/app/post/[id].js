// 글 보기
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Header, Text, TextInput } from "../../components/ui";
import { api, postTime } from "../../constants/api";
import { color, s } from "../../constants/styles";

export default function PostScreen() {
  const params = useLocalSearchParams();
  const id = params.id;

  const [post, setPost] = useState(null);
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false); // 중복 방지

  async function load() {
    try {
      setPost(await api("/api/posts/" + id));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(function () {
    load();
  }, [id]);

  // 공감 토글
  async function like() {
    try {
      await api("/api/posts/" + id + "/like", "POST");
      load();
    } catch (e) {
      Alert.alert("공감 실패", e.message);
    }
  }

  async function addComment() {
    if (sending || comment.trim() === "") {
      return;
    }
    setSending(true);
    try {
      await api("/api/posts/" + id + "/comments", "POST", { content: comment.trim() });
      setComment("");
      load();
    } catch (e) {
      Alert.alert("댓글 실패", e.message);
    }
    setSending(false);
  }

  function removePost() {
    Alert.alert("글을 삭제할까요?", "댓글과 공감도 같이 지워져요", [
      { text: "취소" },
      {
        text: "삭제",
        style: "destructive",
        onPress: async function () {
          try {
            await api("/api/posts/" + id, "DELETE");
            router.back();
          } catch (e) {
            Alert.alert("삭제 실패", e.message);
          }
        },
      },
    ]);
  }

  function removeComment(item) {
    Alert.alert("댓글을 삭제할까요?", item.content, [
      { text: "취소" },
      {
        text: "삭제",
        style: "destructive",
        onPress: async function () {
          try {
            await api("/api/comments/" + item.id, "DELETE");
            load();
          } catch (e) {
            Alert.alert("삭제 실패", e.message);
          }
        },
      },
    ]);
  }

  // 삭제 버튼
  let deleteButton = null;
  if (post && post.mine) {
    deleteButton = (
      <TouchableOpacity onPress={removePost} style={{ padding: 4 }}>
        <Ionicons name="trash-outline" size={21} color={color.text} />
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title="자취 게시판" right={deleteButton} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          {error !== "" ? <Text style={{ color: color.red }}>{error}</Text> : null}

          {post ? (
            <View>
              {/* 글쓴이·시각 */}
              <View style={s.row}>
                <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: color.soft, alignItems: "center", justifyContent: "center", marginRight: 10 }}>
                  <Ionicons name="person" size={18} color="#bbb" />
                </View>
                <View>
                  <Text style={{ fontSize: 14, fontWeight: "bold", color: color.text }}>익명</Text>
                  <Text style={{ fontSize: 12, color: color.gray }}>{postTime(post.created_at)}</Text>
                </View>
              </View>

              {/* 글 내용 */}
              <Text style={{ fontSize: 18, fontWeight: "bold", color: color.text, marginTop: 16 }}>{post.title}</Text>
              <Text style={{ fontSize: 15, color: color.text, marginTop: 10, lineHeight: 23 }}>{post.content}</Text>

              {/* 공감·댓글 수 */}
              <View style={[s.row, { marginTop: 16 }]}>
                <Ionicons name="heart-outline" size={14} color={color.main} />
                <Text style={{ fontSize: 13, color: color.main, marginLeft: 3, marginRight: 10 }}>{post.like_count}</Text>
                <Ionicons name="chatbubble-outline" size={14} color="#3a8bc9" />
                <Text style={{ fontSize: 13, color: "#3a8bc9", marginLeft: 3 }}>{post.comments.length}</Text>
              </View>

              {/* 공감 버튼 */}
              <TouchableOpacity onPress={like}
                style={[s.row, { alignSelf: "flex-start", marginTop: 12, borderWidth: 1, borderColor: post.liked ? color.main : color.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }]}>
                <Ionicons name={post.liked ? "heart" : "heart-outline"} size={15} color={color.main} />
                <Text style={{ fontSize: 13, color: post.liked ? color.main : color.text, marginLeft: 4 }}>공감</Text>
              </TouchableOpacity>

              {/* 댓글 목록 */}
              <View style={{ marginTop: 20, borderTopWidth: 1, borderTopColor: color.line }}>
                {post.comments.length === 0 ? <Text style={{ color: "#aaa", marginTop: 16 }}>첫 댓글을 남겨 보세요</Text> : null}
                {post.comments.map(function (item) {
                  return (
                    <View key={item.id} style={s.listItem}>
                      <View style={s.row}>
                        <Text style={{ flex: 1, fontSize: 13, fontWeight: "bold", color: color.text }}>익명</Text>
                        {item.mine ? (
                          <TouchableOpacity onPress={function () { removeComment(item); }}>
                            <Text style={{ fontSize: 12, color: color.gray }}>삭제</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <Text style={{ fontSize: 14, color: color.text, marginTop: 4, lineHeight: 20 }}>{item.content}</Text>
                      <Text style={{ fontSize: 11, color: "#aaa", marginTop: 4 }}>{postTime(item.created_at)}</Text>
                    </View>
                  );
                })}
              </View>
            </View>
          ) : null}
        </ScrollView>

        {/* 댓글 입력 */}
        {post ? (
          <View style={[s.row, { borderTopWidth: 1, borderTopColor: color.line, paddingHorizontal: 12, paddingVertical: 8 }]}>
            <TextInput
              style={{ flex: 1, backgroundColor: color.soft, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9, fontSize: 14, color: color.text }}
              placeholder="댓글을 입력하세요"
              value={comment}
              onChangeText={setComment}
              onSubmitEditing={addComment}
              returnKeyType="send"
            />
            <TouchableOpacity onPress={addComment} style={{ marginLeft: 8, padding: 4 }}>
              <Ionicons name="send" size={22} color={comment.trim() === "" ? "#ccc" : color.main} />
            </TouchableOpacity>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
