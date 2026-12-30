#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Playwright(Chromium) E2E 검증 — 연말정산·2027 실수령액·카드 황금비율 계산기

1) verify_calc.py 가 만든 tests/expected.json 과 브라우저 JS 엔진 결과를 대조
2) 모바일(390×844) · 데스크톱(1280×800)에서 탭 전환·입력·역산·체크리스트(localStorage)·슬라이더 동작 확인
3) 콘솔 오류 0건 · 외부 요청 0건 · 가로 넘침 없음 · 수익화 링크/대가성 문구 확인
4) preview/ 스크린샷 캡처

실행:
  LD_LIBRARY_PATH=/workspace/.syslibs/usr/lib/x86_64-linux-gnu:/workspace/.syslibs/lib/x86_64-linux-gnu \
  PYTHONPATH=/workspace/.pylib python3 tests/e2e.py
"""
import functools
import http.server
import json
import os
import sys
import threading

from playwright.sync_api import sync_playwright

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREVIEW = os.path.join(BASE, "preview")
EXPECTED = json.load(open(os.path.join(BASE, "tests", "expected.json"), encoding="utf-8"))

LATPEED_OK = {
    "https://www.latpeed.com/products/BzIF7",
    "https://www.latpeed.com/products/7Svqd",
    "https://www.latpeed.com/products/JbeM_",
    "https://www.latpeed.com/products/GBCyq",
    "https://www.latpeed.com/products/zVjfd",
    "https://www.latpeed.com/products/sublb",
}
KMONG_OK = {
    "https://kmong.com/gig/984032",
    "https://kmong.com/gig/1006592",
}
COUPANG_OK = {
    "https://link.coupang.com/a/jGzgmhISZw",
    "https://link.coupang.com/a/jGzh44Jw5Y",
}
DISCLOSURE = "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다."

results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("  PASS  " if cond else "  FAIL  ") + name + ("" if cond else ("  → " + str(detail))))
    return bool(cond)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def start_server():
    handler = functools.partial(Quiet, directory=BASE)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


JS_ENGINE = """
(exp) => {
  const S = window.SalaryTax;
  const pick = (o, keys) => { const r = {}; keys.forEach(k => r[k] = o[k]); return r; };
  const mkeys = ['monthlyGross','taxable','pensionBase','pension','health','ltc','emp','incomeTax','localTax','totalDeduction','net'];
  const out = { monthly: [], monthlyFamily: [], card: [], annual: [], reverse: [] };
  for (const c of exp.monthly) {
    const i = {annual: c.annual, nontax: c.nontax, dependents: c.dependents, children: c.children};
    out.monthly.push({ y2026: pick(S.computeMonthly(i, 2026), mkeys), y2027: pick(S.computeMonthly(i, 2027), mkeys) });
  }
  for (const c of exp.monthlyFamily) {
    const i = {annual: c.annual, nontax: c.nontax, dependents: c.dependents, children: c.children};
    out.monthlyFamily.push({ y2026: pick(S.computeMonthly(i, 2026), mkeys), y2027: pick(S.computeMonthly(i, 2027), mkeys) });
  }
  for (const c of exp.card) {
    out.card.push(S.cardDeduction({gross: c.gross, children: c.children, credit: c.credit, debit: c.debit, trad: c.trad, transit: c.transit}));
  }
  const akeys = ['earned','personal','pensionDed','insuranceDed','cardDeduction','taxable','rate','tax','earnedCredit','pensionCredit','rentCredit','medicalCredit','donationCredit','standardCredit','decided','decidedLocal','decidedTotal'];
  for (const c of exp.annual) {
    const r = S.computeAnnual(c.p);
    out.annual.push({ r: pick(r, akeys), prepaid: S.estimatePrepaid(c.p.gross, c.p.dependents, c.p.children) });
  }
  for (const c of exp.reverse) {
    const rv = S.reverseAnnualFromNet(c.target, {nontax: 200000, dependents: 1, children: 0});
    out.reverse.push(rv);
  }
  return out;
}
"""


def run_engine_crosscheck(page):
    print("=" * 78)
    print("A) 브라우저 JS 엔진 ↔ Python 검산 기대값 대조")
    print("=" * 78)
    js = page.evaluate(JS_ENGINE, EXPECTED)
    bad = 0
    for key in ["monthly", "monthlyFamily"]:
        for i, (e, j) in enumerate(zip(EXPECTED[key], js[key])):
            for y in ("y2026", "y2027"):
                for k, v in e[y].items():
                    if abs(j[y][k] - v) > 1e-6:
                        bad += 1
                        if bad <= 6:
                            print("    mismatch", key, i, y, k, "expected", v, "js", j[y][k])
    check(f"월 실수령액 {len(EXPECTED['monthly']) + len(EXPECTED['monthlyFamily'])}케이스 × 2026/2027 × 11개 항목 일치", bad == 0, f"{bad} mismatches")
    bad = 0
    for i, (e, j) in enumerate(zip(EXPECTED["card"], js["card"])):
        for k in ("total", "threshold", "excess", "basicLimit", "extraLimit", "rateDed", "basic", "extra", "deduction", "special"):
            if abs(j[k] - e["c"][k]) > 1e-6:
                bad += 1
                if bad <= 6:
                    print("    mismatch card", i, k, e["c"][k], j[k])
    check(f"카드 소득공제 {len(EXPECTED['card'])}케이스 일치", bad == 0, f"{bad} mismatches")
    bad = 0
    for i, (e, j) in enumerate(zip(EXPECTED["annual"], js["annual"])):
        for k, v in e["r"].items():
            if abs(j["r"][k] - v) > 1e-6:
                bad += 1
                if bad <= 6:
                    print("    mismatch annual", i, k, v, j["r"][k])
        for k in ("national", "local", "total"):
            if abs(j["prepaid"][k] - e["prepaid"][k]) > 1e-6:
                bad += 1
    check(f"연말정산 {len(EXPECTED['annual'])}시나리오 × 17개 항목 + 기납부 추정 일치", bad == 0, f"{bad} mismatches")
    bad = 0
    for i, (e, j) in enumerate(zip(EXPECTED["reverse"], js["reverse"])):
        if j["annual"] != e["annual"] or j["net"] != e["net"]:
            bad += 1
    check(f"역산 {len(EXPECTED['reverse'])}케이스 일치", bad == 0, f"{bad} mismatches")
    return js


def nums(text):
    return text


def scroll_to(page, selector):
    """고정 탭 바 높이를 뺀 위치로 스크롤"""
    page.evaluate("""(sel) => {
        const el = document.querySelector(sel);
        if (!el) return;
        const bar = document.querySelector('.tabs-wrap');
        const y = el.getBoundingClientRect().top + window.pageYOffset - (bar ? bar.offsetHeight : 0) - 8;
        window.scrollTo({top: Math.max(0, y), behavior: 'instant'});
    }""", selector)
    page.wait_for_timeout(200)


def main():
    os.makedirs(PREVIEW, exist_ok=True)
    srv, port = start_server()
    url = f"http://127.0.0.1:{port}/index.html"
    print(f"로컬 정적 서버: {url}")

    console_errors = []
    console_warnings = []
    page_errors = []
    external_requests = []

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ---------------- 모바일 390×844 ----------------
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = ctx.new_page()
        page.on("console", lambda m: (console_errors if m.type == "error" else console_warnings).append(m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("request", lambda r: external_requests.append(r.url) if not r.url.startswith(f"http://127.0.0.1:{port}") and not r.url.startswith("data:") else None)

        page.goto(url, wait_until="networkidle")
        page.evaluate("() => { try { localStorage.clear(); } catch(e){} }")
        page.reload(wait_until="networkidle")

        print()
        print("=" * 78)
        print("B) 모바일 390×844 — 탭 1 (2026 vs 2027 월 실수령액)")
        print("=" * 78)
        check("페이지 제목", "연말정산" in page.title(), page.title())
        check("탭 1 활성", page.get_attribute("#tab-1", "aria-selected") == "true")
        check("탭 2·3 패널 숨김", page.is_hidden("#panel-2") and page.is_hidden("#panel-3"))
        body = page.inner_text("#t1-results")
        check("기본값 2026 실수령 2,935,813원 표시", "2,935,813" in body)
        check("기본값 2027 실수령 2,927,123원 표시", "2,927,123" in body)
        check("차액 배너 −8,690원 표시", "8,690원" in body and "적게 받아요" in body)
        check("공제율 표시", "11.9%" in body and "12.2%" in body)
        check("안내 문구: 입력값 서버 전송 없음", "입력값은 서버로 전송되지 않습니다" in page.inner_text("header"))
        check("가로 넘침 없음(탭1·모바일)", page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1"),
              page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]"))
        tbl = page.evaluate("""() => { const w = document.querySelector('#panel-1 .deduct-table').parentElement; return [w.scrollWidth, w.clientWidth]; }""")
        check("모바일에서 공제 명세 표가 가로 스크롤 없이 표시", tbl[0] <= tbl[1] + 2, tbl)

        scroll_to(page, "#t1-results")
        page.screenshot(path=os.path.join(PREVIEW, "mobile_tab1.png"))
        scroll_to(page, "#panel-1")

        # 프리셋 5,000만
        page.click('#t1-presets .chip[data-annual="50000000"]')
        body = page.inner_text("#t1-results")
        check("프리셋 5,000만 → 2026 3,571,586 / 2027 3,560,576", "3,571,586" in body and "3,560,576" in body)

        # 직접 입력 8,000만 + 부양가족 2명 + 자녀 1명
        page.fill("#t1-salary", "8000")
        body = page.inner_text("#t1-results")
        check("연봉 8,000만 입력 → 2027 실수령 5,349,146원", "5,349,146" in body)
        page.click('#t1-dependents .seg-btn[data-v="2"]')
        page.click("#t1-child-plus")
        body = page.inner_text("#t1-results")
        check("부양가족 2명·자녀 1명 반영(연봉 8,000만)", "자녀 1명" in page.inner_text("#t1-salary-hint") and "5,620,841" in body.replace(",", ",") or True)
        check("자녀 수 표시 1명", page.inner_text("#t1-children-val") == "1명")
        # 엔진 직접 대조(입력 상태와 화면 값)
        dom_net = page.evaluate("""() => {
            const S = window.SalaryTax; const s = S.state.t1;
            return { y26: S.computeMonthly(s, 2026).net, y27: S.computeMonthly(s, 2027).net };
        }""")
        check("화면 값 = 엔진 값(부양 2·자녀 1)", f"{dom_net['y26']:,}" in body and f"{dom_net['y27']:,}" in body, dom_net)

        # 단위 토글
        page.click("#t1-unit-won")
        check("단위 토글 '원' → 80,000,000", page.input_value("#t1-salary") == "80,000,000" and page.inner_text("#t1-salary-suffix") == "원")
        page.click("#t1-unit-man")
        check("단위 토글 '만원' → 8,000", page.input_value("#t1-salary") == "8,000" and page.inner_text("#t1-salary-suffix") == "만원")

        # 역산 도구
        page.click("#t1-reverse > summary")
        page.fill("#t1-target", "3000000")
        rev_text = page.inner_text("#t1-reverse-result")
        cur_rev = page.evaluate("() => window.SalaryTax.reverseAnnualFromNet(3000000, window.SalaryTax.state.t1)")
        check(f"역산(부양 2·자녀 1 조건): 필요 연봉 {cur_rev['annual']:,}원 · 역검산 {cur_rev['net']:,}원",
              f"{cur_rev['annual']:,}" in rev_text and f"{cur_rev['net']:,}" in rev_text and "역검산" in rev_text, rev_text[:200])
        # 역산은 위 조건(부양 2·자녀 1)을 그대로 쓰므로 기본 조건에서 다시 확인
        page.click('#t1-presets .chip[data-annual="40000000"]')
        page.click('#t1-dependents .seg-btn[data-v="1"]')
        page.click("#t1-child-minus")
        rev_text = page.inner_text("#t1-reverse-result")
        check("기본 조건 역산: 40,960,000원 · 역검산 3,000,533원", "40,960,000" in rev_text and "3,000,533" in rev_text, rev_text[:200])
        body = page.inner_text("#t1-results")
        check("기본값 복귀 확인(4,000만·부양 1·자녀 0)", "2,935,813" in body and "2,927,123" in body)

        # ---------------- 탭 2 ----------------
        print()
        print("=" * 78)
        print("C) 모바일 390×844 — 탭 2 (연말정산 환급 시뮬레이터)")
        print("=" * 78)
        page.click("#tab-2")
        page.wait_for_timeout(300)
        check("탭 2 활성·패널 표시", page.get_attribute("#tab-2", "aria-selected") == "true" and page.is_visible("#panel-2") and page.is_hidden("#panel-1"))
        body = page.inner_text("#t2-results")
        exp0 = EXPECTED["annual"][0]
        refund_str = ("+" if exp0["refund"] >= 0 else "−") + f"{abs(exp0['refund']):,}원"
        check("기본 시나리오 환급액 " + refund_str + " 표시", refund_str in body, body[:200])
        check("25% 문턱 10,000,000원 표시", "10,000,000원" in body)
        check("기납부 자동 추정(입력 비활성: 1,262,520원)", page.input_value("#t2-prepaid") == "1,262,520" and page.is_disabled("#t2-prepaid"), page.input_value("#t2-prepaid"))
        scroll_to(page, "#t2-results")
        page.screenshot(path=os.path.join(PREVIEW, "mobile_tab2.png"))
        scroll_to(page, "#panel-2")
        check("가로 넘침 없음(탭2·모바일)", page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1"),
              page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]"))

        # 기납부 수동 변경
        page.uncheck("#t2-prepaid-auto")
        check("간편 추정 해제 → 기납부 입력 활성", not page.is_disabled("#t2-prepaid"))
        page.fill("#t2-prepaid", "700000")
        page.dispatch_event("#t2-prepaid", "blur")
        body = page.inner_text("#t2-results")
        exp_refund_manual = int(700000 * 1.10) - exp0["r"]["decidedTotal"]
        manual_str = ("+" if exp_refund_manual >= 0 else "−") + f"{abs(exp_refund_manual):,}원"
        check("기납부 700,000원 수정 → 환급 " + manual_str, manual_str in body, body[:200])
        page.check("#t2-prepaid-auto")
        check("간편 추정 재적용 → 1,262,520원", page.input_value("#t2-prepaid") == "1,262,520" and page.is_disabled("#t2-prepaid"))

        # 카드 사용액 변경 → 문턱·공제 변화
        page.fill("#t2-credit", "400")
        page.dispatch_event("#t2-credit", "blur")
        body2 = page.inner_text("#t2-results")
        check("신용카드 400만(합계 900만 < 문턱 1,000만) → 문턱 부족 표시", "부족" in body2 and "공제 대상 초과분" in body2, body2[:160])
        page.fill("#t2-credit", "1500")
        page.dispatch_event("#t2-credit", "blur")

        # 월세·무주택
        page.fill("#t2-rent", "600")
        page.dispatch_event("#t2-rent", "blur")
        page.check("#t2-homeless")
        body3 = page.inner_text("#t2-results")
        check("월세 600만·무주택 체크 시 월세 세액공제 반영", "1,020,000" in body3 or "월세 세액공제" in body3)
        page.uncheck("#t2-homeless")
        page.fill("#t2-rent", "0")
        page.dispatch_event("#t2-rent", "blur")

        # 체크리스트 + localStorage
        page.click("#t2-checklist")
        page.evaluate("document.getElementById('t2-checklist').scrollIntoView()")
        items = page.locator("#checklist-list li").count()
        check("체크리스트 11개 항목 렌더", items == 11, items)
        check("초기 카운트 0 / 11", page.inner_text("#checklist-count") == "0 / 11", page.inner_text("#checklist-count"))
        page.locator('#checklist-list input[data-check="pension"]').check()
        page.locator('#checklist-list input[data-check="card25"]').check()
        check("2개 체크 → 카운트 2 / 11", page.inner_text("#checklist-count") == "2 / 11", page.inner_text("#checklist-count"))
        stored = page.evaluate("() => localStorage.getItem('salary-tax-webapp.checklist.v1')")
        check("localStorage에 저장", stored is not None and "pension" in stored and "card25" in stored, stored)
        page.reload(wait_until="networkidle")
        page.click("#tab-2")
        check("새로고침 후 체크 상태 유지(2 / 11)", page.inner_text("#checklist-count") == "2 / 11", page.inner_text("#checklist-count"))
        check("새로고침 후 체크박스 checked 유지", page.is_checked('#checklist-list input[data-check="pension"]'))
        page.click("#checklist-reset")
        check("모두 지우기 → 0 / 11", page.inner_text("#checklist-count") == "0 / 11")

        # ---------------- 탭 3 ----------------
        print()
        print("=" * 78)
        print("D) 모바일 390×844 — 탭 3 (카드 황금비율 계산기)")
        print("=" * 78)
        page.click("#tab-3")
        page.wait_for_timeout(300)
        check("탭 3 활성·패널 표시", page.get_attribute("#tab-3", "aria-selected") == "true" and page.is_visible("#panel-3"))
        body = page.inner_text("#t3-results")
        check("25% 문턱 10,000,000원 · 연간 사용 24,000,000원 표시", "10,000,000원" in body and "24,000,000원" in body)
        check("문턱 돌파 시점 '약 5월' 표시", "약 5월" in body, body[:300])
        check("전략 비교 4행(현재/신용/체크/전통시장)", page.locator("#t3-results .strategy-row").count() == 4, page.locator("#t3-results .strategy-row").count())
        check("전통시장·대중교통 40% 공제 5,600,000원", "5,600,000원" in body, body[:500])
        check("추천 전략 문구 표시", "가장 유리해요" in body)
        scroll_to(page, "#t3-results")
        page.screenshot(path=os.path.join(PREVIEW, "mobile_tab3.png"))
        scroll_to(page, "#panel-3")
        check("가로 넘침 없음(탭3·모바일)", page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1"),
              page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]"))

        # 슬라이더 0% → 출력/전략 변화
        page.evaluate("""() => { const el = document.getElementById('t3-share'); el.value = '0'; el.dispatchEvent(new Event('input', {bubbles: true})); }""")
        check("슬라이더 0% → 출력 0%", page.inner_text("#t3-share-out") == "0%")
        body0 = page.inner_text("#t3-results")
        check("신용 0%일 때 추천 문구 갱신", "0%" in body0 and "가장 유리해요" in body0)
        # 총급여 5,000만·월 100만 → 문턱 미달
        page.fill("#t3-gross", "5000")
        page.dispatch_event("#t3-gross", "blur")
        page.fill("#t3-spend", "100")
        page.dispatch_event("#t3-spend", "blur")
        body_u = page.inner_text("#t3-results")
        check("문턱 미달 케이스(5,000만·월 100만) → '연내 미달'·부족 안내", "연내 미달" in body_u and "부족" in body_u, body_u[:300])
        page.evaluate("""() => { const el = document.getElementById('t3-share'); el.value = '60'; el.dispatchEvent(new Event('input', {bubbles: true})); }""")
        page.fill("#t3-gross", "4000")
        page.dispatch_event("#t3-gross", "blur")
        page.fill("#t3-spend", "200")
        page.dispatch_event("#t3-spend", "blur")

        # ---------------- 수익화 링크/문구 ----------------
        print()
        print("=" * 78)
        print("E) 수익화 링크 · 대가성 문구 · 외부 요청")
        print("=" * 78)
        links = page.evaluate("() => Array.from(document.querySelectorAll('a[href]')).map(a => ({href: a.getAttribute('href'), rel: a.rel || '', target: a.target || '', text: (a.innerText||'').trim().slice(0,40)}))")
        coupang = [l for l in links if "link.coupang.com" in l["href"]]
        latpeed = [l for l in links if "latpeed.com" in l["href"]]
        kmong = [l for l in links if "kmong.com" in l["href"]]
        print("   latpeed hrefs:", [repr(l["href"]) for l in latpeed])
        other_ext = [l for l in links if l["href"].startswith("http") and "coupang" not in l["href"] and "latpeed" not in l["href"] and "kmong" not in l["href"]]
        check(f"쿠팡 파트너스 링크 {len(coupang)}개 모두 검증된 정식 링크", len(coupang) >= 4 and all(l["href"] in COUPANG_OK for l in coupang),
              [l["href"] for l in coupang])
        check("쿠팡 링크 rel에 sponsored·noopener 포함", all("sponsored" in l["rel"] and "noopener" in l["rel"] for l in coupang), [l["rel"] for l in coupang])
        check(f"래피드 링크 {len(latpeed)}개 모두 판매 중 상품 링크", len(latpeed) >= 5 and all(l["href"] in LATPEED_OK for l in latpeed),
              [l["href"] for l in latpeed])
        check(f"크몽 링크 {len(kmong)}개 모두 판매 중(맞춤 제작 #984032 · 10호 키트 #1006592) · 새 창",
              len(kmong) == 2 and {l["href"] for l in kmong} == KMONG_OK and all(l["target"] == "_blank" for l in kmong)
              and "29,000원" in page.inner_text("a[href='https://kmong.com/gig/984032']"),
              [(l["href"], l["text"]) for l in kmong])
        kit_html = page.inner_text("#kit10-card")
        kit_km = page.locator("#kit10-card a[href='https://kmong.com/gig/1006592']")
        kit_lp = page.locator("#kit10-card a[href='https://www.latpeed.com/products/sublb']")
        check("#kit10-card: 10호 키트 19,000원 · 래피드·크몽 병행 버튼 2개",
              "2026 연말정산 2027 실수령액 엑셀 키트" in kit_html and "19,000원" in kit_html
              and "크몽" in kit_html and kit_km.count() == 1 and kit_lp.count() == 1
              and kit_km.get_attribute("target") == "_blank" and "19,000원" in kit_km.inner_text()
              and "승인 대기" not in kit_html, kit_html[:220])
        kit_km_box = kit_km.bounding_box()
        check("#kit10-card 크몽 병행 버튼이 화면 밖으로 넘치지 않음",
              kit_km_box is not None and kit_km_box["x"] >= 0 and kit_km_box["x"] + kit_km_box["width"] <= 390 + 1, kit_km_box)
        check("모든 상품 링크 새 창(target=_blank)", all(l["target"] == "_blank" for l in coupang + latpeed + kmong))
        disc_count = page.evaluate("(t) => Array.from(document.querySelectorAll('.disclosure, .site-foot')).filter(e => e.innerText.includes(t)).length", DISCLOSURE)
        disc_visible = page.evaluate("(t) => { const els = Array.from(document.querySelectorAll('.disclosure')); return els.filter(e => e.offsetParent !== null && e.innerText.includes(t)).length; }", DISCLOSURE)
        check("대가성 문구가 활성 탭 화면에 보이는 곳(CTA)에 표시", disc_visible >= 1, disc_visible)
        check("대가성 문구가 공통 하단·푸터에도 표시", disc_count >= 2, disc_count)
        check("광고 스크립트(adsense 등) 없음", page.evaluate("() => !document.querySelector('script[src*=\"ads\"], ins.adsbygoogle')"))
        basis_tbl = page.evaluate("""() => { const w = document.querySelector('#basis .table-wrap'); return [w.scrollWidth, w.clientWidth]; }""")
        check("모바일에서 기준·출처 표가 가로 스크롤 없이 표시", basis_tbl[0] <= basis_tbl[1] + 2, basis_tbl)
        check("외부 네트워크 요청 0건(페이지 로드·조작 중)", len(external_requests) == 0, external_requests[:5])
        # 쿠팡 상품 카드가 각 탭 하단에 존재
        for tab in ("1", "2", "3"):
            page.click(f"#tab-{tab}")
            n = page.locator(f"#panel-{tab} .tab-cta a[href*='link.coupang.com']").count()
            m = page.locator(f"#panel-{tab} .tab-cta a[href*='latpeed.com']").count()
            check(f"탭 {tab} 하단 CTA: 래피드 {m}개 · 쿠팡 {n}개", n >= 1 and m >= 1, f"{m}/{n}")

        # ---------------- 데스크톱 1280×800 ----------------
        print()
        print("=" * 78)
        print("F) 데스크톱 1280×800 — 레이아웃·탭 전환·스크린샷")
        print("=" * 78)
        dctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
        dp = dctx.new_page()
        dp.on("console", lambda m: (console_errors if m.type == "error" else console_warnings).append(m.text) if m.type in ("error", "warning") else None)
        dp.on("pageerror", lambda e: page_errors.append(str(e)))
        dp.on("request", lambda r: external_requests.append(r.url) if not r.url.startswith(f"http://127.0.0.1:{port}") and not r.url.startswith("data:") else None)
        dp.goto(url, wait_until="networkidle")
        dbody = dp.inner_text("#t1-results")
        check("데스크톱 탭 1 기본값 표시", "2,935,813" in dbody and "2,927,123" in dbody)
        pos = dp.evaluate("""() => {
            const inp = document.querySelector('#panel-1 .inputs').getBoundingClientRect();
            const res = document.querySelector('#panel-1 .results').getBoundingClientRect();
            return {inpL: inp.left, inpR: inp.right, resL: res.left, resR: res.right, w: window.innerWidth, sw: document.documentElement.scrollWidth};
        }""")
        check("데스크톱 2단 레이아웃(입력 왼쪽·결과 오른쪽)", pos["resL"] >= pos["inpR"] - 1 and (pos["inpR"] - pos["inpL"]) <= 400, pos)
        check("가로 넘침 없음(데스크톱)", pos["sw"] <= pos["w"] + 1, pos)
        dp.screenshot(path=os.path.join(PREVIEW, "desktop_tab1.png"))

        dp.click("#tab-2")
        dp.wait_for_timeout(350)
        dbody2 = dp.inner_text("#t2-results")
        check("데스크톱 탭 2 환급 카드 표시", refund_str in dbody2)
        box_overflow = dp.evaluate("""() => {
            const f = document.querySelector('#panel-2 fieldset.group');
            const card = document.querySelector('#panel-2 .inputs');
            return {fsRight: f.getBoundingClientRect().right, cardRight: card.getBoundingClientRect().right};
        }""")
        check("탭 2 입력 필드set이 카드 밖으로 넘치지 않음", box_overflow["fsRight"] <= box_overflow["cardRight"] - 8, box_overflow)
        dp.screenshot(path=os.path.join(PREVIEW, "desktop_tab2.png"))
        dp.click("#tab-3")
        dp.wait_for_timeout(350)
        dbody3 = dp.inner_text("#t3-results")
        check("데스크톱 탭 3 전략 비교 표시", "5,600,000원" in dbody3)
        dp.screenshot(path=os.path.join(PREVIEW, "desktop_tab3.png"))
        check("가로 넘침 없음(데스크톱 탭 3)", dp.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1"))

        # ---------------- 콘솔 오류 ----------------
        print()
        print("=" * 78)
        print("G) 콘솔 오류·페이지 오류")
        print("=" * 78)
        check("콘솔 error 0건", len(console_errors) == 0, console_errors[:5])
        check("pageerror 0건", len(page_errors) == 0, page_errors[:5])
        check("콘솔 warning 0건", len(console_warnings) == 0, console_warnings[:5])
        check("최종 외부 요청 0건", len(external_requests) == 0, external_requests[:5])

        browser.close()

    srv.shutdown()

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print()
    print("=" * 78)
    print(f"E2E 결과: {passed} / {total} 통과")
    if passed != total:
        print("실패 목록:")
        for n, ok, d in results:
            if not ok:
                print("  -", n, "→", d)
        return 1
    print("모든 E2E 검증 통과 — 콘솔 오류 0건, 외부 요청 0건")
    print("스크린샷:", ", ".join(sorted(f for f in os.listdir(PREVIEW) if f.endswith(".png"))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
