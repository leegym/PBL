// 글쓰기
import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Header, Text, TextInput } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";

export default function Write() {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [sending, setSending] = useState(false); // 중복 방지

  async function submit() {
    if (sending) {
      return;
    }
    if (title.trim() === "" || content.trim() === "") {
      Alert.alert("제목과 내용을 적어주세요");
      return;
    }

    setSending(true);
    try {
      await api("/api/posts", "POST", { title: title.trim(), content: content.trim() });
      router.back(); // 뒤로 가기
    } catch (e) {
      Alert.alert("글 올리기 실패", e.message);
      setSending(false);
    }
  }

  const doneButton = (
    <TouchableOpacity onPress={submit} style={{ backgroundColor: color.main, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6 }}>
      <Text style={{ color: "#fff", fontSize: 14, fontWeight: "bold" }}>완료</Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title="글쓰기" right={doneButton} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <TextInput
            style={{ fontSize: 17, fontWeight: "bold", color: color.text, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: color.line }}
            placeholder="제목"
            value={title}
            onChangeText={setTitle}
            maxLength={100}
          />
          <TextInput
            style={{ fontSize: 15, color: color.text, paddingVertical: 12, minHeight: 260 }}
            placeholder={"자취 꿀팁, 질문, 방 양도 등 자유롭게 적어 주세요.\n글은 익명으로 올라가요."}
            value={content}
            onChangeText={setContent}
            multiline
            textAlignVertical="top"
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
