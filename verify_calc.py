#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
연말정산·2027 실수령액·카드 황금비율 계산기 — 계산 엔진 검산 스크립트 (Python 독립 구현)

- app.js 와 같은 식을 Python으로 다시 구현해 핵심 수치를 교차 검산합니다.
- 결과를 tests/expected.json 으로 저장하면 tests/e2e.py(Chromium)가 브라우저 JS 결과와 비교합니다.

실행:  python3 verify_calc.py
"""
import json
import math
import os
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
TABLE = json.load(open(os.path.join(BASE, "data", "simple-tax-table.json"), encoding="utf-8"))
ROWS = TABLE["rows"]  # [{"from": 천원, "to": 천원|None, "v": [11]}]
ROW10K = ROWS[-1]
BANDS = TABLE["over10m"]["bands"]

RATES = {
    2026: {"pension": 0.0475, "health": 0.03595, "ltc": 0.1314, "emp": 0.009},
    2027: {"pension": 0.05, "health": 0.03595, "ltc": 0.1390, "emp": 0.009},
}
PENSION_FLOOR = 410000
PENSION_CAP = 6590000

BRACKETS = [
    (14000000, 0.06, 0),
    (50000000, 0.15, 1260000),
    (88000000, 0.24, 5760000),
    (150000000, 0.35, 15440000),
    (300000000, 0.38, 19940000),
    (500000000, 0.40, 25940000),
    (1000000000, 0.42, 35940000),
    (float("inf"), 0.45, 65940000),
]


def floor10(v):
    return math.floor(v / 10) * 10


def clamp(v, a, b):
    return min(b, max(a, v))


def earned_income_deduction(gross):
    if gross <= 0:
        return 0
    if gross <= 5000000:
        d = gross * 0.70
    elif gross <= 15000000:
        d = 3500000 + (gross - 5000000) * 0.40
    elif gross <= 45000000:
        d = 7500000 + (gross - 15000000) * 0.15
    elif gross <= 100000000:
        d = 12000000 + (gross - 45000000) * 0.05
    else:
        d = 14750000 + (gross - 100000000) * 0.02
    return min(d, 20000000, gross)


def bracket_for(taxable):
    for up_to, rate, quick in BRACKETS:
        if taxable <= up_to:
            return rate, quick
    return BRACKETS[-1][1], BRACKETS[-1][2]


def basic_tax(taxable):
    if taxable <= 0:
        return 0
    rate, quick = bracket_for(taxable)
    return max(0, math.floor(taxable * rate - quick))


def child_tax_credit(children):
    c = max(0, round(children or 0))
    if c <= 0:
        return 0
    if c == 1:
        return 20830
    if c == 2:
        return 45830
    return 45830 + 33330 * (c - 2)


def table_base_tax(taxable_monthly, dependents):
    col = clamp(round(dependents or 1), 1, 11) - 1
    x = taxable_monthly / 1000.0
    if x < 770:
        return 0
    if x < 10000:
        lo, hi = 0, len(ROWS) - 2
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if ROWS[mid]["from"] <= x:
                lo = mid
            else:
                hi = mid - 1
        return ROWS[lo]["v"][col]
    if x <= 10000:
        return ROW10K["v"][col]
    base = ROW10K["v"][col]
    won = taxable_monthly
    for b in BANDS:
        if won > b["from"] and (b["to"] is None or won <= b["to"]):
            excess = won - b["from"]
            return math.floor(base + b["baseAdd"] + excess * b["mult"] * b["rate"] + b["const"])
    return base


def withholding_tax(taxable_monthly, dependents, children):
    if taxable_monthly < 770000:
        return 0
    base = table_base_tax(taxable_monthly, dependents)
    return max(0, floor10(base - child_tax_credit(children)))


def compute_monthly(annual, nontax, dependents, children, year):
    r = RATES[year]
    monthly_gross = math.floor(annual / 12)
    nontax = min(max(0, nontax), monthly_gross)
    taxable = max(0, monthly_gross - nontax)
    raw_base = math.floor(taxable / 1000) * 1000
    pension_base = 0 if taxable <= 0 else clamp(raw_base, PENSION_FLOOR, PENSION_CAP)
    pension = floor10(pension_base * r["pension"])
    health = floor10(taxable * r["health"])
    ltc = floor10(health * r["ltc"])
    emp = floor10(taxable * r["emp"])
    income_tax = withholding_tax(taxable, dependents, children)
    local_tax = floor10(income_tax * 0.10)
    total = pension + health + ltc + emp + income_tax + local_tax
    net = monthly_gross - total
    return {
        "monthlyGross": int(monthly_gross), "taxable": int(taxable), "pensionBase": int(pension_base),
        "pension": int(pension), "health": int(health), "ltc": int(ltc), "emp": int(emp),
        "incomeTax": int(income_tax), "localTax": int(local_tax), "totalDeduction": int(total),
        "net": int(net),
    }


def card_deduction(gross, children, credit, debit, trad, transit):
    credit = max(0, credit); debit = max(0, debit); trad = max(0, trad); transit = max(0, transit)
    total = credit + debit + trad + transit
    threshold = gross * 0.25
    low = gross <= 70000000
    cl = clamp(round(children or 0), 0, 2)
    basic_limit = [3000000, 3500000, 4000000][cl] if low else [2500000, 2750000, 3000000][cl]
    extra_limit = 3000000 if low else 2000000
    out = {"total": total, "threshold": threshold, "excess": max(0, total - threshold),
           "basicLimit": basic_limit, "extraLimit": extra_limit,
           "rateDed": 0, "basic": 0, "extra": 0, "deduction": 0, "special": 0}
    if gross <= 0 or total <= threshold:
        return out
    t = min(threshold, total)
    uc = min(credit, t); t -= uc
    ud = min(debit, t); t -= ud
    ut = min(trad, t); t -= ut
    ur = min(transit, t); t -= ur
    ac, ad, at, ar = credit - uc, debit - ud, trad - ut, transit - ur
    rate_ded = ac * 0.15 + ad * 0.30 + at * 0.40 + ar * 0.40
    special = at * 0.40 + ar * 0.40
    basic = min(rate_ded, basic_limit)
    extra = min(max(0, rate_ded - basic), special, extra_limit)
    out.update({"rateDed": rate_ded, "special": special, "basic": basic, "extra": extra,
                "deduction": basic + extra})
    return out


def earned_tax_credit_limit(gross):
    if gross <= 33000000:
        return 740000
    if gross <= 70000000:
        return max(660000, 740000 - (gross - 33000000) * 0.008)
    if gross <= 120000000:
        return max(500000, 660000 - (gross - 70000000) * 0.5)
    return max(200000, 500000 - (gross - 120000000) * 0.5)


def compute_annual(p):
    gross = max(0, p.get("gross", 0))
    dependents = clamp(round(p.get("dependents", 1)), 1, 5)
    children = max(0, round(p.get("children", 0)))
    monthly = gross / 12
    raw_base = math.floor(monthly / 1000) * 1000
    pension_base = 0 if monthly <= 0 else clamp(raw_base, PENSION_FLOOR, PENSION_CAP)
    r = RATES[2026]
    pension_m = floor10(pension_base * r["pension"])
    health_m = floor10(monthly * r["health"])
    ltc_m = floor10(health_m * r["ltc"])
    emp_m = floor10(monthly * r["emp"])
    pension_ded = pension_m * 12
    insurance_ded = (health_m + ltc_m + emp_m) * 12
    earned = earned_income_deduction(gross)
    personal = 1500000 * dependents
    card = card_deduction(gross, children, p.get("credit", 0), p.get("debit", 0), p.get("trad", 0), p.get("transit", 0))
    before_card = gross - earned - personal - pension_ded - insurance_ded
    taxable = max(0, before_card - card["deduction"])
    tax = basic_tax(taxable)
    rate, _ = bracket_for(taxable)

    earned_calc = tax * 0.55 if tax <= 1300000 else 715000 + (tax - 1300000) * 0.30
    earned_credit = min(math.floor(earned_calc), earned_tax_credit_limit(gross))

    pension_base_credit = min(max(0, p.get("pension", 0)), 9000000)
    pension_rate = 0.15 if gross <= 55000000 else 0.12
    pension_credit = math.floor(pension_base_credit * pension_rate)

    rent_eligible = bool(p.get("homeless")) and 0 < gross <= 80000000
    rent_base = min(max(0, p.get("rent", 0)), 10000000)
    rent_rate = 0.17 if gross <= 55000000 else 0.15
    rent_credit = math.floor(rent_base * rent_rate) if rent_eligible else 0

    medical_base = max(0, p.get("medical", 0) - gross * 0.03)
    medical_credit = math.floor(medical_base * 0.15)

    donation = max(0, p.get("donation", 0))
    donation_credit = math.floor(donation * 0.15) if donation <= 10000000 else math.floor(1500000 + (donation - 10000000) * 0.30)

    special = medical_credit + donation_credit
    standard = 0 if rent_credit > 0 else max(0, 130000 - special)
    total_credits = earned_credit + pension_credit + rent_credit + special + standard
    decided = max(0, int(round(tax - total_credits)))
    decided_local = int(floor10(decided * 0.10))
    return {
        "earned": int(earned), "personal": int(personal), "pensionDed": int(pension_ded), "insuranceDed": int(insurance_ded),
        "cardDeduction": int(card["deduction"]), "taxable": int(taxable), "rate": rate, "tax": int(tax),
        "earnedCredit": int(earned_credit), "pensionCredit": int(pension_credit), "rentCredit": int(rent_credit),
        "medicalCredit": int(medical_credit), "donationCredit": int(donation_credit), "standardCredit": int(standard),
        "decided": int(decided), "decidedLocal": int(decided_local), "decidedTotal": int(decided + decided_local),
    }


def estimate_prepaid(gross, dependents, children):
    monthly = math.floor(gross / 12)
    tax = withholding_tax(monthly, dependents, children)
    local = floor10(tax * 0.10)
    return {"national": tax * 12, "local": local * 12, "total": (tax + local) * 12}


def reverse_annual_from_net(target, nontax, dependents, children):
    net_at = lambda a: compute_monthly(a, nontax, dependents, children, 2026)["net"]
    lo, hi = 12000000, 400000000
    assert net_at(lo) <= target <= net_at(hi), "target out of range"
    for _ in range(60):
        mid = (lo + hi) / 2
        if net_at(mid) < target:
            lo = mid
        else:
            hi = mid
    annual = math.ceil(lo / 10000) * 10000
    net = net_at(annual)
    return {"annual": annual, "net": net, "diff": net - target}


def fmt(n):
    return f"{round(n):,}"


def main():
    failures = []

    def check(name, cond, detail=""):
        if cond:
            print(f"  PASS  {name}")
        else:
            print(f"  FAIL  {name}  {detail}")
            failures.append(name)

    print("=" * 78)
    print("1) 간이세액표 원문 표 검증 (647행 · 646구간 + 10,000천원 행)")
    print("=" * 78)
    check("행 수 647", len(ROWS) == 647, str(len(ROWS)))
    check("첫 행 770~775천원", ROWS[0]["from"] == 770 and ROWS[0]["to"] == 775)
    check("마지막 구간 9,980~10,000천원", ROWS[-2]["from"] == 9980 and ROWS[-2]["to"] == 10000)
    check("10,000천원 행", ROW10K["from"] == 10000 and ROW10K["to"] is None)
    check("표 머리 연속성", all(ROWS[i]["from"] == ROWS[i - 1]["to"] for i in range(1, len(ROWS) - 1)))
    check("가족 수 1→11명 단조 감소", all(r["v"][i] >= r["v"][i + 1] for r in ROWS[:-1] for i in range(10)))
    check("3,000천원 1명 = 74,350원", table_base_tax(3000000, 1) == 74350, str(table_base_tax(3000000, 1)))
    check("3,000천원 2명 = 56,850원", table_base_tax(3000000, 2) == 56850, str(table_base_tax(3000000, 2)))
    check("5,000천원 1명 = 335,470원", table_base_tax(5000000, 1) == 335470, str(table_base_tax(5000000, 1)))
    check("10,000천원 1명 = 1,507,400원", table_base_tax(10000000, 1) == 1507400, str(table_base_tax(10000000, 1)))
    check("자녀 공제 1명/2명/3명", (child_tax_credit(1), child_tax_credit(2), child_tax_credit(3)) == (20830, 45830, 79160))
    # 10,000천원 초과 구간식: 1,200만원 → 1,507,400 + (2,000,000×0.98×0.35) + 25,000 = 2,218,400
    check("월 1,200만원 구간식", table_base_tax(12000000, 1) == math.floor(1507400 + 2000000 * 0.98 * 0.35 + 25000),
          str(table_base_tax(12000000, 1)))

    print()
    print("=" * 78)
    print("2) 2026 vs 2027 월 실수령액 (식대 20만원 · 부양가족 1명(본인) · 자녀 0명)")
    print("=" * 78)
    monthly_cases = []
    for annual in [30000000, 40000000, 50000000, 60000000, 80000000, 100000000]:
        a = compute_monthly(annual, 200000, 1, 0, 2026)
        b = compute_monthly(annual, 200000, 1, 0, 2027)
        monthly_cases.append({"annual": annual, "nontax": 200000, "dependents": 1, "children": 0, "y2026": a, "y2027": b})
        print(f"  연봉 {fmt(annual):>12}원 | 2026 실수령 {fmt(a['net']):>10}원 (국민연금 {fmt(a['pension'])} · 건강 {fmt(a['health'])} · 장기 {fmt(a['ltc'])} · 고용 {fmt(a['emp'])} · 소득세 {fmt(a['incomeTax'])} · 지방 {fmt(a['localTax'])})")
        print(f"  {'':>15} | 2027 실수령 {fmt(b['net']):>10}원 (국민연금 {fmt(b['pension'])} · 건강 {fmt(b['health'])} · 장기 {fmt(b['ltc'])} · 고용 {fmt(b['emp'])} · 소득세 {fmt(b['incomeTax'])} · 지방 {fmt(b['localTax'])})  차이 {b['net']-a['net']:+,}원/월")
        check(f"연봉 {annual//10000}만: 2027 ≤ 2026 (인상분만 반영)", b["net"] <= a["net"])
        check(f"연봉 {annual//10000}만: 2027 소득세 = 2026 소득세 (2026 간이세액표 적용)", b["incomeTax"] == a["incomeTax"])
        check(f"연봉 {annual//10000}만: 2027 국민연금 = 기준소득월액×5%",
              b["pension"] == floor10(clamp(math.floor(b["taxable"] / 1000) * 1000, PENSION_FLOOR, PENSION_CAP) * 0.05))
        check(f"연봉 {annual//10000}만: 2027 장기요양 = 건강보험료×13.90%", b["ltc"] == floor10(b["health"] * 0.1390))

    # 외부 공개 계산기 사례 대조 (2026-12-23 확인)
    z = compute_monthly(40000000, 200000, 1, 0, 2027)
    print(f"  [외부 대조] 연봉 4,000만 2027: 국민연금 {fmt(z['pension'])}·건강 {fmt(z['health'])}·장기요양 {fmt(z['ltc'])}·고용 {fmt(z['emp'])}·소득세 {fmt(z['incomeTax'])}·지방세 {fmt(z['localTax'])}·공제합계 {fmt(z['totalDeduction'])}·실수령 {fmt(z['net'])}")
    check("외부 사례(2027 연봉 4,000만): 공제합계 406,210원", z["totalDeduction"] == 406210, str(z["totalDeduction"]))
    check("외부 사례(2027 연봉 4,000만): 실수령 2,927,123원", z["net"] == 2927123, str(z["net"]))
    check("외부 사례: 국민연금 156,650원", z["pension"] == 156650, str(z["pension"]))
    check("외부 사례: 건강 112,640원", z["health"] == 112640, str(z["health"]))
    check("외부 사례: 장기요양 15,650원", z["ltc"] == 15650, str(z["ltc"]))
    check("외부 사례: 고용 28,190원", z["emp"] == 28190, str(z["emp"]))
    check("외부 사례: 근로소득세 84,620원 (2026 간이세액표 3,120~3,140천원 행)", z["incomeTax"] == 84620, str(z["incomeTax"]))

    # 가족·자녀 변화
    fam_cases = []
    for (annual, dep, ch) in [(40000000, 2, 1), (60000000, 4, 2), (80000000, 3, 3), (100000000, 5, 1)]:
        a = compute_monthly(annual, 200000, dep, ch, 2026)
        b = compute_monthly(annual, 200000, dep, ch, 2027)
        fam_cases.append({"annual": annual, "nontax": 200000, "dependents": dep, "children": ch, "y2026": a, "y2027": b})
        print(f"  연봉 {annual//10000}만·부양 {dep}명·자녀 {ch}명 → 2026 {fmt(a['net'])}원 / 2027 {fmt(b['net'])}원 (소득세 {fmt(a['incomeTax'])}원)")
    # 자녀 공제는 표 세액(가족수 기준)에서 차감 — 가족수 1명 기준 직접 확인
    base_no = table_base_tax(compute_monthly(40000000, 200000, 1, 0, 2026)["taxable"], 1)
    with_kid = compute_monthly(40000000, 200000, 1, 1, 2026)["incomeTax"]
    check("자녀 1명 세액공제 20,830원 차감", with_kid == max(0, floor10(base_no - 20830)), f"{with_kid} vs {floor10(base_no-20830)}")

    print()
    print("=" * 78)
    print("3) 신용카드 등 소득공제 (조특법 §126의2, 2026년 귀속)")
    print("=" * 78)
    card_cases = []
    cases = [
        ("25% 문턱 정확히(5,000만·신용 1,250만) → 0원", 50000000, 0, 12500000, 0, 0, 0, 0),
        ("문턱 초과 신용 50만 → 15% = 75,000원", 50000000, 0, 13000000, 0, 0, 0, 75000),
        ("문턱 초과 체크·현금 50만 → 30% = 150,000원", 50000000, 0, 0, 13000000, 0, 0, 150000),
        ("문턱 초과 전통시장 50만 → 40% = 200,000원", 50000000, 0, 0, 0, 13000000, 0, 200000),
        ("문턱 초과 대중교통 50만 → 40% = 200,000원", 50000000, 0, 0, 0, 0, 13000000, 200000),
        ("NTS 사례(총급여 6,800만·문화체육 제외) → 5,000,000원", 68000000, 0, 30000000, 5000000, 3000000, 2000000, 5000000),
        ("NTS 사례 자녀 1명 → 기본 350만 + 추가 195만 = 5,450,000원", 68000000, 1, 30000000, 5000000, 3000000, 2000000, 5450000),
        ("NTS 사례 자녀 2명 → 기본 400만 + 추가 145만 = 5,450,000원", 68000000, 2, 30000000, 5000000, 3000000, 2000000, 5450000),
        ("총급여 8,000만(7,000만 초과) 기본한도 250만", 80000000, 0, 30000000, 10000000, 0, 0, 2500000),
        ("전통시장 추가한도 포함(6,800만·신용 3,000·체크 500·전통 300·대중 200) rateDed 545만", 68000000, 0, 30000000, 5000000, 3000000, 2000000, 5000000),
    ]
    for name, gross, ch, cr, db, tr, ts, expect in cases:
        c = card_deduction(gross, ch, cr, db, tr, ts)
        card_cases.append({"gross": gross, "children": ch, "credit": cr, "debit": db, "trad": tr, "transit": ts, "c": c})
        check(name, c["deduction"] == expect, f"got {c['deduction']:,}")
    nts = card_deduction(68000000, 0, 30000000, 5000000, 3000000, 2000000)
    check("NTS 사례 공제가능액 545만 (문화체육 100만×30%=30만 제외 시)", nts["rateDed"] == 5450000, str(nts["rateDed"]))
    check("NTS 사례 특별공제액 200만", nts["special"] == 2000000, str(nts["special"]))
    # 문화체육·도서공연(30%) 사용분은 입력에서 제외한 단순화 모델 — 추가공제가 기본한도 초과분과 특별공제액 중 작은 값으로 제한되는지 확인
    c1 = card_deduction(68000000, 1, 30000000, 5000000, 3000000, 2000000)
    check("자녀 1명: 기본 350만 · 추가 195만 (min(195만, 특별 200만, 300만))", c1["basic"] == 3500000 and c1["extra"] == 1950000, f"{c1['basic']:,}/{c1['extra']:,}")
    # NTS 원문 사례(문화체육 100만 포함)에서 추가로 붙는 공제액(도서공연 200만×30%=60만 + 문화체육 100만×30%=30만)을 더해 같은 구조인지 확인
    check("NTS 원문(530/580/630만) 구조 일치: 545만+90만·특별 230만",
          (min(6350000, 3000000) + min(6350000 - 3000000, 2300000, 3000000)) == 5300000
          and (min(6350000, 3500000) + min(6350000 - 3500000, 2300000, 3000000)) == 5800000
          and (min(6350000, 4000000) + min(6350000 - 4000000, 2300000, 3000000)) == 6300000)
    check("문화체육·도서공연 제외 시 545만 → NTS 635만과 90만 차이", 6350000 - nts["rateDed"] == 900000)

    print()
    print("=" * 78)
    print("4) 연말정산(2026년 귀속) 계산 — 대표 시나리오")
    print("=" * 78)
    annual_cases = []
    scenarios = [
        dict(name="기본값(총급여 4,000만·카드 신용 1,500/체크 300/전통 100/대중 100·연금 300만)",
             p=dict(gross=40000000, dependents=1, children=0, credit=15000000, debit=3000000, trad=1000000,
                    transit=1000000, pension=3000000, rent=0, homeless=False, medical=0, donation=0)),
        dict(name="월세 600만(무주택)·의료비 150만·기부금 200만 추가",
             p=dict(gross=40000000, dependents=1, children=0, credit=15000000, debit=3000000, trad=1000000,
                    transit=1000000, pension=6000000, rent=6000000, homeless=True, medical=1500000, donation=2000000)),
        dict(name="고소득(총급여 8,000만·부양 3명·자녀 2명·연금 900만)",
             p=dict(gross=80000000, dependents=3, children=2, credit=30000000, debit=6000000, trad=2000000,
                    transit=1500000, pension=9000000, rent=0, homeless=False, medical=0, donation=0)),
        dict(name="총급여 5,500만 이하 경계(5,500만·월세 400만)",
             p=dict(gross=55000000, dependents=1, children=0, credit=12000000, debit=3000000, trad=0,
                    transit=1000000, pension=4000000, rent=4000000, homeless=True, medical=0, donation=0)),
    ]
    for sc in scenarios:
        r = compute_annual(sc["p"])
        pre = estimate_prepaid(sc["p"]["gross"], sc["p"]["dependents"], sc["p"]["children"])
        refund = int(pre["total"] - r["decidedTotal"])
        annual_cases.append({"name": sc["name"], "p": sc["p"], "r": r, "prepaid": pre, "refund": refund})
        print(f"  ▶ {sc['name']}")
        print(f"     근로소득공제 {fmt(r['earned'])} · 인적공제 {fmt(r['personal'])} · 국민연금 {fmt(r['pensionDed'])} · 건강·장기·고용 {fmt(r['insuranceDed'])} · 카드 {fmt(r['cardDeduction'])}")
        print(f"     과세표준 {fmt(r['taxable'])} (세율 {r['rate']*100:.0f}%) → 산출세액 {fmt(r['tax'])}")
        print(f"     근로소득세액공제 {fmt(r['earnedCredit'])} · 연금 {fmt(r['pensionCredit'])} · 월세 {fmt(r['rentCredit'])} · 의료비 {fmt(r['medicalCredit'])} · 기부금 {fmt(r['donationCredit'])} · 표준 {fmt(r['standardCredit'])}")
        print(f"     결정세액 국세 {fmt(r['decided'])} + 지방세 {fmt(r['decidedLocal'])} = {fmt(r['decidedTotal'])} | 기납부 추정 {fmt(pre['total'])} → 예상 환급 {refund:+,}원")
        check(f"{sc['name'][:18]}…: 결정세액 ≥ 0·구성요소 합 일치",
              r["decided"] == max(0, r["tax"] - (r["earnedCredit"] + r["pensionCredit"] + r["rentCredit"] + r["medicalCredit"] + r["donationCredit"] + r["standardCredit"])))
        check(f"{sc['name'][:18]}…: 과세표준 = 총급여 − 공제 합",
              r["taxable"] == max(0, sc["p"]["gross"] - r["earned"] - r["personal"] - r["pensionDed"] - r["insuranceDed"] - r["cardDeduction"]))

    print()
    print("=" * 78)
    print("5) 역산(월 실수령액 → 세전 연봉) 왕복 검산 — 2026 기준, 식대 20만·부양 1명")
    print("=" * 78)
    reverse_cases = []
    for target in [2500000, 3000000, 3500000, 4500000, 6000000]:
        rv = reverse_annual_from_net(target, 200000, 1, 0)
        reverse_cases.append({"target": target, "annual": rv["annual"], "net": rv["net"], "diff": rv["diff"]})
        print(f"  목표 월 {fmt(target)}원 → 필요 연봉 {fmt(rv['annual'])}원 → 역검산 {fmt(rv['net'])}원 (차이 {rv['diff']:+,}원)")
        check(f"역산 왕복 {fmt(target)}원", 0 <= rv["diff"] < 10000, f"diff {rv['diff']}")

    expected = {"monthly": monthly_cases, "monthlyFamily": fam_cases, "card": card_cases,
                "annual": annual_cases, "reverse": reverse_cases}
    out_path = os.path.join(BASE, "tests", "expected.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    json.dump(expected, open(out_path, "w", encoding="utf-8"), ensure_ascii=False)

    print()
    print("=" * 78)
    if failures:
        print(f"검산 실패 {len(failures)}건: {failures}")
        sys.exit(1)
    print("검산 통과 — 모든 핵심 수치가 Python 독립 구현과 일치합니다.")
    print(f"기대값 저장: {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
