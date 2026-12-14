// 자주 묻는 질문
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Header, Text, TextInput } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";

const categories = [
  { id: "all", label: "전체" },
  { id: "contract", label: "계약서" },
  { id: "registry", label: "등기부" },
  { id: "living", label: "자취 생활" },
  { id: "app", label: "앱 이용" },
];

const categoryNames = {
  contract: "계약서",
  registry: "등기부",
  living: "자취 생활",
  app: "앱 이용",
};

// 굵은 글씨(**)와 회색 글씨(*) 표시
function renderRichText(line) {
  let raw = "";
  if (line) {
    raw = String(line);
  }
  const parts = raw.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);

  return parts.map(function (part, idx) {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <Text key={idx} style={{ fontWeight: "bold", color: color.text }}>{part.slice(2, -2)}</Text>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <Text key={idx} style={{ color: color.gray }}>{part.slice(1, -1)}</Text>
      );
    }
    return part;
  });
}

// 답변 본문
function AnswerBody(props) {
  let rawAnswer = "";
  if (props.answer) {
    rawAnswer = String(props.answer);
  }

  const rawLines = rawAnswer.split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed !== "") {
      lines.push(trimmed);
    }
  }

  return (
    <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line }}>
      {lines.map(function (line, idx) {
        const isBullet = /^[-•]\s+/.test(line);
        let textLine = line;
        if (isBullet) {
          textLine = line.replace(/^[-•]\s+/, "");
        }

        let bottomGap = 8;
        if (idx === lines.length - 1) {
          bottomGap = 0;
        }

        return (
          <View key={idx} style={{ flexDirection: "row", alignItems: "flex-start", marginBottom: bottomGap }}>
            {isBullet ? (
              <Text style={{ fontSize: 13.5, color: color.main, fontWeight: "bold", marginRight: 7, lineHeight: 21 }}>•</Text>
            ) : null}
            <Text style={{ flex: 1, fontSize: 13.5, color: "#3a3a3a", lineHeight: 21 }}>
              {renderRichText(textLine)}
            </Text>
          </View>
        );
      })}

      {props.source ? (
        <View style={[s.row, { marginTop: 12, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, backgroundColor: color.bg, borderWidth: 1, borderColor: color.line, alignItems: "flex-start" }]}>
          <Ionicons name="book-outline" size={14} color={color.gray} style={{ marginTop: 2, marginRight: 6 }} />
          <Text style={{ flex: 1, fontSize: 11.5, color: color.gray, lineHeight: 17 }}>
            근거 · 출처: {props.source}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export default function FaqScreen() {
  const [faqs, setFaqs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("all");
  const [keyword, setKeyword] = useState("");
  const [openIds, setOpenIds] = useState({});

  // 목록 불러오기
  async function loadFaqs() {
    setLoading(true);
    try {
      const list = await api("/api/faqs");
      if (Array.isArray(list)) {
        setFaqs(list);
      } else {
        setFaqs([]);
      }
      setError("");
    } catch (e) {
      if (e.message) {
        setError(e.message);
      } else {
        setError("FAQ를 불러오지 못했어요.");
      }
    }
    setLoading(false);
  }

  useEffect(function () {
    loadFaqs();
  }, []);

  // 열기·닫기
  function toggleItem(id) {
    const next = {};
    for (const key in openIds) {
      next[key] = openIds[key];
    }
    next[id] = !openIds[id];
    setOpenIds(next);
  }

  // 카테고리·검색어 걸러내기
  const q = keyword.trim().toLowerCase();
  const filtered = [];
  for (let i = 0; i < faqs.length; i++) {
    const item = faqs[i];
    if (category !== "all" && item.category !== category) {
      continue;
    }
    if (q !== "") {
      let text = "";
      if (item.question) text += item.question + " ";
      if (item.answer) text += item.answer + " ";
      if (item.source) text += item.source;
      if (!text.toLowerCase().includes(q)) {
        continue;
      }
    }
    filtered.push(item);
  }

  // 본문 영역
  let listView = null;
  if (loading) {
    listView = <ActivityIndicator color={color.main} style={{ marginTop: 40 }} />;
  } else if (error !== "") {
    listView = (
      <View style={{ alignItems: "center", marginTop: 32 }}>
        <Text style={{ color: color.red, fontSize: 14, textAlign: "center" }}>{error}</Text>
        <TouchableOpacity
          onPress={loadFaqs}
          style={{ marginTop: 12, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16, backgroundColor: color.main }}
        >
          <Text style={{ color: "#fff", fontSize: 13, fontWeight: "bold" }}>다시 시도</Text>
        </TouchableOpacity>
      </View>
    );
  } else if (filtered.length === 0) {
    listView = (
      <View style={{ alignItems: "center", paddingVertical: 40 }}>
        <Ionicons name="help-circle-outline" size={34} color="#ccc" />
        <Text style={{ color: "#aaa", fontSize: 14, marginTop: 8 }}>일치하는 질문이 없어요.</Text>
      </View>
    );
  } else {
    listView = filtered.map(function (item) {
      const isOpen = Boolean(openIds[item.id]);
      let catName = item.category;
      if (categoryNames[item.category]) {
        catName = categoryNames[item.category];
      }

      let boxBg = color.bg;
      let boxBorder = color.line;
      let arrowIcon = "chevron-down";
      let arrowColor = color.gray;
      if (isOpen) {
        boxBg = "#fafbfc";
        boxBorder = "#dfe3ea";
        arrowIcon = "chevron-up";
        arrowColor = color.main;
      }

      return (
        <View key={item.id} style={[s.box, { padding: 14, marginBottom: 10, backgroundColor: boxBg, borderColor: boxBorder }]}>
          <TouchableOpacity onPress={function () { toggleItem(item.id); }} activeOpacity={0.7}>
            <View style={[s.row, { alignItems: "flex-start" }]}>
              <View style={{ backgroundColor: "#fde8e9", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, marginRight: 8, marginTop: 1 }}>
                <Text style={{ fontSize: 11, fontWeight: "bold", color: color.main }}>{catName}</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 14.5, fontWeight: "bold", color: color.text, lineHeight: 21 }}>
                {item.question}
              </Text>
              <Ionicons name={arrowIcon} size={18} color={arrowColor} style={{ marginLeft: 8, marginTop: 2 }} />
            </View>
          </TouchableOpacity>

          {isOpen ? <AnswerBody answer={item.answer} source={item.source} /> : null}
        </View>
      );
    });
  }

  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <Header back title="자주 묻는 질문 (FAQ)" />

      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {/* 검색창 */}
        <View style={[s.row, { backgroundColor: color.soft, borderWidth: 1, borderColor: color.line, borderRadius: 10, paddingHorizontal: 12, marginBottom: 12 }]}>
          <Ionicons name="search-outline" size={18} color={color.gray} />
          <TextInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder="궁금한 키워드를 검색해 보세요 (예: 보증금, 전입신고)"
            style={{ flex: 1, paddingVertical: 10, paddingHorizontal: 8, fontSize: 14, color: color.text }}
          />
          {keyword !== "" ? (
            <TouchableOpacity onPress={function () { setKeyword(""); }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={18} color="#aaa" />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* 카테고리 선택 */}
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 14 }}>
          {categories.map(function (cat, idx) {
            const on = category === cat.id;
            let gapRight = 6;
            if (idx === categories.length - 1) {
              gapRight = 0;
            }

            return (
              <TouchableOpacity
                key={cat.id}
                style={[
                  s.chip,
                  { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, marginBottom: 0, marginRight: gapRight },
                  on && s.chipOn,
                ]}
                onPress={function () { setCategory(cat.id); }}
                activeOpacity={0.7}
              >
                <Text style={[s.chipText, { fontSize: 12.5 }, on && s.chipTextOn]} numberOfLines={1}>
                  {cat.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {listView}
      </ScrollView>
    </SafeAreaView>
  );
}