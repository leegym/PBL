// 계약서 분석 결과
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { Header, Text } from "../../components/ui";
import { api } from "../../constants/api";
import { isAnalyzing, LEVELS, OVERALL } from "../../constants/analysis";
import { color, s } from "../../constants/styles";

// 근거 글자로 (법령 목록 [{law_label, article_no, point}] 또는 글자)
function evidenceText(evidence) {
  if (!evidence) return "";
  const list = Array.isArray(evidence) ? evidence : [evidence];
  return list.map(function (e) {
    if (typeof e === "string") return e;
    if (e && typeof e === "object") {
      const head = [e.law_label, e.article_no].filter(Boolean).join(" ");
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

// 가운데 안내 칸 (분석 중 / 실패 등)
function Notice(props) {
  return (
    <View style={[s.box, { padding: 24, alignItems: "center" }]}>
      {props.loading ? <ActivityIndicator color={color.main} /> : <Ionicons name={props.icon} size={30} color={color.main} />}
      <Text style={{ fontSize: 16, fontWeight: "bold", color: color.text, marginTop: 10 }}>{props.title}</Text>
      {props.body ? <Text style={{ fontSize: 13, color: color.gray, marginTop: 6, textAlign: "center", lineHeight: 20 }}>{props.body}</Text> : null}
      {props.button ? (
        <TouchableOpacity style={[s.button, { marginTop: 16, paddingHorizontal: 28 }]} onPress={props.onPress}>
          <Text style={s.buttonText}>{props.button}</Text>
        </TouchableOpacity>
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

  async function load() {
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
  }

  useEffect(function () {
    if (id) load();
  }, [id]);

  // 분석 중이면 5초마다 다시 확인
  const analyzing = data && isAnalyzing(data.status);
  useEffect(function () {
    if (!analyzing) return;
    const timer = setInterval(load, 5000);
    return function () { clearInterval(timer); };
  }, [analyzing]);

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
    body = <Notice loading title="분석 중이에요"
      body={"분석이 끝나면 이 화면에 결과가 나와요.\n화면을 나가도 마이페이지 '파일별 분석 진행 현황'에서 확인할 수 있어요."} />;
  } else if (data.status === "failed") {
    body = <Notice icon="alert-circle-outline" title="분석에 실패했어요" body="잠시 후 다시 시도해 주세요." button="다시 분석하기" onPress={requestAnalysis} />;
  } else if (data.status !== "completed") {
    body = <Notice icon="document-text-outline" title="아직 분석하지 않은 계약서예요" button="분석하기" onPress={requestAnalysis} />;
  } else {
    const overall = OVERALL[data.overall_level];
    body = (
      <View>
        {/* 종합 위험도 */}
        <View style={[s.box, { padding: 18, alignItems: "center", marginBottom: 22 }]}>
          <Text style={{ fontSize: 21, fontWeight: "bold", color: color.text }}>
            {overall ? overall.emoji + " " : ""}종합 위험도: <Text style={{ fontSize: 21, fontWeight: "bold", color: overall ? overall.color : color.gray }}>{overall ? overall.name : "-"}</Text>
          </Text>
          <View style={[s.row, { marginTop: 12 }]}>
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
