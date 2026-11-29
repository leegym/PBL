// 앱 레이아웃
// 알림 폴링
import { useEffect } from "react";
import { Alert } from "react-native";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import { NotoSansKR_400Regular } from "@expo-google-fonts/noto-sans-kr/400Regular";
import { NotoSansKR_700Bold } from "@expo-google-fonts/noto-sans-kr/700Bold";
import { StatusBar } from "expo-status-bar";
import { api } from "../constants/api";
import { syncAlarms } from "../constants/notify";

export default function RootLayout() {
  // 글씨체 로드
  const [fontsLoaded] = useFonts({
    NotoSansKR_400Regular: NotoSansKR_400Regular,
    NotoSansKR_700Bold: NotoSansKR_700Bold,
  });

  useEffect(function () {
    async function checkAlarms() {
      try {
        const alarms = await api("/api/schedules/alarms");
        for (let i = 0; i < alarms.length; i++) {
          let body = alarms[i].date;
          if (alarms[i].body) {
            body = alarms[i].body + "\n" + alarms[i].date;
          }
          Alert.alert(alarms[i].title, body);
        }
      } catch (e) {
        console.log("알림 확인 실패:", e.message);
      }
    }

    syncAlarms(); // 폰 예약
    checkAlarms();
    const timer = setInterval(checkAlarms, 30000);
    return function () {
      clearInterval(timer);
    };
  }, []);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#fff" } }}>
        {/* 탭 즉시 전환 */}
        <Stack.Screen name="index" options={{ animation: "none" }} />
        <Stack.Screen name="life" options={{ animation: "none" }} />
        <Stack.Screen name="chat" options={{ animation: "none" }} />
        <Stack.Screen name="community" options={{ animation: "none" }} />
        <Stack.Screen name="mypage" options={{ animation: "none" }} />
      </Stack>
    </>
  );
}
