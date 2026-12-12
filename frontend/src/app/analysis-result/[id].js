// 계약서 분석 결과
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import Notice from "../../components/Notice";
import { Header, Text } from "../../components/ui";
import { api } from "../../constants/api";
import { isAnalyzed, isAnalyzing, LEVELS } from "../../constants/analysis";
import { color, s } from "../../constants/styles";

// 법령 이름 (RAG 근거는 law_label, 규칙표 근거는 law_name + law_type: "주택임대차보호법 시행령")
function lawName(e) {
  if (e.law_label) return e.law_label;
  if (!e.law_name) return "";
  return e.law_type && e.law_type !== "법률" ? e.law_name + " " + e.law_type : e.law_name;
}

// 근거 글자로 (법령 목록 [{law_label 또는 law_name, article_no, point}] 또는 글자)
function evidenceText(evidence) {
  if (!evidence) return "";
  const list = Array.isArray(evidence) ? evidence : [evidence];
  return list.map(function (e) {
    if (typeof e === "string") return e;
    if (e && typeof e === "object") {
      const head = [lawName(e), e.article_no].filter(Boolean).join(" ");
      if (head) return e.point ? head + " - " + e.point : head;
      return Object.values(e).filter(function (v) { return typeof v === "string"; }).join(" ");
    }
    return String(e);
  }).filter(Boolean).join("\n");
}

// 등급 배지
function Badge(props) {
  const lv = LEVELS[props.level] || LEVELS.normal;
  return (
    <View style={{ backgroundColor: lv.bg, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
      <Text style={{ fontSize: 12, fontWeight: "bold", color: lv.fg }}>{lv.name}</Text>
    </View>
  );
}

// 펼친 칸 한 줄 (의견 / 위험도 / 근거)
function InfoRow(props) {
  return (
    <View style={{ flexDirection: "row", marginTop: 10 }}>
      <View style={{ backgroundColor: "#e6e8eb", borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, alignSelf: "flex-start", width: 64, alignItems: "center" }}>
        <Text style={{ fontSize: 12, color: "#333" }}>{props.label}</Text>
      </View>
      <Text style={{ flex: 1, fontSize: 13, color: color.text, marginLeft: 10, lineHeight: 20 }}>{props.text}</Text>
    </View>
  );
}

// 특약 하나 (누르면 펼침)
function Finding(props) {
  const f = props.item;
  const lv = LEVELS[f.level] || LEVELS.normal;
  const basis = evidenceText(f.evidence);
  return (
    <View style={[s.box, { marginBottom: 10, overflow: "hidden" }]}>
      <TouchableOpacity style={[s.row, { padding: 14 }, props.open && { backgroundColor: color.soft }]} onPress={props.onToggle}>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: "bold", color: color.text, lineHeight: 20 }}>{props.no}. {f.target_clause}</Text>
        {props.open ? null : <View style={{ marginLeft: 8 }}><Badge level={f.level} /></View>}
        <Ionicons name={props.open ? "chevron-up" : "chevron-down"} size={18} color={color.text} style={{ marginLeft: 8 }} />
      </TouchableOpacity>
      {props.open ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 14, paddingTop: 4 }}>
          <InfoRow label="의견" text={f.body} />
          <InfoRow label="위험도" text={lv.dot + " " + lv.name + (f.title ? " (" + f.title + ")" : "")} />
          {basis ? <InfoRow label="근거" text={basis} /> : null}
          {f.fix_suggestion ? <InfoRow label="수정 제안" text={f.fix_suggestion} /> : null}
        </View>
      ) : null}
    </View>
  );
}

export default function AnalysisResult() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [openIds, setOpenIds] = useState({}); // 펼친 특약

  const load = useCallback(async function () {
    if (!id) return;
    try {
      const result = await api("/api/contracts/" + id + "/analysis");
      setData(result);
      setError("");
      // 처음엔 첫 특약만 펼침
      if (result.findings && result.findings.length > 0) {
        const firstId = result.findings[0].id;
        setOpenIds(function (prev) {
          return Object.keys(prev).length > 0 ? prev : { [firstId]: true };
        });
      }
    } catch (e) {
      setError(e.message || "불러오기 실패");
    }
  }, [id]);

  // 보일 때마다 갱신
  useFocusEffect(useCallback(function () {
    load();
  }, [load]));

  // 분석 중이면 5초마다 다시 확인
  const analyzing = data && isAnalyzing(data.status);
  useEffect(function () {
    if (!analyzing) return;
    const timer = setInterval(load, 5000);
    return function () { clearInterval(timer); };
  }, [analyzing, load]);

  // 분석 (다시) 요청
  async function requestAnalysis() {
    try {
      await api("/api/contracts/" + id + "/analyze", "POST");
      load();
    } catch (e) {
      Alert.alert("분석 요청 실패", e.message);
    }
  }

  function toggle(findingId) {
    setOpenIds(Object.assign({}, openIds, { [findingId]: !openIds[findingId] }));
  }

  let body = null;
  if (error !== "") {
    body = <Text style={{ color: color.red }}>{error}</Text>;
  } else if (!data) {
    body = <ActivityIndicator color={color.main} style={{ marginTop: 40 }} />;
  } else if (analyzing) {
    body = <Notice loading title="계약서를 분석하고 있어요" />;
  } else if (data.status === "failed") {
    body = <Notice icon="alert-circle-outline" title="분석에 실패했어요" body="잠시 후 다시 시도해 주세요." button="다시 분석하기" onPress={requestAnalysis} />;
  } else if (!isAnalyzed(data.status) || data.overall_level === null) {
    // 읽기만 하고 위험 분석은 안 한 계약서도 여기서 분석 (등기부 비교에서 읽은 계약서 등)
    body = <Notice icon="document-text-outline" title="아직 위험 분석을 하지 않은 계약서예요" button="분석하기" onPress={requestAnalysis} />;
  } else {
    body = (
      <View>
        {/* 등급별 특약 수 */}
        <View style={[s.box, { padding: 16, alignItems: "center", marginBottom: 22 }]}>
          <View style={s.row}>
            {["risk", "caution", "normal"].map(function (level) {
              const lv = LEVELS[level];
              return (
                <View key={level} style={[s.row, { backgroundColor: lv.bg, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, marginHorizontal: 4 }]}>
                  <Ionicons name={lv.icon} size={13} color={lv.fg} />
                  <Text style={{ fontSize: 13, fontWeight: "bold", color: lv.fg, marginLeft: 4 }}>{lv.name} {data.counts[level]}</Text>
                </View>
              );
            })}
          </View>
        </View>

        {/* 특약 분석 */}
        <Text style={[s.sectionTitle, { marginBottom: 12 }]}>특약 분석</Text>
        {data.findings.length === 0 ? <Text style={{ color: "#aaa" }}>분석된 특약이 없어요</Text> : null}
        {data.findings.map(function (item, i) {
          return <Finding key={item.id} item={item} no={i + 1} open={!!openIds[item.id]} onToggle={function () { toggle(item.id); }} />;
        })}
      </View>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title="계약서 분석 결과" />
      <ScrollView contentContainerStyle={s.content}>
        {data ? <Text style={{ fontSize: 12, color: color.gray, marginBottom: 12 }} numberOfLines={1}>{data.file_name}</Text> : null}
        {body}
      </ScrollView>
    </SafeAreaView>
  );
}
