// 날짜 고르기 칸
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Pressable, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "./ui";
import { color } from "../constants/styles";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const SUN = color.red;
const SAT = "#3b6fd8";

function pad(n) {
  return String(n).padStart(2, "0");
}

function keyOf(year, month, day) {
  return year + "-" + pad(month + 1) + "-" + pad(day);
}


function parse(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || "");
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}


function label(text) {
  const d = parse(text);
  if (!d) return "";
  return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일 (" + WEEK[d.getDay()] + ")";
}

// 달력 칸
function weeksOf(year, month) {
  const cells = [];
  const first = new Date(year, month, 1).getDay();
  const last = new Date(year, month + 1, 0).getDate();
  for (let i = 0; i < first; i++) cells.push(null);
  for (let d = 1; d <= last; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// 날짜 칸
export default function DateField(props) {
  const { value, onChange, placeholder, title = "날짜 고르기", style } = props;
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(function () {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const now = new Date();
  const todayKey = keyOf(now.getFullYear(), now.getMonth(), now.getDate());
  const year = shown.getFullYear();
  const month = shown.getMonth();

  // 열 때: 고른 날짜가 있으면 그 달, 없으면 이번 달
  function show() {
    const d = parse(value) || new Date();
    setShown(new Date(d.getFullYear(), d.getMonth(), 1));
    setOpen(true);
  }

  function move(step) {
    setShown(new Date(year, month + step, 1));
  }

  function pick(key) {
    onChange(key);
    setOpen(false);
  }

  return (
    <View>
      <TouchableOpacity style={[style, { flexDirection: "row", alignItems: "center" }]} onPress={show} activeOpacity={0.7}>
        <Ionicons name="calendar-outline" size={18} color={value ? color.text : "#aaa"} />
        <Text style={{ flex: 1, fontSize: 15, color: value ? color.text : "#aaa", marginLeft: 8 }}>
          {value ? label(value) : placeholder}
        </Text>
        {value ? (
          <TouchableOpacity onPress={function () { onChange(""); }} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close-circle" size={18} color="#aaa" />
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="slide" onRequestClose={function () { setOpen(false); }}>
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }} onPress={function () { setOpen(false); }} />
        <View style={{ backgroundColor: color.bg, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 18, paddingHorizontal: 18, paddingBottom: insets.bottom + 14 }}>
          <Text style={{ fontSize: 16, fontWeight: "bold", color: color.text, textAlign: "center", marginBottom: 12 }}>{title}</Text>

          {/* 달 바꾸기 */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <TouchableOpacity onPress={function () { move(-1); }} style={{ padding: 8 }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="chevron-back" size={22} color={color.text} />
            </TouchableOpacity>
            <Text style={{ fontSize: 17, fontWeight: "bold", color: color.text }}>{year}년 {month + 1}월</Text>
            <TouchableOpacity onPress={function () { move(1); }} style={{ padding: 8 }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="chevron-forward" size={22} color={color.text} />
            </TouchableOpacity>
          </View>

          {/* 요일 */}
          <View style={{ flexDirection: "row", marginBottom: 4 }}>
            {WEEK.map(function (name, i) {
              return (
                <Text key={name} style={{ flex: 1, textAlign: "center", fontSize: 12, color: i === 0 ? SUN : i === 6 ? SAT : color.gray }}>{name}</Text>
              );
            })}
          </View>

          {/* 날짜 (오늘은 테두리, 고른 날은 빨간 동그라미) */}
          {weeksOf(year, month).map(function (week, w) {
            return (
              <View key={w} style={{ flexDirection: "row" }}>
                {week.map(function (day, i) {
                  if (day === null) return <View key={i} style={{ flex: 1, height: 44 }} />;
                  const key = keyOf(year, month, day);
                  const on = key === value;
                  const today = key === todayKey;
                  let tint = color.text;
                  if (i === 0) tint = SUN;
                  if (i === 6) tint = SAT;
                  if (on) tint = "#fff";
                  return (
                    <TouchableOpacity key={i} style={{ flex: 1, height: 44, alignItems: "center", justifyContent: "center" }}
                      onPress={function () { pick(key); }}>
                      <View style={[
                        { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
                        today && !on && { borderWidth: 1, borderColor: color.main },
                        on && { backgroundColor: color.main },
                      ]}>
                        <Text style={{ fontSize: 15, color: tint, fontWeight: on || today ? "bold" : "normal" }}>{day}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            );
          })}

          {/* 오늘로 / 닫기 */}
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 10 }}>
            <TouchableOpacity onPress={function () { pick(todayKey); }} style={{ paddingVertical: 10, paddingHorizontal: 6 }}>
              <Text style={{ fontSize: 15, fontWeight: "bold", color: color.main }}>오늘</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={function () { setOpen(false); }} style={{ paddingVertical: 10, paddingHorizontal: 6 }}>
              <Text style={{ fontSize: 15, color: color.gray }}>닫기</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}
