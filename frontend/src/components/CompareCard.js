// 계약서·등기부 비교 진행 현황 카드
import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { Text } from "./ui";
import { color, s } from "../constants/styles";

// 비교 상태 글자
export function compareStatusName(status) {
  if (status === "processing") {
    return "비교 중";
  } else if (status === "completed") {
    return "비교 완료";
  } else if (status === "failed") {
    return "비교 실패";
  }
  return "비교 대기";
}

export default function CompareCard(props) {
  const item = props.item;
  const processing = item.status === "processing";
  const done = item.status === "completed";
  const failed = item.status === "failed";

  // 오른쪽 표시
  let right = null;
  if (processing) {
    right = <ActivityIndicator size="small" color={color.gray} />;
  } else if (done) {
    right = (
      <View style={{ backgroundColor: "#fde8e9", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: "bold", color: color.main }}>결과 보기</Text>
      </View>
    );
  } else if (failed) {
    right = (
      <View style={{ backgroundColor: color.soft, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: "bold", color: color.red }}>다시 보기</Text>
      </View>
    );
  }

  // 상태 색·굵기
  let statusColor = color.gray;
  let statusWeight = "normal";
  if (done) {
    statusColor = color.main;
    statusWeight = "bold";
  } else if (failed) {
    statusColor = color.red;
  }

  function goCompare() {
    router.push("/registry-compare?contractId=" + item.contract_id + "&registryId=" + item.registry_id + "&from=mypage");
  }

  return (
    <TouchableOpacity style={[s.box, { padding: 14, marginBottom: 10 }]} onPress={goCompare}>
      <View style={s.row}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <View style={s.row}>
            <Text style={{ width: 42, fontSize: 12, color: color.gray }}>계약서</Text>
            <Text style={{ flex: 1, fontSize: 14, fontWeight: "bold", color: color.text }} numberOfLines={1}>{item.contract_file_name}</Text>
          </View>
          <View style={[s.row, { marginTop: 4 }]}>
            <Text style={{ width: 42, fontSize: 12, color: color.gray }}>등기부</Text>
            <Text style={{ flex: 1, fontSize: 14, fontWeight: "bold", color: color.text }} numberOfLines={1}>{item.registry_file_name}</Text>
          </View>
        </View>
        {right}
      </View>

      <View style={[s.row, { marginTop: 8 }]}>
        <Text style={{ fontSize: 13, fontWeight: statusWeight, color: statusColor }}>{compareStatusName(item.status)}</Text>
        {done ? (
          <Ionicons name="checkmark-circle" size={15} color={color.main} style={{ marginLeft: 4 }} />
        ) : null}
      </View>
    </TouchableOpacity>
  );
}