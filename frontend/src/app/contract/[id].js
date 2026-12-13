// 계약서 보기
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { Alert, Linking, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { DocPages, Header, Text } from "../../components/ui";
import { api, fileUrl } from "../../constants/api";
import { isAnalyzed, isAnalyzing } from "../../constants/analysis";
import { color, s } from "../../constants/styles";

export default function ContractScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const hideAnalyze = params.from === "registry";

  const [contract, setContract] = useState(null);
  const [error, setError] = useState("");

  // 보일 때마다 갱신 (분석 상태가 바뀌었을 수 있음)
  useFocusEffect(useCallback(function () {
    if (!id) return;
    async function load() {
      try {
        const data = await api("/api/contracts/" + id);
        if (!data || !data.id) throw new Error("계약서 정보를 불러올 수 없습니다.");
        setContract(data);
        setError("");
      } catch (e) {
        setError(e.message || "불러오기 실패");
      }
    }
    load();
  }, [id]));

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
    try {
      const url = fileUrl("/api/contracts/" + id + "/file");
      if (!url) return;
      Linking.openURL(url).catch(function () {
        Alert.alert("열기 실패", "원본 파일을 열 수 없습니다.");
      });
    } catch (e) {
      Alert.alert("열기 실패", e.message);
    }
  }

  // 분석하기 → 계약서 읽기(OCR·파싱) + 특약 위험 분석 → 읽은 결과 화면 (위험 분석 결과는 거기서 보러 감)
  async function analyze() {
    try {
      if (contract.status === "pending" || contract.status === "failed") {
        const res = await api("/api/contracts/" + id + "/analyze", "POST");
        setContract(Object.assign({}, contract, { status: res.status }));
      }
      router.push("/contract-info/" + id);
    } catch (e) {
      Alert.alert("분석 요청 실패", e.message);
    }
  }

  // 오른쪽 위 버튼 (분석하기 + 삭제)
  let headerButtons = null;
  if (contract) {
    let label = "분석하기";
    if (isAnalyzing(contract.status)) {
      label = "분석 중";
    } else if (isAnalyzed(contract.status)) {
      label = "분석 결과";
    }
    headerButtons = (
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {!hideAnalyze ? (
          <TouchableOpacity onPress={analyze} style={{ backgroundColor: color.main, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6, marginRight: 8 }}>
            <Text style={{ fontSize: 12, fontWeight: "bold", color: "#fff" }}>{label}</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity onPress={remove} style={{ padding: 4 }}>
          <Ionicons name="trash-outline" size={21} color={color.text} />
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title={contract ? contract.file_name : "계약서"} right={headerButtons} />

      <ScrollView contentContainerStyle={s.content}>
        {error !== "" ? <Text style={{ color: color.red }}>{error}</Text> : null}

        {contract ? (
          <View>
            <Text style={{ fontSize: 12, color: color.gray }}>계약서 · {contract.page_count || 0}쪽</Text>

            <Text style={[s.sectionTitle, { marginTop: 24, marginBottom: 10 }]}>미리보기</Text>
            {Number(contract.page_count) > 0 ? <DocPages id={contract.id} count={Number(contract.page_count)} /> : null}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}