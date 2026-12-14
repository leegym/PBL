// 내 집 정보 수정 (계약서 분석으로 채워진 값을 고치거나, 직접 입력) — 이미 있는 집은 주소를 못 고침
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Header, Text, TextInput } from "../components/ui";
import { api } from "../constants/api";
import { syncAlarms } from "../constants/notify";
import { won } from "../constants/format";
import { color, s } from "../constants/styles";

const CAMPUS = [["gajwa", "가좌캠퍼스"], ["chilam", "칠암캠퍼스"]];
const ROOM_TYPE = [["one_room", "원룸"], ["two_room", "투룸"], ["officetel", "오피스텔"], ["etc", "기타"]];
const REPORTED = [[true, "했어요"], [false, "아직 안 했어요"]];

// 서버 값 → 입력칸 글자
function toForm(home) {
  const form = {};
  ["address", "dong", "campus", "room_type", "area_m2", "deposit", "monthly_rent", "maintenance_fee",
    "rent_pay_day", "lease_start", "lease_end", "move_in_date"].forEach(function (key) {
    const value = home ? home[key] : null;
    form[key] = value === null || value === undefined ? "" : String(value);
  });
  if (form.area_m2) form.area_m2 = String(parseFloat(form.area_m2)); // "20.30" → "20.3"
  form.move_in_reported = home ? !!home.move_in_reported : false;
  return form;
}

function Label(props) {
  return <Text style={{ fontSize: 13, color: color.gray, marginBottom: 6, marginTop: 4 }}>{props.children}</Text>;
}

// 여러 개 중 하나 고르기 (다시 누르면 선택 해제)
function Choice(props) {
  return (
    <View style={[s.wrap, { marginBottom: 6 }]}>
      {props.options.map(function (option) {
        const on = props.value === option[0];
        return (
          <TouchableOpacity key={String(option[0])} style={[s.chip, on && s.chipOn]}
            onPress={function () { props.onChange(on && props.clearable ? "" : option[0]); }}>
            <Text style={[s.chipText, on && s.chipTextOn]}>{option[1]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default function HomeEdit() {
  const [form, setForm] = useState(null);
  const [isNew, setIsNew] = useState(false);
  const [addressLocked, setAddressLocked] = useState(false); // 주소가 이미 있는 집이면 주소 못 고침
  const [saving, setSaving] = useState(false);

  useEffect(function () {
    api("/api/residences/current")
      .then(function (home) {
        const found = home && home.id ? home : null;
        setIsNew(!found);
        setAddressLocked(!!(found && String(found.address || "").trim()));
        setForm(toForm(found));
      })
      .catch(function (e) {
        Alert.alert("불러오기 실패", e.message);
        setForm(toForm(null));
      });
  }, []);

  function set(key) {
    return function (value) {
      setForm(Object.assign({}, form, { [key]: value }));
    };
  }

  // 금액 칸: 숫자만 남기고, 아래에 "300만 원"처럼 보여 줌
  function moneyInput(key, placeholder) {
    return (
      <View>
        <TextInput style={[s.input, { marginBottom: 2 }]} placeholder={placeholder} value={form[key]}
          onChangeText={function (text) { set(key)(text.replace(/[^0-9]/g, "")); }} keyboardType="number-pad" />
        <Text style={{ fontSize: 12, color: color.gray, marginBottom: 10, marginLeft: 4 }}>{form[key] ? won(form[key]) : " "}</Text>
      </View>
    );
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      await api("/api/residences/current", "PUT", form);
      syncAlarms(); // 퇴실·전입신고 폰 알림을 바뀐 내 집 정보로 다시 예약
      router.back();
    } catch (e) {
      Alert.alert("저장 실패", e.message);
    }
    setSaving(false);
  }

  if (!form) {
    return (
      <SafeAreaView style={s.page} edges={["top"]}>
        <Header back title="내 집 정보 수정" />
        <ActivityIndicator color={color.main} style={{ marginTop: 40 }} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title={isNew ? "내 집 정보 입력" : "내 집 정보 수정"} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          <Text style={[s.sectionTitle, { fontSize: 15, marginBottom: 10 }]}>집 정보</Text>
          <Label>주소 *{addressLocked ? " (수정불가)" : ""}</Label>
          {addressLocked ? (
            // 주소 잠금 (회색 글자 + 자물쇠)
            <View style={[s.input, s.row, { backgroundColor: "#eceef1" }]}>
              <Text style={{ flex: 1, fontSize: 15, color: color.gray }}>{form.address}</Text>
              <Ionicons name="lock-closed" size={16} color="#aaa" style={{ marginLeft: 8 }} />
            </View>
          ) : (
            <TextInput style={s.input} placeholder="예: 경상남도 진주시 진주대로 501" value={form.address} onChangeText={set("address")} />
          )}
          <Label>법정동 (비우면 주소에서 찾아요)</Label>
          <TextInput style={s.input} placeholder="예: 가좌동" value={form.dong} onChangeText={set("dong")} />
          <Label>캠퍼스</Label>
          <Choice options={CAMPUS} value={form.campus} onChange={set("campus")} clearable />
          <Label>방 종류</Label>
          <Choice options={ROOM_TYPE} value={form.room_type} onChange={set("room_type")} clearable />
          <Label>전용 면적 (㎡)</Label>
          <TextInput style={s.input} placeholder="예: 20.3" value={form.area_m2} onChangeText={set("area_m2")} keyboardType="decimal-pad" />

          <Text style={[s.sectionTitle, { fontSize: 15, marginTop: 14, marginBottom: 10 }]}>보증금 · 월세</Text>
          <Label>보증금 (원)</Label>
          {moneyInput("deposit", "예: 3000000")}
          <Label>월세 (원) * 전세면 0</Label>
          {moneyInput("monthly_rent", "예: 300000")}
          <Label>관리비 (원)</Label>
          {moneyInput("maintenance_fee", "예: 50000")}
          <Label>월세 내는 날 (매월 며칠)</Label>
          <TextInput style={s.input} placeholder="예: 25" value={form.rent_pay_day}
            onChangeText={function (text) { set("rent_pay_day")(text.replace(/[^0-9]/g, "")); }} keyboardType="number-pad" />

          <Text style={[s.sectionTitle, { fontSize: 15, marginTop: 14, marginBottom: 10 }]}>계약</Text>
          <Label>계약 시작일 *</Label>
          <TextInput style={s.input} placeholder="예: 2026-07-20" value={form.lease_start} onChangeText={set("lease_start")} keyboardType="numbers-and-punctuation" />
          <Label>계약 종료일 *</Label>
          <TextInput style={s.input} placeholder="예: 2028-07-19" value={form.lease_end} onChangeText={set("lease_end")} keyboardType="numbers-and-punctuation" />
          <Label>입주일</Label>
          <TextInput style={s.input} placeholder="예: 2026-07-20" value={form.move_in_date} onChangeText={set("move_in_date")} keyboardType="numbers-and-punctuation" />
          <Label>전입신고</Label>
          <Choice options={REPORTED} value={form.move_in_reported} onChange={set("move_in_reported")} />

          <TouchableOpacity style={[s.button, { marginTop: 16 }, saving && { opacity: 0.6 }]} onPress={save} disabled={saving}>
            <Text style={s.buttonText}>{saving ? "저장 중…" : "저장하기"}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
