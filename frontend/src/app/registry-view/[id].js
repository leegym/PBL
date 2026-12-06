// 등기부 보기 (계약서 보기와 같은 모양)
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { Alert, ScrollView, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { DocPages, Header, Text } from "../../components/ui";
import { api } from "../../constants/api";
import { color, s } from "../../constants/styles";

export default function RegistryScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  const [registry, setRegistry] = useState(null);
  const [error, setError] = useState("");

  // 보일 때마다 갱신
  useFocusEffect(useCallback(function () {
    if (!id) return;
    async function load() {
      try {
        const data = await api("/api/registries/" + id);
        if (!data || !data.id) throw new Error("등기부 정보를 불러올 수 없습니다.");
        setRegistry(data);
        setError("");
      } catch (e) {
        setError(e.message || "불러오기 실패");
      }
    }
    load();
  }, [id]));

  function remove() {
    Alert.alert("등기부를 삭제할까요?", registry.file_name, [
      { text: "취소" },
      {
        text: "삭제",
        style: "destructive",
        onPress: async function () {
          try {
            await api("/api/registries/" + id, "DELETE");
            router.back();
          } catch (e) {
            Alert.alert("삭제 실패", e.message);
          }
        },
      },
    ]);
  }

  // 오른쪽 위 삭제 버튼
  let deleteButton = null;
  if (registry) {
    deleteButton = (
      <TouchableOpacity onPress={remove} style={{ padding: 4 }}>
        <Ionicons name="trash-outline" size={21} color={color.text} />
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title={registry ? registry.file_name : "등기부"} right={deleteButton} />

      <ScrollView contentContainerStyle={s.content}>
        {error !== "" ? <Text style={{ color: color.red }}>{error}</Text> : null}

        {registry ? (
          <>
            <Text style={{ fontSize: 12, color: color.gray }}>등기부등본 · {registry.page_count || 0}쪽</Text>

            <Text style={[s.sectionTitle, { marginTop: 24, marginBottom: 10 }]}>미리보기</Text>
            {Number(registry.page_count) > 0 ? (
              <DocPages kind="registries" id={registry.id} count={Number(registry.page_count)} />
            ) : (
              <Text style={{ color: "#aaa" }}>이 PC 서버에 PDF 파일이 없어서 미리보기를 못 보여줘요.</Text>
            )}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
