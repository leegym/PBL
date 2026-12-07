// 계약서 분석 공용 값 (결과 화면, 마이페이지, 계약서 보기에서 같이 씀)
import { color } from "./styles";

// 특약 등급 (DB contract_findings.level)
export const LEVELS = {
  risk: { name: "위험", bg: color.red, fg: "#fff", icon: "warning", dot: "🔴" },
  caution: { name: "주의", bg: "#f6c445", fg: "#3d2c00", icon: "warning", dot: "🟡" },
  normal: { name: "보통", bg: "#e6e8eb", fg: "#333", icon: "checkmark", dot: "⚪" },
};

// 종합 위험도 (DB contracts.overall_level)
export const OVERALL = {
  risk: { name: "높음", color: color.red, emoji: "🚨" },
  caution: { name: "중간", color: color.orange, emoji: "⚠️" },
  normal: { name: "낮음", color: color.green, emoji: "✅" },
};

// 분석 중인지 (DB contracts.status)
export function isAnalyzing(status) {
  return status === "processing";
}

// 분석이 끝났는지 (waiting_input: 읽었지만 계약일 등 일부를 못 읽어서 확인 필요)
export function isAnalyzed(status) {
  return status === "completed" || status === "waiting_input";
}

// 분석 상태 → 글자
export function statusName(status) {
  if (isAnalyzing(status)) return "분석 중";
  if (status === "completed") return "분석 완료";
  if (status === "waiting_input") return "분석 완료 · 확인 필요";
  if (status === "failed") return "분석 실패";
  return "분석 전";
}
