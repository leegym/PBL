import json
import os
import re
from fractions import Fraction
from pathlib import Path
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)


def get_db_connection():
    """Supabase PostgreSQL DB 연결"""
    return psycopg2.connect(
        host=os.getenv("DB_HOST"),
        port=int(os.getenv("DB_PORT", 5432)),
        dbname=os.getenv("DB_NAME", "postgres"),
        user=os.getenv("DB_USER"),
        password=os.getenv("DB_PASSWORD"),
        sslmode="require"
    )


def _ensure_dict(raw_json) -> dict:
    """DB의 jsonb 컬럼 값을 파이썬 dict로 안전하게 변환"""
    if raw_json is None:
        return {}
    if isinstance(raw_json, dict):
        return dict(raw_json)
    if isinstance(raw_json, str):
        return json.loads(raw_json)
    return {}


def fetch_contract_from_db(conn, contract_id: int) -> tuple[dict, dict] | None:
    """contracts 테이블에서 계약서 메타정보 및 structured_text 조회"""
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("""
            SELECT id, user_id, file_name, structured_text,
                   deposit, monthly_rent, landlord_name, property_address, status
            FROM contracts
            WHERE id = %s;
        """, (contract_id,))
        row = cur.fetchone()

    if not row:
        return None

    data = _ensure_dict(row.get("structured_text"))

    # structured_text에 값이 비어 있을 경우 테이블 기본 컬럼으로 보완
    if not data.get("소재지") and row.get("property_address"):
        data["소재지"] = row["property_address"]
    if data.get("보증금") is None and row.get("deposit") is not None:
        data["보증금"] = row["deposit"]
    if data.get("월세") is None and row.get("monthly_rent") is not None:
        data["월세"] = row["monthly_rent"]
    if not data.get("임대인_성명") and row.get("landlord_name"):
        data["임대인_성명"] = row["landlord_name"]

    return dict(row), data


def fetch_registry_from_db(conn, registry_id: int) -> tuple[dict, dict] | None:
    """registries 테이블에서 지정한 registry_id로 등기부등본 조회"""
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("""
            SELECT id, user_id, contract_id, file_name, structured_text,
                   property_address, owner_name, mortgage_total, has_seizure, has_trust, status
            FROM registries
            WHERE id = %s;
        """, (registry_id,))
        row = cur.fetchone()

    if not row:
        return None

    data = _ensure_dict(row.get("structured_text"))

    # structured_text에 값이 비어 있을 경우 테이블 기본 컬럼으로 보완
    if not data.get("표제부_주소") and row.get("property_address"):
        data["표제부_주소"] = row["property_address"]
    if not data.get("소유자_목록") and row.get("owner_name"):
        data["소유자_목록"] = [
            {"소유자이름": name.strip(), "지분": None, "권리자_및_기타사항": None}
            for name in str(row["owner_name"]).split(",")
            if name.strip()
        ]
    if not data.get("근저당_채권최고액_목록") and row.get("mortgage_total"):
        data["근저당_채권최고액_목록"] = [
            {"순위번호": None, "채권최고액": row["mortgage_total"], "근저당권자": None}
        ]
    if not data.get("신탁등기") and row.get("has_trust") is not None:
        data["신탁등기"] = {"신탁등기_여부": bool(row["has_trust"])}

    return dict(row), data


def print_recent_records(conn):
    """조회 편의를 위해 최근 저장된 계약서/등기부등본 ID 목록 출력"""
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("""
            SELECT id, file_name, landlord_name, deposit, status
            FROM contracts
            ORDER BY id DESC
            LIMIT 5;
        """)
        contracts = cur.fetchall()

        cur.execute("""
            SELECT id, file_name, owner_name, mortgage_total, status
            FROM registries
            ORDER BY id DESC
            LIMIT 5;
        """)
        registries = cur.fetchall()

    print("=== 최근 저장된 임대차계약서 (contracts) ===")
    for c in contracts:
        print(f"  - ID: {c['id']} | 파일: {c['file_name']} | 임대인: {c['landlord_name']} | 보증금: {c['deposit']} | 상태: {c['status']}")

    print("\n=== 최근 저장된 등기부등본 (registries) ===")
    for r in registries:
        print(f"  - ID: {r['id']} | 파일: {r['file_name']} | 소유자: {r['owner_name']} | 근저당: {r['mortgage_total']} | 상태: {r['status']}")
    print()


def parse_krw_amount(raw_val) -> int:
    """'5,000만원', '50만 원', '1억 2,000만 원', '10000000' 등을 원(KRW) 단위 정수로 변환"""
    if raw_val is None:
        return 0
    if isinstance(raw_val, (int, float)):
        return int(raw_val)

    text = str(raw_val).replace(",", "").replace(" ", "")
    if not text:
        return 0

    total = 0
    eok_match = re.search(r"(\d+(?:\.\d+)?)억", text)
    if eok_match:
        total += int(float(eok_match.group(1)) * 100_000_000)
        text = text[eok_match.end():]

    man_match = re.search(r"(\d+(?:\.\d+)?)만", text)
    if man_match:
        total += int(float(man_match.group(1)) * 10_000)
        text = text[man_match.end():]

    rem_match = re.search(r"(\d+(?:\.\d+)?)", text)
    if rem_match:
        total += int(float(rem_match.group(1)))

    return total


def parse_share_ratio(raw_share) -> Fraction | None:
    """'2분의 1', '1/2', '지분 2분의 1', '단독소유' 등 지분 문자열을 Fraction으로 변환"""
    if raw_share is None:
        return None
    s = str(raw_share).strip()
    if not s or "단독" in s:
        return Fraction(1, 1)

    kor_frac = re.search(r"(\d+)\s*분의\s*(\d+)", s)
    if kor_frac:
        denom = int(kor_frac.group(1))
        numer = int(kor_frac.group(2))
        if denom > 0:
            return Fraction(numer, denom)

    slash_frac = re.search(r"(\d+)\s*/\s*(\d+)", s)
    if slash_frac:
        denom = int(slash_frac.group(2))
        numer = int(slash_frac.group(1))
        if denom > 0:
            return Fraction(numer, denom)

    pct_match = re.search(r"(\d+(?:\.\d+)?)\s*%", s)
    if pct_match:
        return Fraction(str(float(pct_match.group(1)) / 100.0))

    return None


def _normalize_name(name: str) -> str:
    """이름 비교를 위해 공백을 제거합니다."""
    return re.sub(r"\s+", "", (name or "").strip())


def is_masked_name_match(landlord_name: str, owner_name: str) -> bool:
    """임대인 이름에 '*'가 없으면 전체 일치, '*'가 있을 때만 앞·마지막 글자 일치 여부 확인"""
    l_clean = _normalize_name(landlord_name)
    o_clean = _normalize_name(owner_name)
    if not l_clean or not o_clean:
        return False
    if "*" not in l_clean:
        return l_clean == o_clean
    if len(l_clean) >= 2 and len(o_clean) >= 2:
        return l_clean[0] == o_clean[0] and l_clean[-1] == o_clean[-1]
    return False


def _normalize_address(addr: str) -> str:
    """주소 비교를 위해 공백 및 불필요한 구분자를 정규화합니다."""
    return re.sub(r"[\s,\(\)\[\]\-]+", "", addr).strip()


def cross_check_contract_and_registry(contract_data: dict, registry_data: dict) -> list[str]:
    """DB에서 불러온 계약서와 등기부등본 핵심 항목을 교차 점검합니다."""
    notes: list[str] = []

    # 1. 임대인 이름 vs 등기부 소유자 이름 및 지분 과반수 확인
    landlord = (contract_data.get("임대인_성명") or "").strip()
    owners_raw = [
        o for o in registry_data.get("소유자_목록", [])
        if (o.get("소유자이름") or "").strip()
    ]
    owner_names = [(o.get("소유자이름") or "").strip() for o in owners_raw]

    if not landlord:
        notes.append("[1. 소유자/임대인 확인] 계약서 임대인 성명이 확인되지 않았습니다.")
    elif not owner_names:
        notes.append("[1. 소유자/임대인 확인] 등기부 갑구 소유자 정보가 확인되지 않았습니다.")
    elif len(owner_names) == 1:
        only_owner = owner_names[0]
        if is_masked_name_match(landlord, only_owner):
            notes.append(
                f"[1. 소유자/임대인 확인] 임대인('{landlord}')이 "
                f"등기부 단독 소유자('{only_owner}')와 일치합니다."
            )
        else:
            notes.append(
                f"[1. 소유자/임대인 확인] 불일치 주의: 계약서 임대인('{landlord}')이 "
                f"등기부 단독 소유자('{only_owner}')와 다릅니다."
            )
    else:
        matched_owners = [
            o for o in owners_raw
            if is_masked_name_match(landlord, (o.get("소유자이름") or "").strip())
        ]
        if not matched_owners:
            notes.append(
                f"[1. 소유자/임대인 확인] 불일치 주의: 계약서 임대인('{landlord}')과 일치하는 "
                f"소유자가 등기부 공동소유자({owner_names}) 중에 없습니다."
            )
        else:
            parsed_shares = [(o, parse_share_ratio(o.get("지분"))) for o in owners_raw]
            all_parsed = all(ratio is not None for _, ratio in parsed_shares)

            if all_parsed:
                total_ratio = sum(ratio for _, ratio in parsed_shares)
                landlord_ratio = sum(
                    ratio for o, ratio in parsed_shares
                    if is_masked_name_match(landlord, (o.get("소유자이름") or "").strip())
                )
                is_majority = landlord_ratio > (total_ratio / 2)
                pct_str = f"{float(landlord_ratio / total_ratio) * 100:.1f}%" if total_ratio > 0 else "확인 불가"

                if is_majority:
                    notes.append(
                        f"[1. 소유자/임대인 확인] 임대인('{landlord}')이 공동소유자 중 한 명과 일치하며, "
                        f"보유 지분이 총 지분의 과반수({pct_str})를 충족합니다."
                    )
                else:
                    notes.append(
                        f"[1. 소유자/임대인 확인] 과반수 미달 주의: 임대인('{landlord}')이 공동소유자 중 한 명과 일치하나 "
                        f"보유 지분({pct_str})이 총 지분의 과반수(50% 초과)에 미치지 못합니다. "
                        f"다른 공동소유자 동의 또는 위임 여부를 확인하세요."
                    )
            else:
                share_summary = ", ".join(
                    f"{(o.get('소유자이름') or '').strip()}(지분: {o.get('지분') or '미기재'})"
                    for o in owners_raw
                )
                notes.append(
                    f"[1. 소유자/임대인 확인] 임대인('{landlord}')과 일치하는 소유자가 있으나 "
                    f"지분 비율을 자동 계산할 수 없습니다. 지분 내역을 직접 확인하세요: [{share_summary}]"
                )

    # 2. 건물내역_용도 확인
    building_usage = (registry_data.get("건물내역_용도") or "").strip()
    if not building_usage:
        notes.append("[2. 건물 용도 확인] 등기부 건물내역_용도 정보가 확인되지 않았습니다.")
    else:
        notes.append(f"[2. 건물 용도 확인] 등기부 건물내역_용도: '{building_usage}'")
        if any(kw in building_usage for kw in ["근생빌라", "근린생활시설"]):
            notes.append(
                "  -> 안내: 건물 내역_용도가 '근생빌라' 또는 '근린생활시설'에 해당하므로 "
                "불법 용도 변경 주택일 확률이 높습니다. 건축물대장상 실제 용도 및 위반건축물 여부를 꼭 확인하세요."
            )
        if any(kw in building_usage for kw in ["단독주택", "다가구주택", "다가구"]):
            notes.append(
                "  -> 안내: 건물 내역_용도가 '단독주택' 또는 '다가구주택'에 해당하므로 "
                "토지 등기부등본의 확인이 추가적으로 필요할 수 있습니다."
            )

    # 3. 채권최고액(합계 및 채권최고액합계/1.2) 및 보증금 소액임차인 우선변제권 안내
    mortgages = registry_data.get("근저당_채권최고액_목록", [])
    total_max_claim = sum(parse_krw_amount(m.get("채권최고액")) for m in mortgages)
    estimated_loan = int(round(total_max_claim / 1.2)) if total_max_claim > 0 else 0

    notes.append(
        f"[3. 근저당·채권최고액] 채권최고액 합계: {total_max_claim:,}원 / "
        f"추정 실제 대출금(채권최고액합계 ÷ 1.2): 약 {estimated_loan:,}원"
    )

    deposit_krw = parse_krw_amount(contract_data.get("보증금"))
    threshold_krw = 75_000_000  # 7,500만 원

    if deposit_krw == 0 and contract_data.get("보증금") is None:
        notes.append("[3. 소액임차인 우선변제권] 계약서 보증금 정보가 없어 소액임차인 기준을 판정할 수 없습니다.")
    elif deposit_krw >= threshold_krw:
        notes.append(
            f"[3. 소액임차인 우선변제권] 계약 보증금({deposit_krw:,}원)이 7,500만 원 이상이므로 "
            f"소액임차인 우선변제권을 가질 수 없습니다."
        )
    else:
        notes.append(
            f"[3. 소액임차인 우선변제권] 계약 보증금({deposit_krw:,}원)이 7,500만 원 이상이 아니므로 "
            f"보증금 중 최대 2,500만 원까지 최우선변제를 받을 수 있습니다. "
            f"(※ 실제 최우선변제 적용 금액·기준은 주택임대차보호법 시행령상 지역별 기준 및 방공제 한도·비율에 따라 달라질 수 있습니다.)"
        )

    # 4. 신탁·권리제한 확인
    trust_info = registry_data.get("신탁등기") or {}
    has_trust = bool(trust_info.get("신탁등기_여부")) if isinstance(trust_info, dict) else bool(trust_info)

    risk_rights = registry_data.get("갑구_위험권리") or {}
    risk_keys = ["가압류", "압류", "경매개시결정", "가처분", "가등기", "예고등기"]
    detected_risks = [
        key for key in risk_keys
        if isinstance(risk_rights, dict) and bool(risk_rights.get(key))
    ]

    if not has_trust and not detected_risks:
        notes.append("[4. 신탁·권리제한 확인] 확인된 신탁·권리제한 없음")
    else:
        if has_trust:
            notes.append(
                "[4. 신탁·권리제한 확인] 주의: 신탁등기가 설정된 부동산입니다. "
                "신탁원부 확인 및 수탁자(신탁회사)의 임대차 동의 여부를 반드시 확인하세요."
            )
        for risk in detected_risks:
            notes.append(
                f"[4. 신탁·권리제한 확인] 주의: {risk} 등기가 확인되었습니다. "
                f"보증금 반환에 위험이 있을 수 있으므로 권리관계를 반드시 확인하세요."
            )

    return notes


if __name__ == "__main__":
    conn = None
    try:
        conn = get_db_connection()
        print_recent_records(conn)

        contract_id_raw = input("비교할 임대차계약서 ID(contracts.id)를 입력하세요: ").strip()
        if not contract_id_raw.isdigit():
            raise ValueError("계약서 ID는 숫자로 입력해야 합니다.")
        contract_id = int(contract_id_raw)

        contract_result = fetch_contract_from_db(conn, contract_id)
        if not contract_result:
            raise ValueError(f"contracts 테이블에서 ID {contract_id}번 데이터를 찾을 수 없습니다.")
        contract_meta, contract_data = contract_result

        registry_id_raw = input("비교할 등기부등본 ID(registries.id, 생략 시 0): ").strip()

        if registry_id_raw == "0":
            print("\n등기부등본 비교를 생략했습니다.")
        else:
            if not registry_id_raw.isdigit():
                raise ValueError("등기부등본 ID는 숫자 또는 0으로 입력해야 합니다.")
            registry_id = int(registry_id_raw)

            registry_result = fetch_registry_from_db(conn, registry_id)
            if not registry_result:
                raise ValueError(f"registries 테이블에서 ID {registry_id}번 데이터를 찾을 수 없습니다.")
            registry_meta, registry_data = registry_result

            print(f"\n[비교 대상] 계약서 #{contract_meta['id']}({contract_meta['file_name']}) ↔ 등기부 #{registry_meta['id']}({registry_meta['file_name']})")
            print("[계약서-등기부 핵심 교차 점검]")
            for line in cross_check_contract_and_registry(contract_data, registry_data):
                print(line)

    except (ValueError, psycopg2.Error) as e:
        print(f"오류 발생: {e}")
    finally:
        if conn:
            conn.close()
