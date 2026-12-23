/* =====================================================================
   연말정산·2027 실수령액·카드 황금비율 계산기
   - 모든 계산은 이 브라우저 안에서만 실행됩니다(외부 요청·전송 없음).
   - 2026년 확정 요율 + 2027년 확정/결정/추정 요율.
   - 월 소득세: 국세청 근로소득 간이세액표(소득세법 시행령 별표 2, 2026.2.27 개정) 원문 그대로.
   ===================================================================== */
(function () {
  'use strict';

  var TABLE = window.SIMPLETAX_TABLE;
  var ROWS = TABLE.rows;            /* [[from(천원), to(천원), [세액 11열]], ...] */
  var ROW10K = ROWS[ROWS.length - 1]; /* 10,000천원 행 */

  /* ---------- 기준 요율 (기준일 2026-12-23) ---------- */
  var RATES = {
    2026: { pension: 0.0475, pensionTotal: 0.095, health: 0.03595, healthTotal: 0.0719,
            ltcOfHealth: 0.1314, ltcOfWage: 0.009448, emp: 0.009, empTotal: 0.018 },
    2027: { pension: 0.05, pensionTotal: 0.10, health: 0.03595, healthTotal: 0.0719,
            ltcOfHealth: 0.1390, ltcOfWage: 0.009994, emp: 0.009, empTotal: 0.018 }
  };
  var PENSION_FLOOR = 410000;
  var PENSION_CAP = 6590000;

  /* ---------- 소득세율 (2026·2027 동일, 소득세법 제55조) ---------- */
  var BRACKETS = [
    { upTo: 14000000, rate: 0.06, quick: 0 },
    { upTo: 50000000, rate: 0.15, quick: 1260000 },
    { upTo: 88000000, rate: 0.24, quick: 5760000 },
    { upTo: 150000000, rate: 0.35, quick: 15440000 },
    { upTo: 300000000, rate: 0.38, quick: 19940000 },
    { upTo: 500000000, rate: 0.40, quick: 25940000 },
    { upTo: 1000000000, rate: 0.42, quick: 35940000 },
    { upTo: Infinity, rate: 0.45, quick: 65940000 }
  ];

  /* ---------- 숫자 도우미 ---------- */
  var nf = new Intl.NumberFormat('ko-KR');
  function fmt(n) { return nf.format(Math.round(n)); }
  function floor10(v) { return Math.floor(v / 10) * 10; }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function parseNum(s) { var n = Number(String(s == null ? '' : s).replace(/[^0-9]/g, '')); return isFinite(n) ? n : 0; }
  function fmtMan(n) { /* 원 → 만원 단위 짧은 표기 */
    var man = n / 10000;
    if (Math.abs(man) >= 100) return nf.format(Math.round(man)) + '만원';
    return nf.format(Math.round(man * 10) / 10) + '만원';
  }
  function pct(v, d) { return (v * 100).toFixed(d == null ? 1 : d) + '%'; }
  function wonDelta(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n)) + '원'; }

  /* =====================================================================
     계산 엔진
     ===================================================================== */

  /* 근로소득공제 (소득세법 제47조) */
  function earnedIncomeDeduction(gross) {
    if (gross <= 0) return 0;
    var d;
    if (gross <= 5000000) d = gross * 0.70;
    else if (gross <= 15000000) d = 3500000 + (gross - 5000000) * 0.40;
    else if (gross <= 45000000) d = 7500000 + (gross - 15000000) * 0.15;
    else if (gross <= 100000000) d = 12000000 + (gross - 45000000) * 0.05;
    else d = 14750000 + (gross - 100000000) * 0.02;
    return Math.min(d, 20000000, gross);
  }

  function bracketFor(taxable) {
    for (var i = 0; i < BRACKETS.length; i++) if (taxable <= BRACKETS[i].upTo) return BRACKETS[i];
    return BRACKETS[BRACKETS.length - 1];
  }
  function basicTax(taxable) {
    if (taxable <= 0) return 0;
    var b = bracketFor(taxable);
    return Math.max(0, Math.floor(taxable * b.rate - b.quick));
  }

  /* 간이세액표 자녀 세액공제(8~20세): 1명 20,830 · 2명 45,830 · 3명 이상 2명 초과 1명당 33,330 */
  function childTaxCredit(children) {
    var c = Math.max(0, Math.round(children || 0));
    if (c <= 0) return 0;
    if (c === 1) return 20830;
    if (c === 2) return 45830;
    return 45830 + 33330 * (c - 2);
  }

  /* 간이세액표 조회: taxableMonthly(원), 공제대상가족 수(1~11) → 자녀 공제 전 세액 */
  function tableBaseTax(taxableMonthly, dependents) {
    var col = clamp(Math.round(dependents || 1), 1, 11) - 1;
    var x = taxableMonthly / 1000; /* 천원 단위 */
    if (x < 770) return 0;
    if (x < 10000) {
      var lo = 0, hi = ROWS.length - 2;
      while (lo < hi) {
        var mid = (lo + hi + 1) >> 1;
        if (ROWS[mid][0] <= x) lo = mid; else hi = mid - 1;
      }
      return ROWS[lo][2][col];
    }
    if (x <= 10000) return ROW10K[2][col];
    var base = ROW10K[2][col];
    var won = taxableMonthly;
    var bands = TABLE.over10m.bands;
    for (var i = 0; i < bands.length; i++) {
      var b = bands[i];
      if (won > b.from && (b.to == null || won <= b.to)) {
        var excess = won - b.from;
        return Math.floor(base + b.baseAdd + excess * b.mult * b.rate + b.const);
      }
    }
    return base;
  }

  /* 월 원천징수 소득세 (국세). 2027년 간이세액표는 미공표 → 2026년 표 그대로 사용 */
  function withholdingTax(taxableMonthly, dependents, children) {
    if (taxableMonthly < 770000) return 0;
    var base = tableBaseTax(taxableMonthly, dependents);
    var t = base - childTaxCredit(children);
    return Math.max(0, floor10(t));
  }

  /* 월 실수령액 (2026 또는 2027) */
  function computeMonthly(inp, yearKey) {
    var r = RATES[yearKey];
    var annual = Math.max(0, inp.annual);
    var monthlyGross = Math.floor(annual / 12);
    var nontax = Math.min(Math.max(0, inp.nontax || 0), monthlyGross);
    var taxable = Math.max(0, monthlyGross - nontax);

    var rawBase = Math.floor(taxable / 1000) * 1000;
    var pensionBase = taxable <= 0 ? 0 : clamp(rawBase, PENSION_FLOOR, PENSION_CAP);
    var pension = floor10(pensionBase * r.pension);
    var health = floor10(taxable * r.health);
    var ltc = floor10(health * r.ltcOfHealth);
    var emp = floor10(taxable * r.emp);
    var incomeTax = withholdingTax(taxable, inp.dependents, inp.children);
    var localTax = floor10(incomeTax * 0.10);
    var totalDeduction = pension + health + ltc + emp + incomeTax + localTax;
    var net = monthlyGross - totalDeduction;

    return {
      year: yearKey,
      annual: annual, monthlyGross: monthlyGross, nontax: nontax, taxable: taxable,
      pensionBase: pensionBase, pension: pension, health: health, ltc: ltc, emp: emp,
      incomeTax: incomeTax, localTax: localTax,
      totalDeduction: totalDeduction,
      deductionRate: monthlyGross > 0 ? totalDeduction / monthlyGross : 0,
      net: net, annualNet: net * 12
    };
  }

  /* 신용카드 등 소득공제 (조세특례제한법 제126조의2, 2026년 귀속) */
  function cardDeduction(c) {
    var gross = Math.max(0, c.gross || 0);
    var children = clamp(Math.round(c.children || 0), 0, 2);
    var credit = Math.max(0, c.credit || 0), debit = Math.max(0, c.debit || 0),
        trad = Math.max(0, c.trad || 0), transit = Math.max(0, c.transit || 0);
    var total = credit + debit + trad + transit;
    var threshold = gross * 0.25;
    var lowGross = gross <= 70000000;
    var basicLimit = lowGross ? [3000000, 3500000, 4000000][children] : [2500000, 2750000, 3000000][children];
    var extraLimit = lowGross ? 3000000 : 2000000;
    var out = {
      total: total, threshold: threshold, excess: Math.max(0, total - threshold), over: total > threshold,
      lowGross: lowGross, basicLimit: basicLimit, extraLimit: extraLimit,
      rateDed: 0, basic: 0, extra: 0, deduction: 0, special: 0,
      usedCredit: 0, usedDebit: 0, usedTrad: 0, usedTransit: 0
    };
    if (gross <= 0 || total <= threshold) return out;

    /* 최저사용금액(25%)은 공제율이 낮은 결제수단부터 차감 */
    var t = Math.min(threshold, total);
    var uc = Math.min(credit, t); t -= uc;
    var ud = Math.min(debit, t); t -= ud;
    var ut = Math.min(trad, t); t -= ut;
    var ur = Math.min(transit, t); t -= ur;
    out.usedCredit = uc; out.usedDebit = ud; out.usedTrad = ut; out.usedTransit = ur;

    var afterCredit = credit - uc, afterDebit = debit - ud, afterTrad = trad - ut, afterTransit = transit - ur;
    out.rateDed = afterCredit * 0.15 + afterDebit * 0.30 + afterTrad * 0.40 + afterTransit * 0.40;
    out.special = afterTrad * 0.40 + afterTransit * 0.40; /* 추가공제 대상: 전통시장·대중교통 */
    out.basic = Math.min(out.rateDed, basicLimit);
    out.extra = Math.min(Math.max(0, out.rateDed - out.basic), out.special, extraLimit);
    out.deduction = out.basic + out.extra;
    return out;
  }

  /* 근로소득세액공제 한도 (소득세법 제59조) */
  function earnedTaxCreditLimit(gross) {
    if (gross <= 33000000) return 740000;
    if (gross <= 70000000) return Math.max(660000, 740000 - (gross - 33000000) * 0.008);
    if (gross <= 120000000) return Math.max(500000, 660000 - (gross - 70000000) * 0.5);
    return Math.max(200000, 500000 - (gross - 120000000) * 0.5);
  }

  /* 연말정산(2026년 귀속) 계산 — 지출·공제 항목 입력 기준 */
  function computeAnnual(p) {
    var gross = Math.max(0, p.gross || 0);
    var dependents = clamp(Math.round(p.dependents || 1), 1, 5);
    var children = Math.max(0, Math.round(p.children || 0));

    /* 4대보험료 근로자 부담 추정(2026년 요율, 총급여 기준) */
    var monthly = gross / 12;
    var rawBase = Math.floor(monthly / 1000) * 1000;
    var pensionBase = monthly <= 0 ? 0 : clamp(rawBase, PENSION_FLOOR, PENSION_CAP);
    var pensionM = floor10(pensionBase * RATES[2026].pension);
    var healthM = floor10(monthly * RATES[2026].health);
    var ltcM = floor10(healthM * RATES[2026].ltcOfHealth);
    var empM = floor10(monthly * RATES[2026].emp);
    var pensionDed = pensionM * 12;
    var healthDed = healthM * 12, ltcDed = ltcM * 12, empDed = empM * 12;
    var insuranceDed = healthDed + ltcDed + empDed;

    var earned = earnedIncomeDeduction(gross);
    var personal = 1500000 * dependents;
    var card = cardDeduction({
      gross: gross, children: children,
      credit: p.credit || 0, debit: p.debit || 0, trad: p.trad || 0, transit: p.transit || 0
    });

    var beforeCard = gross - earned - personal - pensionDed - insuranceDed;
    var taxable = Math.max(0, beforeCard - card.deduction);
    var tax = basicTax(taxable);
    var bracket = bracketFor(taxable);

    /* 세액공제 */
    var earnedCreditCalc = tax <= 1300000 ? tax * 0.55 : 715000 + (tax - 1300000) * 0.30;
    var earnedCredit = Math.min(Math.floor(earnedCreditCalc), earnedTaxCreditLimit(gross));

    var pensionBaseCredit = Math.min(Math.max(0, p.pensionSavings || 0), 9000000);
    var pensionRate = gross <= 55000000 ? 0.15 : 0.12;
    var pensionCredit = Math.floor(pensionBaseCredit * pensionRate);

    var rentEligible = !!p.isHomeless && gross > 0 && gross <= 80000000;
    var rentBase = Math.min(Math.max(0, p.monthlyRent || 0), 10000000);
    var rentRate = gross <= 55000000 ? 0.17 : 0.15;
    var rentCredit = rentEligible ? Math.floor(rentBase * rentRate) : 0;

    var medicalBase = Math.max(0, (p.medical || 0) - gross * 0.03);
    var medicalCredit = Math.floor(medicalBase * 0.15);

    var donation = Math.max(0, p.donation || 0);
    var donationCredit = donation <= 10000000
      ? Math.floor(donation * 0.15)
      : Math.floor(1500000 + (donation - 10000000) * 0.30);

    var specialCredits = medicalCredit + donationCredit;
    var standardCredit = rentCredit > 0 ? 0 : Math.max(0, 130000 - specialCredits);

    var totalCredits = earnedCredit + pensionCredit + rentCredit + specialCredits + standardCredit;
    var decided = Math.max(0, tax - totalCredits);
    var decidedLocal = floor10(decided * 0.10);
    var decidedTotal = decided + decidedLocal;

    return {
      gross: gross, earned: earned, personal: personal,
      pensionDed: pensionDed, healthDed: healthDed, ltcDed: ltcDed, empDed: empDed, insuranceDed: insuranceDed,
      card: card, beforeCard: beforeCard, taxable: taxable, bracket: bracket, tax: tax,
      earnedCreditCalc: earnedCreditCalc, earnedCredit: earnedCredit,
      pensionBaseCredit: pensionBaseCredit, pensionRate: pensionRate, pensionCredit: pensionCredit,
      rentEligible: rentEligible, rentBase: rentBase, rentRate: rentRate, rentCredit: rentCredit,
      medicalBase: medicalBase, medicalCredit: medicalCredit, donationCredit: donationCredit,
      specialCredits: specialCredits, standardCredit: standardCredit, totalCredits: totalCredits,
      decided: decided, decidedLocal: decidedLocal, decidedTotal: decidedTotal
    };
  }

  /* 간편 추정: 2026년 간이세액표(월 과세급여 = 총급여÷12) × 12 */
  function estimatePrepaid(gross, dependents, children) {
    var monthly = Math.floor(gross / 12);
    var tax = withholdingTax(monthly, dependents, children);
    var local = floor10(tax * 0.10);
    return { monthlyTax: tax, monthlyLocal: local, national: tax * 12, local: local * 12, total: (tax + local) * 12 };
  }

  /* 월 실수령액 → 세전 연봉 역산 (2026 기준, 이분 탐색) */
  function reverseAnnualFromNet(targetNet, inp) {
    if (!(targetNet > 0)) return null;
    function netAt(a) { return computeMonthly({ annual: a, nontax: inp.nontax, dependents: inp.dependents, children: inp.children }, 2026).net; }
    var loA = 12000000, hiA = 400000000;
    if (netAt(loA) > targetNet) return { belowMin: true, minNet: netAt(loA) };
    if (netAt(hiA) < targetNet) return { aboveMax: true, maxNet: netAt(hiA) };
    var lo = loA, hi = hiA;
    for (var i = 0; i < 60; i++) {
      var mid = (lo + hi) / 2;
      if (netAt(mid) < targetNet) lo = mid; else hi = mid;
    }
    var annual = Math.ceil(lo / 10000) * 10000; /* 만원 단위로 올림 */
    var net = netAt(annual);
    return { annual: annual, net: net, diff: net - targetNet };
  }

  /* 총급여 기준 예상 한계세율(지방세 별도) — 카드 절세액 추정용 */
  function estimateMarginalRate(gross) {
    var earned = earnedIncomeDeduction(gross);
    var monthly = gross / 12;
    var rawBase = Math.floor(monthly / 1000) * 1000;
    var pensionBase = monthly <= 0 ? 0 : clamp(rawBase, PENSION_FLOOR, PENSION_CAP);
    var pensionDed = floor10(pensionBase * RATES[2026].pension) * 12;
    var healthM = floor10(monthly * RATES[2026].health);
    var insuranceDed = (healthM + floor10(healthM * RATES[2026].ltcOfHealth) + floor10(monthly * RATES[2026].emp)) * 12;
    var taxable = Math.max(0, gross - earned - 1500000 - pensionDed - insuranceDed);
    return bracketFor(taxable).rate;
  }

  /* =====================================================================
     상태 & UI
     ===================================================================== */
  var state = {
    tab: 1,
    t1: { annual: 40000000, unit: 'man', nontax: 200000, dependents: 1, children: 0 },
    t2: { gross: 40000000, dependents: 1, children: 0, prepaidAuto: true, prepaid: 0,
          credit: 15000000, debit: 3000000, trad: 1000000, transit: 1000000,
          pension: 3000000, rent: 0, homeless: false, medical: 0, donation: 0 },
    t3: { gross: 40000000, spend: 2000000, share: 60 },
    target: 3000000
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  /* ---------- 탭 ---------- */
  function setTab(n, focus, scroll) {
    state.tab = n;
    var tabs = document.querySelectorAll('.tab');
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-tab') === String(n);
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    for (var i = 1; i <= 3; i++) {
      var p = $('panel-' + i);
      if (p) p.hidden = i !== n;
    }
    try { history.replaceState(null, '', '#tab-' + n); } catch (e) { /* file:// 등 */ }
    if (n === 1) renderTab1(); else if (n === 2) renderTab2(); else renderTab3();
    if (scroll !== false) {
      /* 탭을 바꾸면 고정된 탭 바 바로 아래(패널 시작)로 이동 */
      var panel = $('panel-' + n);
      var bar = document.querySelector('.tabs-wrap');
      if (panel) {
        var y = panel.getBoundingClientRect().top + (window.pageYOffset || 0) - (bar ? bar.offsetHeight : 0) - 8;
        try { window.scrollTo({ top: Math.max(0, y), behavior: 'instant' }); }
        catch (e) { window.scrollTo(0, Math.max(0, y)); }
      }
    }
  }

  /* =====================================================================
     탭 1 렌더
     ===================================================================== */
  function renderTab1() {
    var inp = state.t1;
    var a = computeMonthly(inp, 2026);
    var b = computeMonthly(inp, 2027);
    var diff = b.net - a.net;

    var deltaCls = diff > 0 ? 'delta plus' : 'delta';
    var deltaMain, deltaSub;
    if (diff === 0) {
      deltaMain = '2026년과 2027년 월 실수령액이 같아요';
      deltaSub = '같은 연봉·같은 조건이면 차이가 없습니다.';
    } else if (diff < 0) {
      deltaMain = '2027년에는 월 <strong>' + fmt(-diff) + '원</strong> 적게 받아요';
      deltaSub = '연 <b>' + fmt(-diff * 12) + '원</b> 차이 · ' + fmt(a.net) + '원 → ' + fmt(b.net) + '원';
    } else {
      deltaMain = '2027년에는 월 <strong>' + fmt(diff) + '원</strong> 더 받아요';
      deltaSub = '연 <b>' + fmt(diff * 12) + '원</b> 차이 · ' + fmt(a.net) + '원 → ' + fmt(b.net) + '원';
    }
    var chips = [];
    if (b.pension !== a.pension) chips.push('<span class="delta-chip">국민연금 <b>' + wonDelta(b.pension - a.pension) + '</b></span>');
    if (b.ltc !== a.ltc) chips.push('<span class="delta-chip">장기요양 <b>' + wonDelta(b.ltc - a.ltc) + '</b></span>');
    if (b.incomeTax !== a.incomeTax) chips.push('<span class="delta-chip">소득세 <b>' + wonDelta(b.incomeTax - a.incomeTax) + '</b></span>');
    if (b.health !== a.health) chips.push('<span class="delta-chip">건강보험 <b>' + wonDelta(b.health - a.health) + '</b></span>');
    if (b.emp !== a.emp) chips.push('<span class="delta-chip">고용보험 <b>' + wonDelta(b.emp - a.emp) + '</b></span>');

    function row(label, key, opts) {
      opts = opts || {};
      var va = a[key], vb = b[key], d = vb - va;
      var dText = opts.pct ? ((d >= 0 ? '+' : '−') + Math.abs(d * 100).toFixed(1) + '%p') : (d === 0 ? '0' : wonDelta(d));
      var cls = '';
      if (d !== 0) cls = opts.goodWhenUp ? (d > 0 ? 'pos' : 'neg') : (d > 0 ? 'neg' : 'pos');
      var vA = opts.pct ? pct(va) : fmt(va);
      var vB = opts.pct ? pct(vb) : fmt(vb);
      var note = opts.note ? '<span class="item-note">' + opts.note + '</span>' : '';
      return '<tr class="' + (opts.rowCls || '') + '">' +
        '<td>' + label + (opts.badge ? ' ' + opts.badge : '') + '</td>' +
        '<td>' + vA + '</td><td>' + vB + note + '</td>' +
        '<td class="' + cls + '">' + (opts.noDiff ? '' : dText) + '</td></tr>';
    }

    var bd = function (cls, text) { return '<span class="badge ' + cls + '">' + text + '</span>'; };

    var rowsHtml =
      row('세전 월급 (연봉 ÷ 12)', 'monthlyGross') +
      row('비과세 식대', 'nontax') +
      row('과세 월급', 'taxable') +
      row('국민연금', 'pension', { badge: bd('ok', '확정'), note: '2027년 4.75% → 5.00% (국민연금법 부칙)' }) +
      row('건강보험', 'health', { badge: bd('ok', '확정'), note: '2027년 7.19% 동결 (건정심 2026.9.8)' }) +
      row('장기요양', 'ltc', { badge: bd('dec', '결정'), note: '건강보험료의 13.14% → 13.90% · 시행령 전' }) +
      row('고용보험', 'emp', { badge: bd('est', '가정'), note: '인상안(2.0%) 미확정 → 0.9% 유지 가정' }) +
      row('소득세 (근로소득세)', 'incomeTax', { badge: bd('est', '추정'), note: '2027 간이세액표 미공표 → 2026 표 적용' }) +
      row('지방소득세', 'localTax') +
      row('공제 합계', 'totalDeduction', { rowCls: 'sum' }) +
      row('공제율 (세전 월급 대비)', 'deductionRate', { pct: true, noDiff: false }) +
      row('월 실수령액', 'net', { rowCls: 'total', goodWhenUp: true });

    var html =
      '<div class="net-cards">' +
        '<article class="net-card y2026">' +
          '<div class="net-year"><span>2026년 월 실수령액</span>' + bd('ok', '확정 요율') + '</div>' +
          '<div class="net-label">세전 월급 ' + fmt(a.monthlyGross) + '원 기준</div>' +
          '<div class="net-value">' + fmt(a.net) + '<span class="won">원</span></div>' +
          '<div class="net-foot">공제 합계 <b>' + fmt(a.totalDeduction) + '원</b> · 공제율 <b>' + pct(a.deductionRate) + '</b></div>' +
        '</article>' +
        '<article class="net-card y2027">' +
          '<div class="net-year"><span>2027년 월 실수령액</span>' + bd('dec', '확정+예정') + '</div>' +
          '<div class="net-label">세전 월급 ' + fmt(b.monthlyGross) + '원 기준</div>' +
          '<div class="net-value">' + fmt(b.net) + '<span class="won">원</span></div>' +
          '<div class="net-foot">공제 합계 <b>' + fmt(b.totalDeduction) + '원</b> · 공제율 <b>' + pct(b.deductionRate) + '</b></div>' +
        '</article>' +
      '</div>' +
      '<div class="' + deltaCls + '">' +
        '<div><div class="delta-main">' + deltaMain + '</div><div class="delta-sub">' + deltaSub + '</div></div>' +
        (chips.length ? '<div class="delta-chips">' + chips.join('') + '</div>' : '') +
      '</div>' +
      '<div class="card sub-card">' +
        '<h3>항목별 공제 명세</h3>' +
        '<div class="table-wrap"><table class="deduct-table">' +
          '<thead><tr><th scope="col">항목 (월)</th><th scope="col">2026년</th><th scope="col">2027년</th><th scope="col">2027 − 2026</th></tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table></div>' +
        '<p class="hint" style="margin-top:10px">배지: <span class="badge ok">확정</span> 법률·고시·의결 확정 · <span class="badge dec">결정</span> 위원회 의결(시행령 전) · <span class="badge est">가정</span> 미확정 인상안 미반영(2026 값 유지) · <span class="badge est">추정</span> 미공표로 2026 표·값 적용</p>' +
      '</div>' +
      '<div class="note-box">' +
        '<b>2027년 계산에 쓴 가정</b>' +
        '<ul>' +
          '<li><b>국민연금 5.00%</b>(확정) · <b>건강보험 3.595%</b> 동결(확정) · <b>장기요양 13.90%</b>(위원회 결정, 시행령 개정 전)</li>' +
          '<li><b>고용보험 0.9%</b> 유지 — 실업급여 2.0% 인상안은 입법예고 단계로 확정 전</li>' +
          '<li><b>소득세</b>는 2027년 간이세액표가 아직 공표되지 않아 2026년 표를 그대로 적용했어요(2027년 2월 개정 예정). 간이세액표는 연금보험료 공제를 총급여의 4.5% 기준으로 이미 반영하므로 국민연금 요율 인상만으로는 표가 바뀌지 않습니다.</li>' +
          '<li>국민연금 기준소득월액 상한 659만원은 2026.7 고시값으로 2027년 6월까지 적용되며, <b>2027년 7월부터는 미정</b>이라 같은 값을 썼어요.</li>' +
          '<li>2027년 소득세율·근로소득공제는 2026년과 동일합니다(2027년 시행 개정법에 변경 없음).</li>' +
        '</ul>' +
      '</div>';

    var res = $('t1-results');
    if (res) res.innerHTML = html;

    /* 입력 요약 문구 */
    var hint = $('t1-salary-hint');
    if (hint) hint.textContent = '= ' + fmt(inp.annual) + '원 · 비과세 식대 ' + fmt(inp.nontax) + '원(월) 포함 · 부양가족 ' + inp.dependents + '명(본인 포함) · 자녀 ' + inp.children + '명';

    renderReverse();
  }

  /* ---------- 역산 ---------- */
  function renderReverse() {
    var box = $('t1-reverse-result');
    if (!box) return;
    var target = state.target;
    var r = reverseAnnualFromNet(target, state.t1);
    if (!r) { box.innerHTML = '<p class="reverse-warn">원하는 월 실수령액을 입력해 주세요.</p>'; return; }
    if (r.belowMin) {
      box.innerHTML = '<div class="reverse-big">입력한 목표가 너무 낮아요<strong>연봉 1,200만원 기준 월 실수령액 ' + fmt(r.minNet) + '원</strong></div>' +
        '<p class="reverse-check">연봉이 이보다 낮으면 실수령액도 이 값보다 적어요. 목표를 조금 올려 주세요.</p>';
      return;
    }
    if (r.aboveMax) {
      box.innerHTML = '<div class="reverse-big">연봉 4억원 기준으로도 부족해요<strong>월 실수령액 ' + fmt(r.maxNet) + '원</strong></div>' +
        '<p class="reverse-check">목표를 4억원 연봉 기준 실수령액 이하로 낮춰 주세요.</p>';
      return;
    }
    box.innerHTML =
      '<div class="reverse-big">필요한 세전 연봉 (2026년 기준)<strong>' + fmt(r.annual) + '원 <small style="font-size:13px;color:var(--muted);font-weight:700">(' + fmtMan(r.annual) + ')</small></strong></div>' +
      '<p class="reverse-check">↩ 역검산: 이 연봉으로 다시 계산하면 월 실수령액 <b>' + fmt(r.net) + '원</b> ' +
      '(목표 ' + fmt(target) + '원 대비 <b>' + wonDelta(r.diff) + '</b>)</p>';
  }

  /* =====================================================================
     탭 2 렌더
     ===================================================================== */
  function renderTab2() {
    var p = state.t2;
    var auto = estimatePrepaid(p.gross, p.dependents, p.children);
    var prepaidEl = $('t2-prepaid');
    if (p.prepaidAuto) {
      p.prepaid = auto.national;
      if (prepaidEl) { prepaidEl.value = fmt(auto.national); prepaidEl.disabled = true; }
    } else if (prepaidEl) {
      prepaidEl.disabled = false;
    }
    var res = computeAnnual({
      gross: p.gross, dependents: p.dependents, children: p.children,
      credit: p.credit, debit: p.debit, trad: p.trad, transit: p.transit,
      pensionSavings: p.pension, monthlyRent: p.rent, isHomeless: p.homeless,
      medical: p.medical, donation: p.donation
    });

    var prepaidLocal = p.prepaidAuto ? auto.local : floor10(p.prepaid * 0.10);
    var prepaidTotal = Math.floor(p.prepaid) + prepaidLocal;
    var refund = prepaidTotal - res.decidedTotal;

    /* 환급 카드 */
    var cardCls = refund >= 0 ? 'refund-card refund' : 'refund-card due';
    var refundLabel = refund >= 0 ? '예상 환급액 (돌려받아요)' : '예상 추가 납부액 (더 내요)';
    var refundValue = (refund >= 0 ? '+' : '−') + fmt(Math.abs(refund)) + '원';
    var refundCard =
      '<div class="' + cardCls + '">' +
        '<div class="refund-label">2026년 귀속 연말정산 · ' + refundLabel + '</div>' +
        '<div class="refund-value">' + refundValue + '</div>' +
        '<div class="refund-sub">기납부 세액 − 결정 세액 = 환급(+) 또는 추가납부(−) · 지방소득세 포함</div>' +
        '<div class="refund-split">' +
          '<div><span>기납부 세액 (국세+지방)</span><b>' + fmt(prepaidTotal) + '원</b></div>' +
          '<div><span>결정 세액 (국세+지방)</span><b>' + fmt(res.decidedTotal) + '원</b></div>' +
          '<div><span>' + (refund >= 0 ? '환급액' : '추가 납부액') + '</span><b>' + (refund >= 0 ? '+' : '−') + fmt(Math.abs(refund)) + '원</b></div>' +
        '</div>' +
      '</div>';

    /* 25% 문턱 */
    var usage = res.card.total;
    var thr = res.card.threshold;
    var scaleMax = Math.max(usage, thr * 1.25, 1);
    var fillPct = Math.min(100, usage / scaleMax * 100);
    var markPct = Math.min(100, thr / scaleMax * 100);
    var thrState;
    if (thr <= 0) thrState = '<span class="under-txt">총급여를 입력해 주세요</span>';
    else if (usage > thr) thrState = '<span class="over-txt">문턱 초과 +' + fmt(usage - thr) + '원</span>';
    else if (usage === thr) thrState = '<span class="over-txt">문턱에 딱 걸침 (초과분 0원)</span>';
    else thrState = '<span class="under-txt">문턱까지 ' + fmt(thr - usage) + '원 부족</span>';

    var thresholdCard =
      '<div class="card sub-card threshold-block">' +
        '<h3>신용카드 등 소득공제 25% 문턱</h3>' +
        '<div class="threshold-head"><b>문턱: 총급여의 25% = ' + fmt(thr) + '원</b><span>총급여 ' + fmt(res.gross) + '원 기준</span></div>' +
        '<div class="bar" role="img" aria-label="사용액 ' + fmt(usage) + '원, 문턱 ' + fmt(thr) + '원">' +
          '<div class="bar-fill ' + (usage > thr ? 'over' : '') + '" style="width:' + fillPct.toFixed(1) + '%"></div>' +
          '<div class="bar-marker" style="left:' + markPct.toFixed(1) + '%"><span>25%</span></div>' +
        '</div>' +
        '<div class="threshold-stats">' +
          '<span>카드·현금 사용액 합계 <b>' + fmt(usage) + '원</b></span>' +
          '<span>공제 대상 초과분 <b>' + fmt(res.card.excess) + '원</b></span>' +
          '<span>' + thrState + '</span>' +
        '</div>' +
        (res.card.over ? '' : '<p class="hint">문턱(25%)을 넘지 못하면 카드 사용액은 소득공제가 0원이에요. 문턱을 넘긴 금액부터 신용 15% · 체크·현금 30% · 전통시장·대중교통 40%가 적용됩니다.</p>') +
      '</div>';

    /* 소득공제 요약 */
    function mrow(label, val, cls, extra) {
      return '<tr class="' + (cls || '') + '"><td>' + label + (extra ? '<small>' + extra + '</small>' : '') + '</td><td>' + fmt(val) + '원</td></tr>';
    }
    var incomeDedTotal = res.earned + res.personal + res.pensionDed + res.insuranceDed + res.card.deduction;
    var dedTable =
      '<div class="card sub-card"><h3>① 소득공제 요약</h3>' +
      '<div class="table-wrap"><table class="mini-table">' +
        '<thead><tr><th scope="col">소득공제 항목</th><th scope="col">금액</th></tr></thead><tbody>' +
        mrow('근로소득공제', res.earned, '', '총급여 ' + fmtMan(res.gross) + ' 기준 자동 계산') +
        mrow('인적공제 (기본공제)', res.personal, '', '본인 포함 ' + p.dependents + '명 × 150만원') +
        mrow('국민연금보험료 공제', res.pensionDed, '', '2026년 4.75% · 기준소득월액 상한 659만원 추정') +
        mrow('건강·장기요양·고용보험료 공제', res.insuranceDed, '', '건강 ' + fmt(res.healthDed) + ' + 장기요양 ' + fmt(res.ltcDed) + ' + 고용 ' + fmt(res.empDed)) +
        mrow('신용카드 등 소득공제', res.card.deduction, '', '기본 ' + fmt(res.card.basic) + '원 + 추가 ' + fmt(res.card.extra) + '원 (공제율 적용액 ' + fmt(res.card.rateDed) + '원)') +
        mrow('소득공제 합계', incomeDedTotal, 'sum', '') +
        '<tr class="big"><td>과세표준' + '<small>소득공제 후 · 세율 ' + pct(res.bracket.rate, 0) + ' 구간</small></td><td>' + fmt(res.taxable) + '원</td></tr>' +
      '</tbody></table></div></div>';

    var taxTable =
      '<div class="card sub-card"><h3>② 세액공제와 결정세액</h3>' +
      '<div class="table-wrap"><table class="mini-table">' +
        '<thead><tr><th scope="col">항목</th><th scope="col">금액</th></tr></thead><tbody>' +
        mrow('산출세액', res.tax, '', '과세표준 ' + fmt(res.taxable) + '원 × ' + pct(res.bracket.rate, 0) + ' − 누진공제') +
        mrow('근로소득세액공제', -res.earnedCredit, '', '산출세액의 55%/30% · 총급여 한도 적용') +
        mrow('연금계좌 세액공제', -res.pensionCredit, '', '납입 ' + fmt(res.pensionBaseCredit) + '원 × ' + pct(res.pensionRate, 0) + ' (한도 900만원)') +
        mrow('월세 세액공제', -res.rentCredit, '', res.rentCredit > 0 ? (fmt(res.rentBase) + '원 × ' + pct(res.rentRate, 0)) : (p.rent > 0 ? (!res.rentEligible ? '총급여 8,000만원 이하 + 무주택 요건 필요' : '입력 없음') : '해당 없음')) +
        mrow('의료비 세액공제', -res.medicalCredit, '', res.medicalCredit > 0 ? ('(의료비 − 총급여×3%) × 15%') : '해당 없음') +
        mrow('기부금 세액공제', -res.donationCredit, '', res.donationCredit > 0 ? '1,000만원 이하 15% · 초과 30%' : '해당 없음') +
        mrow('표준세액공제', -res.standardCredit, '', res.rentCredit > 0 ? '월세 세액공제를 받으면 표준세액공제 불가' : '특별세액공제와 큰 쪽 (13만원)') +
        mrow('결정세액 (국세)', res.decided, 'sum', '산출세액 − 세액공제') +
        mrow('지방소득세 (국세의 10%)', res.decidedLocal, '', '') +
        mrow('결정세액 합계', res.decidedTotal, 'big', '') +
      '</tbody></table></div></div>';

    /* 항목별 절세 효과 (해당 항목만 뺐을 때 늘어나는 세금) */
    var baseArgs = {
      gross: p.gross, dependents: p.dependents, children: p.children,
      credit: p.credit, debit: p.debit, trad: p.trad, transit: p.transit,
      pensionSavings: p.pension, monthlyRent: p.rent, isHomeless: p.homeless,
      medical: p.medical, donation: p.donation
    };
    function savingOf(patch) {
      var args = {}; for (var k in baseArgs) args[k] = baseArgs[k]; for (var k2 in patch) args[k2] = patch[k2];
      return computeAnnual(args).decidedTotal - res.decidedTotal;
    }
    var savings = [
      { name: '신용카드 등 소득공제', amt: savingOf({ credit: 0, debit: 0, trad: 0, transit: 0 }), desc: '공제 ' + fmt(res.card.deduction) + '원 → 과세표준 감소' },
      { name: '연금계좌 세액공제 (연금저축·IRP)', amt: savingOf({ pensionSavings: 0 }), desc: '납입 ' + fmt(res.pensionBaseCredit) + '원 × ' + pct(res.pensionRate, 0) },
      { name: '월세 세액공제', amt: savingOf({ monthlyRent: 0, isHomeless: false }), desc: res.rentCredit > 0 ? fmt(res.rentBase) + '원 × ' + pct(res.rentRate, 0) : '요건 미충족 또는 입력 없음' },
      { name: '의료비 세액공제', amt: savingOf({ medical: 0 }), desc: res.medicalCredit > 0 ? '총급여 3% 초과분 × 15%' : '해당 없음' },
      { name: '기부금 세액공제', amt: savingOf({ donation: 0 }), desc: res.donationCredit > 0 ? '기부금 ' + fmtMan(p.donation) + ' × 15/30%' : '해당 없음' }
    ];
    var maxSaving = Math.max.apply(null, savings.map(function (s) { return s.amt; }).concat([1]));
    var savingHtml = savings.map(function (s) {
      var w = Math.max(0, s.amt) / maxSaving * 100;
      return '<li class="saving-item">' +
        '<div class="saving-top"><span>' + s.name + '</span><b>' + (s.amt > 0 ? '+' + fmt(s.amt) + '원' : '0원') + '</b></div>' +
        '<div class="saving-bar"><i style="width:' + w.toFixed(1) + '%"></i></div>' +
        '<div class="hint" style="margin-top:2px">' + s.desc + '</div>' +
      '</li>';
    }).join('');

    var savingsCard =
      '<div class="card sub-card"><h3>③ 항목별 절세 효과</h3>' +
        '<ul class="saving-list">' + savingHtml + '</ul>' +
        '<p class="hint" style="margin-top:10px">각 항목만 뺐을 때 늘어나는 결정세액(지방소득세 포함)이에요. 표준세액공제와의 상호작용까지 자동 반영했습니다.</p>' +
      '</div>';

    var noteCard =
      '<div class="note-box">' +
        '<b>계산 가정</b>' +
        '<ul>' +
          '<li>국민연금(4.75%)은 기준소득월액 상한 659만원, 건강보험 3.595%, 장기요양은 건강보험료의 13.14%, 고용보험 0.9%로 <b>총급여에서 추정</b>했어요. 회사가 신고한 보수월액과 다르면 차이가 날 수 있습니다.</li>' +
          '<li>기납부 소득세는 2026년 간이세액표(월 과세급여 = 총급여÷12) × 12로 추정했으며, 실제 원천징수액·상여·수당에 따라 달라질 수 있어요.</li>' +
          '<li>신용카드 등 소득공제는 2026년 귀속 기준(문턱 25%, 공제율 15/30/40/40%, 기본한도 자녀 0/1/2명 이상 = 300/350/400만원, 7,000만원 초과는 250/275/300만원, 추가한도 300/200만원)입니다. 문화체육 사용분(30%)·중고차(10%)는 입력에서 제외했어요.</li>' +
          '<li>세율·근로소득공제·근로소득세액공제는 2026년 기준이며, 부양가족의 나이·소득 요건, 보장성보험·교육비·주택자금 공제는 반영하지 않았습니다.</li>' +
        '</ul>' +
      '</div>';

    var resEl = $('t2-results');
    if (resEl) resEl.innerHTML = refundCard + thresholdCard + dedTable + taxTable + savingsCard + noteCard;

    var gh = $('t2-gross-hint');
    if (gh) gh.textContent = '= ' + fmt(p.gross) + '원 · 비과세를 뺀 연간 급여(총급여)';
  }

  /* =====================================================================
     탭 3 렌더
     ===================================================================== */
  function renderTab3() {
    var t3 = state.t3;
    var gross = t3.gross, monthlySpend = t3.spend, share = t3.share / 100;
    var annual = monthlySpend * 12;
    var threshold = gross * 0.25;
    var excess = Math.max(0, annual - threshold);
    var mrate = estimateMarginalRate(gross);
    var mrateWithLocal = mrate * 1.1;

    /* 문턱 돌파 시점 */
    var kpi3big, kpi3small;
    if (monthlySpend <= 0) { kpi3big = '—'; kpi3small = '월 사용액을 입력해 주세요'; }
    else if (threshold <= 0) { kpi3big = '—'; kpi3small = '총급여를 입력해 주세요'; }
    else if (annual >= threshold) {
      var m = Math.ceil(threshold / monthlySpend);
      kpi3big = m <= 12 ? '약 ' + m + '월' : '연내 미달';
      kpi3small = m <= 12 ? ('월 ' + fmtMan(monthlySpend) + ' × ' + m + '개월째 문턱 돌파') : ('문턱까지 ' + fmt(threshold - annual) + '원 부족');
    } else {
      var need = Math.ceil(threshold / monthlySpend);
      kpi3big = '연내 미달';
      kpi3small = '문턱까지 ' + fmt(threshold - annual) + '원 부족 · 월 ' + fmt(Math.max(0, Math.ceil((threshold - annual) / 12))) + '원 더 쓰면 돌파';
    }

    var kpis =
      '<div class="kpi-row">' +
        '<div class="kpi"><span>25% 문턱 (연)</span><b>' + fmt(threshold) + '원</b><small>총급여 ' + fmtMan(gross) + ' × 25%</small></div>' +
        '<div class="kpi"><span>연간 카드·현금 사용액</span><b>' + fmt(annual) + '원</b><small>월 ' + fmtMan(monthlySpend) + ' × 12</small></div>' +
        '<div class="kpi"><span>문턱 돌파 시점</span><b>' + kpi3big + '</b><small>' + kpi3small + '</small></div>' +
      '</div>';

    /* 진행 바 */
    var scaleMax = Math.max(annual, threshold * 1.25, 1);
    var fillPct = Math.min(100, annual / scaleMax * 100);
    var markPct = Math.min(100, threshold / scaleMax * 100);
    var barCard =
      '<div class="card sub-card">' +
        '<h3>25% 문턱까지 얼마나 남았을까</h3>' +
        '<div class="threshold-head"><b>문턱 ' + fmt(threshold) + '원</b><span>' + (annual > threshold ? '<span class="over-txt">문턱 초과 +' + fmt(excess) + '원</span>' : '<span class="under-txt">' + fmt(Math.max(0, threshold - annual)) + '원 부족</span>') + '</span></div>' +
        '<div class="bar" role="img" aria-label="연간 사용액 ' + fmt(annual) + '원, 문턱 ' + fmt(threshold) + '원">' +
          '<div class="bar-fill ' + (annual > threshold ? 'over' : '') + '" style="width:' + fillPct.toFixed(1) + '%"></div>' +
          '<div class="bar-marker" style="left:' + markPct.toFixed(1) + '%"><span>25%</span></div>' +
        '</div>' +
        '<p class="hint">문턱(총급여의 25%)까지는 어떤 결제수단을 써도 소득공제가 0원이에요. 문턱을 넘긴 금액부터 결제수단·사용처별 공제율이 붙습니다.</p>' +
      '</div>';

    /* 시나리오 비교 */
    var current = cardDeduction({ gross: gross, children: 0, credit: annual * share, debit: annual * (1 - share), trad: 0, transit: 0 });
    var scA = cardDeduction({ gross: gross, children: 0, credit: annual, debit: 0, trad: 0, transit: 0 });
    var scB = excess > 0
      ? cardDeduction({ gross: gross, children: 0, credit: threshold, debit: excess, trad: 0, transit: 0 })
      : cardDeduction({ gross: gross, children: 0, credit: 0, debit: annual, trad: 0, transit: 0 });
    var scC = excess > 0
      ? cardDeduction({ gross: gross, children: 0, credit: threshold, debit: 0, trad: excess, transit: 0 })
      : cardDeduction({ gross: gross, children: 0, credit: 0, debit: 0, trad: annual, transit: 0 });

    var scenarios = [
      { key: 'current', cls: 's-current', name: '현재 비중 유지', sub: '신용 ' + t3.share + '% · 체크·현금 ' + (100 - t3.share) + '%', c: current },
      { key: 'credit', cls: 's-credit', name: '신용카드 15%', sub: '문턱까지 신용 → 초과분도 신용', c: scA },
      { key: 'cash', cls: 's-cash', name: '체크·현금영수증 30%', sub: '문턱까지 신용 → 초과분 체크·현금', c: scB },
      { key: 'market', cls: 's-market', name: '전통시장·대중교통 40%', sub: '문턱까지 신용 → 초과분 전통시장·대중교통', c: scC }
    ];
    var maxDed = Math.max.apply(null, scenarios.map(function (s) { return s.c.deduction; }).concat([1]));
    var bestDed = Math.max(scA.deduction, scB.deduction, scC.deduction);

    var rowsHtml = scenarios.map(function (s) {
      var w = s.c.deduction / maxDed * 100;
      var saving = Math.round(s.c.deduction * mrateWithLocal);
      return '<div class="strategy-row ' + (s.key !== 'current' && s.c.deduction === bestDed && bestDed > 0 ? 'best' : '') + '">' +
        '<div class="strategy-name">' + s.name + '<small>' + s.sub + '</small></div>' +
        '<div class="strategy-val">공제 ' + fmt(s.c.deduction) + '원 · 절세 ' + fmt(saving) + '원</div>' +
        '<div class="strategy-track ' + s.cls + '" role="img" aria-label="' + esc(s.name) + ' 소득공제 ' + fmt(s.c.deduction) + '원"><i style="width:' + w.toFixed(1) + '%"></i></div>' +
      '</div>';
    }).join('');

    var strategyCard =
      '<div class="card sub-card">' +
        '<h3>문턱 이후 배분 비교 — 소득공제·예상 절세액</h3>' +
        '<div class="strategy-bars">' + rowsHtml + '</div>' +
        '<p class="hint" style="margin-top:10px">기본한도 ' + fmt(current.basicLimit) + '원(자녀 없음 기준) + 추가한도 ' + fmt(current.extraLimit) + '원(전통시장·대중교통) 적용 · 예상 절세액은 총급여 기준 한계세율 ' + pct(mrate, 0) + '%(지방소득세 포함)로 추정했어요. 자녀가 있으면 기본한도가 최대 100만원 늘어나요(탭 2에서 반영).</p>' +
      '</div>';

    /* 추천 전략 한 줄 */
    var recCls = 'recommend', recHtml;
    if (monthlySpend <= 0 || gross <= 0) {
      recCls += ' warn';
      recHtml = '총급여와 <strong>월 평균 카드·현금 사용액</strong>을 입력하면 오늘부터 쓸 수 있는 최적 배분을 알려드려요.';
    } else if (annual < threshold) {
      recCls += ' warn';
      recHtml = '아직 25% 문턱까지 <strong>' + fmt(threshold - annual) + '원</strong>(월 ' + fmt(Math.ceil((threshold - annual) / 12)) + '원) 부족해요. 문턱까지는 <strong>신용카드</strong>로 채우고, 문턱을 넘긴 소비부터 <strong>전통시장·대중교통(40%) → 체크·현금영수증(30%) → 신용카드(15%)</strong> 순으로 결제하세요.';
    } else {
      var best = scC.deduction >= scB.deduction && scC.deduction >= scA.deduction ? 'C' : (scB.deduction >= scA.deduction ? 'B' : 'A');
      var bestName = best === 'C' ? '전통시장·대중교통(40%)' : best === 'B' ? '체크·현금영수증(30%)' : '신용카드(15%)';
      var bestSc = best === 'C' ? scC : best === 'B' ? scB : scA;
      var gain = bestSc.deduction - current.deduction;
      recCls += ' good';
      recHtml = '문턱(' + fmtMan(threshold) + ')은 이미 넘겼어요. 초과분 <strong>' + fmt(excess) + '원</strong>은 <strong>' + bestName + '</strong>으로 쓰는 게 가장 유리해요.' +
        (gain > 0
          ? ' 지금 비중(신용 ' + t3.share + '%)을 유지하면 공제 ' + fmt(current.deduction) + '원인데, 초과분을 옮기면 <strong>+' + fmt(gain) + '원</strong>(절세 약 +' + fmt(Math.round(gain * mrateWithLocal)) + '원) 늘어나요.'
          : ' 지금 비중이 이미 이론상 최대 공제(' + fmt(current.deduction) + '원)에 닿아 있어요.');
    }

    var recCard = '<div class="' + recCls + '">💡 ' + recHtml + '</div>';

    /* 문턱 전·후 핵심 수치 */
    var thresholdTable =
      '<div class="card sub-card"><h3>문턱 전 vs 후 — 공제율 한눈에</h3>' +
      '<div class="table-wrap"><table class="mini-table">' +
        '<thead><tr><th scope="col">구간</th><th scope="col">결제수단·사용처</th><th scope="col">공제율</th><th scope="col">이 금액에 적용</th></tr></thead><tbody>' +
        '<tr><td>문턱까지</td><td>어떤 수단이든</td><td>0%</td><td>' + fmt(Math.min(annual, threshold)) + '원</td></tr>' +
        '<tr><td rowspan="3">문턱 초과분</td><td>신용카드</td><td>15%</td><td>' + fmt(Math.round(excess * 0.15)) + '원</td></tr>' +
        '<tr><td>체크카드·현금영수증</td><td>30%</td><td>' + fmt(Math.round(excess * 0.30)) + '원</td></tr>' +
        '<tr><td>전통시장·대중교통</td><td>40%</td><td>' + fmt(Math.round(excess * 0.40)) + '원</td></tr>' +
      '</tbody></table></div>' +
      '<p class="hint" style="margin-top:8px">‘이 금액에 적용’은 초과분 ' + fmt(excess) + '원을 전부 그 수단으로 썼을 때의 이론상 공제액(한도 적용 전)이에요. 실제 공제액은 위 비교표의 한도 적용 값을 보세요.</p>' +
      '</div>';

    var resEl = $('t3-results');
    if (resEl) resEl.innerHTML = recCard + kpis + barCard + strategyCard + thresholdTable;

    var gh = $('t3-gross-hint');
    if (gh) gh.textContent = '= ' + fmt(gross) + '원 · 25% 문턱 = ' + fmt(threshold) + '원';
    var sh = $('t3-spend-hint');
    if (sh) sh.textContent = '= 월 ' + fmt(monthlySpend) + '원 · 연 ' + fmt(annual) + '원';
    var so = $('t3-share-out');
    if (so) so.textContent = t3.share + '%';
  }

  /* =====================================================================
     체크리스트
     ===================================================================== */
  var CHECK_KEY = 'salary-tax-webapp.checklist.v1';
  var CHECKLIST = [
    { id: 'pension', title: '연금저축·IRP 900만원 한도 채우기', amount: '최대 148.5만원', desc: '12월 31일 오후 4시까지 납입 마감(금융사마다 마감 시각이 달라요). 총급여 5,500만원 이하 16.5%, 초과 13.2%(지방세 포함). 연금저축 단독은 600만원 한도.' },
    { id: 'homelove', title: '고향사랑기부제 10만원 기부', amount: '10만원 전액 공제', desc: '10만원까지 전액 세액공제, 10만~20만원 구간은 44%(국세 40% + 지방세) 공제. 답례품은 30% 이내. 지자체별 마감일을 확인하세요.' },
    { id: 'card25', title: '신용카드 25% 문턱 넘겼는지 확인', amount: '초과분 15~40%', desc: '총급여의 25%를 넘긴 사용액부터 공제. 초과분은 신용 15%보다 체크·현금영수증 30%, 전통시장·대중교통 40%가 유리해요.' },
    { id: 'glasses', title: '안경·콘택트렌즈 영수증 챙기기', amount: '15%', desc: '의료비 세액공제 대상(총급여의 3% 초과분부터). 시력교정용 안경·콘택트렌즈 구입 영수증을 회사에 제출하세요.' },
    { id: 'rent', title: '월세 세액공제 서류 준비', amount: '15~17%', desc: '총급여 8,000만원 이하 무주택 세대주. 임대차계약서 사본 + 계좌이체 영수증 등 지급 증빙, 주민등록 주소지와 계약서 주소가 같아야 해요. 연 1,000만원 한도.' },
    { id: 'child', title: '자녀 세액공제·카드 한도 상향 챙기기', amount: '자녀 1명 +50만원', desc: '2026년 귀속부터 기본공제 대상 자녀가 1명이면 카드 소득공제 기본한도 +50만원(2명 이상 +100만원), 7,000만원 초과도 +25만/50만원. 8~20세 자녀는 간이세액표에서도 월 20,830원 공제.' },
    { id: 'isa', title: 'ISA 만기자금 연금계좌로 이전', amount: '최대 300만원 추가', desc: '만기 후 60일 이내 연금저축·IRP로 옮기면 이전 금액의 10%, 최대 300만원까지 세액공제 한도가 늘어요(총 1,200만원).' },
    { id: 'medical', title: '의료비·교육비·기부금 간소화 자료 점검', amount: '15~30%', desc: '1월 중순 홈택스 연말정산 간소화 서비스에서 빠진 내역(현금영수증, 해외 의료비 등)을 확인해 직접 추가하세요.' },
    { id: 'family', title: '부양가족 기본공제 요건 점검', amount: '1명당 150만원', desc: '나이 요건(부모 60세 이상·자녀 20세 이하 등)과 소득 요건(총급여 500만원 이하, 2027년 귀속부터 750만원)을 확인하세요. 장애인은 나이 제한 없음.' },
    { id: 'standard', title: '표준세액공제 13만원과 비교', amount: '13만원', desc: '특별세액공제(의료비·교육비·기부금 등)·월세 세액공제가 13만원보다 적으면 표준세액공제가 유리해요. 월세 세액공제를 받으면 표준세액공제는 못 받습니다.' },
    { id: 'nontax', title: '비과세 식대·보육수당 증빙 정비', amount: '월 20만원', desc: '식대는 월 20만원까지 비과세. 6세 이하 자녀 보육수당은 2026년 귀속부터 자녀 1명당 월 20만원까지 비과세(자녀 2명이면 월 40만원).' }
  ];

  function loadChecks() {
    try {
      var raw = localStorage.getItem(CHECK_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveChecks(arr) {
    try { localStorage.setItem(CHECK_KEY, JSON.stringify(arr)); } catch (e) { /* 저장 불가 환경 무시 */ }
  }

  function renderChecklist() {
    var list = $('checklist-list');
    if (!list) return;
    var done = loadChecks();
    list.innerHTML = CHECKLIST.map(function (it) {
      var on = done.indexOf(it.id) !== -1;
      return '<li class="' + (on ? 'done' : '') + '" data-id="' + it.id + '">' +
        '<label class="check-item"><input type="checkbox" data-check="' + it.id + '"' + (on ? ' checked' : '') + '>' +
        '<span class="ci-body"><span class="ci-title">' + esc(it.title) + '<span class="check-amount">' + esc(it.amount) + '</span></span>' +
        '<span class="ci-desc">' + esc(it.desc) + '</span></span></label>' +
      '</li>';
    }).join('');
    var cnt = CHECKLIST.filter(function (it) { return done.indexOf(it.id) !== -1; }).length;
    var c = $('checklist-count');
    if (c) c.textContent = cnt + ' / ' + CHECKLIST.length;
    var bar = $('checklist-bar');
    if (bar) bar.style.width = (cnt / CHECKLIST.length * 100).toFixed(1) + '%';
  }

  /* =====================================================================
     이벤트 연결
     ===================================================================== */
  function bindAmount(el, onValue) {
    if (!el) return;
    el.addEventListener('input', function () {
      var v = parseNum(el.value);
      onValue(v);
    });
    el.addEventListener('blur', function () {
      var v = parseNum(el.value);
      el.value = fmt(v);
      onValue(v);
    });
    el.addEventListener('focus', function () {
      /* 포커스 시 전체 선택해 바로 덮어쓰기 편하게 (값 자체는 그대로 둠) */
      try { el.select(); } catch (e) { /* 무시 */ }
    });
  }

  function setSalaryInput() {
    var el = $('t1-salary');
    if (!el) return;
    el.value = state.t1.unit === 'man' ? fmt(state.t1.annual / 10000) : fmt(state.t1.annual);
    var suf = $('t1-salary-suffix');
    if (suf) suf.textContent = state.t1.unit === 'man' ? '만원' : '원';
    var bm = $('t1-unit-man'), bw = $('t1-unit-won');
    if (bm) { bm.classList.toggle('active', state.t1.unit === 'man'); bm.setAttribute('aria-pressed', state.t1.unit === 'man' ? 'true' : 'false'); }
    if (bw) { bw.classList.toggle('active', state.t1.unit === 'won'); bw.setAttribute('aria-pressed', state.t1.unit === 'won' ? 'true' : 'false'); }
    document.querySelectorAll('#t1-presets .chip').forEach(function (c) {
      c.classList.toggle('active', Number(c.getAttribute('data-annual')) === state.t1.annual);
    });
  }

  function wire() {
    /* 탭 */
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { setTab(Number(t.getAttribute('data-tab')), false, true); });
      t.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          var n = Number(t.getAttribute('data-tab'));
          var next = ev.key === 'ArrowRight' ? (n % 3) + 1 : ((n + 1) % 3) + 1;
          setTab(next, true, true);
        }
      });
    });

    /* ---- 탭 1 ---- */
    var sal = $('t1-salary');
    if (sal) {
      sal.addEventListener('input', function () {
        var v = parseNum(sal.value);
        state.t1.annual = state.t1.unit === 'man' ? v * 10000 : v;
        document.querySelectorAll('#t1-presets .chip').forEach(function (c) {
          c.classList.toggle('active', Number(c.getAttribute('data-annual')) === state.t1.annual);
        });
        renderTab1();
      });
      sal.addEventListener('blur', function () { setSalaryInput(); });
      sal.addEventListener('focus', function () {
        try { sal.select(); } catch (e) { /* 무시 */ }
      });
    }
    document.querySelectorAll('.unit-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.t1.unit = b.getAttribute('data-unit');
        setSalaryInput();
        renderTab1();
      });
    });
    document.querySelectorAll('#t1-presets .chip').forEach(function (c) {
      c.addEventListener('click', function () {
        state.t1.annual = Number(c.getAttribute('data-annual'));
        setSalaryInput();
        renderTab1();
      });
    });
    bindAmount($('t1-nontax'), function (v) { state.t1.nontax = v; renderTab1(); });
    document.querySelectorAll('#t1-dependents .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.t1.dependents = Number(b.getAttribute('data-v'));
        document.querySelectorAll('#t1-dependents .seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
        renderTab1();
      });
    });
    function updT1Children(d) {
      state.t1.children = clamp(state.t1.children + d, 0, 5);
      var el = $('t1-children-val'); if (el) el.textContent = state.t1.children + '명';
      renderTab1();
    }
    if ($('t1-child-minus')) $('t1-child-minus').addEventListener('click', function () { updT1Children(-1); });
    if ($('t1-child-plus')) $('t1-child-plus').addEventListener('click', function () { updT1Children(1); });

    bindAmount($('t1-target'), function (v) { state.target = v; renderReverse(); });

    /* ---- 탭 2 ---- */
    bindAmount($('t2-gross'), function (v) { state.t2.gross = v * 10000; renderTab2(); });
    document.querySelectorAll('#t2-dependents .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.t2.dependents = Number(b.getAttribute('data-v'));
        document.querySelectorAll('#t2-dependents .seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
        renderTab2();
      });
    });
    function updT2Children(d) {
      state.t2.children = clamp(state.t2.children + d, 0, 5);
      var el = $('t2-children-val'); if (el) el.textContent = state.t2.children + '명';
      renderTab2();
    }
    if ($('t2-child-minus')) $('t2-child-minus').addEventListener('click', function () { updT2Children(-1); });
    if ($('t2-child-plus')) $('t2-child-plus').addEventListener('click', function () { updT2Children(1); });

    var autoEl = $('t2-prepaid-auto');
    var prepaidEl = $('t2-prepaid');
    if (prepaidEl) {
      prepaidEl.addEventListener('input', function () {
        if (!state.t2.prepaidAuto) { state.t2.prepaid = parseNum(prepaidEl.value); renderTab2(); }
      });
      prepaidEl.addEventListener('blur', function () { if (!state.t2.prepaidAuto) prepaidEl.value = fmt(state.t2.prepaid); });
    }
    if (autoEl) {
      autoEl.addEventListener('change', function () {
        state.t2.prepaidAuto = autoEl.checked;
        if (!state.t2.prepaidAuto && prepaidEl) prepaidEl.disabled = false;
        renderTab2();
      });
    }
    var t2map = { 't2-credit': 'credit', 't2-debit': 'debit', 't2-trad': 'trad', 't2-transit': 'transit',
                  't2-pension': 'pension', 't2-rent': 'rent', 't2-medical': 'medical', 't2-donation': 'donation' };
    Object.keys(t2map).forEach(function (id) {
      bindAmount($(id), function (v) { state.t2[t2map[id]] = v * 10000; renderTab2(); });
    });
    if ($('t2-homeless')) $('t2-homeless').addEventListener('change', function () {
      state.t2.homeless = $('t2-homeless').checked; renderTab2();
    });

    /* 체크리스트 */
    if ($('checklist-list')) {
      $('checklist-list').addEventListener('change', function (ev) {
        var t = ev.target;
        if (!t || !t.getAttribute || !t.getAttribute('data-check')) return;
        var id = t.getAttribute('data-check');
        var done = loadChecks();
        var idx = done.indexOf(id);
        if (t.checked && idx === -1) done.push(id);
        if (!t.checked && idx !== -1) done.splice(idx, 1);
        saveChecks(done);
        renderChecklist();
      });
    }
    if ($('checklist-reset')) $('checklist-reset').addEventListener('click', function () {
      saveChecks([]); renderChecklist();
    });

    /* ---- 탭 3 ---- */
    bindAmount($('t3-gross'), function (v) { state.t3.gross = v * 10000; renderTab3(); });
    bindAmount($('t3-spend'), function (v) { state.t3.spend = v * 10000; renderTab3(); });
    if ($('t3-share')) $('t3-share').addEventListener('input', function () {
      state.t3.share = Number($('t3-share').value); renderTab3();
    });
  }

  /* =====================================================================
     시작
     ===================================================================== */
  function init() {
    if (!window.SIMPLETAX_TABLE || !window.SIMPLETAX_TABLE.rows) {
      var res = $('t1-results');
      if (res) res.innerHTML = '<div class="err-box">간이세액표 데이터를 불러오지 못했어요. data/simple-tax-table.js 파일이 같은 폴더에 있는지 확인해 주세요.</div>';
      return;
    }
    wire();
    setSalaryInput();
    /* 초기 표시값 */
    var el;
    if ((el = $('t2-children-val'))) el.textContent = state.t2.children + '명';
    if ((el = $('t1-children-val'))) el.textContent = state.t1.children + '명';
    renderChecklist();

    var initial = 1;
    var m = (location.hash || '').match(/^#tab-([123])$/);
    if (m) initial = Number(m[1]);
    setTab(initial, false, false);
  }

  /* 엔진을 테스트에서 부를 수 있게 노출 */
  window.SalaryTax = {
    RATES: RATES, BRACKETS: BRACKETS,
    earnedIncomeDeduction: earnedIncomeDeduction,
    bracketFor: bracketFor, basicTax: basicTax,
    childTaxCredit: childTaxCredit, tableBaseTax: tableBaseTax, withholdingTax: withholdingTax,
    computeMonthly: computeMonthly, cardDeduction: cardDeduction, computeAnnual: computeAnnual,
    estimatePrepaid: estimatePrepaid, reverseAnnualFromNet: reverseAnnualFromNet,
    estimateMarginalRate: estimateMarginalRate,
    state: state, setTab: setTab, renderTab1: renderTab1, renderTab2: renderTab2, renderTab3: renderTab3
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
