// 시세 분석 입력 (보증금·월세 등을 직접 넣으면 같은 동 실거래가와 비교 — 채희 님 preAnalyze_최종)
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { BottomBar, Header, Text, TextInput } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const BUBBLE = "#fdeeee"; // 안내 말풍선 색 (포인트 색을 옅게)
const EMPTY = { region: "", deposit: "", rent: "", area_m2: "", build_year: "", months: "", month: "" };

function Label(props) {
  return <Text style={{ fontSize: 13, color: color.gray, marginBottom: 6, marginTop: 4 }}>{props.children}</Text>;
}

// 원 → 만 원 글자 (3000000 → "300", 425000 → "42.5")
function manwon(value) {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  return isFinite(n) ? String(Math.round(n / 100) / 100) : "";
}

// 계약 시작일~종료일 → 개월 수 (2026-07-20 ~ 2028-07-19 → 24)
function leaseMonths(start, end) {
  const a = Date.parse(String(start || "").slice(0, 10));
  const b = Date.parse(String(end || "").slice(0, 10));
  if (!isFinite(a) || !isFinite(b) || b <= a) return "";
  return String(Math.max(1, Math.round((b - a) / 86400000 / 30.4375)));
}

// 내 집 정보 → 입력칸 (건축년도는 내 집 정보에 없어서 비워 둠)
function formOfHome(home, regions) {
  const start = String(home.lease_start || "");
  return {
    region: regions.indexOf(home.dong) >= 0 ? home.dong : "",
    deposit: manwon(home.deposit),
    rent: manwon(home.monthly_rent),
    area_m2: home.area_m2 ? String(parseFloat(home.area_m2)) : "",
    build_year: "",
    months: leaseMonths(home.lease_start, home.lease_end),
    month: start.length >= 7 ? String(Number(start.slice(5, 7))) : "",
  };
}

export default function Price() {
  const [regions, setRegions] = useState(null);
  const [regionError, setRegionError] = useState("");
  const [home, setHome] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [problem, setProblem] = useState("");

  useEffect(function () {
    api("/api/price-analysis/regions", "GET", undefined, 15000)
      .then(function (data) { setRegions(data.regions || []); })
      .catch(function (e) { setRegions([]); setRegionError(e.message); });
    api("/api/residences/current")
      .then(function (data) { setHome(data && data.id ? data : null); })
      .catch(function () { setHome(null); });
  }, []);

  function set(key) {
    return function (value) {
      setForm(Object.assign({}, form, { [key]: value }));
      setProblem("");
    };
  }

  // 숫자 칸 (decimal이면 소수점 허용)
  function numberInput(key, placeholder, decimal) {
    return (
      <TextInput style={s.input} placeholder={placeholder} value={form[key]}
        keyboardType={decimal ? "decimal-pad" : "number-pad"}
        onChangeText={function (text) { set(key)(text.replace(decimal ? /[^0-9.]/g : /[^0-9]/g, "")); }} />
    );
  }

  function start() {
    if (!form.region) return setProblem("동을 골라 주세요");
    if (form.deposit === "") return setProblem("보증금을 적어 주세요 (없으면 0)");
    if (form.rent === "") return setProblem("월세를 적어 주세요");
    const params = {};
    Object.keys(form).forEach(function (key) {
      if (form[key] !== "") params[key] = form[key];
    });
    router.push({ pathname: "/price-result", params: params });
  }

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="월세 비교" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {/* 안내 말풍선 */}
          <View style={{ marginBottom: 16 }}>
            <View style={[s.row, { alignItems: "flex-start", backgroundColor: BUBBLE, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14 }]}>
              <Ionicons name="chatbubble-ellipses" size={18} color={color.main} style={{ marginRight: 8, marginTop: 1 }} />
              <Text style={{ flex: 1, fontSize: 14, color: color.text, lineHeight: 21 }}>
                보증금과 월세를 넣으면 같은 동 실거래가와 비교해서 내 월세가 어느 정도인지 알려 드려요.
              </Text>
            </View>
            {/* 말풍선 꼬리 */}
            <View style={{ marginLeft: 24, width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderTopWidth: 10, borderLeftColor: "transparent", borderRightColor: "transparent", borderTopColor: BUBBLE }} />
          </View>

          {home ? (
            <TouchableOpacity style={[s.row, { alignSelf: "flex-start", marginBottom: 12, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, backgroundColor: color.soft }]}
              onPress={function () { setForm(formOfHome(home, regions || [])); setProblem(""); }}>
              <Text style={{ fontSize: 13, color: color.main, fontWeight: "bold" }}>내 집 정보로 채우기</Text>
            </TouchableOpacity>
          ) : null}

          <Label>동 *</Label>
          {regions === null ? (
            <ActivityIndicator color={color.main} style={{ alignSelf: "flex-start", marginBottom: 12 }} />
          ) : regions.length === 0 ? (
            <Text style={{ fontSize: 13, color: color.red, marginBottom: 12 }}>
              {regionError || "아직 분석할 수 있는 동이 없어요"}
            </Text>
          ) : (
            <View style={[s.wrap, { marginBottom: 6 }]}>
              {regions.map(function (name) {
                const on = form.region === name;
                return (
                  <TouchableOpacity key={name} style={[s.chip, on && s.chipOn]} onPress={function () { set("region")(name); }}>
                    <Text style={[s.chipText, on && s.chipTextOn]}>{name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <Label>보증금 (만 원) *</Label>
          {numberInput("deposit", "예: 500", true)}
          <Label>월세 (만 원) *</Label>
          {numberInput("rent", "예: 42", true)}
          <Label>계약 면적 (㎡)</Label>
          {numberInput("area_m2", "예: 26", true)}
          <Label>건축년도</Label>
          {numberInput("build_year", "예: 2018", false)}
          <Label>계약 기간 (개월)</Label>
          {numberInput("months", "예: 12", false)}
          <Label>계약월</Label>
          <View style={[s.wrap, { marginBottom: 6 }]}>
            {MONTHS.map(function (m) {
              const on = form.month === String(m);
              return (
                <TouchableOpacity key={m} style={[s.chip, { minWidth: 48, alignItems: "center" }, on && s.chipOn]}
                  onPress={function () { set("month")(on ? "" : String(m)); }}>
                  <Text style={[s.chipText, on && s.chipTextOn]}>{m}월</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {problem ? <Text style={{ color: color.red, fontSize: 13, marginTop: 4 }}>{problem}</Text> : null}
          <TouchableOpacity style={[s.button, { marginTop: 14 }]} onPress={start}>
            <Text style={s.buttonText}>분석하기</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomBar />
    </SafeAreaView>
  );
}
