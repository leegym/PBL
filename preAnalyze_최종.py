from bisect import bisect_right
from datetime import datetime
import json
import os
from pathlib import Path
from urllib.parse import quote_plus
from dotenv import load_dotenv
from openai import OpenAI
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = BASE_DIR / "outputs"

_ENV_CANDIDATE = BASE_DIR / ".env"
load_dotenv(dotenv_path=_ENV_CANDIDATE if _ENV_CANDIDATE.exists() else None)

OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

ANNUAL_RATE = 0.045
PYEONG_M2 = 3.305785
NEW_MAX_YEARS = 5
SEMI_NEW_MAX_YEARS = 10
MIN_AREA_PY = 3.0
MAX_AREA_PY = 30.0
MIN_DIFF_THRESHOLD = 0.5
MIN_MEANINGFUL_CORR = 0.15


class RefinedAnalysisText(BaseModel):
    header_summary: str = Field(
        description=(
            "정확히 아래 3줄 형식을 지킨 요약 블록:\n"
            "실질 월 주거비 : ~만 원(보증금 ~만 원, 월세 ~만 원)\n"
            "월 주거비는 ~지역 월세의 상위 ~%예요\n"
            "(지역 평균은 ~만 원으로 내 월세가 ~만 원 높아요/낮아요)"
        )
    )
    direction_intro: str = Field(
        description="저희가 추측한 월세가 높게/낮게/비슷하게 나온 주요 원인은 다음과 같아요"
    )
    key_reasons: list[str] = Field(
        description="제공된 근거만 바탕으로 핵심 원인 2~3개를 간결하고 자연스럽게 다듬은 문장 목록"
    )


def build_database_url(database_url: str | None = None) -> str:
    direct_url = (database_url or os.getenv("DATABASE_URL") or "").strip()
    if direct_url:
        return direct_url

    host = (os.getenv("DB_HOST") or "").strip()
    port = (os.getenv("DB_PORT") or "5432").strip()
    name = (os.getenv("DB_NAME") or "").strip()
    user = (os.getenv("DB_USER") or "").strip()
    password = os.getenv("DB_PASSWORD") or ""

    missing = [
        key
        for key, val in [
            ("DB_HOST", host),
            ("DB_NAME", name),
            ("DB_USER", user),
            ("DB_PASSWORD", password),
        ]
        if not val
    ]
    if missing:
        raise ValueError(
            f".env에 필요한 DB 환경변수가 누락되었습니다: {', '.join(missing)}"
        )

    encoded_user = quote_plus(user)
    encoded_password = quote_plus(password)
    return f"postgresql://{encoded_user}:{encoded_password}@{host}:{port}/{name}"


def _connect_pg(database_url: str):
    try:
        import psycopg  # type: ignore

        return psycopg.connect(database_url)
    except ImportError:
        pass

    try:
        import psycopg2  # type: ignore

        return psycopg2.connect(database_url)
    except ImportError as exc:
        raise RuntimeError(
            "PostgreSQL 연결 드라이버가 필요합니다. `pip install psycopg[binary]` 또는 `pip install psycopg2-binary`를 설치해 주세요."
        ) from exc


def discover_available_regions_from_db(database_url: str | None = None) -> list[str]:
    db_url = build_database_url(database_url)
    conn = _connect_pg(db_url)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT DISTINCT dong FROM rent_prices WHERE analysis_result IS NOT NULL ORDER BY dong ASC"
                )
                rows = cur.fetchall()
                return [str(r[0]).strip() for r in rows if r and r[0] and str(r[0]).strip()]
    finally:
        conn.close()


def load_region_stats_from_db(region: str, database_url: str | None = None) -> dict:
    db_url = build_database_url(database_url)
    dong_clean = region.strip()
    conn = _connect_pg(db_url)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT analysis_result FROM rent_prices WHERE dong = %s ORDER BY id DESC LIMIT 1",
                    (dong_clean,),
                )
                row = cur.fetchone()
    finally:
        conn.close()

    if not row or row[0] is None:
        raise ValueError(f"DB(rent_prices)에서 '{dong_clean}' 지역의 분석 통계 데이터를 찾을 수 없습니다.")

    payload = row[0]
    if isinstance(payload, str):
        return json.loads(payload)
    if isinstance(payload, dict):
        return payload
    raise ValueError(f"'{dong_clean}' 지역의 analysis_result 형식이 올바르지 않습니다.")


def calc_effective_rent(deposit: float, rent: float, annual_rate: float = ANNUAL_RATE) -> float:
    return rent + deposit * (annual_rate / 12.0)


def format_diff_phrase(diff: float, unit: str = "만 원", threshold: float = 0.1) -> str:
    if abs(diff) <= threshold:
        return f"거의 비슷해요({abs(diff):.2f}{unit} 차이)"
    direction = "높아요" if diff > 0 else "낮아요"
    return f"{abs(diff):.2f}{unit} {direction}"


def calc_pct_change(base: float, target: float) -> float | None:
    if base == 0:
        return None
    return round(((target - base) / abs(base)) * 100.0, 1)


def format_trend_pct(pct: float | None, fall_phrase: str, rise_phrase: str) -> str | None:
    if pct is None or abs(pct) < 0.5:
        return None
    if pct < 0:
        return f"{fall_phrase} 약 {abs(pct):.1f}% 낮아지는 추세를 보여요"
    return f"{rise_phrase} 약 {abs(pct):.1f}% 높아지는 추세를 보여요"


def calc_percentile_rank(sorted_values: list[float], value: float) -> float | None:
    if not sorted_values:
        return None
    idx = bisect_right(sorted_values, value)
    return round((idx / len(sorted_values)) * 100.0, 1)


def get_build_year_group(year: int | None, ref_year: int) -> str | None:
    if year is None:
        return None
    age = ref_year - year
    if age <= NEW_MAX_YEARS:
        return "신축"
    if age <= SEMI_NEW_MAX_YEARS:
        return "준신축"
    return "구축"


def get_period_group(months: int | None) -> str | None:
    if months is None:
        return None
    if months < 12:
        return "단기"
    if months == 12:
        return "1년"
    if months <= 24:
        return "장기"
    return "초장기"


def get_quantile_py_group(py: float, q25: float, q50: float, q75: float) -> tuple[str, str]:
    """
    반환값: (stats JSON 키 매칭용 구간명, 사용자 표시용 평수 구간 이름)
    """
    if py <= q25:
        return f"하위25%(~{q25:.1f}평)", "좁은 편"
    if py <= q50:
        return f"25~50%({q25:.1f}~{q50:.1f}평)", "약간 좁은 편"
    if py <= q75:
        return f"50~75%({q50:.1f}~{q75:.1f}평)", "약간 넓은 편"
    return f"상위25%({q75:.1f}평~)", "넓은 편"


def _ordered_py_keys(
    by_py_map: dict, q25: float | None, q50: float | None, q75: float | None
) -> list[str]:
    if q25 is not None and q50 is not None and q75 is not None:
        preferred = [
            f"하위25%(~{q25:.1f}평)",
            f"25~50%({q25:.1f}~{q50:.1f}평)",
            f"50~75%({q50:.1f}~{q75:.1f}평)",
            f"상위25%({q75:.1f}평~)",
        ]
        matched = [k for k in preferred if k in by_py_map]
        if len(matched) >= 2:
            return matched
    return list(by_py_map.keys())


def analyze_contract(
    region: str,
    deposit: float,
    rent: float,
    area_m2: float | None = None,
    build_year: int | None = None,
    months: int | None = None,
    month: str | None = None,
    stats: dict | None = None,
    database_url: str | None = None,
) -> tuple[dict, dict]:
    loaded_stats = stats if stats is not None else load_region_stats_from_db(region, database_url)

    region_label = loaded_stats.get("region", region.strip())
    overall = loaded_stats["overall"]
    corrs = loaded_stats.get("correlations", {})
    dists = loaded_stats.get("distributions", {})
    ref_year = loaded_stats.get("reference_year", datetime.now().year)
    data_period = loaded_stats.get("data_period", "미상")
    py_q = loaded_stats.get("py_quantiles")

    base_mean = overall["eff_rent_mean"]
    base_median = overall["eff_rent_median"]

    user_eff = round(calc_effective_rent(deposit, rent), 2)
    diff_mean = round(user_eff - base_mean, 2)
    diff_median = round(user_eff - base_median, 2)

    user_direction = -1 if diff_mean < -0.1 else (1 if diff_mean > 0.1 else 0)

    pct_low = calc_percentile_rank(dists.get("eff_rent_sorted", []), user_eff)
    pct_high = round(100.0 - pct_low, 1) if pct_low is not None else None
    pct_text = (
        f"{region_label} 실거래 중 상위 약 {pct_high:.1f}% 위치예요."
        if pct_high is not None
        else ""
    )

    summary_text = (
        f"[{region_label}] 보증금 {deposit:g}만 원·월세 {rent:g}만 원 기준 실질 월주거비는 약 {user_eff:.2f}만 원이에요. "
        f"지역 평균({base_mean:.2f}만 원)보다 {format_diff_phrase(diff_mean)}. {pct_text}".strip()
    )

    strong_candidates: list[tuple[float, str]] = []
    fallback_candidates: list[tuple[float, str]] = []

    def push_candidate(score: float, msg: str, factor_direction: int, is_strong: bool = True) -> None:
        fallback_candidates.append((score, msg))
        if not is_strong:
            return
        if user_direction == 0 or factor_direction == user_direction:
            strong_candidates.append((score, msg))

    by_grp = get_build_year_group(build_year, ref_year)
    by_map = loaded_stats.get("by_build_year", {})

    area_info = None
    py_grp_key = None
    py_grp_label = None

    if area_m2 and area_m2 > 0:
        user_py = area_m2 / PYEONG_M2
        user_per_py = round(user_eff / user_py, 2)
        avg_per_py = overall["eff_per_py_mean"]
        py_diff = round(user_per_py - avg_per_py, 2)
        py_pct_low = calc_percentile_rank(dists.get("eff_per_py_sorted", []), user_per_py)

        in_range = MIN_AREA_PY <= user_py <= MAX_AREA_PY
        if py_q and in_range:
            py_grp_key, py_grp_label = get_quantile_py_group(
                user_py, py_q["q25"], py_q["q50"], py_q["q75"]
            )

        area_info = {
            "area_m2": area_m2,
            "area_py": round(user_py, 2),
            "within_outlier_range": in_range,
            "py_group": py_grp_label or py_grp_key,
            "eff_per_py": user_per_py,
            "avg_eff_per_py": avg_per_py,
            "diff_per_py": py_diff,
            "per_py_percentile_low": py_pct_low,
        }

        by_py_map = loaded_stats.get("by_py_group", {})
        if py_grp_key and py_grp_key in by_py_map:
            py_grp_info = by_py_map[py_grp_key]
            grp_mean = py_grp_info["eff_rent_mean"]
            user_vs_py_grp = round(user_eff - grp_mean, 2)

            grp_per_py_mean = py_grp_info.get("eff_per_py_mean", avg_per_py)
            user_vs_grp_per_py = round(user_per_py - grp_per_py_mean, 2)

            factor_dir = -1 if user_vs_py_grp < -0.1 else (1 if user_vs_py_grp > 0.1 else 0)
            py_dir = -1 if user_vs_grp_per_py < -0.1 else (1 if user_vs_grp_per_py > 0.1 else 0)
            effective_area_dir = factor_dir if factor_dir != 0 else py_dir

            ordered_keys = _ordered_py_keys(
                by_py_map,
                py_q.get("q25") if py_q else None,
                py_q.get("q50") if py_q else None,
                py_q.get("q75") if py_q else None,
            )
            valid_py_items = [by_py_map[k] for k in ordered_keys if by_py_map[k].get("count", 0) >= 5]

            py_trend_str = ""
            per_py_trend_str = ""
            if len(valid_py_items) >= 2:
                pct_total = calc_pct_change(
                    valid_py_items[0]["eff_rent_mean"],
                    valid_py_items[-1]["eff_rent_mean"],
                )
                trend_txt = format_trend_pct(
                    pct_total,
                    "면적이 넓어질수록 실질 월 주거비가",
                    "면적이 넓어질수록 실질 월 주거비가",
                )
                if trend_txt:
                    py_trend_str = f" {trend_txt}."

                if "eff_per_py_mean" in valid_py_items[0] and "eff_per_py_mean" in valid_py_items[-1]:
                    pct_unit = calc_pct_change(
                        valid_py_items[0]["eff_per_py_mean"],
                        valid_py_items[-1]["eff_per_py_mean"],
                    )
                    unit_trend_txt = format_trend_pct(
                        pct_unit,
                        "평당 실질 월 주거비가",
                        "평당 실질 월 주거비가",
                    )
                    if unit_trend_txt:
                        per_py_trend_str = f" {unit_trend_txt}."

            msg = (
                f"{py_grp_label} 면적 구간에 속해요.{py_trend_str}{per_py_trend_str} "
                f"내 실질 월주거비는 이 구간 기준보다 {format_diff_phrase(user_vs_py_grp)}, "
                f"평당 실질 월주거비도 이 구간 기준보다 {format_diff_phrase(user_vs_grp_per_py, unit='만 원/평')}."
            )

            r_py_eff = corrs.get("area_py_vs_eff_rent")
            r_py_unit = corrs.get("area_py_vs_eff_per_py")
            max_r = max([abs(x) for x in [r_py_eff, r_py_unit] if x is not None], default=0.0)
            score = (
                max(abs(user_vs_py_grp), abs(user_vs_grp_per_py * 2.0))
                + (1.5 if max_r >= MIN_MEANINGFUL_CORR else 0.0)
            )
            is_strong = (
                abs(user_vs_py_grp) >= MIN_DIFF_THRESHOLD
                or abs(user_vs_grp_per_py) >= 0.2
                or max_r >= MIN_MEANINGFUL_CORR
            )
            push_candidate(score, msg, effective_area_dir, is_strong=is_strong)

    # 1. 유사조건 교차비교 (연식구분 × 평수분위구간)
    cross_info = None
    if by_grp and py_grp_key:
        c_data = loaded_stats.get("by_age_py", {}).get(f"{by_grp}|{py_grp_key}")
        if c_data:
            c_mean = c_data["eff_rent_mean"]
            user_vs_c = round(user_eff - c_mean, 2)
            factor_dir = -1 if user_vs_c < -0.1 else (1 if user_vs_c > 0.1 else 0)
            cross_info = {
                "condition": f"{by_grp}, {py_grp_label}",
                "count": c_data["count"],
                "group_mean": c_mean,
                "diff_from_user": user_vs_c,
            }
            msg = (
                f"건물 연식과 면적을 모두 고려했을 때 해당 건물은 {by_grp}, {py_grp_label}에 속해요. "
                f"내 실질 월주거비는 비슷한 연식·면적 조건보다 {format_diff_phrase(user_vs_c)}."
            )
            push_candidate(
                abs(user_vs_c) + 1.0,
                msg,
                factor_dir,
                is_strong=abs(user_vs_c) >= MIN_DIFF_THRESHOLD,
            )

    # 2. 건축연식 추이 + 비교
    if by_grp and by_grp in by_map:
        info = by_map[by_grp]
        grp_mean = info["eff_rent_mean"]
        user_vs_grp = round(user_eff - grp_mean, 2)
        factor_dir = -1 if user_vs_grp < -0.1 else (1 if user_vs_grp > 0.1 else 0)

        age_trend_str = ""
        if (
            "구축" in by_map
            and "신축" in by_map
            and by_map["구축"].get("count", 0) >= 5
            and by_map["신축"].get("count", 0) >= 5
        ):
            pct_new_vs_old = calc_pct_change(
                by_map["구축"]["eff_rent_mean"], by_map["신축"]["eff_rent_mean"]
            )
            t_txt = format_trend_pct(
                pct_new_vs_old,
                "구축 대비 신축일수록 실질 월 주거비가",
                "구축 대비 신축일수록 실질 월 주거비가",
            )
            if t_txt:
                age_trend_str = f" {t_txt}."

        msg = (
            f"{by_grp} 건물에 속해요.{age_trend_str} "
            f"내 실질 월주거비는 비슷한 연식 조건보다 {format_diff_phrase(user_vs_grp)}."
        )
        r_by = corrs.get("build_year_vs_eff_rent")
        r_by_unit = corrs.get("build_year_vs_eff_per_py")
        max_r_by = max([abs(x) for x in [r_by, r_by_unit] if x is not None], default=0.0)
        score = abs(user_vs_grp) + (1.0 if max_r_by >= MIN_MEANINGFUL_CORR else 0.0)
        is_strong = abs(user_vs_grp) >= MIN_DIFF_THRESHOLD or max_r_by >= MIN_MEANINGFUL_CORR
        push_candidate(score, msg, factor_dir, is_strong=is_strong)

    # 3. 계약월 추이 + 비교
    if month:
        m_key = month.zfill(2)
        info = loaded_stats.get("by_month", {}).get(m_key)
        if info and info["count"] > 0:
            m_mean = info["eff_rent_mean"]
            user_vs_m = round(user_eff - m_mean, 2)
            factor_dir = -1 if user_vs_m < -0.1 else (1 if user_vs_m > 0.1 else 0)

            msg = (
                f"{int(m_key)}월 계약에 속해요. "
                f"내 실질 월주거비는 해당 월 기준보다 {format_diff_phrase(user_vs_m)}."
            )
            push_candidate(
                abs(user_vs_m),
                msg,
                factor_dir,
                is_strong=(abs(user_vs_m) >= MIN_DIFF_THRESHOLD and info["count"] >= 5),
            )

    # 4. 계약기간 추이 + 비교
    p_grp = get_period_group(months)
    p_map = loaded_stats.get("by_period", {})
    if p_grp and p_grp in p_map:
        info = p_map[p_grp]
        p_mean = info["eff_rent_mean"]
        user_vs_p = round(user_eff - p_mean, 2)
        factor_dir = -1 if user_vs_p < -0.1 else (1 if user_vs_p > 0.1 else 0)

        ordered_vals = [
            p_map[k]["eff_rent_mean"]
            for k in ["단기", "1년", "장기", "초장기"]
            if k in p_map and p_map[k].get("count", 0) >= 5
        ]
        period_trend_str = ""
        if len(ordered_vals) >= 2:
            pct_period = calc_pct_change(ordered_vals[0], ordered_vals[-1])
            t_txt = format_trend_pct(
                pct_period,
                "계약 기간이 길어질수록 실질 월 주거비가",
                "계약 기간이 길어질수록 실질 월 주거비가",
            )
            if t_txt:
                period_trend_str = f" {t_txt}."

        period_label = f"{months}개월({p_grp})" if months is not None else p_grp
        msg = (
            f"{period_label} 계약에 속해요.{period_trend_str} "
            f"내 실질 월주거비는 비슷한 계약 기간 기준보다 {format_diff_phrase(user_vs_p)}."
        )
        r_months = corrs.get("months_vs_eff_rent")
        max_r_m = abs(r_months) if r_months is not None else 0.0
        score = abs(user_vs_p) + (0.8 if max_r_m >= MIN_MEANINGFUL_CORR else 0.0)
        is_strong = abs(user_vs_p) >= MIN_DIFF_THRESHOLD or max_r_m >= MIN_MEANINGFUL_CORR
        push_candidate(score, msg, factor_dir, is_strong=is_strong)

    chosen = strong_candidates if strong_candidates else fallback_candidates
    chosen.sort(key=lambda x: x[0], reverse=True)
    inferred_reasons = [msg for _, msg in chosen]

    if not inferred_reasons:
        inferred_reasons.append("추가로 입력한 세부 조건이 없어 전체 실거래 분포와만 비교했어요.")

    analysis_result = {
        "region": region_label,
        "data_period": data_period,
        "reference_year": ref_year,
        "deposit": deposit,
        "rent": rent,
        "effective_rent": user_eff,
        "benchmark_mean": base_mean,
        "benchmark_median": base_median,
        "percentile_low": pct_low,
        "percentile_high": pct_high,
        "diff_from_mean": diff_mean,
        "diff_from_median": diff_median,
        "summary_text": summary_text,
        "area_summary": area_info,
        "cross_summary": cross_info,
        "inferred_reasons": inferred_reasons,
        "disclaimer": (
            f"[{region_label}] 기준 데이터 기간: {data_period} (연 1회 제공 실거래가 기반). "
            "옵션·관리비·수리 상태·상세 위치는 미포함이므로 추정 참고용으로 활용해 주세요."
        ),
    }
    return analysis_result, loaded_stats


def _format_top_line(region_label: str, percentile_low: float | None) -> str:
    if percentile_low is None:
        return f"월 주거비는 {region_label} 월세 분포 기준이에요"
    pct_high = round(100.0 - percentile_low, 1)
    return f"월 주거비는 {region_label} 월세의 상위 {pct_high:.1f}%예요"


def _fallback_refined_text(analysis_result: dict) -> dict:
    diff = analysis_result.get("diff_from_mean", 0.0)
    deposit = analysis_result.get("deposit", 0.0)
    rent = analysis_result.get("rent", 0.0)
    eff = analysis_result.get("effective_rent", 0.0)
    mean_val = analysis_result.get("benchmark_mean", 0.0)
    region_label = analysis_result.get("region", "지역")
    pct_low = analysis_result.get("percentile_low")

    if diff > 0.1:
        diff_tail = f"{abs(diff):.2f}만 원 높아요"
        intro = "저희가 추측한 월세가 높게 나온 주요 원인은 다음과 같아요"
    elif diff < -0.1:
        diff_tail = f"{abs(diff):.2f}만 원 낮아요"
        intro = "저희가 추측한 월세가 낮게 나온 주요 원인은 다음과 같아요"
    else:
        diff_tail = f"{abs(diff):.2f}만 원 차이로 비슷해요"
        intro = "저희가 추측한 월세 수준과 관련된 주요 근거는 다음과 같아요"

    line1 = f"실질 월 주거비 : {eff:.2f}만 원(보증금 {deposit:g}만 원, 월세 {rent:g}만 원)"
    line2 = _format_top_line(region_label, pct_low)
    line3 = f"(지역 평균은 {mean_val:.2f}만 원으로 내 월세가 {diff_tail})"

    reasons = [r.replace("\n", " ") for r in analysis_result.get("inferred_reasons", [])[:3]]
    return {
        "header_summary": f"{line1}\n{line2}\n{line3}",
        "direction_intro": intro,
        "key_reasons": reasons,
        "source": "deterministic_fallback",
    }


def refine_analysis_with_openai(
    analysis_result: dict,
    model: str = OPENAI_MODEL,
) -> dict:
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        return _fallback_refined_text(analysis_result)

    pct_low = analysis_result.get("percentile_low")
    diff_mean = analysis_result.get("diff_from_mean", 0.0)
    pct_high = round(100.0 - pct_low, 1) if pct_low is not None else None

    fact_payload = {
        "region": analysis_result.get("region"),
        "deposit": analysis_result.get("deposit"),
        "rent": analysis_result.get("rent"),
        "effective_rent": analysis_result.get("effective_rent"),
        "benchmark_mean": analysis_result.get("benchmark_mean"),
        "percentile_high": pct_high,
        "diff_from_mean": diff_mean,
        "top_reasons": analysis_result.get("inferred_reasons", [])[:3],
    }

    system_instruction = (
        "너는 부동산 실거래가 분석 결과를 지정된 형식에 맞춰 깔끔하게 다듬는 편집자다.\n"
        "규칙:\n"
        "1. 입력 fact_payload에 있는 숫자와 방향만 사용해라. 새 숫자나 새 원인을 절대 만들지 마라.\n"
        "2. 괄호 안 상관관계 설명이나 r 값, 거래 건수(N건), 구간 평균 금액, 평수 숫자 범위는 절대 적지 마라.\n"
        "3. 면적 구간은 '좁은 편', '약간 좁은 편', '약간 넓은 편', '넓은 편' 같은 평수 구간 이름으로만 표현해라.\n"
        "4. 면적 근거를 말할 때는 실질 월 주거비와 평당 실질 월 주거비 비교·추세를 함께 포함해라.\n"
        "5. 월세 위치 퍼센트는 높든 낮든 상관없이 반드시 '상위 {percentile_high:.1f}%' 기준으로만 적어라('하위' 금지).\n"
        "6. header_summary는 반드시 아래 3줄 형식을 지켜라:\n"
        "실질 월 주거비 : {effective_rent:.2f}만 원(보증금 {deposit:g}만 원, 월세 {rent:g}만 원)\n"
        "월 주거비는 {region} 월세의 상위 {percentile_high:.1f}%예요\n"
        "(지역 평균은 {benchmark_mean:.2f}만 원으로 내 월세가 {abs(diff_from_mean):.2f}만 원 높아요/낮아요)\n"
        "7. direction_intro는 '저희가 추측한 월세가 높게 나온 주요 원인은 다음과 같아요' (또는 낮게/비슷하게) 형태로 맞춰라.\n"
        "8. key_reasons에는 top_reasons의 핵심 내용만 자연스럽고 간결하게 정리해라."
    )

    try:
        client = OpenAI(api_key=api_key)
        response = client.responses.parse(
            model=model,
            instructions=system_instruction,
            input=json.dumps(fact_payload, ensure_ascii=False),
            text_format=RefinedAnalysisText,
        )
        parsed = response.output_parsed
        if parsed is None:
            return _fallback_refined_text(analysis_result)

        return {
            "header_summary": parsed.header_summary,
            "direction_intro": parsed.direction_intro,
            "key_reasons": parsed.key_reasons,
            "source": "openai",
        }
    except Exception:
        return _fallback_refined_text(analysis_result)


def build_chart_data(analysis_result: dict, stats: dict) -> dict:
    overall = stats.get("overall", {})
    user_eff = analysis_result.get("effective_rent")
    pct_low = analysis_result.get("percentile_low")

    quartile_bars = [
        {"key": "q25", "label": "하위 25%(Q1)", "value": overall.get("eff_rent_q25")},
        {"key": "median", "label": "중앙값(Q2)", "value": overall.get("eff_rent_median")},
        {"key": "mean", "label": "지역 평균", "value": overall.get("eff_rent_mean")},
        {"key": "q75", "label": "상위 25%(Q3)", "value": overall.get("eff_rent_q75")},
        {"key": "user", "label": "내 계약", "value": user_eff},
    ]

    comparison_bars = [
        {
            "key": "region_mean",
            "label": f"{analysis_result.get('region', '지역')} 전체 평균",
            "value": analysis_result.get("benchmark_mean"),
            "count": stats.get("total_filtered_count"),
        }
    ]

    cross = analysis_result.get("cross_summary")
    if cross:
        comparison_bars.append(
            {
                "key": "cross_age_py",
                "label": f"유사조건({cross['condition']})",
                "value": cross["group_mean"],
                "count": cross["count"],
            }
        )

    area_sum = analysis_result.get("area_summary")
    if area_sum and area_sum.get("py_group"):
        comparison_bars.append(
            {
                "key": "py_group",
                "label": f"면적구간({area_sum['py_group']})",
                "value": area_sum.get("avg_eff_per_py"),
                "count": stats.get("total_filtered_count"),
            }
        )

    percentile_gauge = {
        "percentile_low": pct_low,
        "percentile_high": round(100.0 - pct_low, 1) if pct_low is not None else None,
        "user_value": user_eff,
        "unit": "만 원",
    }

    return {
        "quartile_bars": quartile_bars,
        "comparison_bars": comparison_bars,
        "percentile_gauge": percentile_gauge,
    }


def run_full_analysis(
    region: str,
    deposit: float,
    rent: float,
    area_m2: float | None = None,
    build_year: int | None = None,
    months: int | None = None,
    month: str | None = None,
    database_url: str | None = None,
    save_json_path: str | Path | None = None,
) -> dict:
    """
    DB에서 불러온 지역 통계를 바탕으로 분석·문장 정제·차트 데이터를 통합해 JSON(dict)으로 반환한다.
    """
    stats = load_region_stats_from_db(region=region, database_url=database_url)
    analysis_result, _ = analyze_contract(
        region=region,
        deposit=deposit,
        rent=rent,
        area_m2=area_m2,
        build_year=build_year,
        months=months,
        month=month,
        stats=stats,
        database_url=database_url,
    )
    refined = refine_analysis_with_openai(analysis_result)
    chart_data = build_chart_data(analysis_result, stats)

    result_json = {
        "region": analysis_result["region"],
        "data_period": analysis_result["data_period"],
        "reference_year": analysis_result["reference_year"],
        "input": {
            "deposit": deposit,
            "rent": rent,
            "area_m2": area_m2,
            "build_year": build_year,
            "months": months,
            "month": month,
        },
        "metrics": {
            "effective_rent": analysis_result["effective_rent"],
            "benchmark_mean": analysis_result["benchmark_mean"],
            "benchmark_median": analysis_result["benchmark_median"],
            "percentile_low": analysis_result["percentile_low"],
            "percentile_high": analysis_result["percentile_high"],
            "diff_from_mean": analysis_result["diff_from_mean"],
            "diff_from_median": analysis_result["diff_from_median"],
        },
        "formatted_report": refined,
        "details": {
            "summary_text": analysis_result["summary_text"],
            "area_summary": analysis_result["area_summary"],
            "cross_summary": analysis_result["cross_summary"],
            "inferred_reasons": analysis_result["inferred_reasons"],
            "disclaimer": analysis_result["disclaimer"],
        },
        "chart_data": chart_data,
    }

    if save_json_path is not None:
        out_path = Path(save_json_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(result_json, f, ensure_ascii=False, indent=2)

    return result_json


def ask_region(regions: list[str]) -> str:
    while True:
        raw = input(f"분석할 지역을 선택하세요 ({' / '.join(regions)}): ").strip()
        if raw in regions:
            return raw
        print(f"목록에 있는 지역 중 하나를 입력해 주세요: {', '.join(regions)}")


def ask_float(prompt: str, allow_empty: bool = False) -> float | None:
    while True:
        raw = input(prompt).strip()
        if allow_empty and raw == "":
            return None
        try:
            return float(raw.replace(",", ""))
        except ValueError:
            print("숫자로 입력해 주세요.")


def ask_int(prompt: str, allow_empty: bool = True) -> int | None:
    while True:
        raw = input(prompt).strip()
        if allow_empty and raw == "":
            return None
        try:
            return int(raw)
        except ValueError:
            print("정수로 입력해 주세요.")


def main() -> dict | None:
    try:
        regions = discover_available_regions_from_db()
    except Exception as exc:
        print(f"DB 지역 목록 조회 실패: {exc}")
        return None

    if not regions:
        print("DB(rent_prices)에 분석 가능한 지역 데이터가 없습니다.")
        print("먼저 preAnalysis.py를 실행해 지역별 분석 JSON을 DB에 저장해 주세요.")
        return None

    region = ask_region(regions)

    print(f"\n=== {region} 실질 월주거비 분석 테스트(DB 연동) ===")
    deposit = ask_float("보증금(만원, 예: 500): ")
    rent = ask_float("월세(만원, 예: 42): ")
    area_m2 = ask_float("계약면적(㎡, 선택 / 엔터 가능): ", allow_empty=True)
    build_year = ask_int("건축년도(예: 2018, 선택 / 엔터 가능): ", allow_empty=True)
    months = ask_int("계약기간 개월 수(예: 12, 선택 / 엔터 가능): ", allow_empty=True)
    month_raw = input("계약월(1~12, 선택 / 엔터 가능): ").strip()
    month = month_raw.zfill(2) if month_raw.isdigit() else None

    result_json = run_full_analysis(
        region=region,
        deposit=deposit,
        rent=rent,
        area_m2=area_m2,
        build_year=build_year,
        months=months,
        month=month,
    )

    json_output = json.dumps(result_json, ensure_ascii=False, indent=2)
    print("\n--- 분석 결과 (JSON) ---")
    print(json_output)
    return result_json


if __name__ == "__main__":
    main()