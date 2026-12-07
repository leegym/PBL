import os
import re
import sys

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import OCRcomparison_최종 as ocr_comp


def clean_hash_text(text):
    """문장 속 HASH_xxxx 토큰을 사용자 화면용 표현으로 정리"""
    if not text:
        return "", False
    has_hash = bool(re.search(r"HASH_[0-9a-fA-F]+", text))
    if not has_hash:
        return text, False

    cleaned = re.sub(r"\(\s*\[[^\]]*HASH_[0-9a-fA-F]+[^\]]*\]\s*\)", "", text)
    cleaned = re.sub(r"\(\s*'HASH_[0-9a-fA-F]+'\s*\)", "", cleaned)
    cleaned = re.sub(r"'?HASH_[0-9a-fA-F]+'?", "비식별 성명", cleaned)
    return cleaned, True


def split_footnote(text):
    """본문 뒤의 '(※ ...)' 부연 안내를 분리"""
    m = re.search(r"\s*(\(※.*\))\s*$", text or "")
    if not m:
        return text, None
    return text[:m.start()].strip(), m.group(1).strip()


def detect_key(raw_title):
    if "소유자" in raw_title or "임대인" in raw_title:
        return "owner", "소유자 · 임대인 확인"
    if "용도" in raw_title:
        return "usage", "건물 용도 확인"
    if "근저당" in raw_title or "채권최고액" in raw_title:
        return "mortgage", "근저당 · 채권최고액"
    if "소액임차인" in raw_title or "우선변제" in raw_title:
        return "priority", "소액임차인 우선변제권"
    return "etc", raw_title


def mask_person_label(name):
    s = (name or "").strip()
    if not s:
        return None
    if s.startswith("HASH_"):
        return "인식됨 (비식별 보호)"
    return s


def compare(db_conn, contract_id, registry_id):
    """DB에 저장된 계약서·등기부 데이터를 OCRcomparison_최종으로 교차 점검"""
    contract_res = ocr_comp.fetch_contract_from_db(db_conn, contract_id)
    if not contract_res:
        raise ValueError("계약서 데이터를 찾을 수 없어요")
    contract_meta, contract_data = contract_res

    registry_res = ocr_comp.fetch_registry_from_db(db_conn, registry_id)
    if not registry_res:
        raise ValueError("등기부등본 데이터를 찾을 수 없어요")
    registry_meta, registry_data = registry_res

    notes = ocr_comp.cross_check_contract_and_registry(contract_data, registry_data)

    # 비교에 쓰인 주요 수치·항목
    landlord_raw = (contract_data.get("임대인_성명") or "").strip()
    owners_raw = [
        o for o in (registry_data.get("소유자_목록") or [])
        if (o.get("소유자이름") or "").strip()
    ]
    building_usage = (registry_data.get("건물내역_용도") or "").strip() or None
    contract_usage = (contract_data.get("구조_용도") or "").strip() or None

    mortgages = registry_data.get("근저당_채권최고액_목록") or []
    parsed_claims = [ocr_comp.parse_krw_amount(m.get("채권최고액")) for m in mortgages]
    max_claim_total = sum(parsed_claims)
    estimated_loan = int(round(max_claim_total / 1.2)) if max_claim_total > 0 else 0
    active_mortgage_count = sum(1 for amt in parsed_claims if amt > 0)

    raw_deposit = contract_data.get("보증금")
    deposit_krw = ocr_comp.parse_krw_amount(raw_deposit)
    has_deposit = not (deposit_krw == 0 and raw_deposit is None)

    # 소유자 표시 문구
    if not owners_raw:
        owners_display = "미확인"
    elif len(owners_raw) == 1:
        only_label = mask_person_label(owners_raw[0].get("소유자이름"))
        owners_display = "단독 소유 · " + only_label if only_label else "단독 소유"
    else:
        owners_display = f"공동 소유 ({len(owners_raw)}명)"

    landlord_display = mask_person_label(landlord_raw) or "미확인"

    # notes 줄들을 항목별로 묶기
    grouped = []
    for line in notes:
        guide_match = re.match(r"^\s*->\s*(?:안내:\s*)?(.*)$", line)
        if guide_match and grouped:
            guide_text, _ = clean_hash_text(guide_match.group(1).strip())
            grouped[-1]["guides"].append(guide_text)
            continue

        head_match = re.match(r"^\[(?:\d+\.\s*)?([^\]]+)\]\s*(.*)$", line.strip())
        if head_match:
            raw_title = head_match.group(1).strip()
            raw_body = head_match.group(2).strip()
        else:
            raw_title = "교차 점검"
            raw_body = line.strip()

        cleaned_body, has_hash = clean_hash_text(raw_body)
        main_summary, footnote = split_footnote(cleaned_body)
        grouped.append({
            "raw_title": raw_title,
            "summary": main_summary,
            "footnote": footnote,
            "privacy_masked": has_hash,
            "guides": [],
        })

    items = []
    for idx, entry in enumerate(grouped, start=1):
        key, title = detect_key(entry["raw_title"])

        metrics = {}
        if key == "owner":
            metrics = {
                "landlord": landlord_display,
                "owners": owners_display,
            }
        elif key == "usage":
            metrics = {
                "registry_usage": building_usage,
                "contract_usage": contract_usage,
            }
        elif key == "mortgage":
            metrics = {
                "max_claim_total": max_claim_total,
                "estimated_loan": estimated_loan,
                "count": active_mortgage_count,
            }
        elif key == "priority":
            metrics = {
                "deposit": deposit_krw if has_deposit else None,
                "threshold": 75_000_000,
                "max_preferential": 25_000_000,
            }

        items.append({
            "no": idx,
            "key": key,
            "title": title,
            "summary": entry["summary"],
            "footnote": entry["footnote"],
            "privacy_masked": entry["privacy_masked"],
            "guides": entry["guides"],
            "metrics": metrics,
        })

    # 콘솔 출력 형태 그대로의 리포트 텍스트 (해시값만 비식별 정리)
    cleaned_lines = [clean_hash_text(line)[0] for line in notes]
    target_header = (
        f"[비교 대상] 계약서 #{contract_meta['id']}({contract_meta['file_name']}) "
        f"↔ 등기부 #{registry_meta['id']}({registry_meta['file_name']})"
    )
    report_lines = [target_header, "[계약서-등기부 핵심 교차 점검]"] + cleaned_lines

    return {
        "status": "completed",
        "contract": {
            "id": contract_meta["id"],
            "file_name": contract_meta["file_name"],
            "status": contract_meta["status"],
            "address": (contract_data.get("소재지") or "").strip() or None,
        },
        "registry": {
            "id": registry_meta["id"],
            "file_name": registry_meta["file_name"],
            "status": registry_meta["status"],
            "address": (registry_data.get("표제부_도로명주소") or registry_data.get("표제부_주소") or "").strip() or None,
        },
        "items": items,
        "report_text": "\n".join(report_lines),
    }
