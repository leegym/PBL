import React, { useEffect } from "react";
import { Alert, Platform, Text } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { useFonts } from "expo-font";
import { NotoSansKR_400Regular } from "@expo-google-fonts/noto-sans-kr/400Regular";
import { NotoSansKR_700Bold } from "@expo-google-fonts/noto-sans-kr/700Bold";
import { StatusBar } from "expo-status-bar";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { api } from "../constants/api";
import { syncAlarms } from "../constants/notify";

if (Text.defaultProps == null) Text.defaultProps = {};
Text.defaultProps.includeFontPadding = false;

function RootNavigator() {
  const { isLoggedIn, isGuest, user, authReady = true} = useAuth();
  const segments = useSegments();
  const router = useRouter();

  // 1. 비로그인·비게스트 상태면 로그인 화면으로 이동
  useEffect(() => {
    if(!authReady){ return; }

    const currentRoute = segments[0];
    const inAuthScreen = currentRoute === "login" || currentRoute === "signup";

    if (!isLoggedIn && !isGuest && !inAuthScreen) {
      router.replace("/login");
    }else if ((isLoggedIn || isGuest) && inAuthScreen){
      router.replace("/");
    }
  }, [authReady, isLoggedIn, isGuest, segments]);

  // 2. 실제 로그인한 회원일 때만 생활 알림 동기화 (30초 폴링은 웹에서만 실행)
  useEffect(() => {
    if (!isLoggedIn || !user || !user.id) return;
    syncAlarms();
    if (Platform.OS !== "web") {
      return;
    }

    async function checkAlarms() {
      try {
        const alarms = await api("/api/schedules/alarms");
        if (!Array.isArray(alarms)) return;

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

    checkAlarms();
    const timer = setInterval(checkAlarms, 30000);
    return () => clearInterval(timer);
  }, [isLoggedIn, user?.id]);

  if(!authReady){
    return null;
  }
  
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#fff" } }}>
        <Stack.Screen name="login" options={{ animation: "none" }} />
        <Stack.Screen name="signup" />
        <Stack.Screen name="index" options={{ animation: "none" }} />
        <Stack.Screen name="life" options={{ animation: "none" }} />
        <Stack.Screen name="chat" options={{ animation: "none" }} />
        <Stack.Screen name="community" options={{ animation: "none" }} />
        <Stack.Screen name="mypage" options={{ animation: "none" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    NotoSansKR_400Regular: NotoSansKR_400Regular,
    NotoSansKR_700Bold: NotoSansKR_700Bold,
  });

  if (!fontsLoaded) {
    return null;
  }

  return (
    <AuthProvider>
      <RootNavigator />
    </AuthProvider>
  );
}