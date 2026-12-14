# 시세 분석 (월세 비교)
# 루트의 preAnalyze_최종.py(채희 님 코드)를 불러와서 그대로 씀 — 그 파일은 고치지 않음
# 입력은 앱에서 직접 받고(DB 아님), 결과는 run_full_analysis가 돌려주는 JSON 그대로 앱에 보냄
import importlib.util
import math
import os
import threading
from datetime import date

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRICE_FILE = os.path.join(ROOT_DIR, "preAnalyze_최종.py")

_price = None
_price_lock = threading.Lock()


# 채희 님 코드 불러오기 (처음 한 번만)
def price_module():
    global _price
    with _price_lock:
        if _price is None:
            spec = importlib.util.spec_from_file_location("pre_analyze_final", PRICE_FILE)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            _price = module
    return _price


# 분석할 수 있는 동 목록 (rent_prices에 통계가 있는 동)
def regions():
    return price_module().discover_available_regions_from_db()


# 받침 따라 조사 붙이기: josa("보증금", "을", "를") → "보증금을"
def josa(word, with_final, without_final):
    code = ord(word[-1]) - 0xAC00
    return word + (with_final if 0 <= code < 11172 and code % 28 else without_final)


# 앱에서 받은 값 검사 → run_full_analysis에 넘길 값 (틀리면 ValueError)
def read_input(body):
    def number(name, label, required=False, whole=False, low=0.0, high=1e9):
        value = body.get(name)
        if value is None or str(value).strip() == "":
            if required:
                raise ValueError(josa(label, "을", "를") + " 적어 주세요")
            return None
        try:
            n = float(str(value).replace(",", "").strip())
        except ValueError:
            n = math.nan
        if not math.isfinite(n):
            raise ValueError(josa(label, "은", "는") + " 숫자로 적어 주세요")
        if whole:
            if n != int(n):
                raise ValueError(josa(label, "은", "는") + " 정수로 적어 주세요")
            n = int(n)
        if n < low or n > high:
            raise ValueError(josa(label, "은", "는") + " " + format(low, "g") + "~" + format(high, "g") + " 사이로 적어 주세요")
        return n

    region = str(body.get("region") or "").strip()
    if not region:
        raise ValueError("동을 골라 주세요")

    area_m2 = number("area_m2", "계약 면적", high=9999)
    month = number("month", "계약월", whole=True, low=1, high=12)
    return {
        "region": region,
        "deposit": number("deposit", "보증금", required=True, high=100000),  # 만 원
        "rent": number("rent", "월세", required=True, high=1000),  # 만 원
        "area_m2": area_m2 if area_m2 else None,  # 0이면 안 넣은 걸로
        "build_year": number("build_year", "건축년도", whole=True, low=1900, high=date.today().year + 1),
        "months": number("months", "계약 기간", whole=True, low=1, high=240),
        "month": str(month).zfill(2) if month else None,  # 채희 님 코드는 "01" 같은 글자로 받음
    }


# 분석 실행 → 채희 님 코드가 만든 JSON(dict) 그대로
def analyze(values):
    return price_module().run_full_analysis(**values)
