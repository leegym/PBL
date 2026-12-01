// 채팅 목록
import { Ionicons } from "@expo/vector-icons";
import { ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { BottomBar, Header, Text } from "../components/ui";
import { color, s } from "../constants/styles";

const rooms = [
  { id: 1, title: "가좌동 원룸 계약서", last: "이 특약은 무효가 될 수 있어요. 수정을 요청해 보세요.", time: "오후 7:19", unread: 2 },
  { id: 2, title: "칠암동 등기부등본", last: "근저당 금액이 보증금보다 작아서 괜찮아요.", time: "어제", unread: 0 },
];

export default function Chat() {
  return (
    <SafeAreaView style={s.page} edges={["top"]}>
      <Header title="채팅" />
      <ScrollView contentContainerStyle={s.content}>
        {rooms.map(function (room) {
          return (
            <TouchableOpacity key={room.id} style={[s.listItem, s.row]} onPress={function () { router.push("/result?tab=2"); }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: color.soft, alignItems: "center", justifyContent: "center", marginRight: 12 }}>
                <Ionicons name="document-text-outline" size={20} color="#5b6b8c" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.itemTitle, { fontWeight: "bold" }]}>{room.title}</Text>
                <Text style={s.itemSub} numberOfLines={1}>{room.last}</Text>
              </View>
              <View style={{ alignItems: "flex-end", marginLeft: 8 }}>
                <Text style={{ fontSize: 11, color: color.gray }}>{room.time}</Text>
                {room.unread > 0 ? (
                  <View style={{ backgroundColor: color.main, borderRadius: 9, minWidth: 18, height: 18, alignItems: "center", justifyContent: "center", marginTop: 3 }}>
                    <Text style={{ color: "#fff", fontSize: 11, fontWeight: "bold", includeFontPadding: false }}>{room.unread}</Text>
                  </View>
                ) : null}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      <BottomBar />
    </SafeAreaView>
  );
}
