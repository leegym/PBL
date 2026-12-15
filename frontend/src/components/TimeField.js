// 시각 고르기 
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useRef, useState } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "./ui";
import { color } from "../constants/styles";

const ITEM = 38; 
const VISIBLE = 7; 
const HALF = Math.floor(VISIBLE / 2);
const SETTLE_MS = 120; 
const BAND = "#ececef"; 

function pad(n) {
  return String(n).padStart(2, "0");
}


function parseTime(text, fallback) {
  const match = /^(\d{1,2}):(\d{2})/.exec(text || "") || /^(\d{1,2}):(\d{2})/.exec(fallback);
  const hour = Math.min(23, Number(match[1]));
  const minute = Math.min(59, Number(match[2]));
  return [hour, minute];
}

// 휠 한 줄
function Wheel(props) {
  const { count, value, onChange, label } = props;
  const scrollRef = useRef(null);
  const settleTimer = useRef(null);
  const placed = useRef(false);
  const current = useRef(value); 
  const [scrollY] = useState(function () { return new Animated.Value(value * ITEM); });

  function indexAt(y) {
    return Math.max(0, Math.min(count - 1, Math.round(y / ITEM)));
  }

  // 가운데 칸 값이 바뀌면 바로 알림
  function choose(index) {
    if (index === current.current) return;
    current.current = index;
    onChange(index);
  }

  // 멈추면 가장 가까운 칸에 딱 맞춤
  function settle(y) {
    const index = indexAt(y);
    if (Math.abs(y - index * ITEM) > 0.5 && scrollRef.current) {
      scrollRef.current.scrollTo({ y: index * ITEM, animated: true });
    }
  }

 
  function onScroll(e) {
    const y = e.nativeEvent.contentOffset.y;
    scrollY.setValue(y);
    if (placed.current) choose(indexAt(y));
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(function () { settle(y); }, SETTLE_MS);
  }

  // 처음 그려질 때 고른 값 위치로 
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

function RoundButton(props) {
  return (
    <TouchableOpacity onPress={props.onPress} activeOpacity={0.7}
      style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: props.bg, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontSize: 15, fontWeight: "600", color: props.fg }}>{props.label}</Text>
    </TouchableOpacity>
  );
}

// 시각 칸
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
