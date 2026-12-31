/* 数据问答的「算好的结果」：供应商评分、SPC 控制图、留样清单状态（用户 2026-12-26：问答要能答这些）。
   规则都在网页里，模型只看原始记录算不出跟网页一样的数，所以在这里照同一套算法算好，用 SQL 直接查：
     · 视图 supplier_score               供应商评分（近 3 个月，跟来料数据分析那张表一样）
     · 视图 spc_summary                  六个板块全部控制图，默认区间（当月，跟打开网页时一样）
     · 函数 spc_list(板块, 起, 止, 筛选)   同上，区间自己定，返回 JSON 数组
     · 函数 spc(板块, 项目, 分组, 起, 止, 筛选)  一张图的全部点、控制限、异常点，返回 JSON
     · 视图 retain_status / retain_tests 留样清单每件的状态 / 每件做过的每个测试
   全部是查询那一刻现算：不存结果，不会过期，也不用改副本的表结构。
   照抄前端（改了那边要一起改，qa-stats-test.mjs 会拿两边对拍）：ncSupScores / ncDefKey / spcWindow / spcIMR /
   spcLaney / spcPExact / spcRules / spcCpk / spcDec / iqcSpcSum / fqSpcRender / iqSpcRender / ipSpcRender /
   ftSpcRender / labSpcRender / rtRender / rtNorm。 */

const DAY = 864e5, HOUR = 3600e3, WIB = 7 * HOUR;   /* 日期都按雅加达时间；一天 = Date.UTC 的零点，跟电脑时区无关 */
const lnum = (v) => { if (v === "" || v == null) return null; const n = parseFloat(String(v).replace(",", ".")); return isFinite(n) ? n : null; };
const r2 = (n) => Math.round(n * 100) / 100;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dayT = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const tDay = (t) => new Date(t).toISOString().slice(0, 10);
const todayOf = (now) => tDay(Math.floor((now + WIB) / DAY) * DAY);
const J = (s) => { try { return JSON.parse(s || "{}") || {}; } catch (_) { return {}; } };

/* ── 供应商评分 ───────────────────────────────────────────────────── */
const NC_DEF_NONE = /^(来料检验|成品检验|装柜检验|阻燃测试|实验室测试) NG$/;
function ncDefKey(t) {
  const k = (t.def || "").split("；")[0].replace(/ ×\d+$/, "").trim();
  if (NC_DEF_NONE.test(k)) return "";
  if (t.src === "iqc") return /^(外观|气味)$/.test(k) ? k + ((/（.*）$/.exec(t.def) || [""])[0]) : /^(外观|气味)/.test(k) ? k : k.replace(/(.)（.*$/, "$1");
  return t.src === "cfr1633" ? k.replace(/^(PHRR|THR) .* (kW|MJ)（≤ (\d+)）$/, "$1 > $3 $2") : t.src === "oqc" ? k.replace(/(.)（.*$/, "$1") : k;
}
/* lots：[{po, locked, reject, judged, day, updatedAt}]；all：处理单 payload.ncr */
export function supScores(all, now, lots) {
  const td = todayOf(now), [y, m, d] = td.split("-").map(Number);
  let ft = Date.UTC(y, m - 4, d); if (new Date(ft).getUTCDate() !== d) ft = Date.UTC(y, m - 3, 0);   /* 5 月 31 日往前三个月 = 2 月底 */
  const fromDay = tDay(ft), fromT = ft - WIB;
  const S = new Map(), get = (w) => { if (!S.has(w)) S.set(w, { w, lots: 0, pass: 0, ret: 0, d8: 0, d8ok: 0, rep: new Map(), amt: 0 }); return S.get(w); };
  for (const m of lots || []) {
    const w = (m.po || "").trim(); if (!w || !m.locked || !m.judged) continue;
    if (m.day ? m.day < fromDay : (m.updatedAt || 0) < fromT) continue;
    const s = get(w); s.lots++; if (!m.reject) s.pass++;
  }
  for (const t of all) {
    if (t.src !== "iqc" || !t.where || t.status === "void" || (t.at || 0) < fromT) continue;
    const s = get(t.where.trim());
    if (t.disp && t.disp.ret) s.ret++;
    const a2 = t.lanes && t.lanes.a2;
    if (a2 && a2.lim) { const lim = a2.lim * HOUR; let st = 0;
      for (const l of t.log || []) { if (l.k === "a1" || l.k === "a4n") st = l.t; else if (l.k === "a2" && st) { s.d8++; if (l.t - st <= lim) s.d8ok++; st = 0; } }
      if (st && now - st > lim) s.d8++; }
    const k = ncDefKey(t);
    if (k) s.rep.set(k, (s.rep.get(k) || 0) + 1);
    s.amt += ((t.lanes && t.lanes.b3 && t.lanes.b3.d || {}).a) || t.claim || 0;
  }
  return [...S.values()].map((s) => {
    const repN = [...s.rep.values()].reduce((a, n) => a + Math.max(0, n - 1), 0);
    const q = s.lots ? 50 * s.pass / s.lots : 0, r = Math.max(0, 20 - 5 * s.ret), e = s.d8 ? 15 * s.d8ok / s.d8 : 15, p = Math.max(0, 15 - 5 * repN);
    const tot = Math.round(q + r + e + p), ok = s.lots >= 5;
    return { ...s, repN, q, r, e, p, tot, gr: !ok ? "" : tot >= 90 ? "A" : tot >= 70 ? "B" : tot >= 60 ? "C" : "D", fromDay, toDay: td };
  }).sort((a, b) => (!a.gr) - (!b.gr) || a.tot - b.tot || b.lots - a.lots);
}

/* ── SPC：控制限和判异 ────────────────────────────────────────────── */
const SPC_MIN = 20, SPC_FILL = 25, SPC_FLOOR = 8;
const RULE = { 1: "超出控制限", 2: "连续 9 点在中心线同一侧", 3: "连续 6 点持续上升或下降", mr: "移动极差超出上限（与前一点相差过大）" };
function spcWindow(all, fromT) {
  const inR = fromT == null ? all : all.filter((p) => p.t >= fromT);
  if (inR.length >= SPC_MIN || all.length === inR.length) return { pts: inR, ext: false, nIn: inR.length };
  return { pts: all.slice(-Math.max(SPC_FILL, inR.length)), ext: true, nIn: inR.length };
}
const at = (x, i) => (Array.isArray(x) ? x[i] : x);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
function spcIMR(v, floor0) {
  const cl = mean(v), mr = [null];
  for (let i = 1; i < v.length; i++) mr.push(Math.abs(v[i] - v[i - 1]));
  const mrBar = mean(mr.slice(1)), s = mrBar / 1.128;
  let lcl = cl - 3 * s; if (floor0 && lcl < 0) lcl = 0;
  return { cl, ucl: cl + 3 * s, lcl, sigma: s, mr, mrUcl: 3.267 * mrBar };
}
function spcLaney(x, n) {
  const X = x.reduce((a, b) => a + b, 0), N = n.reduce((a, b) => a + b, 0), p = N ? X / N : 0;
  if (!(p > 0 && p < 1)) return { cl: p, ucl: x.map(() => p), lcl: x.map(() => p), sz: null };
  const sd = n.map((k) => Math.sqrt(p * (1 - p) / k)), z = x.map((k, i) => (k / n[i] - p) / sd[i]);
  let m = 0; for (let i = 1; i < z.length; i++) m += Math.abs(z[i] - z[i - 1]);
  const sz = z.length > 1 ? m / (z.length - 1) / 1.128 : 1;
  return { cl: p, ucl: sd.map((s) => p + 3 * s * sz), lcl: sd.map((s) => Math.max(0, p - 3 * s * sz)), sz };
}
function spcPExact(x, n) {
  const X = x.reduce((a, b) => a + b, 0), N = n.reduce((a, b) => a + b, 0), p = N ? X / N : 0, A = 0.00135;
  const lim = (k) => {
    if (!(p > 0 && p < 1)) return { uk: Infinity, lk: -1 };
    let pm = Math.pow(1 - p, k), cdf = 0, lk = -1, uk = k + 1;
    for (let j = 0; j <= k; j++) {
      if (1 - cdf <= A) { uk = j; break; }
      cdf += pm; if (cdf <= A) lk = j;
      pm = pm * (k - j) / (j + 1) * p / (1 - p);
    }
    return { uk, lk };
  };
  const L = n.map(lim);
  return { cl: p, ucl: L.map((l, i) => Math.min(1, (l.uk - 0.5) / n[i])), lcl: L.map((l, i) => (l.lk >= 0 ? (l.lk + 0.5) / n[i] : 0)), uk: L.map((l) => l.uk) };
}
function spcRules(v, cl, ucl, lcl, up) {
  const f = v.map(() => []), e = 1e-12;
  v.forEach((x, i) => { if (x > at(ucl, i) + e || (!up && x < at(lcl, i) - e)) f[i].push(1); });
  let run = 0, side = 0;
  v.forEach((x, i) => {
    const c = at(cl, i), s = x > c + e ? 1 : x < c - e ? -1 : 0;
    if (s && s === side) run++; else { side = s; run = s ? 1 : 0; }
    if (run >= 9 && (!up || side > 0)) f[i].push(2);
  });
  let inc = 0, dec = 0;
  for (let i = 1; i < v.length; i++) {
    if (v[i] > v[i - 1] + e) { inc++; dec = 0; } else if (v[i] < v[i - 1] - e) { dec++; inc = 0; } else { inc = 0; dec = 0; }
    if (inc >= 5 || (!up && dec >= 5)) f[i].push(3);
  }
  return f;
}
function spcCpk(mu, s, lsl, usl) {
  if (!(s > 0)) return null;
  const a = [];
  if (usl != null) a.push((usl - mu) / (3 * s));
  if (lsl != null) a.push((mu - lsl) / (3 * s));
  return a.length ? Math.min(...a) : null;
}
const spcDec = (s) => (!(s > 0) ? 2 : Math.max(0, Math.min(3, Math.ceil(-Math.log10(s)) + 1)));

/* ── SPC：各板块挑点 ──────────────────────────────────────────────────
   一张图 = { module, item, group, name, unit, kind: p / laney / imr, all: 按时间排好的点, … }
   点：t 日期、v 值、x / n 不良数 / 检查数、id 记录编号、label 这个点是什么、oos 超标准 */
const MODS = { lab: "实验室", ipqc: "制程检验", fqc: "成品检验", iqc: "来料检验", cfr1633: "阻燃检验", comprec: "压缩恢复测试" };
const LAB_ITEMS = [["den", "密度", "kg/m³"], ["hard", "硬度", "ASKER-F"], ["reb", "回弹率", "%"], ["ifd", "40% 抗压硬度", "N"], ["cs", "永久压缩变形率", "% (90%)"]];
const IQC_SPC = [{ k: "g", zh: "克重" }, { k: "t", zh: "厚度" }, { k: "lb", zh: "幅宽" }, { k: "mo", zh: "湿度", usl: true },
  { k: "w", zh: "重量偏差", dev: true }, { k: "ln", zh: "长度偏差", dev: true }, { k: "nw", zh: "净重偏差", dev: true }];
const FT_LIM = { phrr: [200, "kW"], thr: [15, "MJ"] };
const SHIFT = { "白班": "早班", "夜班": "晚班" }, nShift = (v) => SHIFT[v] || v || "";
const iqcNum = (v) => { const t = String(v == null ? "" : v).replace(/,/g, ".").trim(); if (/^[<>≤≥]/.test(t)) return null; const m = t.match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const iqcUnit = (v) => { const m = String(v || "").trim().match(/[\d.]\s*([A-Za-z%]+)$/); return m ? m[1] : ""; };
function iqcSpcSum(p) {
  const items = (p.iqc || {}).items || {}, out = {};
  for (const it of IQC_SPC) {
    const d = items[it.k]; if (!d || !d.on) continue;
    const rows = Array.isArray(d.rows) && d.rows.length ? d.rows : [d], xs = []; let sd = null, u = "";
    for (const row of rows) {
      const a = iqcNum((row || {}).actual), b = iqcNum((row || {}).std);
      if (it.dev) { if (a != null && b > 0) xs.push((a - b) / b * 100); continue; }
      if (a == null) continue;
      xs.push(a);
      if (b != null) { sd = b; u = iqcUnit(row.std) || iqcUnit(row.actual) || u; } else if (!u) u = iqcUnit(row.actual);
    }
    if (xs.length) out[it.k] = [+mean(xs).toPrecision(6), xs.length, sd, u];
  }
  return out;
}
const kasur = (s) => { const m = /kasur\s*(\d+)/i.exec(String(s || "")); return m ? +m[1] : 0; };
const monday = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
/* 每周不合格 / 拒收比例。区间按「这一周的周日」比，跨起点的那一周算在区间里 */
function weekly(rows, base) {
  const wk = new Map();
  for (const r of rows) { const mo = monday(r.t); let e = wk.get(mo); if (!e) wk.set(mo, e = { mo, n: 0, x: 0 }); e.n++; if (r.reject) e.x++; }
  return { ...base, kind: "p", up: true, floor0: true, unit: "%",
    all: [...wk.values()].sort((a, b) => a.mo - b.mo).map((e) => ({ t: e.mo + 6 * DAY, d0: e.mo, x: e.x, n: e.n, v: e.x / e.n, label: tDay(e.mo) + " ~ " + tDay(e.mo + 6 * DAY) })) };
}
function group(rows, key) { const m = new Map(); for (const r of rows) { const k = key(r); if (k) { const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); } } return m; }

/* 供应商筛选：填的正好是一家的全名只算这一家，否则按包含找（空格隔开的几段都要对上） */
function supMatch(names, q) {
  const n = (v) => String(v || "").trim().toLowerCase(), k = n(q); if (!k) return () => true;
  if (names.some((x) => n(x) === k)) return (v) => n(v) === k;
  const ws = k.split(/\s+/); return (v) => ws.every((w) => n(v).includes(w));
}
const has = (v, q) => !q || String(v || "").toLowerCase().includes(String(q).trim().toLowerCase());
/* 下拉选的筛选（类别、床垫类型）：网页上只能选全名；模型常写简称（库里是「钢丝类(Kawat)」，问的是「钢丝类」），
   有全名对上的按全名，没有就按包含。什么都对不上要报错并列出能用的值 —— 静默回空，模型会答成「没有异常」 */
function pick(rows, of, q, what) {
  if (!q) return rows;
  const t = String(q).trim(), v = (r) => String(of(r) || "").trim(), ex = rows.filter((r) => v(r) === t), out = ex.length ? ex : rows.filter((r) => has(v(r), t));
  if (!out.length && rows.length) throw new Error("没有" + what + "是「" + t + "」的记录，可用的有：" + [...new Set(rows.map(v))].filter(Boolean).slice(0, 40).join("、"));
  return out;
}
const some = (all, out, q, what) => { if (q && all.length && !out.length) throw new Error("没有" + what + "包含「" + q + "」的记录"); return out; };

/* 一个板块的全部候选图。only：只要这一张（按 item、group），省得把别的也拼一遍 */
function charts(db, mod, R, f) {
  const rows = db.prepare("SELECT id, day, verdict, item_no, po, updated_at, payload FROM reports WHERE type=? AND locked=1 AND day IS NOT NULL AND day<=? ORDER BY id").all(mod, R.toDay)
    .map((r) => { const p = J(r.payload); return { ...r, p, f: p.fields || {}, t: dayT(r.day), reject: r.verdict === "不合格" }; });
  const out = [];
  if (mod === "fqc") {
    const r0 = pick(rows.filter((r) => String(r.item_no || "").trim() || String(r.po || "").trim()), (r) => r.f.mattress, f.mattress, "床垫类型");
    const rs = some(r0, r0.filter((r) => has(r.f.desc, f.model)), f.model, "型号");
    out.push(weekly(rs, { module: mod, item: "reject", item_name: "每周拒收比例", group: "" }));
    for (const [k, a] of group(rs.filter((r) => lnum(r.f.nw) > 0), (r) => String(r.f.desc || "").trim()))
      out.push({ module: mod, item: "nw", item_name: "单件净重", group: k, unit: "kg", kind: "imr", floor0: true,
        all: a.map((r) => ({ t: r.t, u: r.updated_at || 0, v: lnum(r.f.nw), id: r.id, label: r.po || "" })).sort((x, y) => x.t - y.t || x.u - y.u) });
  } else if (mod === "iqc") {
    const ok = supMatch(db.prepare("SELECT DISTINCT po FROM reports WHERE type='iqc'").all().map((r) => r.po), f.supplier);
    const r0 = pick(pick(rows, (r) => r.f.place || "来料抽检", f.place, "发生工序"), (r) => r.f.cat, f.cat, "类别"), rs = some(r0, r0.filter((r) => ok(r.po)), f.supplier, "供应商");
    out.push(weekly(rs.filter((r) => r.verdict !== "待判定"), { module: mod, item: "reject", item_name: "每周不合格比例", group: "" }));
    const by = new Map(), nameOf = new Map();
    for (const r of rs) {
      const code = String(r.item_no || "").trim(); if (!code) continue;
      const nm = String(r.f.name || "").trim(); if (nm) nameOf.set(code, nm);
      const sp = iqcSpcSum(r.p);
      for (const k in sp) { const key = k + "|" + code; let a = by.get(key); if (!a) by.set(key, a = []); a.push([r, sp[k]]); }
    }
    for (const it of IQC_SPC) for (const [key, a] of by) if (key.startsWith(it.k + "|")) {
      const code = key.slice(it.k.length + 1);
      out.push({ module: mod, item: it.k, item_name: it.zh, group: code, group_name: nameOf.get(code) || "", kind: "imr", floor0: !it.dev, dev: !!it.dev, lastStd: !it.dev, uslFromStd: !!it.usl,
        all: a.map(([r, s]) => ({ t: r.t, u: r.updated_at || 0, v: s[0], sd: s[2], un: s[3] || "", id: r.id, label: r.po || "", oos: !!it.usl && s[2] != null && s[0] > s[2] })).sort((x, y) => x.t - y.t || x.u - y.u) });
    }
  } else if (mod === "ipqc") {
    const rs = pick(rows.filter((r) => (lnum(r.f.qty) || 0) > 0), (r) => nShift(String(r.f.shift || "").trim()), nShift(f.shift), "班次");
    for (const [k, a] of group(rs, (r) => (r.f.ws && r.f.proc ? String(r.f.ws).trim() + "|" + String(r.f.proc).trim() : "")))
      out.push({ module: mod, item: "reject", item_name: "不良率", group: k, unit: "%", kind: "laney", up: true, floor0: true,
        all: a.map((r) => { const n = lnum(r.f.qty) || 0, x = ((r.p.ipqc || {}).defects || []).reduce((s, d) => s + (lnum(d.n) || 0), 0), sh = nShift(String(r.f.shift || "").trim());
          return { t: r.t, sh: sh === "早班" ? 0 : sh === "晚班" ? 1 : 2, v: x / n, x, n, id: r.id, label: sh }; }).sort((x, y) => x.t - y.t || x.sh - y.sh) });
  } else if (mod === "cfr1633") {
    const rs = some(rows, rows.filter((r) => has(r.f.sku, f.sku)), f.sku, "品号");
    for (const it of ["phrr", "thr"]) for (const type of ["海绵床垫", "弹簧床垫"]) {
      const [usl, un] = FT_LIM[it];
      out.push({ module: mod, item: it, item_name: it.toUpperCase(), group: type, unit: un, kind: "imr", floor0: true, usl,
        all: rs.filter((r) => String(r.f.productType || "").trim() === type && lnum(r.f[it]) != null)
          .map((r) => { const v = lnum(r.f[it]), rk = String(r.f.remark || "").trim(); return { t: r.t, rk, v, id: r.id, label: [String(r.f.sku || "").trim(), rk].filter(Boolean).join(" · "), oos: v > usl }; })
          .sort((a, b) => a.t - b.t || kasur(a.rk) - kasur(b.rk) || a.rk.localeCompare(b.rk)) });
    }
  } else if (mod === "comprec") {
    /* 72 小时恢复率：8 点平均高度 ÷ 压缩前高度。每条跟自己的允许值比（没填按内控 95），按显示的一位小数比，跟网页 crLow 一样 */
    const st = pick(rows, (r) => (r.p.roll || {}).store, f.store, "存放条件"), rs = some(st, st.filter((r) => has(r.f.sku, f.sku)), f.sku, "品号");
    for (const type of ["海绵床垫", "弹簧床垫"])
      out.push({ module: mod, item: "rec72", item_name: "72 小时恢复率", group: type, unit: "%", kind: "imr", floor0: false, lastLsl: true, hasStd: true,
        all: rs.filter((r) => String(r.f.mtype || "").trim() === type).map((r) => {
          const q = r.p.roll || {}, H0 = lnum(q.H_0), hs = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => lnum(q["H_72h_" + i])).filter((x) => x != null);
          if (!H0 || !hs.length) return null;
          const v = mean(hs) / H0 * 100, L = lnum(q.lim_rec), l = L == null ? 95 : L, no = String(r.f.sampleNo || "").trim();
          return { t: r.t, v, l, no, id: r.id, label: [String(r.f.sku || "").trim(), no, String(q.store || "").trim()].filter(Boolean).join(" · "), oos: Math.round(v * 10) / 10 < l };
        }).filter(Boolean).sort((a, b) => a.t - b.t || a.no.localeCompare(b.no)) });
  } else if (mod === "lab") {
    const std = new Map(db.prepare("SELECT * FROM lab_std").all().map((s) => [s.model, s]));
    const rs = rows.filter((r) => r.p.lab && r.t >= R.labLo);   /* 网页数据分析最多往前读 12 个月 */
    for (const [m, a] of group(rs, (r) => r.p.lab.model || "")) {
      const s = std.get(m);
      const B = s && { den: [r2(s.den * 0.95), r2(s.den * 1.05)], hard: [s.hard - 5, s.hard + 5], reb: s.reb == null ? null : [s.reb, null], ifd: [r2(s.ifd * 0.9), r2(s.ifd * 1.1)], cs: [null, s.cs] };
      for (const [k, zh, un] of LAB_ITEMS) {
        const b = B ? B[k] : null, lo = b ? b[0] : null, hi = b ? b[1] : null;
        out.push({ module: mod, item: k, item_name: zh, group: m, unit: un, kind: "imr", lsl: lo, usl: hi, hasStd: !!b,
          all: a.map((r) => { const xs = [0, 1, 2].map((i) => lnum((((r.p.lab.v || {})[k]) || [])[i])), ok = xs.filter((q) => q != null), l = r.p.lab;
            return !ok.length ? null : { t: r.t, no: (l.ymd || "") + (l.seq || "") + (l.line || ""), v: mean(ok), id: r.id, oos: xs.some((q) => q != null && ((hi != null && q > hi) || (lo != null && q < lo))),
              label: "批号 " + ((l.ymd || "") + (l.seq || "") + (l.line || "")) + "（上中下 " + xs.map((q) => (q == null ? "—" : q)).join(" / ") + "）" }; })
            .filter(Boolean).sort((x, y) => x.t - y.t || String(x.no).localeCompare(String(y.no))) });
      }
    }
  }
  return out;
}
/* 算一张图。full：带上全部点 */
function evalChart(c, R, full) {
  const w = spcWindow(c.all, R.fromT), P = w.pts;
  const head = { module: c.module, module_name: MODS[c.module], item: c.item, item_name: c.item_name, group: c.group, ...(c.group_name ? { group_name: c.group_name } : {}) };
  if (P.length < SPC_FLOOR) return { ...head, points: P.length, error: "点数不足 " + SPC_FLOOR + " 个，无法计算控制限" };
  const v = P.map((p) => p.v); let s, dec, k = 1, unit = c.unit, lsl = c.lsl ?? null, usl = c.usl ?? null, stdRef = null, extra = {};
  if (c.kind === "p" || c.kind === "laney") {
    s = c.kind === "p" ? spcPExact(P.map((p) => p.x), P.map((p) => p.n)) : spcLaney(P.map((p) => p.x), P.map((p) => p.n));
    k = 100; dec = c.kind === "p" ? 1 : 2;
    extra = { total_ng: P.reduce((a, p) => a + p.x, 0), total_checked: P.reduce((a, p) => a + p.n, 0) };
  } else {
    s = spcIMR(v, c.floor0); dec = spcDec(s.sigma);
    if (c.lastLsl) lsl = P[P.length - 1].l;
    if (c.dev) unit = "%";
    else if (c.lastStd) { const q = [...P].reverse().find((p) => p.sd != null); unit = (q && q.un) || P[P.length - 1].un || ""; stdRef = q ? q.sd : null; if (c.uslFromStd) usl = stdRef; }
  }
  const N = (x) => (x == null || !isFinite(x) ? null : +(x * k).toFixed(dec));
  const flags = spcRules(v, s.cl, s.ucl, s.lcl, !!c.up);
  const mrBad = P.map((_, i) => !!s.mr && s.mr[i] != null && s.mr[i] > s.mrUcl + 1e-12);
  /* 跟网页「异常点」同一个数：值图上判异的点数 + 移动极差图上超限的点数 */
  const abnormal = flags.filter((x) => x.length).length + mrBad.filter(Boolean).length;
  /* 补过点的图，上面这些数把区间之前的点也算进去了；问「本月几个」要看这两个（每周的点按周日算在不在区间里，跟 spcWindow 一样） */
  const inR = (p) => R.fromT == null || p.t >= R.fromT, abnormalIn = P.reduce((n, p, i) => n + (inR(p) ? (flags[i].length ? 1 : 0) + (mrBad[i] ? 1 : 0) : 0), 0);
  const day = (p) => tDay(p.d0 != null ? p.d0 : p.t);
  const bad = P.map((p, i) => ({ p, why: flags[i].map((r) => RULE[r]).concat(mrBad[i] ? [RULE.mr] : []) })).filter((x) => x.why.length);
  const cpk = c.kind === "imr" ? spcCpk(s.cl, s.sigma, lsl, usl) : null;
  let lcl = s.lcl, ucl = s.ucl;
  if (c.kind === "laney") { const nb = mean(P.map((p) => p.n)), sd = Math.sqrt(s.cl * (1 - s.cl) / nb) * (s.sz || 0); lcl = Math.max(0, s.cl - 3 * sd); ucl = s.cl + 3 * sd; extra.sigma_z = s.sz == null ? null : +s.sz.toFixed(2); }
  if (c.kind === "p") { lcl = null; ucl = null; extra.latest_week_limit = isFinite(s.uk[P.length - 1]) ? s.uk[P.length - 1] : null; }
  const judged = c.kind === "imr" && (c.uslFromStd || c.hasStd || c.module === "cfr1633");
  const o = { ...head, unit, points: P.length, points_in_range: w.nIn, extended: w.ext ? 1 : 0, first_day: day(P[0]), last_day: day(P[P.length - 1]),
    center: N(s.cl), lcl: N(lcl), ucl: N(ucl), ...(c.kind === "imr" ? { sigma: N(s.sigma) } : {}), ...extra,
    std_lo: lsl, std_hi: usl, ...(stdRef != null && !c.uslFromStd ? { std_ref: stdRef } : {}), out_of_std: judged ? P.filter((p) => p.oos).length : null, out_of_std_in_range: judged ? P.filter((p) => p.oos && inR(p)).length : null, cpk: cpk == null ? null : +cpk.toFixed(2),
    abnormal, abnormal_in_range: abnormalIn, last_abnormal_day: bad.length ? day(bad[bad.length - 1].p) : null, last_value: N(v[v.length - 1]) };
  if (!full) return o;
  o.abnormal_points = bad.slice(-60).map(({ p, why }) => ({ day: day(p), value: N(p.v), why: why.join("；"), what: p.label, ...(p.n != null ? { ng: p.x, checked: p.n } : {}), ...(p.id ? { id: p.id } : {}) }));
  if (judged) o.out_of_std_points = P.filter((p) => p.oos).slice(-60).map((p) => ({ day: day(p), value: N(p.v), what: p.label, id: p.id }));
  /* 全部点：[日期, 值, 检查数]。太多只给最近 400 个，前面统计数仍按全部点算 */
  o.values = P.slice(-400).map((p) => (p.n != null ? [day(p), N(p.v), p.n] : [day(p), N(p.v)]));
  return o;
}
function rangeOf(mod, from, to, now) {
  const td = todayOf(now), [y, m] = td.split("-").map(Number);
  for (const x of [from, to]) if (x && !isDay(x)) throw new Error("日期要写成 'YYYY-MM-DD'");
  const f0 = isDay(from) ? from : to && to < td.slice(0, 8) + "01" ? to.slice(0, 8) + "01" : td.slice(0, 8) + "01";
  /* 默认当月：来料、制程到今天，其余到月底（跟网页一样） */
  const t0 = isDay(to) ? to : mod === "iqc" || mod === "ipqc" ? td : tDay(Date.UTC(y, m, 0));
  const fromT = dayT(f0), [ty, tm] = t0.split("-").map(Number);
  return { fromT, toDay: t0, /* 实验室补点最多往前读 12 个月（从区间结束那个月数，= 网页把基准日期放在那个月） */ labLo: Math.min(fromT, Date.UTC(ty, tm - 12, 1)) };
}
const FILTERS = { fqc: ["model", "mattress"], iqc: ["supplier", "cat", "place"], ipqc: ["shift"], cfr1633: ["sku"], comprec: ["sku", "store"], lab: [] };
function filtersOf(mod, s) {
  if (!s) return {};
  let f; try { f = JSON.parse(s); } catch (_) { throw new Error("筛选要写成 JSON，如 '{\"supplier\":\"JY\"}'"); }
  for (const k of Object.keys(f || {})) if (!FILTERS[mod].includes(k)) throw new Error(MODS[mod] + "不支持按 " + k + " 筛选，可用：" + (FILTERS[mod].join("、") || "无"));
  return f || {};
}
const chk = (mod) => { if (!MODS[mod]) throw new Error("板块只有：" + Object.entries(MODS).map(([k, v]) => k + " " + v).join("、")); return mod; };
export function spcList(db, mod, from, to, filters, now = Date.now()) {
  const R = rangeOf(chk(mod), from, to, now);
  return charts(db, mod, R, filtersOf(mod, filters)).map((c) => evalChart(c, R, false)).filter((o) => !o.error);
}
export function spcOne(db, mod, item, grp, from, to, filters, now = Date.now()) {
  const R = rangeOf(chk(mod), from, to, now), all = charts(db, mod, R, filtersOf(mod, filters)), g = String(grp || "").trim();
  const c = all.find((x) => x.item === item && x.group === g) || all.find((x) => x.item === item && x.group.toLowerCase() === g.toLowerCase());
  if (c) return evalChart(c, R, true);
  const items = [...new Set(all.map((x) => x.item + " " + x.item_name))];
  return { error: "没有这张图", items, groups: [...new Set(all.filter((x) => x.item === item).map((x) => x.group))].slice(0, 60) };
}

/* ── 留样清单：类型 / 尺寸的写法统一（前端 rtNorm，读出来时归一，不改清单本身）── */
const size3 = (s) => { const a = String(s || "").replace(/cm/ig, "").split(/[*xX×＊]/).map((t) => t.trim()).filter(Boolean).map((t) => parseFloat(t.replace(",", "."))); return a.length === 3 && a.every((n) => isFinite(n) && n > 0) ? a : null; };
function rtType(t, pmKind) {
  const k = (s) => (/弹簧/.test(s) ? "弹簧床垫" : /海绵/.test(s) ? "海绵床垫" : "");
  t = String(t || ""); return k(t) || k(String(pmKind || "")) || t || String(pmKind || "");
}
function rtSize(s) {
  const z = size3(s); if (!z) return String(s || "");
  const n = (x) => String(r2(x));
  return n(Math.min(z[0], z[1])) + "*" + n(Math.max(z[0], z[1])) + "*" + n(z[2]) + "cm";
}

/* 清单里的一件 → retain 表的一行（qa.mjs rebuildMasters 用；pmOf：型号 → {size, kind}）。
   尺寸导入时没补上的，跟网页一样再按产品资料查一次。remark 列放管理员手动划掉时填的备注，空 = 没划掉
   （导入表里的「备注」网页早就不读了） */
export function retainRow(it, pmOf) {
  const sku = String(it.sku || ""), pm = pmOf(sku) || pmOf(sku + "-GJ") || {};
  return [String(it.id), String(it.ym || ""), sku, rtType(it.type, pm.kind), rtSize(it.size) || String(pm.size || ""), String(it.reason || ""), it.off ? String(it.off.note || "已划掉") : "",
    Number(it.n) || 1, Number(it.of) || 1, String(it.plan || ""), String(it.due || "")];
}

/* ── 装到数据库连接上 ─────────────────────────────────────────────── */
/* 视图：MATERIALIZED 不能省 —— 模型把它 JOIN 到别的表时，不物化就会每一行外层记录整套重算一次（实测几十毫秒变十几分钟，
   DeepSeek 那条还会卡住整个服务）。建在副本里（qa.mjs openDb 时重建一次，改了这里不用升 SCHEMA）。
   留样的口径跟清单页一样：任何测试（没提交的也算）选了它 = 已测试；阻燃一面一条记录，满两条才算做完。 */
const COLS = {
  supplier_score: ["supplier", "total", "grade", "lots", "lots_ok", "quality_50", "returns", "return_20", "d8_due", "d8_ontime", "d8_15", "repeats", "repeat_15", "claim_usd", "from_day", "to_day"],
  spc_summary: ["module", "module_name", "item", "item_name", "group", "group_name", "unit", "points", "points_in_range", "extended", "first_day", "last_day", "center", "lcl", "ucl",
    "std_lo", "std_hi", "std_ref", "out_of_std", "out_of_std_in_range", "cpk", "abnormal", "abnormal_in_range", "last_abnormal_day", "last_value", "total_ng", "total_checked", "latest_week_limit"],
};
const jcols = (a) => a.map((k) => `c.value->>'$.${k}' AS ${k === "group" ? "grp" : k}`).join(", ");
export const VIEWS = `
  DROP VIEW IF EXISTS supplier_score; DROP VIEW IF EXISTS spc_summary; DROP VIEW IF EXISTS retain_status; DROP VIEW IF EXISTS retain_tests;
  CREATE VIEW supplier_score AS WITH x AS MATERIALIZED (SELECT ${jcols(COLS.supplier_score)} FROM json_each(supplier_scores()) c) SELECT * FROM x;
  CREATE VIEW spc_summary AS WITH x AS MATERIALIZED (SELECT ${jcols(COLS.spc_summary)} FROM json_each('["lab","ipqc","fqc","iqc","cfr1633","comprec"]') m, json_each(spc_list(m.value)) c) SELECT * FROM x;
  CREATE VIEW retain_tests AS
    SELECT t.id AS id, t.sku AS sku, t.ym AS ym, r.type AS type,
      CASE r.type WHEN 'cfr1633' THEN '阻燃检验' WHEN 'rollus' THEN '美标滚压测试' WHEN 'rolleu' THEN '欧标滚压测试' ELSE '压缩恢复测试' END AS test,
      r.day AS day, r.verdict AS verdict, r.locked AS locked, r.inspector AS inspector, r.id AS report_id
    FROM reports r JOIN retain t ON t.id = trim(json_extract(r.payload,'$.fields.retainId'))
    WHERE r.type IN ('cfr1633','rollus','rolleu','comprec');
  CREATE VIEW retain_status AS
    WITH u AS (SELECT id, COUNT(*) n, SUM(type='cfr1633') fire, SUM(type='comprec') comprec, SUM(type='rollus') rollus, SUM(type='rolleu') rolleu,
        MIN(day) d0, MAX(day) d1, group_concat(test || ' ' || COALESCE(day,'未填日期'), '、') tests
        FROM (SELECT * FROM retain_tests ORDER BY id, type<>'cfr1633', day) GROUP BY id),
      n AS (SELECT strftime('%Y-%m','now','+7 hours') ym)
    SELECT t.id, t.ym, t.sku, t.kind, t.size, t.reason, t.piece, t.of_n, t.plan, t.due,
      CASE WHEN COALESCE(u.n,0) > 0 THEN '已测试' WHEN t.remark <> '' THEN '已划掉' WHEN t.due = '' THEN '未排测试时间' WHEN t.due < n.ym THEN '已逾期' WHEN t.due = n.ym THEN '本月到期' ELSE '未到期' END AS status,
      COALESCE(u.tests,'') AS tests, COALESCE(u.n,0) AS tests_n, COALESCE(u.fire,0) AS fire_n, COALESCE(u.comprec,0) AS comprec_n, COALESCE(u.rollus,0) AS rollus_n, COALESCE(u.rolleu,0) AS rolleu_n,
      CASE WHEN COALESCE(u.fire,0) = 0 THEN '未做' WHEN u.fire = 1 THEN '已做一面' WHEN u.fire = 2 THEN '两面已做' ELSE '重复选用' END AS fire,
      u.d0 AS first_test_day, u.d1 AS last_test_day, t.remark AS off_note
    FROM retain t LEFT JOIN u ON u.id = t.id, n;`;
/* 函数：每个连接都要登记（qa-mcp.mjs 的 makeSql 打开副本时调）。出错的话把原因带给模型，它能照着改 */
export function register(db) {
  const def = (name, fn) => db.function(name, { varargs: true, deterministic: false }, (...a) => { try { return JSON.stringify(fn(...a)); } catch (e) { throw new Error(name + "：" + (e.message || e)); } });
  def("supplier_scores", () => {
    const lots = db.prepare("SELECT po, locked, verdict, day, updated_at FROM reports WHERE type='iqc' ORDER BY id").all()
      .map((r) => ({ po: r.po, locked: r.locked, judged: r.verdict === "合格" || r.verdict === "不合格", reject: r.verdict === "不合格", day: r.day, updatedAt: r.updated_at }));
    const ncr = db.prepare("SELECT payload FROM reports WHERE type='ncr' ORDER BY id").all().map((r) => J(r.payload).ncr).filter(Boolean), n1 = (v) => Math.round(v * 10) / 10;
    return supScores(ncr, Date.now(), lots).map((s) => ({ supplier: s.w, total: s.tot, grade: s.gr || "不评级", lots: s.lots, lots_ok: s.pass, quality_50: n1(s.q), returns: s.ret, return_20: n1(s.r),
      d8_due: s.d8, d8_ontime: s.d8ok, d8_15: n1(s.e), repeats: s.repN, repeat_15: n1(s.p), claim_usd: s.amt, from_day: s.fromDay, to_day: s.toDay }));
  });
  def("spc_list", (mod, from, to, f) => spcList(db, mod, from, to, f));
  def("spc", (mod, item, grp, from, to, f) => spcOne(db, mod, item, grp, from, to, f));
}
