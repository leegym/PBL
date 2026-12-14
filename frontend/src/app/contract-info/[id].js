// 계약서 읽은 결과 (분석하기 → OCR·파싱으로 읽은 항목) + 내 집 정보에 넣을지 고르기
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import Notice from "../../components/Notice";
import { Header, Text } from "../../components/ui";
import { api } from "../../constants/api";
import { isAnalyzed, isAnalyzing, OVERALL } from "../../constants/analysis";
import { day, isHidden, text, won } from "../../constants/format";
import { syncAlarms } from "../../constants/notify";
import { color, s } from "../../constants/styles";

const SKIP_KEY = "@home_skip_"; // + 계약서 번호: 내 집 정보에 '안 넣기'를 고른 계약서

// 한 줄 (이름 왼쪽, 값 오른쪽)
function Row(props) {
  return (
    <View style={[s.listItem, s.row, { paddingVertical: 12, alignItems: "flex-start" }]}>
      <Text style={{ width: 90, fontSize: 14, color: color.gray }}>{props.label}</Text>
      <Text style={{ flex: 1, fontSize: 14, color: color.text, textAlign: "right", lineHeight: 20 }}>{props.value}</Text>
    </View>
  );
}

function Section(props) {
  return (
    <View>
      <Text style={[s.sectionTitle, { fontSize: 15, marginTop: 22, marginBottom: 2 }]}>{props.title}</Text>
      {props.children}
    </View>
  );
}

// 내 집 정보 칸: 이미 넣었으면 보러·고치러 가기, 아직이면 넣을지 고르는 버튼 (자동으로는 안 넣음)
function HomeBanner(props) {
  const { data, skipped, busy, onFill, onSkip } = props;
  if (data.residence) {
    // 못 읽은 값이 있으면 기본값(주소 빈칸·월세 0원·계약 기간 2년)으로 넣었으니 고치라고 안내
    const fix = data.home_problem && data.residence.is_current;
    return (
      <TouchableOpacity style={[s.box, s.row, { padding: 14, backgroundColor: color.soft }]}
        onPress={function () { router.push(fix ? "/home-edit" : "/mypage"); }}>
        <Ionicons name="home" size={20} color={color.main} />
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={{ fontSize: 14, color: color.text }}>내 집 정보</Text>
          {data.home_problem ? (
            <Text style={{ fontSize: 12, color: color.orange, marginTop: 4 }}>{data.home_problem} 기본값으로 넣었어요. 확인해 주세요</Text>
          ) : null}
        </View>
        <Text style={{ fontSize: 13, fontWeight: "bold", color: color.main, marginLeft: 8 }}>{fix ? "고치러 가기 ›" : "보러 가기 ›"}</Text>
      </TouchableOpacity>
    );
  }
  // '안 넣기'를 골랐으면 작게 (마음이 바뀌면 다시 넣을 수 있게)
  if (skipped) {
    return (
      <View style={[s.box, s.row, { padding: 14, backgroundColor: color.soft }]}>
        <Ionicons name="home-outline" size={20} color={color.gray} />
        <Text style={{ flex: 1, fontSize: 14, color: color.gray, marginLeft: 8 }}>내 집 정보에 넣지 않았어요</Text>
        <TouchableOpacity onPress={onFill} disabled={busy} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Text style={{ fontSize: 13, fontWeight: "bold", color: color.main }}>{busy ? "넣는 중…" : "넣기 ›"}</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return (
    <View style={[s.box, { padding: 14, backgroundColor: color.soft }]}>
      <View style={[s.row, { alignItems: "flex-start" }]}>
        <Ionicons name="home" size={20} color={color.main} />
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={{ fontSize: 14, fontWeight: "bold", color: color.text }}>이 계약서 내용을 내 집 정보에 넣을까요?</Text>
          {data.other_home ? (
            <Text style={{ fontSize: 12, color: color.orange, marginTop: 4 }}>지금 내 집 정보는 이 계약서 집으로 바뀌어요</Text>
          ) : null}
          {data.home_problem ? (
            <Text style={{ fontSize: 12, color: color.orange, marginTop: 4 }}>{data.home_problem} 그 항목은 기본값으로 넣어요</Text>
          ) : null}
        </View>
      </View>
      <View style={[s.row, { marginTop: 12 }]}>
        <TouchableOpacity style={{ flex: 1, borderRadius: 20, paddingVertical: 10, alignItems: "center", backgroundColor: "#e6e8eb" }}
          onPress={onSkip} disabled={busy}>
          <Text style={{ fontSize: 14, fontWeight: "bold", color: "#555" }}>안 넣기</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[{ flex: 1, marginLeft: 8, borderRadius: 20, paddingVertical: 10, alignItems: "center", backgroundColor: color.main }, busy && { opacity: 0.6 }]}
          onPress={onFill} disabled={busy}>
          <Text style={{ fontSize: 14, fontWeight: "bold", color: "#fff" }}>{busy ? "넣는 중…" : "넣기"}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export default function ContractInfo() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState(false); // 내 집 정보에 '안 넣기'를 골랐는지 (폰에 기억)
  const [filling, setFilling] = useState(false);

  useEffect(function () {
    if (!id) return;
    AsyncStorage.getItem(SKIP_KEY + id)
      .then(function (value) { setSkipped(value === "1"); })
      .catch(function () {});
  }, [id]);

  const load = useCallback(async function () {
    if (!id) return;
    try {
      setData(await api("/api/contracts/" + id + "/parsed"));
      setError("");
    } catch (e) {
      setError(e.message || "불러오기 실패");
    }
  }, [id]);

  // 보일 때마다 갱신
  useFocusEffect(useCallback(function () {
    load();
  }, [load]));

  // 읽는 중이면 5초마다 다시 확인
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

  // 내 집 정보에 넣기 → 폰 알림(월세 납입일·퇴실·전입신고)도 새 내 집 정보로 다시 예약
  async function fillHome() {
    if (filling) return;
    setFilling(true);
    try {
      await api("/api/contracts/" + id + "/residence", "POST");
      setSkipped(false);
      AsyncStorage.removeItem(SKIP_KEY + id).catch(function () {});
      syncAlarms();
      await load();
    } catch (e) {
      Alert.alert("내 집 정보에 넣지 못했어요", e.message);
    }
    setFilling(false);
  }

  function skipHome() {
    setSkipped(true);
    AsyncStorage.setItem(SKIP_KEY + id, "1").catch(function () {});
  }

  let body = null;
  if (error !== "") {
    body = <Text style={{ color: color.red }}>{error}</Text>;
  } else if (!data) {
    body = <ActivityIndicator color={color.main} style={{ marginTop: 40 }} />;
  } else if (analyzing) {
    body = <Notice loading title="계약서를 분석하고 있어요" />;
  } else if (data.status === "failed") {
    body = <Notice icon="alert-circle-outline" title="분석하지 못했어요" body="잠시 후 다시 시도해 주세요." button="다시 분석하기" onPress={requestAnalysis} />;
  } else if (!isAnalyzed(data.status)) {
    body = <Notice icon="document-text-outline" title="아직 분석하지 않은 계약서예요" button="분석하기" onPress={requestAnalysis} />;
  } else {
    const d = data.details || {};
    const terms = Array.isArray(d["특약사항"]) ? d["특약사항"] : [];
    const landlord = d["임대인_성명"];
    const overall = OVERALL[data.overall_level]; // 위험 분석 전(예전에 읽기만 한 계약서)이면 없음
    body = (
      <View>
        <TouchableOpacity style={[s.box, s.row, { padding: 14, marginBottom: 10 }]} onPress={function () { router.push("/analysis-result/" + id); }}>
          <Ionicons name="shield-checkmark-outline" size={20} color={color.main} />
          <Text style={{ flex: 1, fontSize: 14, fontWeight: "bold", color: color.text, marginLeft: 8 }}>특약 위험 분석 결과</Text>
          {overall ? <Text style={{ fontSize: 13, fontWeight: "bold", color: overall.color, marginRight: 8 }}>위험도 {overall.name}</Text> : null}
          <Text style={{ fontSize: 13, fontWeight: "bold", color: color.main }}>{overall ? "보러 가기 ›" : "분석하기 ›"}</Text>
        </TouchableOpacity>
        <HomeBanner data={data} skipped={skipped} busy={filling} onFill={fillHome} onSkip={skipHome} />
        {data.status === "waiting_input" ? (
          <Text style={{ fontSize: 13, color: color.orange, marginTop: 10 }}>계약일을 읽지 못했어요. 계약서를 한 번 확인해 주세요.</Text>
        ) : null}

        <Section title="계약 정보">
          <Row label="계약 구분" value={text(d["계약구분"])} />
          <Row label="계약일" value={day(data.contract_date)} />
          <Row label="주소" value={text(data.property_address)} />
          <Row label="구조 · 용도" value={text(d["구조_용도"])} />
          <Row label="면적" value={text(d["면적"])} />
        </Section>

        <Section title="금액">
          <Row label="보증금" value={data.deposit !== null ? won(data.deposit) : text(d["보증금"])} />
          <Row label="월세" value={data.monthly_rent !== null ? won(data.monthly_rent) : text(d["월세"])} />
          <Row label="계약금" value={text(d["계약금"])} />
          <Row label="중도금" value={text(d["중도금"])} />
          <Row label="잔금" value={text(d["잔금"])} />
        </Section>

        <Section title="계약 기간">
          <Row label="시작일" value={day(data.lease_start)} />
          <Row label="종료일" value={day(data.lease_end)} />
          {!data.lease_start && !data.lease_end && d["임대차기간"] ? <Row label="계약서 원문" value={text(d["임대차기간"])} /> : null}
        </Section>

        <Section title="임대인">
          <Row label="이름" value={isHidden(landlord) ? "개인정보라 가려서 저장했어요" : text(landlord)} />
          <Row label="계좌" value={text(d["임대인_계좌"])} />
        </Section>

        <Section title={"특약사항 " + terms.length + "개"}>
          {terms.length === 0 ? <Text style={{ fontSize: 13, color: "#aaa", marginTop: 10 }}>읽은 특약이 없어요</Text> : null}
          {terms.map(function (term, i) {
            return (
              <View key={i} style={[s.listItem, s.row, { paddingVertical: 12, alignItems: "flex-start" }]}>
                <Text style={{ width: 24, fontSize: 14, fontWeight: "bold", color: color.main }}>{i + 1}</Text>
                <Text style={{ flex: 1, fontSize: 14, color: color.text, lineHeight: 20 }}>{term}</Text>
              </View>
            );
          })}
        </Section>
      </View>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title="계약서 읽은 결과" />
      <ScrollView contentContainerStyle={s.content}>
        {data ? <Text style={{ fontSize: 12, color: color.gray, marginBottom: 12 }} numberOfLines={1}>{data.file_name}</Text> : null}
        {body}
      </ScrollView>
    </SafeAreaView>
  );
}
