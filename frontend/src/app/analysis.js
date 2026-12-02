// 계약서 목록
import { useCallback, useState } from "react";
import { Image, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { api, fileUrl } from "../constants/api";
import { color, s } from "../constants/styles";
import { useAuth } from "../context/AuthContext";

export default function AnalysisList() {
  const { isLoggedIn, requireAuth } = useAuth();
  const [contracts, setContracts] = useState([]);
  const [error, setError] = useState("");

  async function load() {
    if (!isLoggedIn) {
      setContracts([]);
      setError("");
      return;
    }
    try {
      setContracts(await api("/api/contracts"));
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. (" + e.message + ")");
    }
  }

  // 보일 때 갱신
  useFocusEffect(useCallback(function () {
    load();
  }, [isLoggedIn]));

  function goUpload() {
    if (!requireAuth("계약서 업로드")) return;
    router.push("/upload");
  }
  
  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="계약서 분석" />

      <ScrollView contentContainerStyle={s.content}>
        {error !== "" ? <Text style={{ color: color.red, marginBottom: 10 }}>{error}</Text> : null}
        {error === "" && contracts.length === 0 ? (
          <Text style={{ color: "#aaa", marginBottom: 14 }}>아직 올린 계약서가 없어요. ＋를 눌러 계약서 PDF를 올려 보세요.</Text>
        ) : null}

        <View style={s.grid}>
          {/* 추가 카드 */}
          <TouchableOpacity style={s.card} onPress={goUpload}>
            <View style={[s.thumb, { borderStyle: "dashed", borderColor: "#ccc" }]}>
              <Text style={{ fontSize: 40, color: "#bbb" }}>＋</Text>
            </View>
          </TouchableOpacity>
          {contracts.map(function (item) {
            return (
              <TouchableOpacity key={item.id} style={s.card} onPress={function () { router.push("/contract/" + item.id); }}>
                {/* 미리보기 */}
                <View style={[s.thumb, { overflow: "hidden" }]}>
                  <Image source={{ uri: fileUrl("/api/contracts/" + item.id + "/pages/1") }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
                </View>
                <Text style={s.cardTitle} numberOfLines={1}>{item.file_name}</Text>
                <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }}>{item.page_count}쪽</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* <TouchableOpacity style={[s.button, { marginTop: 10 }]} onPress={goUpload}>
          <Text style={s.buttonText}>＋ 계약서 올리기</Text>
        </TouchableOpacity> */}
      </ScrollView>

      <BottomBar />
    </SafeAreaView>
  );
}
