// 가운데 안내 칸 (분석 중 / 실패 / 아직 안 함 등)
import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, TouchableOpacity, View } from "react-native";
import { Text } from "./ui";
import { color, s } from "../constants/styles";

export default function Notice(props) {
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
