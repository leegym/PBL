// 시각 고르기 칸 (알림 시각 등): 누르면 시·분 휠이 뜸 (자판 대신 위아래로 굴려서 고름)
// 아이폰: 아래에서 올라오는 창 + 아이폰 기본 시간 휠(DateTimePicker)
// 안드로이드(삼성 등): 폰 기본 시간 선택창(휠 모양)을 바로 띄움 — 직접 만든 휠은 삼성에서 분이 안 골라져서 안 씀
// 웹: 아래에서 올라오는 창 + 직접 만든 휠
// value: "09:30" 모양 글자, 비어 있으면 "" (안 고름)
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useRef, useState } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "./ui";
import { color } from "../constants/styles";

const ITEM = 38; // 한 칸 높이
const VISIBLE = 7; // 보이는 칸 수 (가운데 칸이 고른 값)
const HALF = Math.floor(VISIBLE / 2);
const SETTLE_MS = 120; // 굴리기가 멈춘 뒤 이만큼 지나면 가장 가까운 칸으로 맞춤
const BAND = "#ececef"; // 가운데 고른 줄 색 (아이폰 밝은 화면과 비슷하게)

function pad(n) {
  return String(n).padStart(2, "0");
}

// "09:30" → [9, 30] (모양이 다르면 기본 시각)
function parseTime(text, fallback) {
  const match = /^(\d{1,2}):(\d{2})/.exec(text || "") || /^(\d{1,2}):(\d{2})/.exec(fallback);
  const hour = Math.min(23, Number(match[1]));
  const minute = Math.min(59, Number(match[2]));
  return [hour, minute];
}

// 휠 한 줄: 0 ~ count-1 숫자를 굴려서 가운데 칸 값을 고름 (label은 가운데 줄 안, 숫자 바로 옆)
function Wheel(props) {
  const { count, value, onChange, label } = props;
  const scrollRef = useRef(null);
  const settleTimer = useRef(null);
  const placed = useRef(false);
  const current = useRef(value); // 지금 가운데 칸 값
  const [scrollY] = useState(function () { return new Animated.Value(value * ITEM); });

  function indexAt(y) {
    return Math.max(0, Math.min(count - 1, Math.round(y / ITEM)));
  }

  // 가운데 칸 값이 바뀌면 바로 알림 (굴리는 도중에 확인을 눌러도 보이는 값으로 저장되게)
  function choose(index) {
    if (index === current.current) return;
    current.current = index;
    onChange(index);
  }

  // 멈추면 가장 가까운 칸에 딱 맞춤 (웹은 칸 맞춤 기능이 없어서 직접 맞춤)
  function settle(y) {
    const index = indexAt(y);
    if (Math.abs(y - index * ITEM) > 0.5 && scrollRef.current) {
      scrollRef.current.scrollTo({ y: index * ITEM, animated: true });
    }
  }

  // 굴리는 동안: 글자 모양 갱신, 가운데 칸 값 고름, 멈추면 칸 맞춤
  function onScroll(e) {
    const y = e.nativeEvent.contentOffset.y;
    scrollY.setValue(y);
    if (placed.current) choose(indexAt(y));
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(function () { settle(y); }, SETTLE_MS);
  }

  // 처음 그려질 때 고른 값 위치로 (목록 크기가 정해진 뒤에 옮겨야 안드로이드에서도 제자리로 감)
  function onContentSizeChange() {
    if (placed.current || !scrollRef.current) return;
    scrollRef.current.scrollTo({ y: value * ITEM, animated: false });
    placed.current = true;
  }

  // 칸을 누르면 그 값으로
  function pick(index) {
    if (scrollRef.current) scrollRef.current.scrollTo({ y: index * ITEM, animated: true });
    choose(index);
  }

  // 가운데에서 멀수록 흐리고 위아래로 납작하게 (둥근 원통처럼)
  const items = [];
  for (let i = 0; i < count; i++) {
    const center = i * ITEM;
    const range = [center - ITEM * 3, center - ITEM * 2, center - ITEM, center, center + ITEM, center + ITEM * 2, center + ITEM * 3];
    const opacity = scrollY.interpolate({ inputRange: range, outputRange: [0.15, 0.3, 0.55, 1, 0.55, 0.3, 0.15], extrapolate: "clamp" });
    const scaleY = scrollY.interpolate({ inputRange: range, outputRange: [0.45, 0.7, 0.9, 1, 0.9, 0.7, 0.45], extrapolate: "clamp" });
    items.push(
      <Pressable key={i} onPress={function () { pick(i); }} style={{ height: ITEM, justifyContent: "center" }}>
        <Animated.View style={{ opacity: opacity, transform: [{ scaleY: scaleY }] }}>
          <Text style={{ fontSize: 22, color: color.text, textAlign: "right" }}>{String(i)}</Text>
        </Animated.View>
      </Pressable>
    );
  }

  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <ScrollView
        ref={scrollRef}
        style={{ width: 44, height: ITEM * VISIBLE }}
        contentContainerStyle={{ paddingVertical: ITEM * HALF }}
        showsVerticalScrollIndicator={false}
        snapToInterval={Platform.OS === "web" ? undefined : ITEM}
        decelerationRate="fast"
        scrollEventThrottle={16}
        onScroll={onScroll}
        onContentSizeChange={onContentSizeChange}
      >
        {items}
      </ScrollView>
      <Text style={{ fontSize: 17, fontWeight: "600", color: color.text, marginLeft: 6, width: 22 }}>{label}</Text>
    </View>
  );
}

// 동그란 버튼 (아이폰 타이머의 취소·시작 버튼 모양)
function RoundButton(props) {
  return (
    <TouchableOpacity onPress={props.onPress} activeOpacity={0.7}
      style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: props.bg, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontSize: 15, fontWeight: "600", color: props.fg }}>{props.label}</Text>
    </TouchableOpacity>
  );
}

// 시각 칸 (style: 원래 쓰던 입력칸 스타일 그대로)
export default function TimeField(props) {
  const { value, onChange, placeholder, title = "알림 시각", defaultTime = "09:00", style } = props;
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [hour, setHour] = useState(0);
  const [minute, setMinute] = useState(0);

  function show() {
    const [h, m] = parseTime(value, defaultTime);
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: new Date(2000, 0, 1, h, m),
        mode: "time",
        display: "spinner",
        is24Hour: true,
        positiveButton: { label: "확인", textColor: color.main },
        negativeButton: { label: "취소", textColor: color.gray },
        onValueChange: function (event, date) {
          onChange(pad(date.getHours()) + ":" + pad(date.getMinutes()));
        },
      });
      return;
    }
    setHour(h);
    setMinute(m);
    setOpen(true);
  }

  function confirm() {
    onChange(pad(hour) + ":" + pad(minute));
    setOpen(false);
  }

  return (
    <View>
      <TouchableOpacity style={[style, { flexDirection: "row", alignItems: "center" }]} onPress={show} activeOpacity={0.7}>
        <Ionicons name="time-outline" size={18} color={value ? color.text : "#aaa"} />
        <Text style={{ flex: 1, fontSize: 15, color: value ? color.text : "#aaa", marginLeft: 8 }}>
          {value ? title + " " + value : placeholder}
        </Text>
        {value ? (
          <TouchableOpacity onPress={function () { onChange(""); }} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close-circle" size={18} color="#aaa" />
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="slide" onRequestClose={function () { setOpen(false); }}>
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }} onPress={function () { setOpen(false); }} />
        <View style={{ backgroundColor: color.bg, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 18, paddingHorizontal: 24, paddingBottom: insets.bottom + 18 }}>
          <Text style={{ fontSize: 16, fontWeight: "bold", color: color.text, textAlign: "center", marginBottom: 6 }}>{title}</Text>

          {/* 휠 (가운데 회색 줄이 고른 시각) */}
          {Platform.OS === "ios" ? (
            <DateTimePicker
              value={new Date(2000, 0, 1, hour, minute)}
              mode="time"
              display="spinner"
              locale="ko-KR"
              themeVariant="light"
              textColor={color.text}
              onValueChange={function (event, date) {
                setHour(date.getHours());
                setMinute(date.getMinutes());
              }}
              style={{ alignSelf: "stretch" }}
            />
          ) : (
            <View style={{ justifyContent: "center", alignItems: "center" }}>
              <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: ITEM * HALF, height: ITEM, borderRadius: 9, backgroundColor: BAND }} />
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Wheel count={24} value={hour} onChange={setHour} label="시" />
                <View style={{ width: 36 }} />
                <Wheel count={60} value={minute} onChange={setMinute} label="분" />
              </View>
            </View>
          )}

          <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 16 }}>
            <RoundButton label="취소" bg={BAND} fg={color.text} onPress={function () { setOpen(false); }} />
            <RoundButton label="확인" bg={color.main} fg="#fff" onPress={confirm} />
          </View>
        </View>
      </Modal>
    </View>
  );
}
