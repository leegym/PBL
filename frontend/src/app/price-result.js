// 시세 분석 결과 — 채희 님 preAnalyze_최종(run_full_analysis)이 돌려준 JSON을 그대로 받아서 보여 줌
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";

const KEYS = ["region", "deposit", "rent", "area_m2", "build_year", "months", "month"];

// 높으면 빨강, 낮으면 초록, 비슷하면 회색
const TONE = {
  up: { bg: "#fdecec", fg: color.red },
  down: { bg: "#e7f6ee", fg: color.green },
  same: { bg: "#eef0f3", fg: "#555" },
};

function toneOf(diff) {
  if (diff > 0.1) return TONE.up;
  if (diff < -0.1) return TONE.down;
  return TONE.same;
}

// 500.0 → "500", 42.5 → "42.5"
function num(value) {
  return String(Math.round(Number(value) * 100) / 100);
}

// 43.88 → "43.88만 원"
function man(value) {
  return Number(value).toFixed(2) + "만 원";
}

// "202501~202512" → "2025.01~2025.12"
function period(text) {
  return String(text || "").replace(/(\d{4})(\d{2})/g, "$1.$2");
}

// 원인 문장 하나 → 제목 · 금액 배지 · 설명
// 예: "준신축 건물에 속해요. 구축 대비 … 6.41만 원 높아요." → 준신축 건물 / +6.41만 원 / 구축 대비 …
function parseReason(text) {
  const raw = String(text || "").trim();
  const first = raw.match(/^[^.]*?에 속해요\.\s*/);
  let title = "";
  let keepFirst = false;
  let m;
  if (/^건물 연식과 면적을 모두/.test(raw)) {
    title = "연식·면적 종합";
    keepFirst = true; // "준신축, 약간 넓은 편에 속해요"까지 보여 줌
  } else if ((m = raw.match(/^(.+?) 건물에 속해요\./))) {
    title = m[1] + " 건물";
  } else if ((m = raw.match(/^(.+?) 면적 구간에 속해요\./))) {
    title = m[1].replace(/ 편$/, "") + " 면적";
  } else if ((m = raw.match(/^\d+개월\((.+?)\) 계약에 속해요\./))) {
    title = m[1] + " 계약";
  } else if ((m = raw.match(/^(\d+)월 계약에 속해요\./))) {
    title = m[1] + "월 계약";
  }
  const body = title && first && !keepFirst ? raw.slice(first[0].length) : raw;

  // 첫 "X만 원 높아요/낮아요" (평당 "만 원/평"은 빼고)
  let amount = "";
  let tone = TONE.same;
  const diff = raw.match(/(\d+(?:\.\d+)?)만 원 (높아요|낮아요)/);
  if (diff) {
    const up = diff[2] === "높아요";
    amount = (up ? "+" : "−") + diff[1] + "만 원";
    tone = up ? TONE.up : TONE.down;
  } else if (/거의 비슷해요/.test(raw)) {
    amount = "비슷";
  }
  return { title: title, amount: amount, tone: tone, body: body };
}

export default function PriceResult() {
  const params = useLocalSearchParams();
  const input = {};
  KEYS.forEach(function (key) {
    if (params[key] !== undefined && params[key] !== "") input[key] = String(params[key]);
  });
  const query = JSON.stringify(input);

  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);

  useEffect(function () {
    let alive = true;
    api("/api/price-analysis", "POST", JSON.parse(query), 30000)
      .then(function (data) { if (alive) setResult(data); })
      .catch(function (e) { if (alive) setError(e.message); });
    return function () { alive = false; };
  }, [query, tries]);

  function retry() {
    setError("");
    setResult(null);
    setTries(tries + 1);
  }

  if (error || !result) {
    return (
      <SafeAreaView style={s.page} edges={["top"]}>
        <Header back title="월세 비교 결과" />
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
          {error ? (
            <>
              <Text style={{ fontSize: 14, color: color.text, textAlign: "center", lineHeight: 21 }}>{error}</Text>
              <TouchableOpacity style={[s.button, { marginTop: 16, paddingHorizontal: 28 }]} onPress={retry}>
                <Text style={s.buttonText}>다시 시도</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <ActivityIndicator color={color.main} />
              <Text style={{ fontSize: 13, color: color.gray, marginTop: 10 }}>실거래가와 비교하는 중…</Text>
            </>
          )}
        </View>
        <BottomBar />
      </SafeAreaView>
    );
  }

  const metrics = result.metrics || {};
  const given = result.input || {};
  const diff = Number(metrics.diff_from_mean) || 0;
  const tone = toneOf(diff);
  const reasons = ((result.details && result.details.inferred_reasons) || []).slice(0, 3).map(parseReason);

  const tags = [result.region, "보증금 " + num(given.deposit) + " / 월세 " + num(given.rent)];
  if (given.area_m2) tags.push(num(given.area_m2) + "㎡");
  if (given.build_year) tags.push(given.build_year + "년식");
  if (given.months) tags.push(given.months + "개월");

  let heading = "주요 근거";
  let compareTail = "비슷함";
  if (diff > 0.1) {
    heading = "주요 상승 요인";
    compareTail = Math.abs(diff).toFixed(2) + "만 원 높음";
  } else if (diff < -0.1) {
    heading = "주요 하락 요인";
    compareTail = Math.abs(diff).toFixed(2) + "만 원 낮음";
  }
  // 면적·연식 등을 안 넣어서 원인 항목이 없으면 ("추가로 입력한 세부 조건이 없어 …")
  if (!reasons.some(function (r) { return r.title; })) heading = "분석 근거";

  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header back title="월세 비교 결과" />
      <ScrollView contentContainerStyle={s.content}>
        {/* 입력 조건 */}
        <View style={st.tag}>
          <Ionicons name="location" size={14} color={color.main} style={{ marginRight: 5, marginTop: 2 }} />
          <View style={{ flexShrink: 1, flexDirection: "row", flexWrap: "wrap" }}>
            {tags.map(function (tag, i) {
              return <Text key={i} style={st.tagText}>{tag}{i < tags.length - 1 ? " · " : ""}</Text>;
            })}
          </View>
        </View>

        {/* 실질 월 주거비 */}
        <View style={st.card}>
          <Text style={st.cardLabel}>실질 월 주거비</Text>
          <Text style={st.big}>{man(metrics.effective_rent)}</Text>
          <Text style={st.basis}>보증금 {num(given.deposit)} / 월세 {num(given.rent)} 기준</Text>
          {metrics.percentile_high !== null && metrics.percentile_high !== undefined ? (
            <View style={[st.pill, { backgroundColor: tone.bg }]}>
              <Text style={[st.pillText, { color: tone.fg }]}>
                {result.region} 상위 {Number(metrics.percentile_high).toFixed(1)}%
              </Text>
            </View>
          ) : null}
          <View style={st.compare}>
            <Text style={st.compareText}>
              지역 평균({man(metrics.benchmark_mean)}){diff > 0.1 || diff < -0.1 ? "보다 " : "과 "}
              <Text style={{ fontWeight: "bold", color: tone.fg }}>{compareTail}</Text>
            </Text>
          </View>
        </View>

        {/* 주요 요인 */}
        <Text style={[s.sectionTitle, { marginTop: 26, marginBottom: 4 }]}>{heading}</Text>
        {reasons.map(function (r, i) {
          return (
            <View key={i} style={[st.reason, i > 0 && st.divider]}>
              {r.title || r.amount ? (
                <View style={[s.row, { justifyContent: "space-between" }]}>
                  <Text style={st.reasonTitle}>{r.title}</Text>
                  {r.amount ? (
                    <View style={[st.amount, { backgroundColor: r.tone.bg }]}>
                      <Text style={[st.amountText, { color: r.tone.fg }]}>{r.amount}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <Text style={[st.reasonBody, !(r.title || r.amount) && { marginTop: 0 }]}>{r.body}</Text>
            </View>
          );
        })}

        <Text style={st.note}>
          ※ {result.region} 기준({period(result.data_period)} 실거래가 기반). 옵션·관리비·수리 상태·상세 위치 미포함 참고용.
        </Text>
      </ScrollView>
      <BottomBar />
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  tag: { flexDirection: "row", alignSelf: "flex-start", backgroundColor: color.soft, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 14 },
  tagText: { fontSize: 13, color: "#444", lineHeight: 19 },
  card: { borderWidth: 1, borderColor: color.line, borderRadius: 14, padding: 18, backgroundColor: color.bg },
  cardLabel: { fontSize: 13, color: color.gray },
  big: { fontSize: 30, fontWeight: "bold", color: color.text, marginTop: 4 },
  basis: { fontSize: 13, color: color.gray, marginTop: 2 },
  pill: { alignSelf: "flex-start", borderRadius: 14, paddingVertical: 4, paddingHorizontal: 10, marginTop: 12 },
  pillText: { fontSize: 12, fontWeight: "bold" },
  compare: { backgroundColor: color.soft, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 12, marginTop: 14 },
  compareText: { fontSize: 14, color: color.text },
  reason: { paddingVertical: 14 },
  divider: { borderTopWidth: 1, borderTopColor: color.line },
  reasonTitle: { flexShrink: 1, fontSize: 15, fontWeight: "bold", color: color.text, marginRight: 8 },
  amount: { borderRadius: 6, paddingVertical: 3, paddingHorizontal: 8 },
  amountText: { fontSize: 12, fontWeight: "bold" },
  reasonBody: { fontSize: 13, color: "#555", lineHeight: 20, marginTop: 6 },
  note: { fontSize: 12, color: "#999", lineHeight: 18, marginTop: 18 },
});
