// 분리수거
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BottomBar, Header, Text } from "../components/ui";
import { api } from "../constants/api";
import { color, ls as s } from "../constants/styles";

// 캠퍼스별 동
const campuses = [
  { name: "가좌캠퍼스", dong: "가좌동" },
  { name: "칠암캠퍼스", dong: "칠암동" },
];

export default function RecycleScreen() {
  const [dong, setDong] = useState("가좌동");
  const [todayList, setTodayList] = useState([]);
  const [allList, setAllList] = useState([]);
  const [error, setError] = useState("");

  async function load(name) {
    try {
      setTodayList(await api("/api/recycle/today?dong=" + encodeURIComponent(name)));
      setAllList(await api("/api/recycle?dong=" + encodeURIComponent(name)));
      setError("");
    } catch (e) {
      setError("서버에 연결하지 못했어요. (" + e.message + ")");
    }
  }

  // 동별 갱신
  useEffect(function () {
    load(dong);
  }, [dong]);

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="분리수거" />
    <ScrollView style={s.page} contentContainerStyle={s.content}>
      {error !== "" ? <Text style={s.error}>{error}</Text> : null}

      <Text style={s.title}>캠퍼스</Text>
      <View style={s.wrap}>
        {campuses.map(function (campus) {
          const on = dong === campus.dong;
          return (
            <TouchableOpacity key={campus.name} style={[s.chip, on && s.chipOn]} onPress={function () { setDong(campus.dong); }}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{campus.name}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={[s.title, { marginTop: 20 }]}>오늘 버릴 수 있는 것</Text>
      {todayList.length === 0 ? <Text style={s.empty}>오늘은 버리는 날이 아니에요</Text> : null}
      {todayList.map(function (item) {
        return (
          <View key={item.id} style={{ backgroundColor: color.soft, borderRadius: 12, padding: 14, marginBottom: 8 }}>
            <View style={s.row}>
              <Ionicons name="trash" size={16} color={color.green} style={{ marginRight: 6 }} />
              <Text style={[s.big, { fontWeight: "bold", color: color.main }]}>{item.waste_type}</Text>
            </View>
            <Text style={s.small}>{item.time_range}</Text>
          </View>
        );
      })}

      <Text style={[s.title, { marginTop: 20 }]}>요일표</Text>
      {allList.map(function (item) {
        return (
          <View key={item.id} style={s.card}>
            <Text style={s.big}>{item.waste_type}  ·  {item.days}</Text>
            <Text style={s.small}>{item.time_range}</Text>
            {item.how_to ? <Text style={s.small}>{item.how_to}</Text> : null}
          </View>
        );
      })}
    </ScrollView>
      <BottomBar />
    </SafeAreaView>
  );
}
