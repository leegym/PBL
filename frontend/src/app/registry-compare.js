// 등기부·계약서 교차 비교 결과 화면
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import Notice from "../components/Notice";
import { Header, Text } from "../components/ui";
import { api } from "../constants/api";
import { won } from "../constants/format";
import { color, s } from "../constants/styles";

// 천 단위 쉼표
function comma(n) {
  if (n === null || n === undefined) {
    return "0";
  }
  const num = Number(n);
  if (!num) {
    return "0";
  }
  return String(Math.round(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// 알림창
function showAlert(title, message) {
  if (Platform.OS === "web") {
    window.alert(title + "\n" + message);
  } else {
    Alert.alert(title, message);
  }
}

// 상단 비교 대상 카드 (계약서 ↔ 등기부등본)
function TargetPairCard(props) {
  const contract = props.contract;
  const registry = props.registry;
  if (!contract || !registry) {
    return null;
  }

  const hasAddress = Boolean(contract.address || registry.address);
  let contractAddr = "미확인";
  if (contract.address) {
    contractAddr = contract.address;
  }
  let registryAddr = "미확인";
  if (registry.address) {
    registryAddr = registry.address;
  }

  return (
    <View style={[s.box, { padding: 14, backgroundColor: color.soft, marginBottom: 14 }]}>
      <View style={s.row}>
        <TouchableOpacity style={[s.box, { flex: 1, padding: 10 }]}
          onPress={function () { router.push("/contract/" + contract.id + "?from=registry"); }}>
          <Text style={{ fontSize: 11, color: color.gray }}>계약서 #{contract.id}</Text>
          <Text style={{ fontSize: 13, fontWeight: "bold", color: color.text, marginTop: 4 }} numberOfLines={1}>{contract.file_name}</Text>
        </TouchableOpacity>

        <View style={{ paddingHorizontal: 8, alignItems: "center" }}>
          <Text style={{ fontSize: 15, fontWeight: "bold", color: color.main }}>↔</Text>
        </View>

        <TouchableOpacity style={[s.box, { flex: 1, padding: 10 }]}
          onPress={function () { router.push("/registry-view/" + registry.id); }}>
          <Text style={{ fontSize: 11, color: color.gray }}>등기부 #{registry.id}</Text>
          <Text style={{ fontSize: 13, fontWeight: "bold", color: color.text, marginTop: 4 }} numberOfLines={1}>{registry.file_name}</Text>
        </TouchableOpacity>
      </View>

      {hasAddress ? (
        <View style={{ marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line }}>
          <View style={[s.row, { alignItems: "flex-start" }]}>
            <Text style={{ width: 68, fontSize: 12, color: color.gray }}>계약서 주소</Text>
            <Text style={{ flex: 1, fontSize: 12, color: color.text, lineHeight: 17 }}>{contractAddr}</Text>
          </View>
          <View style={[s.row, { alignItems: "flex-start", marginTop: 4 }]}>
            <Text style={{ width: 68, fontSize: 12, color: color.gray }}>등기부 주소</Text>
            <Text style={{ flex: 1, fontSize: 12, color: color.text, lineHeight: 17 }}>{registryAddr}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// 문서별 읽기 상태 줄
function DocProgressRow(props) {
  const done = props.status === "completed" || props.status === "waiting_input";
  const running = props.status === "processing";

  let statusView = <Text style={{ fontSize: 12, color: color.gray }}>대기 중</Text>;
  if (running) {
    statusView = (
      <View style={s.row}>
        <ActivityIndicator size="small" color={color.main} />
        <Text style={{ fontSize: 12, color: color.main, marginLeft: 6 }}>읽는 중</Text>
      </View>
    );
  } else if (done) {
    statusView = (
      <View style={s.row}>
        <Ionicons name="checkmark-circle" size={16} color={color.green} />
        <Text style={{ fontSize: 12, fontWeight: "bold", color: color.green, marginLeft: 4 }}>완료</Text>
      </View>
    );
  }

  return (
    <View style={[s.row, { paddingVertical: 10 }]}>
      <Ionicons name={props.icon} size={18} color={color.text} />
      <View style={{ flex: 1, marginLeft: 8 }}>
        <Text style={{ fontSize: 13, fontWeight: "bold", color: color.text }} numberOfLines={1}>{props.label}</Text>
        <Text style={{ fontSize: 12, color: color.gray, marginTop: 2 }} numberOfLines={1}>{props.fileName}</Text>
      </View>
      {statusView}
    </View>
  );
}

// 카드 안의 핵심 수치 블록
function MetricBlock(props) {
  const item = props.item;
  let m = {};
  if (item.metrics) {
    m = item.metrics;
  }

  // 1. 소유자·임대인
  if (item.key === "owner") {
    let landlordText = "미확인";
    if (m.landlord) {
      landlordText = m.landlord;
    }
    let landlordColor = color.text;
    if (landlordText === "미확인") {
      landlordColor = color.gray;
    }

    let ownersText = "미확인";
    if (m.owners) {
      ownersText = m.owners;
    }
    let ownersColor = color.text;
    if (ownersText === "미확인") {
      ownersColor = color.gray;
    }

    return (
      <View style={{ backgroundColor: color.soft, borderRadius: 10, padding: 12, marginTop: 12 }}>
        <View style={s.row}>
          <Text style={{ width: 84, fontSize: 13, color: color.gray }}>계약서 임대인</Text>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: "bold", color: landlordColor, textAlign: "right" }}>{landlordText}</Text>
        </View>
        <View style={[s.row, { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line }]}>
          <Text style={{ width: 84, fontSize: 13, color: color.gray }}>등기부 소유자</Text>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: "bold", color: ownersColor, textAlign: "right" }}>{ownersText}</Text>
        </View>
      </View>
    );
  }

  // 2. 건물 용도
  if (item.key === "usage") {
    let usageText = "미확인";
    let usageColor = color.gray;
    if (m.registry_usage) {
      usageText = m.registry_usage;
      usageColor = color.text;
    }

    return (
      <View style={{ backgroundColor: color.soft, borderRadius: 10, padding: 12, marginTop: 12 }}>
        <View style={[s.row, { alignItems: "flex-start" }]}>
          <Text style={{ width: 92, fontSize: 13, color: color.gray }}>등기부 건물용도</Text>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: "bold", color: usageColor, textAlign: "right", lineHeight: 19 }}>{usageText}</Text>
        </View>
        {m.contract_usage ? (
          <View style={[s.row, { alignItems: "flex-start", marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line }]}>
            <Text style={{ width: 92, fontSize: 13, color: color.gray }}>계약서 구조·용도</Text>
            <Text style={{ flex: 1, fontSize: 13, color: color.text, textAlign: "right", lineHeight: 19 }}>{m.contract_usage}</Text>
          </View>
        ) : null}
      </View>
    );
  }

  // 3. 근저당·채권최고액
  if (item.key === "mortgage") {
    let maxClaim = Number(m.max_claim_total);
    if (!maxClaim) {
      maxClaim = 0;
    }
    let estLoan = Number(m.estimated_loan);
    if (!estLoan) {
      estLoan = 0;
    }

    let claimColor = color.text;
    if (maxClaim > 0) {
      claimColor = color.main;
    }

    let loanMainText = "0원";
    let loanSubText = "0원";
    if (estLoan > 0) {
      loanMainText = "약 " + won(estLoan);
      loanSubText = "약 " + comma(estLoan) + "원";
    }

    return (
      <View style={[s.row, { marginTop: 12 }]}>
        <View style={{ flex: 1, backgroundColor: color.soft, borderRadius: 10, padding: 12, marginRight: 6 }}>
          <Text style={{ fontSize: 12, color: color.gray }}>채권최고액 합계</Text>
          <Text style={{ fontSize: 15, fontWeight: "bold", color: claimColor, marginTop: 4 }}>{won(maxClaim)}</Text>
          <Text style={{ fontSize: 11, color: color.gray, marginTop: 2 }}>{comma(maxClaim)}원</Text>
        </View>

        <View style={{ flex: 1, backgroundColor: color.soft, borderRadius: 10, padding: 12, marginLeft: 6 }}>
          <Text style={{ fontSize: 12, color: color.gray }}>추정 실제 대출금 (÷1.2)</Text>
          <Text style={{ fontSize: 15, fontWeight: "bold", color: color.text, marginTop: 4 }}>{loanMainText}</Text>
          <Text style={{ fontSize: 11, color: color.gray, marginTop: 2 }}>{loanSubText}</Text>
        </View>
      </View>
    );
  }

  // 4. 소액임차인 우선변제권
  if (item.key === "priority") {
    const hasDeposit = m.deposit !== null && m.deposit !== undefined;
    let depositText = "미확인";
    let depositColor = color.gray;
    if (hasDeposit) {
      depositText = won(m.deposit) + " (" + comma(m.deposit) + "원)";
      depositColor = color.text;
    }

    return (
      <View style={{ backgroundColor: color.soft, borderRadius: 10, padding: 12, marginTop: 12 }}>
        <View style={s.row}>
          <Text style={{ width: 92, fontSize: 13, color: color.gray }}>계약서 보증금</Text>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: "bold", color: depositColor, textAlign: "right" }}>{depositText}</Text>
        </View>
        <View style={[s.row, { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line }]}>
          <Text style={{ width: 92, fontSize: 13, color: color.gray }}>소액임차인 기준</Text>
          <Text style={{ flex: 1, fontSize: 13, color: color.text, textAlign: "right" }}>7,500만 원 미만 · 최대 2,500만 원</Text>
        </View>
      </View>
    );
  }

  return null;
}

// 핵심 교차 점검 카드 1개
function CheckCard(props) {
  const item = props.item;
  let guides = [];
  if (Array.isArray(item.guides)) {
    guides = item.guides;
  }

  return (
    <View style={[s.box, { padding: 15, marginBottom: 12 }]}>
      {/* 카드 헤더 */}
      <Text style={{ fontSize: 15, fontWeight: "bold", color: color.text }}>{item.no}. {item.title}</Text>

      {/* 비교 수치 박스 */}
      <MetricBlock item={item} />

      {/* 판정 본문 */}
      <Text style={{ fontSize: 14, color: color.text, lineHeight: 21, marginTop: 12 }}>{item.summary}</Text>

      {item.privacy_masked ? (
        <Text style={{ fontSize: 12, color: color.gray, marginTop: 6 }}>성명은 개인정보 보호를 위해 비식별(해시) 상태로 일치 여부를 대조했어요.</Text>
      ) : null}

      {/* 안내 박스 */}
      {guides.map(function (guide, idx) {
        let guideText = guide.text;
        if (typeof guide === "string") {
          guideText = guide;
        }
        return (
          <View key={idx} style={{ marginTop: 10, padding: 12, borderRadius: 10, backgroundColor: color.soft, borderWidth: 1, borderColor: color.line }}>
            <Text style={{ fontSize: 13, color: color.text, lineHeight: 19 }}>{guideText}</Text>
          </View>
        );
      })}

      {/* 법령 부연 설명 */}
      {item.footnote ? (
        <Text style={{ fontSize: 12, color: color.gray, lineHeight: 18, marginTop: 8 }}>{item.footnote}</Text>
      ) : null}
    </View>
  );
}

export default function RegistryCompareScreen() {
  const params = useLocalSearchParams();

  let contractId = params.contractId;
  if (Array.isArray(contractId)) {
    contractId = contractId[0];
  }
  let registryId = params.registryId;
  if (Array.isArray(registryId)) {
    registryId = registryId[0];
  }
  let fromParam = params.from;
  if (Array.isArray(fromParam)) {
    fromParam = fromParam[0];
  }
  const fromMypage = fromParam === "mypage";

  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  // 결과 불러오기
  const load = useCallback(async function () {
    if (!registryId || !contractId) {
      setError("비교할 계약서와 등기부 정보가 없어요.");
      return;
    }
    try {
      const res = await api("/api/registries/" + registryId + "/compare?contract_id=" + contractId);
      setData(res);
      setError("");
    } catch (e) {
      if (e.message) {
        setError(e.message);
      } else {
        setError("비교 결과를 불러오지 못했어요.");
      }
    }
  }, [contractId, registryId]);

  useEffect(function () {
    load();
  }, [load]);

  // OCR 추출 중이면 2초마다 자동 확인
  const processing = Boolean(data && data.status === "processing");
  useEffect(function () {
    if (!processing) {
      return;
    }
    const timer = setInterval(load, 2000);
    return function () {
      clearInterval(timer);
    };
  }, [processing, load]);

  // 다시 비교 요청
  async function retryCompare() {
    try {
      const res = await api("/api/registries/" + registryId + "/compare", "POST", { contract_id: Number(contractId) });
      setData(res);
      setError("");
    } catch (e) {
      showAlert("비교 요청 실패", e.message);
    }
  }

  // 삭제 실행
  async function doRemove() {
    if (!fromMypage || !registryId) {
      return;
    }
    try {
      await api("/api/registries/" + registryId + "/compare", "DELETE");
      router.back();
    } catch (e) {
      showAlert("삭제 실패", e.message);
    }
  }

  // 삭제 확인
  function removeCompare() {
    if (!fromMypage || !registryId) {
      return;
    }
    const msg = "올린 계약서와 등기부 원본 파일은 유지되고 비교 내역만 삭제돼요.";
    if (Platform.OS === "web") {
      if (window.confirm("비교 내역을 삭제할까요?\n" + msg)) {
        doRemove();
      }
      return;
    }
    Alert.alert("비교 내역을 삭제할까요?", msg, [
      { text: "취소" },
      { text: "삭제", style: "destructive", onPress: doRemove },
    ]);
  }

  // 뒤로 가기
  function goBack() {
    if (fromMypage) {
      router.back();
    } else {
      router.navigate("/");
    }
  }

  // 화면 본문
  let body = null;
  if (error !== "") {
    body = <Notice icon="alert-circle-outline" title="불러오지 못했어요" body={error} button="다시 시도" onPress={load} />;
  } else if (!data) {
    body = <ActivityIndicator color={color.main} style={{ marginTop: 40 }} />;
  } else if (processing) {
    body = (
      <View>
        <Notice
          loading
          title="문서를 읽고 비교하고 있어요"
          body={"선택한 계약서와 등기부등본에서 핵심 항목을 추출하고 있어요.\n화면을 나가도 마이페이지 '계약서·등기부 비교 현황'에서 다시 확인할 수 있어요."}
        />
        {data.contract && data.registry ? (
          <View style={[s.box, { paddingHorizontal: 14, paddingVertical: 6, marginTop: 12 }]}>
            <DocProgressRow icon="document-text-outline" label="부동산 계약서" fileName={data.contract.file_name} status={data.contract.status} />
            <View style={{ height: 1, backgroundColor: color.line }} />
            <DocProgressRow icon="library-outline" label="등기부등본" fileName={data.registry.file_name} status={data.registry.status} />
          </View>
        ) : null}
      </View>
    );
  } else if (data.status === "failed") {
    body = (
      <Notice
        icon="alert-circle-outline"
        title="문서 읽기에 실패했어요"
        body="스캔 상태나 네트워크를 확인한 뒤 다시 비교하기를 눌러 주세요."
        button="다시 비교하기"
        onPress={retryCompare}
      />
    );
  } else if (data.status !== "completed") {
    body = (
      <Notice
        icon="search-outline"
        title="아직 읽지 않은 문서가 있어요"
        body="비교를 시작하면 문서를 읽은 뒤 핵심 항목을 교차 점검해요."
        button="비교 시작하기"
        onPress={retryCompare}
      />
    );
  } else {
    let items = [];
    if (Array.isArray(data.items)) {
      items = data.items;
    }

    body = (
      <View>
        <TargetPairCard contract={data.contract} registry={data.registry} />

        {/* 핵심 교차 점검 카드 */}
        <Text style={[s.sectionTitle, { marginBottom: 12 }]}>계약서 · 등기부 핵심 교차 점검</Text>
        {items.map(function (item) {
          return <CheckCard key={item.no} item={item} />;
        })}
      </View>
    );
  }

  let deleteButton = null;
  if (fromMypage && registryId) {
    deleteButton = (
      <TouchableOpacity onPress={removeCompare} style={{ padding: 4 }}>
        <Ionicons name="trash-outline" size={21} color={color.text} />
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back onBack={goBack} title="등기부·계약서 비교 결과" right={deleteButton} />
      <ScrollView contentContainerStyle={s.content}>
        {body}
      </ScrollView>
    </SafeAreaView>
  );
}