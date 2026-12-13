import React, { useEffect } from "react";
import { Text } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { useFonts } from "expo-font";
import { NotoSansKR_400Regular } from "@expo-google-fonts/noto-sans-kr/400Regular";
import { NotoSansKR_700Bold } from "@expo-google-fonts/noto-sans-kr/700Bold";
import { StatusBar } from "expo-status-bar";
import { AuthProvider, useAuth } from "../context/AuthContext";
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

  // 2. 실제 로그인한 회원일 때만 생활 알림을 폰 알림으로 예약
  useEffect(() => {
    if (!isLoggedIn || !user || !user.id) return;
    syncAlarms();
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