// 공용 스타일
import { StyleSheet } from "react-native";

export const color = {
  main: "#d6303a",   // 포인트 색
  text: "#222",
  gray: "#888",
  line: "#eee",
  bg: "#fff",
  soft: "#f5f6f8",
  red: "#e5484d",
  yellow: "#f5b301",
  orange: "#f08c00",
  green: "#2a9d5c",
};

export const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg },
  content: { padding: 16, paddingBottom: 30 },

  // 섹션 제목
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 20, marginBottom: 10 },
  sectionTitle: { fontSize: 17, fontWeight: "bold", color: color.text },
  more: { fontSize: 13, color: color.gray },

  // 테두리 박스
  box: { borderWidth: 1, borderColor: color.line, borderRadius: 12, backgroundColor: color.bg },

  // 리스트 줄
  listItem: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: color.line },
  itemTitle: { fontSize: 15, color: color.text },
  itemSub: { fontSize: 13, color: color.gray, marginTop: 4 },

  row: { flexDirection: "row", alignItems: "center" },
  wrap: { flexDirection: "row", flexWrap: "wrap" },

  // 2칸 카드
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  card: { width: "48%", marginBottom: 14 },
  thumb: { height: 150, borderWidth: 1, borderColor: color.line, borderRadius: 12, backgroundColor: color.soft, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontSize: 14, color: color.text, marginTop: 8, flex: 1 },

  // 동그란 버튼
  chip: { paddingVertical: 7, paddingHorizontal: 13, borderRadius: 20, borderWidth: 1, borderColor: color.line, marginRight: 6, marginBottom: 8 },
  chipOn: { backgroundColor: color.main, borderColor: color.main },
  chipText: { color: color.text, fontSize: 13 },
  chipTextOn: { color: "#fff", fontWeight: "bold" },

  input: { borderWidth: 1, borderColor: color.line, borderRadius: 10, padding: 12, fontSize: 15, marginBottom: 10, color: color.text, backgroundColor: color.soft },
  button: { backgroundColor: color.main, borderRadius: 24, paddingVertical: 13, alignItems: "center" },
  buttonText: { color: "#fff", fontSize: 15, fontWeight: "bold" },

  // 떠 있는 버튼
  fab: { position: "absolute", right: 18, bottom: 28, width: 50, height: 50, borderRadius: 25, backgroundColor: color.bg, borderWidth: 1, borderColor: color.line, alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
});

// [생활 화면]
export const ls = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg },
  content: { padding: 16, paddingBottom: 40 },
  title: { fontSize: 17, fontWeight: "bold", marginTop: 12, marginBottom: 6, color: color.text },
  card: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: color.line },
  plain: { paddingVertical: 10 },
  row: { flexDirection: "row", alignItems: "center" },
  wrap: { flexDirection: "row", flexWrap: "wrap" },
  big: { fontSize: 15, color: color.text },
  small: { fontSize: 13, color: color.gray, marginTop: 3 },
  done: { textDecorationLine: "line-through", color: "#bbb" },
  empty: { color: "#aaa", marginVertical: 10 },
  error: { color: color.red, marginBottom: 10 },
  input: { borderWidth: 1, borderColor: color.line, backgroundColor: color.soft, borderRadius: 10, padding: 12, fontSize: 15, marginBottom: 10, color: color.text },
  chip: { paddingVertical: 7, paddingHorizontal: 13, borderRadius: 20, borderWidth: 1, borderColor: color.line, marginRight: 6, marginBottom: 8 },
  chipOn: { backgroundColor: color.main, borderColor: color.main },
  chipText: { color: color.text, fontSize: 13 },
  chipTextOn: { color: "#fff", fontWeight: "bold" },
  button: { backgroundColor: color.main, borderRadius: 24, padding: 13, alignItems: "center", marginTop: 4 },
  buttonText: { color: "#fff", fontSize: 15, fontWeight: "bold" },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: color.main, marginRight: 12, alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: color.main },
  del: { color: color.red, fontSize: 11, borderWidth: 1, borderColor: color.red, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2, marginLeft: 10, overflow: "hidden" },
});
