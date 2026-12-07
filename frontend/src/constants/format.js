// 화면에 보여 줄 글자로 바꾸기 (금액, 날짜 등)

// 1234567 → "1,234,567"
function comma(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// 원 → "1억 5,000만 원", "300만 원", "4만 5,000원" (없으면 "-")
export function won(value) {
  if (value === null || value === undefined || value === "") return "-";
  const n = Math.round(Number(value));
  if (isNaN(n)) return "-";
  if (n === 0) return "0원";
  const eok = Math.floor(n / 100000000);
  const man = Math.floor((n % 100000000) / 10000);
  const rest = n % 10000;
  const parts = [];
  if (eok) parts.push(comma(eok) + "억");
  if (man) parts.push(comma(man) + "만");
  if (rest) parts.push(comma(rest));
  return parts.join(" ") + (rest ? "원" : " 원");
}

// "2026-07-20" → "2026.07.20" (없으면 "-")
export function day(value) {
  if (!value) return "-";
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[1] + "." + m[2] + "." + m[3] : String(value);
}

// 빈 값이면 "-"
export function text(value) {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

// 가려진 이름(HASH_…)인지
export function isHidden(value) {
  return typeof value === "string" && value.startsWith("HASH_");
}
