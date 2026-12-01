// 계약서 업로드
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { BottomBar, DocPages, Header, Text } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

export default function Upload() {
  const { requireAuth } = useAuth();
  const [contract, setContract] = useState(null); // 올린 계약서
  const [uploading, setUploading] = useState(false);

  // PDF 업로드
  async function pickFile() {
    if (!requireAuth("계약서 업로드")) return;
    if (uploading) {
      return;
    }
    const result = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
    if (result.canceled) {
      return;
    }
    const file = result.assets[0];

    const form = new FormData();
    if (Platform.OS === "web") {
      form.append("file", file.file, file.name); // 웹 브라우저
    } else {
      // 휴대폰
      form.append("file", new File(file.uri));
    }
    // 원래 이름
    form.append("name", file.name);

    setUploading(true);
    try {
      const saved = await api("/api/contracts", "POST", form);
      // 이전 것 삭제
      if (contract) {
        await api("/api/contracts/" + contract.id, "DELETE");
      }
      setContract(saved);
    } catch (e) {
      // 웹 알림
      if (Platform.OS === "web") {
        window.alert("올리기 실패\n" + e.message);
      } else {
        Alert.alert("올리기 실패", e.message);
      }
    }
    setUploading(false);
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="계약서 올리기" />

      <ScrollView contentContainerStyle={s.content}>
        {/* PDF 고르기 */}
        <TouchableOpacity style={[s.box, { alignItems: "center", paddingVertical: 20, borderStyle: "dashed", borderColor: "#ccc" }]} onPress={pickFile}>
          <Ionicons name="document-attach-outline" size={28} color={color.main} />
          <Text style={{ fontSize: 14, color: color.text, marginTop: 6 }}>{contract ? "다른 PDF로 바꾸기" : "계약서 PDF 고르기"}</Text>
          <Text style={{ fontSize: 12, color: color.gray, marginTop: 4 }}>PDF만 · 20MB까지</Text>
        </TouchableOpacity>

        {/* 올리는 중 */}
        {uploading ? (
          <View style={[s.row, { justifyContent: "center", marginTop: 24 }]}>
            <ActivityIndicator color={color.main} />
            <Text style={{ color: color.gray, marginLeft: 8 }}>올리는 중이에요…</Text>
          </View>
        ) : null}

        {/* 파일·미리보기 */}
        {contract && !uploading ? (
          <View style={{ marginTop: 20 }}>
            <View style={[s.box, s.row, { padding: 12, backgroundColor: color.soft }]}>
              <Ionicons name="attach" size={20} color={color.gray} style={{ marginRight: 6 }} />
              <Text style={{ flex: 1, color: color.text }} numberOfLines={1}>{contract.file_name}</Text>
              <Ionicons name="checkmark-circle" size={22} color={color.main} />
            </View>

            <Text style={[s.sectionTitle, { marginTop: 20, marginBottom: 10 }]}>미리보기 · {contract.page_count}쪽</Text>
            <DocPages id={contract.id} count={contract.page_count} />
          </View>
        ) : null}
      </ScrollView>

      <View style={{ padding: 16 }}>
        <TouchableOpacity style={[s.button, (!contract || uploading) && { opacity: 0.4 }]} disabled={!contract || uploading}
          onPress={function () { router.back(); }}>
          <Text style={s.buttonText}>완료</Text>
        </TouchableOpacity>
      </View>
      <BottomBar />
    </SafeAreaView>
  );
}
