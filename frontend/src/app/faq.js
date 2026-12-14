// 자주 묻는 질문 (FAQ)
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Header, Text, TextInput } from "../components/ui";
import { api } from "../constants/api";
import { color, s } from "../constants/styles";

const CATEGORIES = [
  { id: "all", label: "전체" },
  { id: "contract", label: "계약서" },
  { id: "registry", label: "등기부" },
  { id: "living", label: "자취 생활" },
  { id: "app", label: "앱 이용" },
];

const CATEGORY_LABEL = {
  contract: "계약서",
  registry: "등기부",
  living: "자취 생활",
  app: "앱 이용",
};

// 답변 문장 속 **굵게** 와 *(참고)* 마크다운을 깔끔하게 렌더링
function renderRichText(line) {
  const parts = String(line || "").split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map(function (part, idx) {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <Text key={idx} style={{ fontWeight: "bold", color: color.text }}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <Text key={idx} style={{ color: color.gray }}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    return part;
  });
}

// 답변 본문 (- 불릿 줄과 일반 줄 분리)
function AnswerBody(props) {
  const lines = String(props.answer || "")
    .split(/\r?\n/)
    .map(function (l) { return l.trim(); })
    .filter(Boolean);

  return (
    <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line }}>
      {lines.map(function (line, idx) {
        const isBullet = /^[-•]\s+/.test(line);
        const body = isBullet ? line.replace(/^[-•]\s+/, "") : line;
        return (
          <View key={idx} style={{ flexDirection: "row", alignItems: "flex-start", marginBottom: idx === lines.length - 1 ? 0 : 8 }}>
            {isBullet ? (
              <Text style={{ fontSize: 13.5, color: color.main, fontWeight: "bold", marginRight: 7, lineHeight: 21 }}>•</Text>
            ) : null}
            <Text style={{ flex: 1, fontSize: 13.5, color: "#3a3a3a", lineHeight: 21 }}>
              {renderRichText(body)}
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

  async function loadFaqs() {
    setLoading(true);
    try {
      const list = await api("/api/faqs");
      setFaqs(Array.isArray(list) ? list : []);
      setError("");
    } catch (e) {
      setError(e.message || "FAQ를 불러오지 못했어요.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(function () {
    loadFaqs();
  }, []);

  function toggleItem(id) {
    setOpenIds(function (prev) {
      return Object.assign({}, prev, { [id]: !prev[id] });
    });
  }

  const filtered = useMemo(function () {
    const q = keyword.trim().toLowerCase();
    return faqs.filter(function (item) {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      const hay = ((item.question || "") + " " + (item.answer || "") + " " + (item.source || "")).toLowerCase();
      return hay.includes(q);
    });
  }, [faqs, category, keyword]);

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
          {keyword ? (
            <TouchableOpacity onPress={function () { setKeyword(""); }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={18} color="#aaa" />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* 카테고리 칩 */}
        <View style={[s.wrap, { marginBottom: 8 }]}>
          {CATEGORIES.map(function (cat) {
            const on = category === cat.id;
            return (
              <TouchableOpacity
                key={cat.id}
                style={[s.chip, on && s.chipOn]}
                onPress={function () { setCategory(cat.id); }}
                activeOpacity={0.7}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>{cat.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {loading ? (
          <ActivityIndicator color={color.main} style={{ marginTop: 40 }} />
        ) : error !== "" ? (
          <View style={{ alignItems: "center", marginTop: 32 }}>
            <Text style={{ color: color.red, fontSize: 14, textAlign: "center" }}>{error}</Text>
            <TouchableOpacity
              onPress={loadFaqs}
              style={{ marginTop: 12, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16, backgroundColor: color.main }}
            >
              <Text style={{ color: "#fff", fontSize: 13, fontWeight: "bold" }}>다시 시도</Text>
            </TouchableOpacity>
          </View>
        ) : filtered.length === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 40 }}>
            <Ionicons name="help-circle-outline" size={34} color="#ccc" />
            <Text style={{ color: "#aaa", fontSize: 14, marginTop: 8 }}>일치하는 질문이 없어요.</Text>
          </View>
        ) : (
          filtered.map(function (item) {
            const isOpen = Boolean(openIds[item.id]);
            const catName = CATEGORY_LABEL[item.category] || item.category;
            return (
              <View
                key={item.id}
                style={[
                  s.box,
                  {
                    padding: 14,
                    marginBottom: 10,
                    backgroundColor: isOpen ? "#fafbfc" : color.bg,
                    borderColor: isOpen ? "#dfe3ea" : color.line,
                  },
                ]}
              >
                <TouchableOpacity onPress={function () { toggleItem(item.id); }} activeOpacity={0.7}>
                  <View style={[s.row, { alignItems: "flex-start" }]}>
                    <View style={{ backgroundColor: "#fde8e9", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, marginRight: 8, marginTop: 1 }}>
                      <Text style={{ fontSize: 11, fontWeight: "bold", color: color.main }}>{catName}</Text>
                    </View>
                    <Text style={{ flex: 1, fontSize: 14.5, fontWeight: "bold", color: color.text, lineHeight: 21 }}>
                      {item.question}
                    </Text>
                    <Ionicons
                      name={isOpen ? "chevron-up" : "chevron-down"}
                      size={18}
                      color={isOpen ? color.main : color.gray}
                      style={{ marginLeft: 8, marginTop: 2 }}
                    />
                  </View>
                </TouchableOpacity>

                {isOpen ? <AnswerBody answer={item.answer} source={item.source} /> : null}
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
