// 계약서 업로드
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { BottomBar, DocPages, Header, Text } from "../components/ui";
import { api, SERVER } from "../constants/api";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

export default function Upload() {
  const { user, requireAuth } = useAuth();
  const params = useLocalSearchParams();
  // /upload?type=registry 면 등기부, 아니면 계약서
  const isRegistry = params.type === "registry";
  const kind = isRegistry ? "registries" : "contracts";
  const label = isRegistry ? "등기부" : "계약서";
  const base = "/api/" + kind;
  const [contract, setContract] = useState(null); // 임시 업로드된 계약서
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const draftTokenRef = useRef(null);
  const confirmedRef = useRef(false);
  const unmountedRef = useRef(false);
  const xhrRef = useRef(null);

  // 완료 누르지 않고 나가면 임시 파일 정리
  useEffect(() => {
    return () => {
      unmountedRef.current = true;
      if (xhrRef.current) {
        xhrRef.current.abort();
        xhrRef.current = null;
      }
      if (!confirmedRef.current && draftTokenRef.current) {
        api(base + "/preview/" + draftTokenRef.current, "DELETE").catch(() => {});
      }
    };
  }, []);

  // PDF 임시 업로드 (미리보기용)
  async function pickFile() {
    if (!requireAuth(label + " 업로드")) return;
    if (uploading || saving) {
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
      form.append("file", { uri: file.uri, name: file.name || "contract.pdf", type: file.mimeType || "application/pdf" });
    }
    // 원래 이름
    form.append("name", file.name || "contract.pdf");

    setUploading(true);
    try {
      let saved;
      if (Platform.OS === "web") {
        saved = await api(base + "/preview", "POST", form);
      } else {
        saved = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhrRef.current = xhr;
          xhr.open("POST", SERVER + base + "/preview");
          xhr.setRequestHeader("ngrok-skip-browser-warning", "true");
          if (user?.id) {
            xhr.setRequestHeader("X-User-Id", String(user.id));
          }
          xhr.timeout = 60000;
          xhr.onload = () => {
            xhrRef.current = null;
            try {
              const data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
              if (xhr.status >= 200 && xhr.status < 300) {
                resolve(data);
              } else {
                reject(new Error(data.error || data.detail || "요청 처리 실패 (" + xhr.status + ")"));
              }
            } catch (err) {
              reject(new Error("서버 응답 오류 (" + xhr.status + ")"));
            }
          };
          xhr.onerror = () => {
            xhrRef.current = null;
            reject(new Error("서버에 요청을 못 보냈어요: " + SERVER));
          };
          xhr.ontimeout = () => {
            xhrRef.current = null;
            reject(new Error("서버가 응답하지 않아요 (60초 넘게 기다림): " + SERVER));
          };
          xhr.onabort = () => {
            xhrRef.current = null;
            reject(new Error("업로드가 취소되었어요."));
          };
          xhr.send(form);
        });
      }
      if (unmountedRef.current) {
        if (saved?.token) {
          api(base + "/preview/" + saved.token, "DELETE").catch(() => {});
        }
        return;
      }
      // 이전 임시 파일 삭제
      if (contract?.token) {
        api(base + "/preview/" + contract.token, "DELETE").catch(() => {});
      }
      confirmedRef.current = false;
      draftTokenRef.current = saved.token;
      setContract(saved);
    } catch (e) {
      if (unmountedRef.current) {
        return;
      }
      // 웹 알림
      if (Platform.OS === "web") {
        window.alert("올리기 실패\n" + e.message);
      } else {
        Alert.alert("올리기 실패", e.message);
      }
    } finally {
      if (!unmountedRef.current) {
        setUploading(false);
      }
    }
  }

  // 완료 버튼 눌렀을 때만 최종 저장
  async function confirmSave() {
    if (!contract?.token || uploading || saving) {
      return;
    }
    setSaving(true);
    try {
      await api(base + "/preview/" + contract.token + "/confirm", "POST", undefined, 30000);
      confirmedRef.current = true;
      draftTokenRef.current = null;
      router.back();
    } catch (e) {
      if (Platform.OS === "web") {
        window.alert("저장 실패\n" + e.message);
      } else {
        Alert.alert("저장 실패", e.message);
      }
    } finally {
      if (!unmountedRef.current) {
        setSaving(false);
      }
    }
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title={label + " 올리기"} />

      <ScrollView contentContainerStyle={s.content}>
        {/* PDF 고르기 */}
        <TouchableOpacity style={[s.box, { alignItems: "center", paddingVertical: 20, borderStyle: "dashed", borderColor: "#ccc" }]} onPress={pickFile}>
          <Ionicons name="document-attach-outline" size={28} color={color.main} />
          <Text style={{ fontSize: 14, color: color.text, marginTop: 6 }}>{contract ? "다른 PDF로 바꾸기" : label + " PDF 고르기"}</Text>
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
            <DocPages kind={kind} token={contract.token} count={contract.page_count} />
          </View>
        ) : null}
      </ScrollView>

      <View style={{ padding: 16 }}>
        <TouchableOpacity style={[s.button, (!contract || uploading || saving) && { opacity: 0.4 }]} disabled={!contract || uploading || saving}
          onPress={confirmSave}>
          <Text style={s.buttonText}>{saving ? (isRegistry ? "등기부 저장 중…" : "계약서 저장 중…") : "완료"}</Text>
        </TouchableOpacity>
      </View>
      <BottomBar />
    </SafeAreaView>
  );
}
