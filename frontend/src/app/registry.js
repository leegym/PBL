// 등기부 분석: 위는 부동산 계약서, 아래는 등기부등본
// 줄마다 ＋(올리기)는 왼쪽에 고정, 올린 파일은 오른쪽으로 넘겨 봄
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { BottomBar, Header, Text } from "../components/ui";
import { api, fileUrl } from "../constants/api";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

const CARD_WIDTH = 120;

// PDF 고르기 → 보낼 FormData (취소하면 null)
async function pickPdf() {
  const result = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
  if (result.canceled) {
    return null;
  }
  const file = result.assets[0];
  const form = new FormData();
  if (Platform.OS === "web") {
    form.append("file", file.file, file.name); // 웹 브라우저
  } else {
    form.append("file", new File(file.uri)); // 휴대폰
  }
  form.append("name", file.name); // 원래 이름
  return form;
}

function showError(title, message) {
  if (Platform.OS === "web") {
    window.alert(title + "\n" + message);
  } else {
    Alert.alert(title, message);
  }
}

// 한 줄: 제목 + ＋카드(고정) + 파일 카드들(가로로 넘김)
function Shelf(props) {
  return (
    <View style={{ flex: 1, paddingTop: 14 }}>
      <Text style={[s.sectionTitle, { marginBottom: 10, paddingHorizontal: 16 }]}>{props.title}</Text>
      <View style={{ flexDirection: "row", paddingLeft: 16 }}>
        {/* ＋ 올리기 (고정) */}
        <TouchableOpacity style={{ width: CARD_WIDTH }} onPress={props.onAdd} disabled={props.busy}>
          <View style={[s.thumb, { borderStyle: "dashed", borderColor: "#ccc" }]}>
            {props.busy ? (
              <ActivityIndicator color={color.main} />
            ) : (
              <Text style={{ fontSize: 40, color: "#bbb" }}>＋</Text>
            )}
          </View>
          <Text style={[s.cardTitle, { color: color.gray }]} numberOfLines={1}>{props.busy ? "올리는 중…" : props.addLabel}</Text>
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
                </View>
                <Text style={[s.cardTitle, selected && { color: color.main, fontWeight: "bold" }]} numberOfLines={1}>{item.file_name}</Text>
                <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }}>{item.page_count}쪽</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

export default function Registry() {
  const { isLoggedIn, requireAuth } = useAuth();
  const [contracts, setContracts] = useState([]); // 부동산 계약서
  const [registries, setRegistries] = useState([]); // 등기부등본
  const [busy, setBusy] = useState(""); // 올리는 중인 줄: "contract" | "registry"
  const [error, setError] = useState("");
  const [contractId, setContractId] = useState(null); // 고른 계약서 (1개)
  const [registryId, setRegistryId] = useState(null); // 고른 등기부 (1개)
  const [analyzing, setAnalyzing] = useState(false);

  async function load() {
    if (!isLoggedIn) {
      setContracts([]);
      setRegistries([]);
      setError("");
      return;
    }
    try {
      const c = await api("/api/contracts");
      const r = await api("/api/registries");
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

  // 보일 때 갱신
  useFocusEffect(useCallback(function () {
    load();
  }, [isLoggedIn]));

  // PDF 올리기 (kind: "contract" | "registry")
  async function add(kind) {
    if (!requireAuth("등기부 분석")) return;
    if (busy) return;
    const form = await pickPdf();
    if (!form) return;

    setBusy(kind);
    try {
      await api(kind === "contract" ? "/api/contracts" : "/api/registries", "POST", form);
      await load(); // 새 파일이 ＋ 바로 옆에 나옴
    } catch (e) {
      showError("올리기 실패", e.message);
    }
    setBusy("");
  }

  // 같은 걸 다시 누르면 해제, 다른 걸 누르면 교체 (줄마다 1개만)
  function toggle(setter, id) {
    setter(function (prev) { return prev === id ? null : id; });
  }

  const canAnalyze = contractId !== null && registryId !== null && !analyzing;

  // 분석하기: 등기부를 계약서에 연결 → 계약서 분석 요청 → 결과 화면
  async function analyze() {
    if (!canAnalyze) return;
    setAnalyzing(true);
    try {
      await api("/api/registries/" + registryId + "/contract", "POST", { contract_id: contractId });
      const contract = contracts.find(function (x) { return x.id === contractId; });
      if (!contract || contract.status === "pending" || contract.status === "failed") {
        await api("/api/contracts/" + contractId + "/analyze", "POST");
      }
      router.push("/analysis-result/" + contractId);
    } catch (e) {
      showError("분석 요청 실패", e.message);
    }
    setAnalyzing(false);
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="등기부 분석" />
      {error !== "" ? <Text style={{ color: color.red, fontSize: 12, paddingHorizontal: 16, paddingTop: 8 }}>{error}</Text> : null}

      <Shelf title="부동산 계약서" addLabel="계약서 올리기" empty="올린 계약서가 없어요" api="/api/contracts"
        items={contracts} busy={busy === "contract"} selectedId={contractId}
        onAdd={function () { add("contract"); }}
        onSelect={function (item) { toggle(setContractId, item.id); }}
        onOpen={function (item) { router.push("/contract/" + item.id); }} />

      <View style={{ height: 1, backgroundColor: color.line, marginHorizontal: 16 }} />

      <Shelf title="등기부등본" addLabel="등기부 올리기" empty="올린 등기부가 없어요" api="/api/registries"
        items={registries} busy={busy === "registry"} selectedId={registryId}
        onAdd={function () { add("registry"); }}
        onSelect={function (item) { toggle(setRegistryId, item.id); }}
        onOpen={function (item) { router.push("/registry-view/" + item.id); }} />

      {/* 분석 버튼: 계약서 1개 + 등기부 1개를 골랐을 때만 */}
      <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
        <Text style={{ fontSize: 12, color: color.gray, textAlign: "center", marginBottom: 8 }}>
          {"계약서 " + (contractId !== null ? "1" : "0") + "/1 · 등기부 " + (registryId !== null ? "1" : "0") + "/1 선택"}
        </Text>
        <TouchableOpacity style={[s.button, !canAnalyze && { opacity: 0.4 }]} disabled={!canAnalyze} onPress={analyze}>
          {analyzing ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>분석하기</Text>}
        </TouchableOpacity>
      </View>

      <BottomBar />
    </SafeAreaView>
  );
}
