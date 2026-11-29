// 계약서 보기
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { DocPages, Header, Text } from "../../components/ui";
import { api, fileUrl } from "../../constants/api";
import { color, s } from "../../constants/styles";

export default function ContractScreen() {
  const params = useLocalSearchParams();
  const id = params.id;

  const [contract, setContract] = useState(null);
  const [error, setError] = useState("");

  useEffect(function () {
    async function load() {
      try {
        setContract(await api("/api/contracts/" + id));
        setError("");
      } catch (e) {
        setError(e.message);
      }
    }
    load();
  }, [id]);

  function remove() {
    Alert.alert("계약서를 삭제할까요?", contract.file_name, [
      { text: "취소" },
      {
        text: "삭제",
        style: "destructive",
        onPress: async function () {
          try {
            await api("/api/contracts/" + id, "DELETE");
            router.back();
          } catch (e) {
            Alert.alert("삭제 실패", e.message);
          }
        },
      },
    ]);
  }

  // 원본 열기
  function openOriginal() {
    Linking.openURL(fileUrl("/api/contracts/" + id + "/file"));
  }

  // 삭제 버튼
  let deleteButton = null;
  if (contract) {
    deleteButton = (
      <TouchableOpacity onPress={remove} style={{ padding: 4 }}>
        <Ionicons name="trash-outline" size={21} color={color.text} />
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title={contract ? contract.file_name : "계약서"} right={deleteButton} />

      <ScrollView contentContainerStyle={s.content}>
        {error !== "" ? <Text style={{ color: color.red }}>{error}</Text> : null}

        {contract ? (
          <View>
            <Text style={{ fontSize: 12, color: color.gray }}>계약서 · {contract.page_count}쪽</Text>

            <TouchableOpacity style={[s.box, s.row, { justifyContent: "center", paddingVertical: 10, marginTop: 12 }]} onPress={openOriginal}>
              <Ionicons name="open-outline" size={16} color={color.text} style={{ marginRight: 6 }} />
              <Text style={{ fontSize: 14, color: color.text }}>원본 파일 열기 (크게 보기)</Text>
            </TouchableOpacity>

            {/* 미리보기 */}
            <Text style={[s.sectionTitle, { marginTop: 24, marginBottom: 10 }]}>미리보기</Text>
            <DocPages id={contract.id} count={contract.page_count} />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
