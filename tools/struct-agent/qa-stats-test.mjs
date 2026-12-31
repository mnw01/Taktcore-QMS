/* 问答的供应商评分 / SPC / 留样状态，跟网页对拍：把网页源码里的算法原样切出来跑，跟 qa-stats.mjs 用同一批数据
 * 各算一遍，逐张图、逐家供应商、逐件留样比。网页那边改了算法、这边没跟着改，这里就会红。
 *   node tools/struct-agent/qa-stats-test.mjs                 用随机造的数据
 *   node tools/struct-agent/qa-stats-test.mjs <mirror.db>     用真实副本（只读；先拷一份再测）
 *   后面再加 --part=lab,ipqc,fqc,iqc,cfr1633,other 里的几个只测那几块（真实数据较慢，可以分开同时跑；other = 供应商评分、留样、报错）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { VIEWS, retainRow, supScores } from "./qa-stats.mjs";
import { makeSql } from "./qa-mcp.mjs";
import { derive } from "./qa.mjs";
import { readFrontend } from "../../frontend-source.js";

process.env.TZ = process.env.QA_TEST_TZ || "Asia/Jakarta";
const src = readFrontend();
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) pass++; else { fail++; if (fail <= 40) console.log("  FAIL", name, extra); } };

/* ── 数据 ─────────────────────────────────────────────────────────── */
let seed = 20261226; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = (a) => a[Math.floor(rnd() * a.length)], int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), gauss = (m, s) => m + s * (rnd() + rnd() + rnd() + rnd() - 2) * 1.7;
const D0 = new Date(), dmyAgo = (n) => { const d = new Date(D0.getFullYear(), D0.getMonth(), D0.getDate() - n), p = (x) => String(x).padStart(2, "0"); return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear(); };
const ymAdd = (k) => { const d = new Date(D0.getFullYear(), D0.getMonth() + k, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
const num = (x, d) => (rnd() < 0.3 ? x.toFixed(d).replace(".", ",") : x.toFixed(d));
function fixture() {
  const R = [], add = (type, p, o = {}) => R.push({ id: o.id || type + "-" + String(R.length).padStart(5, "0"), type, updatedAt: Date.now() - int(0, 1e9), locked: o.locked ?? (rnd() < 0.95 ? 1 : 0), ...p });
  const SUP = ["JY", "XD", "CY", "JJY 纺织", "JJY", "空 格 厂"];
  add("labstd", { std: [{ m: "GS20", d: 20, h: 20, rb: 35, p: 120, cs: 8 }, { m: "GS30", d: 30.5, h: 25, rb: null, p: 150, cs: 6 }] }, { id: "__labstd", locked: 0 });
  add("ipqcmat", { mat: [["A-1", "152*203*30cm", "弹簧床垫"], ["B-2-GJ", "96*190*25cm", "海绵床垫"]] }, { id: "__ipqcmat", locked: 0 });
  for (let i = 0; i < 420; i++) { const m = pick(["GS20", "GS20", "GS30", "没标准"]), v = {}; for (const [k, a, s] of [["den", 20, 0.6], ["hard", 20, 3], ["reb", 38, 2], ["ifd", 125, 9], ["cs", 6, 1]]) v[k] = [0, 1, 2].map(() => (rnd() < 0.06 ? "" : num(gauss(a, s), 1)));
    add("lab", { fields: { testDate: dmyAgo(int(0, 420)), itemNo: m, po: "" }, lab: { model: m, v, ymd: String(int(260101, 261231)), seq: String(int(1, 9)), line: "A" } }); }
  for (let i = 0; i < 700; i++) { const items = {}, sup = pick(SUP), rows = (std, un, a, s) => Array.from({ length: int(1, 5) }, () => ({ std: std + un, actual: rnd() < 0.05 ? ">28" : num(gauss(a, s), 1) + un, result: rnd() < 0.04 ? "reject" : "accept" }));
    if (rnd() < 0.7) items.g = { on: true, rows: rows("260", "g", 258, 6) }; if (rnd() < 0.5) items.mo = { on: true, rows: rows("12", "%", 10, 1.2) }; if (rnd() < 0.5) items.w = { on: true, rows: rows("50", " kg", 49.6, 0.7) };
    if (rnd() < 0.2) items.t = { on: true, std: "3 mm", actual: num(gauss(3, 0.2), 2) + " mm", result: "accept" }; if (rnd() < 0.1) items.lb = { on: false, rows: rows("2,15", "m", 2.15, 0.01) };
    const code = pick(["M1", "M2", "M3", "稀有"]);
    add("iqc", { fields: { date: rnd() < 0.02 ? "" : dmyAgo(int(0, 300)), itemNo: code, po: sup, place: ["", "来料抽检", "制程检验"][i % 3], name: "名称" + code + "|规格", cat: pick(["布", "棉"]) }, iqc: { items, override: rnd() < 0.05 ? pick(["accept", "reject"]) : "" } }); }
  for (let i = 0; i < 900; i++) { const n = int(200, 1500), w = pick([["弹簧床垫车间", "围边"], ["弹簧床垫车间", "缝纫"], ["海绵床垫车间", "贴合"]]);
    add("ipqc", { fields: { date: dmyAgo(int(0, 200)), ws: w[0], proc: w[1], shift: pick(["早班", "晚班", "白班", "夜班", ""]), qty: rnd() < 0.03 ? "" : String(n), itemNo: w[0], po: w[1] }, ipqc: { defects: Array.from({ length: int(0, 5) }, () => ({ model: "A-1", desc: "跳线", n: String(int(1, 9)) })) } }); }
  for (let i = 0; i < 800; i++) add("fqc", { fields: { inspDate: dmyAgo(int(0, 260)), itemNo: rnd() < 0.02 ? "" : "PO-" + i, po: rnd() < 0.5 ? "" : "INV-" + i, desc: pick(["A-1", "B-2-GJ", "C-3"]), mattress: pick(["弹簧床垫", "海绵床垫"]), nw: rnd() < 0.3 ? "" : num(gauss(32, 0.8), 2) }, checks: { verdict: rnd() < 0.03 ? "reject" : "accept" } });
  for (let i = 0; i < 260; i++) add("cfr1633", { fields: { testDate: dmyAgo(int(0, 200)), productType: pick(["弹簧床垫", "海绵床垫"]), sku: pick(["A-1", "B-2-GJ"]), itemNo: "x", po: "", phrr: rnd() < 0.03 ? "" : num(gauss(110, 40), 1), thr: num(gauss(8, 3), 1), remark: "kasur " + int(1, 3) + " sisi " + int(1, 2), retainId: rnd() < 0.25 ? "R-" + int(1, 60) : "" } });
  for (let i = 0; i < 40; i++) add(pick(["rollus", "rolleu", "comprec"]), { fields: { testDate: dmyAgo(int(0, 90)), sku: "A-1", retainId: "R-" + int(1, 60), sampleNo: "x" }, roll: { basis: "无依据，仅记录" } });
  for (let i = 0; i < 160; i++) { const h = pick([20, 25, 30.5]), b = gauss(97, 1.2), roll = { basis: "内控", lim_rec: pick(["95", "95", "96,5", ""]), store: pick(["常温 7 天", "常温 60 天", "高温 70 ℃ / 72 h"]), H_0: rnd() < 0.03 ? "" : num(h, 1), f25_1: "300", f65_1: pick(["0,0", "820"]) };
    for (const s of ["1h", "24h", "48h", "72h"]) for (let j = 0; j < 8; j++) roll["H_" + s + "_" + j] = rnd() < 0.05 ? "" : num(h * gauss(b, 0.5) / 100, 1);
    add("comprec", { fields: { testDate: rnd() < 0.02 ? "" : dmyAgo(int(0, 200)), sku: pick(["A-1", "B-2-GJ"]), mtype: pick(["弹簧床垫", "海绵床垫", "海绵床垫", ""]), sampleNo: "S-" + int(1, 99) }, roll }); }
  /* 一位小数的边界：94.96 显示 95.0 算合格，94.94 显示 94.9 算不合格 */
  for (const [k, h] of ["94.96", "94.94", "94,95", "95", "94.96", "94.94"].entries()) { const roll = { basis: "内控", lim_rec: "95", store: "常温 60 天", H_0: "100" }; for (let j = 0; j < 8; j++) roll["H_72h_" + j] = h;
    add("comprec", { fields: { testDate: dmyAgo(k), sku: "B-2-GJ", mtype: k % 2 ? "弹簧床垫" : "海绵床垫", sampleNo: "E-" + k }, roll }, { locked: 1 }); }
  add("retain", { retain: { items: Array.from({ length: 60 }, (_, i) => { const k = int(-7, 1), plan = pick(["立即", "2个月", "6个月", ""]), a = { "立即": 0, "2个月": 2, "6个月": 6 }[plan];
    return { id: "R-" + (i + 1), ym: ymAdd(k), sku: pick(["A-1", "B-2", "C-3"]), type: pick(["弹簧-独立袋", "海绵床垫", "2513", ""]), size: pick(["203.00*152.00*35.00", "152*203*30cm", "", "奇怪"]), reason: "新SPU", n: 1, of: 1, plan, due: plan ? ymAdd(k + a) : "", ...(i % 7 === 3 ? { off: { note: "报废 " + i, by: "x", at: 1 } } : {}) }; }) } }, { id: "__retain", locked: 0 });
  const H = 3600e3;
  for (let i = 0; i < 60; i++) { const at = Date.now() - int(0, 150) * 864e5, log = [], a2 = { lim: rnd() < 0.8 ? 72 : 0 }; let t = at;
    for (let k = int(0, 3); k > 0; k--) { log.push({ k: pick(["a1", "a4n"]), t }); if (rnd() < 0.8) log.push({ k: "a2", t: (t += int(10, 140) * H) }); t += H; }
    add("ncr", { ncr: { no: "NCR-" + i, src: pick(["iqc", "iqc", "iqc", "fqc"]), where: pick(SUP), def: pick(["克重 250（≤ 260）", "克重 240（≤ 260）", "外观（破损）", "外观（脏）", "来料检验 NG", "湿度 ×3；外观"]), at, status: pick(["open", "open", "closed", "void"]), disp: { ret: rnd() < 0.3 ? 5 : 0 }, claim: rnd() < 0.3 ? 12.5 : 0, lanes: { a2, b3: rnd() < 0.2 ? { d: { a: 30 } } : null }, log } }); }
  return R;
}
/* 记录 → 副本（跟 qa.mjs 写副本时一样：derive 算判定和日期，配置记录拆成表） */
function buildDb(recs, file) {
  const d = new DatabaseSync(file);
  d.exec(`CREATE TABLE reports(id TEXT PRIMARY KEY, type TEXT, day TEXT, inspector TEXT, verdict TEXT, item_no TEXT, po TEXT, updated_at INTEGER, locked INTEGER, payload TEXT);
    CREATE TABLE lab_std(model TEXT, den REAL, hard REAL, reb REAL, ifd REAL, cs REAL); CREATE TABLE products(model TEXT, size TEXT, kind TEXT);
    CREATE TABLE retain(id TEXT PRIMARY KEY, ym TEXT, sku TEXT, kind TEXT, size TEXT, reason TEXT, remark TEXT, piece INTEGER, of_n INTEGER, plan TEXT, due TEXT);${VIEWS}`);
  const std = recs.find((r) => r.id === "__labstd").std, mat = recs.find((r) => r.id === "__ipqcmat").mat;
  for (const s of std) d.prepare("INSERT INTO lab_std VALUES(?,?,?,?,?,?)").run(s.m, s.d, s.h, s.rb, s.p, s.cs);
  for (const m of mat) d.prepare("INSERT INTO products VALUES(?,?,?)").run(...m);
  const ins = d.prepare("INSERT INTO reports VALUES(?,?,?,?,?,?,?,?,?,?)");
  for (const r of recs) { const { id, type, updatedAt, locked, ...p } = r, x = derive(type, p, std); ins.run(id, type, x.day, x.inspector, x.verdict, (p.fields || {}).itemNo || "", (p.fields || {}).po || "", updatedAt, locked, JSON.stringify(p)); }
  for (const it of recs.find((r) => r.id === "__retain").retain.items) d.prepare("INSERT INTO retain VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(...retainRow(it, (s) => { const m = mat.find((x) => x[0] === s); return m && { size: m[1], kind: m[2] }; }));
  d.close();
}

/* ── 网页那边：把要用的函数按名字切出来 ─────────────────────────────── */
const cut = (name) => {
  for (const h of ["\nasync function " + name + "(", "\nfunction " + name + "("]) { const i = src.indexOf(h); if (i >= 0) { const nl = src.indexOf("\n", i + 1), line = src.slice(i, nl); return /\}\s*(\/\*.*)?$/.test(line) ? line : src.slice(i, src.indexOf("\n}", i) + 2); } }
  const m = new RegExp("\\n(const|let) " + name.replace(/\$/g, "\\$") + "\\s*=").exec(src); if (!m) throw new Error("网页源码里找不到 " + name);
  /* 一直读到能通过语法检查的那个分号 */
  for (let e = src.indexOf(";", m.index); e > 0; e = src.indexOf(";", e + 1)) { const s = src.slice(m.index, e + 1).replace(/^\n(const|let)/, "\nvar"); try { new vm.Script(s); return s; } catch (_) {} }
};
/* 各板块的索引字段写在 xx-板块规则.js 里，metaOf 读它 */
const rulesSrc = src.slice(src.indexOf("const RULES=[]"), src.indexOf("/* ── tiny helpers ─────────────────────────────────────────────────── */"));
const NAMES = ["metaOf", "lnum", "r2", "parseDMY", "fmtD", "toDateInput", "fromDateInput", "labRangeOf", "iqcNormItem", "iqcBlankRow", "iqcBlankItem", "iqcNum", "iqcUnit", "IQC_SPC", "iqcSpcSum", "iqcAutoVerdict", "iqcVerdict", "IQC_PLACE_DEF", "iqcPlaceOf",
  "ipqcBad", "_shiftLegacy", "nShift", "ipSpcShift", "ftVerdict", "FT_KIND_DEF", "ftKindOf", "ftSpcKasur", "CHECKS", "FQC_ITEM_KEYS", "metaIsNg", "fqWeekOf", "IQ_SUPS", "ncPmHit", "iqSupMatch", "labStdOf", "labBounds", "labBatchNo", "LAB_ITEMS", "LAB_POS",
  "CR_ST", "CR_DEF_LIM", "rlNum", "rlAvg", "rlTxt", "crCalc", "crPct", "crLow", "rlR2", "rlOver", "FT_OBS_J", "ftObsBad", "rptNoOf", "ftRptNoDefault", "labRptNoDefault", "ymdToday", "rlItems", "rlVerdictAuto", "rlVerdict", "rlMeta", "crDashRows", "crSpcRender",
  "SPC_RULES", "spcWindow", "spcAt", "spcMean", "spcIMR", "spcLaney", "spcPExact", "spcRules", "spcCpk", "spcDec", "fqSpcRender", "iqSpcRender", "ipSpcRender", "ftSpcRender", "labSpcRender", "IPQC_WS",
  "NC_H", "NC_DEF_NONE", "ncDefKey", "ncSupScores", "pmSize3", "rtTypeNorm", "rtSizeNorm", "rtPm", "rtNorm", "rtSpec", "rtYm", "rtRefreshUse", "rtFireUses", "RT_HAD", "rtOff", "rtGone", "RT_BURN", "rtTypeZh", "rtRender"];
function page(recs) {
  const els = {}, el = (s) => els[s] || (els[s] = { value: "", hidden: false, innerHTML: "", options: [{ value: "" }], textContent: "", classList: { toggle() {} } });
  const c = vm.createContext({ console, $: el, SV: {}, LANG: "zh", LATIN: false, tr: (s) => s, L3: (z) => z, esc: (s) => String(s), P_COLON: "：", P_COMMA: "，", P_LP: "（", P_RP: "）", P_LIST: "、", tShift: (s) => s, tProc: (_, p) => p, tPair: (w) => w, ipPair: (r) => r[0], ipqcWsOf: () => ({}), ipn: String,
    spcSv: (s) => c.SV[s], spcSetSv: (s, v) => { c.SV[s] = v; }, spcEmpty: () => { c.OUT = null; }, spcDraw: (_, o) => { c.OUT = o; }, spcStats: (a) => Object.fromEntries(a.map((x) => [x[0], x[1]])), spcExtNote: (w) => { c.WIN = w; return ""; }, spcFew: () => "", spcTipDate: () => "", spcCpkCls: () => "",
    dashAnchor: () => c.ANCHOR, metaAll: async () => c.METAS, rtLoad: async () => {}, isAdmin: () => false, recDateTxt: (s) => s, oqcVerdict: () => "", rlGrid: () => null, rlHard: () => ({}),
    ROLL_SPEC: { rollus: { zh: "美标滚压测试" }, rolleu: { zh: "欧标滚压测试" }, comprec: { zh: "压缩恢复测试" } }, ANCHOR: null, OUT: null });
  vm.runInContext("var SPC_MIN=" + /const SPC_MIN=([^;]+);/.exec(src)[1].replace(/ /g, "") + "; var FT_PHRR_LIMIT=" + /const FT_PHRR_LIMIT=([^;]+);/.exec(src)[1] + "; var FT_SPC_PG='', IP_SPC_PG='', LAB_SPC_PG='', CR_SPC_MT='', LAB_CACHE=[], LAB_STD=[], PMAT_BY_M={}, RT=[], RT_USE={}, RT_TOK=0, RT_BURN_OPEN=true;\n" + rulesSrc + NAMES.map(cut).join("\n"), c);
  c.LAB_STD = recs.find((r) => r.id === "__labstd").std; for (const m of recs.find((r) => r.id === "__ipqcmat").mat) c.PMAT_BY_M[m[0]] = m;
  c.METAS = recs.filter((r) => /^(fqc|iqc|ipqc|lab|cfr1633|rollus|rolleu|comprec)$/.test(r.type)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => c.metaOf(r));
  c.LABS = recs.filter((r) => r.type === "lab" && r.locked).sort((a, b) => (a.id < b.id ? -1 : 1));
  c.els = els; return c;
}

/* ── 对拍 ─────────────────────────────────────────────────────────── */
const parts = ((process.argv.find((a) => a.startsWith("--part=")) || "").slice(7) || "lab,ipqc,fqc,iqc,cfr1633,comprec,other").split(",");
const real = process.argv.slice(2).find((a) => !a.startsWith("--")); let file = real, recs;
if (real) { const d = new DatabaseSync(real, { readOnly: true }); recs = d.prepare("SELECT id,type,updated_at,locked,payload FROM reports").all().map((r) => { const p = JSON.parse(r.payload); delete p._calc; return { ...p, id: r.id, type: r.type, updatedAt: r.updated_at, locked: r.locked }; }); d.close(); }
else { recs = fixture(); file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "qa-stats-")), "m.db"); buildDb(recs, file); }
const P = page(recs), run = makeSql(file);
const q = (s) => { const r = run(s); if (r.err) throw new Error(s + "\n" + r.err); return JSON.parse(r.text.slice(0, r.text.lastIndexOf("\n（"))); };
const db = new DatabaseSync(file, { readOnly: true }); const { register } = await import("./qa-stats.mjs"); register(db);
const one = (...a) => JSON.parse(db.prepare("SELECT spc(" + a.map(() => "?").join(",") + ") j").get(...a).j);
const p2 = (x) => String(x).padStart(2, "0"), ymd = (d) => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
const opts = (id) => [...(P.els[id].innerHTML || "").matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]).filter((x) => x && x !== "—");
const strip = (s) => String(s).replace(/\+/g, "").replace(/[^\d.\-~ ]/g, "").trim();
let nChart = 0, nEmpty = 0;
/* w：网页 spcDraw 收到的那份；o：我们算的 */
function same(name, w, o) {
  if (!w) { nEmpty++; return ok(name + " 网页不出图", !!o.error, JSON.stringify(o).slice(0, 200)); }
  nChart++; if (o.error) return ok(name, false, o.error);
  const st = w.stats, days = w.pts.map((p) => ymd(p.d)), f = (x) => +strip(w.fmt(x));
  ok(name + " 点数", w.pts.length === o.points, w.pts.length + "/" + o.points);
  const vals = w.pts.map((p, i) => [days[i], f(p.v)]).slice(-400);
  ok(name + " 每个点", JSON.stringify(vals) === JSON.stringify(o.values.map((x) => [x[0], x[1]])), JSON.stringify(vals.find((x, i) => JSON.stringify(x) !== JSON.stringify((o.values[i] || []).slice(0, 2)))));
  ok(name + " 中心线", f(w.cl) === o.center, f(w.cl) + "/" + o.center);
  if (st["控制限"] || st["控制限（按平均检查数量）"]) { const [a, b] = (st["控制限"] || st["控制限（按平均检查数量）"]).split("~").map((x) => +strip(x)); ok(name + " 控制限", a === o.lcl && b === o.ucl, [a, b, o.lcl, o.ucl].join(" ")); }
  ok(name + " 异常点", +st["异常点"] === o.abnormal, st["异常点"] + "/" + o.abnormal);
  const bad = w.pts.map((_, i) => i).filter((i) => w.flags[i].length || (w.mr && w.mr.v[i] != null && w.mr.v[i] > w.mr.ucl + 1e-12)).map((i) => days[i]).slice(-60);
  ok(name + " 异常点日期", JSON.stringify(bad) === JSON.stringify(o.abnormal_points.map((x) => x.day)));
  ok(name + " 补点", P.WIN.nIn === o.points_in_range && +P.WIN.ext === o.extended, P.WIN.nIn + "/" + o.points_in_range);
  ok(name + " 首末日", days[0] === o.first_day && days[days.length - 1] === o.last_day && (bad.length ? bad[bad.length - 1] : null) === o.last_abnormal_day);
  const why = w.pts.map((_, i) => w.flags[i].map((k) => P.SPC_RULES[k]).join("；")).filter((_, i) => w.flags[i].length || (w.mr && w.mr.v[i] > w.mr.ucl + 1e-12)).slice(-60);
  ok(name + " 异常原因", why.every((s, i) => (s ? o.abnormal_points[i].why.startsWith(s) : /^移动极差/.test(o.abnormal_points[i].why))));
  /* 区间内的个数：网页没有这个数，按「最后 nIn 个点」另算一遍 */
  const k0 = w.pts.length - P.WIN.nIn, cntIn = (a) => a.filter((x, i) => i >= k0 && x).length;
  ok(name + " 区间内异常", cntIn(w.flags.map((x) => x.length)) + (w.mr ? cntIn(w.mr.v.map((x) => x != null && x > w.mr.ucl + 1e-12)) : 0) === o.abnormal_in_range, String(o.abnormal_in_range));
  if (st["合计"]) ok(name + " 合计", st["合计"].startsWith(o.total_ng + " / " + o.total_checked + " "), st["合计"]);
  if (st["σ"]) ok(name + " σ", +st["σ"] === o.sigma); if (st["σz"]) ok(name + " σz", st["σz"] === (o.sigma_z == null ? "—" : o.sigma_z.toFixed(2)));
  if (st["中心线"]) ok(name + " 单位", st["中心线"].replace(/^[+\-\d.]+\s*/, "") === o.unit, st["中心线"] + "/" + o.unit);
  if (st["超标准"] != null) ok(name + " 超标准的点", JSON.stringify(w.pts.map((p, i) => [p, i]).filter(([p]) => p.oos).map(([, i]) => days[i]).slice(-60)) === JSON.stringify(o.out_of_std_points.map((x) => x.day)) && cntIn(w.pts.map((p) => p.oos)) === o.out_of_std_in_range);
  const wk = st["合计"] && /本周达到.*?(\d+)/.exec(w.pts[w.pts.length - 1].tip); if (wk) ok(name + " 最近一周的限", +wk[1] === o.latest_week_limit, wk[1] + "/" + o.latest_week_limit);
  if (st.Cpk != null) ok(name + " Cpk", st.Cpk === (o.cpk == null ? "—" : o.cpk.toFixed(2)), st.Cpk + "/" + o.cpk);
  if (st["超标准"] != null) ok(name + " 超标准", parseInt(st["超标准"]) === o.out_of_std, st["超标准"] + "/" + o.out_of_std);
  if (w.usl !== undefined && w.usl != null) ok(name + " 标准上限", w.usl === o.std_hi); if (w.lsl != null) ok(name + " 标准下限", w.lsl === o.std_lo);
  if (st["标准"] && o.std_ref != null) ok(name + " 参考标准", parseFloat(st["标准"]) === o.std_ref);
}
const T = new Date(), today = ymd(T);
/* 压缩恢复的筛选值从数据里取：真实副本里不一定有写死的那个，挑不到会报错 */
const CR_ALL = recs.filter((r) => r.type === "comprec" && r.locked && P.parseDMY((r.fields || {}).testDate)), CR_1 = CR_ALL[0];
const CR_F = [{}, ...(CR_1 && CR_1.fields.sku ? [{ sku: CR_1.fields.sku.slice(0, 2).toLowerCase() }] : []), ...(CR_1 && CR_1.roll.store ? [{ store: CR_1.roll.store }] : [])];
if (parts.includes("comprec")) for (const m of P.METAS.filter((x) => x.type === "comprec")) { const v = (db.prepare("SELECT verdict v FROM reports WHERE id=?").get(m.id) || {}).v || ""; ok("压缩恢复结论 " + m.id, (m.rlVerdict || "待判定") === v, m.rlVerdict + "/" + v); }
/* 每个板块几种区间：当月（默认）、上个月、近 3 个月；来料 / 制程是起止日期 */
for (const rg of ["cur", "1", "3"]) {
  const w = P.labRangeOf(rg, null); let from = ymd(w.from), to = ymd(new Date(w.to.getTime() - 1));
  const args = rg === "cur" ? [null, null] : [from, to];
  P.els["#fd-range"] = { value: rg }; P.els["#ftd-range"] = { value: rg }; P.els["#ld-range"] = { value: rg }; P.els["#rld-range"] = { value: rg };
  P.$("#id-from").value = P.$("#ipd-from").value = from; P.$("#id-to").value = P.$("#ipd-to").value = rg === "cur" ? today : to;
  for (const [mod, F] of [["fqc", [{}, { mattress: "弹簧床垫" }, { model: "b-2" }]], ["iqc", [{}, { supplier: "JJY" }, { supplier: "j y" }, { place: "制程检验" }, { place: "来料抽检" }]], ["ipqc", [{}, { shift: "早班" }]], ["cfr1633", [{}, { sku: "b-" }]], ["comprec", CR_F], ["lab", [{}]]].filter(([m]) => parts.includes(m))) for (const fl of F) {
    const fj = Object.keys(fl).length ? JSON.stringify(fl) : null, tag = [mod, rg, fj || ""].join(" ");
    P.$("#fd-item").value = fl.model || ""; P.$("#fd-mattress").value = fl.mattress || ""; P.$("#id-supplier").value = fl.supplier || ""; P.$("#id-place").value = fl.place || ""; P.$("#ipd-shift").value = fl.shift || ""; P.$("#ftd-sku").value = P.$("#rld-sku").value = fl.sku || ""; P.$("#rld-store").value = fl.store || "";
    const seen = []; const go = async (item, grp, fn) => { P.OUT = undefined; await fn(); same(tag + " " + item + " " + grp, P.OUT, one(mod, item, grp, ...args, fj)); if (P.OUT) seen.push(item + "|" + grp); };
    if (mod === "fqc") {
      P.SV["#fd-spc-kind"] = "p"; await go("reject", "", P.fqSpcRender);
      P.SV["#fd-spc-kind"] = "nw"; await P.fqSpcRender(); for (const d of opts("#fd-spc-desc")) { P.$("#fd-spc-desc").value = d; await go("nw", d, P.fqSpcRender); }
    } else if (mod === "iqc") {
      P.SV["#id-spc-kind"] = "p"; await go("reject", "", P.iqSpcRender);
      P.SV["#id-spc-kind"] = "m"; await P.iqSpcRender();
      for (const it of opts("#id-spc-item")) { P.$("#id-spc-item").value = it; await P.iqSpcRender(); for (const code of opts("#id-spc-mat")) { P.$("#id-spc-item").value = it; P.$("#id-spc-mat").value = code; await go(it, code, P.iqSpcRender); } }
    } else if (mod === "ipqc") {
      for (const ws of P.IPQC_WS) for (const p of ws.procs) { const g = ws.zh + "|" + p[0]; P.$("#ipd-spc-grp").value = g; await go("reject", g, P.ipSpcRender); }
    } else if (mod === "cfr1633") {
      for (const it of ["phrr", "thr"]) for (const ty of ["海绵床垫", "弹簧床垫"]) { P.SV["#ftd-spc-item"] = it; P.SV["#ftd-spc-type"] = ty; await go(it, ty, P.ftSpcRender); }
    } else if (mod === "comprec") {
      for (const ty of ["海绵床垫", "弹簧床垫"]) { P.SV["#rld-spc-type"] = ty; await go("rec72", ty, P.crSpcRender); }
    } else {
      const lo = Math.min(w.from.getTime(), P.labRangeOf("t12", null).from.getTime()); P.LAB_CACHE = P.LABS.filter((r) => { const d = P.parseDMY(r.fields.testDate); return d && d.getTime() >= lo; });
      P.labSpcRender(); for (const m of opts("#ld-spc-model")) for (const it of P.LAB_ITEMS) { P.$("#ld-spc-model").value = m; P.SV["#ld-spc-item"] = it.k; await go(it.k, m, P.labSpcRender); }
    }
    /* 两边出的图正好是同一批，一张不多一张不少 */
    const list = JSON.parse(db.prepare("SELECT spc_list(?,?,?,?) j").get(mod, ...args, fj).j).map((o) => o.item + "|" + o.group);
    ok(tag + " 图的清单", JSON.stringify(list.slice().sort()) === JSON.stringify(seen.slice().sort()), "只在一边：" + list.filter((x) => !seen.includes(x)).concat(seen.filter((x) => !list.includes(x))).slice(0, 5).join("、"));
  }
}
console.log("SPC：对了", nChart, "张图，另有", nEmpty, "张点数不足、两边都不出");

if (parts.includes("other")) {
/* 供应商评分 */
const web = P.ncSupScores(recs.filter((r) => r.type === "ncr").sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => r.ncr), Date.now(), P.METAS.filter((m) => m.type === "iqc")), mine = q("SELECT * FROM supplier_score");
ok("供应商家数", web.length === mine.length && web.length > 0, web.length + "/" + mine.length);
web.forEach((s, i) => { const m = mine[i] || {}, n1 = (v) => Math.round(v * 10) / 10;
  ok("评分 " + s.w, JSON.stringify([s.w, s.tot, s.gr || "不评级", s.lots, s.pass, n1(s.q), s.ret, n1(s.r), s.d8, s.d8ok, n1(s.e), s.repN, n1(s.p), s.amt]) ===
    JSON.stringify([m.supplier, m.total, m.grade, m.lots, m.lots_ok, m.quality_50, m.returns, m.return_20, m.d8_due, m.d8_ontime, m.d8_15, m.repeats, m.repeat_15, m.claim_usd]), JSON.stringify(m)); });
console.log("供应商评分：对了", web.length, "家");
/* 近 3 个月的起点：碰上没有那一天的月份 */
for (const [d, want] of [["2026-05-31", "2026-02-28"], ["2026-12-26", "2026-09-26"], ["2027-01-31", "2026-10-31"], ["2026-03-01", "2025-12-01"]])
  ok("近 3 个月 " + d, supScores([], Date.parse(d + "T12:00:00+07:00"), [{ po: "x", locked: 1, judged: 1, day: d }])[0].fromDay === want);

/* 留样清单：拿网页画出来的那张表比 */
P.RT = P.rtNorm(recs.find((r) => r.id === "__retain").retain.items); for (const id of ["ym", "type", "plan", "st", "q"]) P.$("#ftret-" + id).value = "";
await P.rtRender();
const rows = [...P.$("#ftret-table").innerHTML.matchAll(/<tr( class="rtburn")?><td class="seq">\d+<\/td><td class="rtid">(.*?)<\/td><td class="rtsku">.*?<\/td><td>(.*?)<\/td><td>(.*?)<\/td>.*?<td class="rtdue(?: warn)?">(.*?)<\/td><td class="rtnc">(.*?)<\/td><\/tr>/g)];
const st = new Map(q("SELECT id,kind,size,status,tests,fire_n,fire,plan,due,off_note FROM retain_status").map((r) => [r.id, r])), all = db.prepare("SELECT id,kind,size,status,tests,fire_n,fire,plan,due,off_note FROM retain_status").all();
for (const r of all) st.set(r.id, r);
ok("留样件数", rows.length === all.length && rows.length > 0, rows.length + "/" + all.length);
for (const [, burn, id, kind, size, due, note] of rows) { const s = st.get(id), uses = [...note.matchAll(/data-rti="[^"]*">(.*?)<\/button>/g)].map((m) => m[1].replace(/(\d\d)\/(\d\d)\/(\d{4})/, "$3-$2-$1"));
  ok("留样 " + id, !!s && !!burn === (s.fire_n >= 2 || s.off_note !== "") && ((/class="rtoff"[^>]*>备注：(.*?)<\/span>/.exec(note) || [])[1] || "") === s.off_note && kind === (s.kind || "—") && size === (s.size || "—") && /已逾期/.test(due) === (s.status === "已逾期") && /本月到期/.test(due) === (s.status === "本月到期") && !!uses.length === (s.status === "已测试") &&
    /重复选用/.test(note) === (s.fire === "重复选用") && JSON.stringify(uses.slice().sort()) === JSON.stringify((s.tests ? s.tests.split("、") : []).sort()) && (due === "—") === !s.plan, [kind, size, due, note.slice(0, 160), JSON.stringify(s)].join(" | ")); }
ok("每条测试的结论", db.prepare("SELECT COUNT(*) n FROM retain_tests t JOIN reports r ON r.id=t.report_id WHERE t.verdict IS NOT r.verdict OR t.locked IS NOT r.locked OR t.day IS NOT r.day").get().n === 0);
/* 关联到别的表时只算一遍（MATERIALIZED 掉了会慢几百倍） */
{ const t = Date.now(); run("SELECT COUNT(*) n FROM reports r LEFT JOIN supplier_score s ON s.supplier=r.po LEFT JOIN spc_summary x ON x.grp=r.item_no WHERE r.type='iqc'"); ok("关联查询不逐行重算", Date.now() - t < 6000, Date.now() - t + " ms"); }
console.log("留样清单：对了", rows.length, "件");

/* 写错了要给得出能照着改的话 */
for (const [s, re] of [["SELECT spc('xx','a','')", /板块只有/], ["SELECT spc('lab','hard','GS20','01/12/2026',NULL)", /YYYY-MM-DD/], ["SELECT spc_list('lab',NULL,NULL,'{\"supplier\":\"x\"}')", /不支持按/], ["SELECT spc_list('iqc',NULL,NULL,'JY')", /JSON/], ["SELECT spc_list('iqc',NULL,NULL,'{\"cat\":\"没有这类\"}')", /可用的有/], ["SELECT spc_list('iqc',NULL,NULL,'{\"supplier\":\"没有这家\"}')", /没有供应商/], ["SELECT replace(hex(zeroblob(40000)),'0','x')", /结果太长/]]) ok("报错 " + s, re.test(run(s).err || ""), JSON.stringify(run(s)));
ok("spc_summary 六个板块", q("SELECT COUNT(DISTINCT module) n FROM spc_summary")[0].n === 6 || !!real);
}
db.close();
console.log("\n" + pass + " 通过，" + fail + " 失败"); process.exit(fail ? 1 : 0);
