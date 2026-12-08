// 등기부 분석: 위는 부동산 계약서, 아래는 등기부등본
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { api, fileUrl } from "../constants/api";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

const CARD_WIDTH = 120;

export default function Registry() {
  const { isLoggedIn, requireAuth } = useAuth();
  const [contracts, setContracts] = useState([]); // 부동산 계약서
  const [registries, setRegistries] = useState([]); // 등기부등본
  const [error, setError] = useState("");
  const [contractId, setContractId] = useState(null); // 고른 계약서 (1개)
  const [registryId, setRegistryId] = useState(null); // 고른 등기부 (1개)
  const [analyzing, setAnalyzing] = useState(false);
  const processingRef = useRef(false);

  async function load() {
    if (!isLoggedIn) {
      setContracts([]);
      setRegistries([]);
      setError("");
      processingRef.current = false;
      return;
    }
    try {
      const c = await api("/api/contracts");
      const r = await api("/api/registries");
      processingRef.current =
        c.some(function (x) { return x.status === "processing"; }) ||
        r.some(function (x) { return x.status === "processing"; });
      setContracts(c);
      setRegistries(r);
      // 지워진 항목은 선택 해제
      setContractId(function (id) { return c.some(function (x) { return x.id === id; }) ? id : null; });
      setRegistryId(function (id) { return r.some(function (x) { return x.id === id; }) ? id : null; });
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. (" + e.message + ")");
    }
  }

  // 보일 때 갱신 + 읽는 중인 문서가 있으면 3초마다 확인
  useFocusEffect(useCallback(function () {
    load();
    const timer = setInterval(function () {
      if (processingRef.current) load();
    }, 3000);
    return function () { clearInterval(timer); };
  }, [isLoggedIn]));

  // 올리기 화면으로 이동 (계약서: /upload, 등기부: /upload?type=registry)
  function goUpload(kind) {
    const label = kind === "registry" ? "등기부 업로드" : "계약서 업로드";
    if (!requireAuth(label)) return;
    router.push(kind === "registry" ? "/upload?type=registry" : "/upload");
  }

  function showError(title, message) {
    if (Platform.OS === "web") {
      window.alert(title + "\n" + message);
    } else {
      Alert.alert(title, message);
    }
  }

  // 같은 걸 다시 누르면 해제, 다른 걸 누르면 교체 (줄마다 1개만)
  function toggle(setter, id) {
    setter(function (prev) { return prev === id ? null : id; });
  }

  const canAnalyze = contractId !== null && registryId !== null && !analyzing;

  // 비교하기: 등기부를 계약서에 연결하고 OCRcomparison 교차 점검 화면으로 이동
  async function analyze() {
    if (!canAnalyze) return;
    setAnalyzing(true);
    try {
      await api("/api/registries/" + registryId + "/compare", "POST", { contract_id: contractId });
      router.push("/registry-compare?contractId=" + contractId + "&registryId=" + registryId);
    } catch (e) {
      showError("비교 요청 실패", e.message);
    }
    setAnalyzing(false);
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="등기부·계약서 비교" />
      {error !== "" ? <Text style={{ color: color.red, fontSize: 12, paddingHorizontal: 16, paddingTop: 8 }}>{error}</Text> : null}

      {/* 부동산 계약서 */}
      <Shelf
        title="부동산 계약서"
        empty="올린 계약서가 없어요"
        api="/api/contracts"
        items={contracts}
        selectedId={contractId}
        onAdd={function () { goUpload("contract"); }}
        onSelect={function (item) { toggle(setContractId, item.id); }}
        onOpen={function (item) { router.push("/contract/" + item.id + "?from=registry"); }}
      />

      <View style={{ height: 1, backgroundColor: color.line, marginHorizontal: 16 }} />

      {/* 등기부등본 */}
      <Shelf
        title="등기부등본"
        empty="올린 등기부가 없어요"
        api="/api/registries"
        items={registries}
        selectedId={registryId}
        onAdd={function () { goUpload("registry"); }}
        onSelect={function (item) { toggle(setRegistryId, item.id); }}
        onOpen={function (item) { router.push("/registry-view/" + item.id); }}
      />

      {/* 비교 버튼: 계약서 1개 + 등기부 1개를 골랐을 때만 */}
      <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
        <Text style={{ fontSize: 12, color: color.gray, textAlign: "center", marginBottom: 8 }}>
          {"계약서 " + (contractId !== null ? "1" : "0") + "/1 · 등기부 " + (registryId !== null ? "1" : "0") + "/1 선택"}
        </Text>
        <TouchableOpacity style={[s.button, !canAnalyze && { opacity: 0.4 }]} disabled={!canAnalyze} onPress={analyze}>
          {analyzing ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>비교하기</Text>}
        </TouchableOpacity>
      </View>

      <BottomBar />
    </SafeAreaView>
  );
}

// 한 줄: 제목 + ＋카드(고정) + 파일 카드들(가로로 넘김)
function Shelf(props) {
  return (
    <View style={{ flex: 1, paddingTop: 14 }}>
      <Text style={[s.sectionTitle, { marginBottom: 10, paddingHorizontal: 16 }]}>{props.title}</Text>
      <View style={{ flexDirection: "row", paddingLeft: 16 }}>
        {/* 추가 카드 */}
        <TouchableOpacity style={{ width: CARD_WIDTH }} onPress={props.onAdd}>
          <View style={[s.thumb, { borderStyle: "dashed", borderColor: "#ccc" }]}>
            <Text style={{ fontSize: 40, color: "#bbb" }}>＋</Text>
          </View>
        </TouchableOpacity>

        {/* 올린 파일 (최신이 왼쪽, 오른쪽으로 넘김) */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ paddingRight: 16 }}>
          {props.items.length === 0 ? (
            <View style={{ height: 150, justifyContent: "center", marginLeft: 14 }}>
              <Text style={{ fontSize: 13, color: "#aaa" }}>{props.empty}</Text>
            </View>
          ) : null}
          {props.items.map(function (item) {
            const selected = props.selectedId === item.id;
            return (
              <TouchableOpacity key={item.id} style={{ width: CARD_WIDTH, marginLeft: 10 }}
                disabled={!props.onOpen} onPress={function () { props.onOpen(item); }}>
                {/* 미리보기 */}
                <View style={[s.thumb, { overflow: "hidden" }, selected && { borderColor: color.main, borderWidth: 2 }]}>
                  <Image
                    source={{ uri: fileUrl(props.api + "/" + item.id + "/pages/1"), headers: { "ngrok-skip-browser-warning": "true" } }}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode="cover"
                  />
                  {/* 선택 동그라미 (카드를 누르면 보기, 동그라미를 누르면 선택) */}
                  <TouchableOpacity onPress={function () { props.onSelect(item); }} hitSlop={10}
                    style={{ position: "absolute", top: 6, right: 6, backgroundColor: "#fff", borderRadius: 13 }}>
                    <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={26} color={selected ? color.main : "#bbb"} />
                  </TouchableOpacity>
                  {item.status === "processing" ? (
                    <View style={{ position: "absolute", bottom: 6, left: 6, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 }}>
                      <Text style={{ fontSize: 10, color: "#fff" }}>읽는 중</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[s.cardTitle, selected && { color: color.main, fontWeight: "bold" }]} numberOfLines={1}>{item.file_name}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}
