/**
 * 每个板块的合格判定：页面算的、问答服务算的（tools/struct-agent/qa.mjs 的 derive）、应该是什么，三方对一遍。
 *
 * 判定错一次，现场就会放行不合格品或者误扣合格品，所以每个板块的规则在这里都有一张「填了什么 → 应该判什么」的表。
 * 改判定规则时先改这张表。函数从前端源文件里现切，不抄。
 *
 * 用法: node test-verdict.mjs
 */
import vm from "node:vm";
import { readFrontend } from "./frontend-source.js";
import { derive } from "./tools/struct-agent/qa.mjs";

const src = readFrontend();
const cut = (name) => {
  for (const h of ["\nasync function " + name + "(", "\nfunction " + name + "("]) {
    const i = src.indexOf(h); if (i < 0) continue;
    const nl = src.indexOf("\n", i + 1), line = src.slice(i, nl);
    return /\}\s*(\/\*.*)?$/.test(line) ? line : src.slice(i, src.indexOf("\n}", i) + 2);
  }
  const m = new RegExp("\\n(const|let) " + name.replace(/\$/g, "\\$") + "\\s*=").exec(src);
  if (!m) throw new Error("前端源码里找不到 " + name);
  for (let e = src.indexOf(";", m.index); e > 0; e = src.indexOf(";", e + 1)) {
    const s = src.slice(m.index, e + 1).replace(/^\n(const|let)/, "\nvar");
    try { new vm.Script(s); return s; } catch (_) {}
  }
};
const NAMES = ["parseDMY", "fmtD", "slashDate", "lnum", "r2", "ymdToday", "FAT_H_MAX", "fatIfdPct", "fatHMaxOf", "fatIfdMaxOf", "labStdOf", "labBounds", "LAB_ITEMS", "LAB_POS", "judgeVal", "labJudgeSample", "labJudge", "labVerdict", "labFatMiss",
  "labRptNoDefault", "labReportDefaults", "labRptSet", "labOverallManual", "labOverallWarn",
  "FT_OBS_J", "ftObsBad", "ftVerdict", "FT_CONCL_OF", "ftConclManual", "ftConclWarn",
  "IQC_ITEMS", "iqcAutoVerdict", "iqcVerdict", "iqcMissing", "OQC_CHECKS", "oqcAutoVerdict", "oqcVerdict", "oqcMissing", "ipqcBad", "lockMissing",
  "CHECKS", "FQC_ITEM_KEYS", "missingText", "PHOTOS_1", "PHOTOS_2",
  "ROLL_SPEC", "CR_ST", "rlNum", "rlAvg", "rlR2", "rlTxt", "rlGrid", "rlHard", "crCalc", "crPct", "crLow", "rlOver", "rlItems", "rlVerdictAuto", "rlVerdict",
  "rptTaken", "rptNoUsed", "rptNoOf", "rptNoNext", "rptNoTold", "RPT_BUSY", "LOCK_NUM", "rptNoEnsure", "rptNoSave", "rptNoWarn", "matDiffAsk"];
const cx = vm.createContext({ console, setTimeout, clearTimeout, SYNC: { enabled: false }, RPT_WAIT_MS: 1000, typeRule: () => ({ rpt: cx.RPT }), structuredClone, LANG: "zh", LATIN: false, tr: (s) => s, L3: (z) => z, LAB_STD: [], LR: null, R: null, metas: [], said: [], asked: [], answer: true,
  isGhost: () => false, isViewer: () => false, recStamp: () => Date.now(), saveSoon() {}, scheduleSync() {}, labSave() {}, labPaintRpt() {}, toast: (m) => cx.said.push(m), metaAll: async () => cx.metas, uiConfirm: async (m, o) => { cx.asked.push([m, o]); return cx.answer; } });
for (const n of NAMES) vm.runInContext(cut(n), cx);

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };
const ZH = { accept: "合格", reject: "不合格" }, zh = (v) => ZH[v] || v;
/* name、记录、应该判什么（"" = 还没判）。mine：页面算的 */
const same = (name, type, rec, want, mine) => {
  const p = structuredClone(rec), page = zh(mine(rec)), qa = derive(type, p, cx.LAB_STD).verdict;
  ok(`${type} ${name} → ${want || "待判定"}`, page === want && (qa === want || (!want && qa === "待判定") || (want === "-" && qa === "")), `页面「${page}」 问答「${qa}」`);
};

console.log("\n— 成品检验 —");
for (const [n, v, w] of [["接受", "accept", "合格"], ["拒收", "reject", "不合格"]]) same(n, "fqc", { checks: { verdict: v } }, w, (r) => r.checks.verdict);
{
  const full = (o) => { const c = {}; cx.FQC_ITEM_KEYS.forEach((k) => { c[k] = "accept"; }); return { fields: {}, photos: {}, checks: { ...c, verdict: "accept", ...o } }; }, k = cx.FQC_ITEM_KEYS[0];
  cx.R = full({ [k]: "reject" }); ok("  有一项拒收、总判定还是接受：提交时提醒", /有 1 项/.test(vm.runInContext("missingText()", cx)));
  cx.R = full({ [k]: "reject", verdict: "reject" }); ok("  总判定也是拒收：不提醒这一句", !/总判定/.test(vm.runInContext("missingText()", cx)));
}

console.log("\n— 来料检验 —");
const iq = (items, o = {}) => ({ fields: {}, iqc: { items, ...o } }), row = (...r) => ({ on: true, rows: r.map((x) => ({ result: x })) });
same("没勾检查项", "iqc", iq({}), "", cx.iqcVerdict);
same("全部合格", "iqc", iq({ a: row("accept", "accept"), b: row("accept") }), "合格", cx.iqcVerdict);
same("一排不合格", "iqc", iq({ a: row("accept", "reject") }), "不合格", cx.iqcVerdict);
same("不合格的那项没勾", "iqc", iq({ a: row("accept"), b: { on: false, rows: [{ result: "reject" }] } }), "合格", cx.iqcVerdict);
same("老记录没有分排", "iqc", iq({ a: { on: true, result: "reject" } }), "不合格", cx.iqcVerdict);
same("人工改判接受", "iqc", iq({ a: row("reject") }, { override: "accept" }), "合格", cx.iqcVerdict);
ok("  没填供应商等：提交时列出来", /未填写/.test(cx.iqcMissing(iq({ a: row("accept") }))));

console.log("\n— 装柜检验 —");
const oq = (checks, o = {}) => ({ fields: {}, oqc: { checks, goods: [], ...o } });
same("没勾", "oqc", oq({}), "", cx.oqcVerdict);
same("全部合格", "oqc", oq({ c1: { r: "ok" }, c8: { r: "ok" } }), "合格", cx.oqcVerdict);
for (const [k] of cx.OQC_CHECKS) same("第 " + k.slice(1) + " 项不合格", "oqc", oq({ c1: { r: "ok" }, [k]: { r: "ng" } }), "不合格", cx.oqcVerdict);
same("人工改判", "oqc", oq({ c1: { r: "ng" } }, { override: "accept" }), "合格", cx.oqcVerdict);

console.log("\n— 制程检验 —");
{ const r = { fields: {}, ipqc: { defects: [{ n: "2" }, { n: "1,5" }, { n: "" }, {}] } }; ok("不良合计：空的不算，逗号当小数点", cx.ipqcBad(r) === 3.5 && derive("ipqc", structuredClone(r), []).ng_qty === 3.5); }

console.log("\n— 实验室 —");
cx.LAB_STD = [{ m: "HL-25", d: 25, h: 50, rb: 40, p: 110, cs: 7 }, { m: "空标准", d: 25, h: null, rb: null, p: null, cs: null }, { m: "自定疲劳", d: 25, h: 50, rb: 40, p: 110, cs: 7, fh: 3, fi: 20 }];
const lb = (model, v, fat, o = {}) => ({ fields: { testDate: "11/08/2026" }, lab: { model, v: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? x : [x, "", ""]])), fat: fat || {}, ...o } });
const LV = cx.labVerdict, good = { den: "25", hard: "50", reb: "40", ifd: "110", cs: "7" };
same("五项都在标准内", "lab", lb("HL-25", good), "合格", LV);
same("什么都没填", "lab", lb("HL-25", {}), "", LV);
for (const [n, v, w] of [["密度下限", { den: "23.75" }, "合格"], ["密度低于下限", { den: "23.74" }, "不合格"], ["密度上限", { den: "26.25" }, "合格"], ["密度高于上限", { den: "26.26" }, "不合格"], ["硬度下限", { hard: "45" }, "合格"], ["硬度低于下限", { hard: "44.9" }, "不合格"],
  ["硬度高于上限", { hard: "55.1" }, "不合格"], ["回弹低于标准", { reb: "39.9" }, "不合格"], ["回弹高很多", { reb: "80" }, "合格"], ["抗压下限", { ifd: "99" }, "合格"], ["抗压低于下限", { ifd: "98.9" }, "不合格"], ["抗压高于上限", { ifd: "121.1" }, "不合格"],
  ["压缩变形上限", { cs: "7" }, "合格"], ["压缩变形超标", { cs: "7.1" }, "不合格"], ["逗号小数", { den: "24,5" }, "合格"], ["中间那支不合格", { den: ["25", "20", "25"] }, "不合格"]]) same(n, "lab", lb("HL-25", v), w, LV);
same("标准表留空的项不判", "lab", lb("空标准", { den: "25", hard: "999", cs: "99" }), "合格", LV);
same("标准表留空的项、只填了它", "lab", lb("空标准", { hard: "50" }), "", LV);
same("没有标准：不判", "lab", lb("没有这个", good), "", LV);
const fat = (h, i, at = 0) => ({ on: true, at, h, i });
same("疲劳厚度减少 6%", "lab", lb("HL-25", good, fat("6", "")), "合格", LV);
same("疲劳厚度减少超过 6%", "lab", lb("HL-25", good, fat("6.1", "")), "不合格", LV);
same("疲劳后抗压减少超过 35%", "lab", lb("HL-25", good, fat("1", "39")), "不合格", LV);
same("疲劳后抗压减少 35% 以内", "lab", lb("HL-25", good, fat("1", "38")), "合格", LV);
same("品号自己的疲劳限值", "lab", lb("自定疲劳", good, fat("3.1", "")), "不合格", LV);
same("只有疲劳后抗压、没有疲劳前的：不当合格", "lab", lb("HL-25", {}, fat("", "10")), "", LV);
same("没有标准的品号疲劳超限：不合格", "lab", lb("没有这个", good, fat("9", "")), "不合格", LV);
same("没有标准的品号疲劳没超限：只记录", "lab", lb("没有这个", good, fat("1", "5")), "-", LV);
same("疲劳没勾：填了也不算", "lab", lb("HL-25", good, { on: false, at: 0, h: "9" }), "合格", LV);
same("人工改判", "lab", lb("HL-25", { den: "1" }, null, { override: "合格" }), "合格", LV);
ok("  勾了疲劳但没填：提交时提醒；填全不提醒", !!cx.labFatMiss(lb("HL-25", good, fat("", ""))) && !cx.labFatMiss(lb("HL-25", good, fat("1", "5"))));
{ /* 第 2 条：报告信息只存改过的那一格，其余跟着记录走 */
  cx.LR = lb("HL-25", good, null, { ymd: "260810", seq: "01" });
  vm.runInContext("labRptSet('temp','23')", cx); ok("报告改一格只存这一格", JSON.stringify(cx.LR.lab.rpt) === '{"temp":"23"}', JSON.stringify(cx.LR.lab.rpt));
  cx.LR.lab.model = "空标准"; cx.LR.lab.ymd = "260811"; const d = vm.runInContext("labReportDefaults()", cx);
  ok("  之后改品号、批号：报告跟着变", d.matNo === "空标准" && d.no === "26081101" && d.temp === "23", JSON.stringify(d));
  cx.LR.lab.rpt = { overall: "合格", ovr: 1 }; cx.LR.lab.v.den = ["1", "", ""]; ok("  综合判定人工选的跟现在的判定相反：提醒，报告注明人工判定", !!cx.labOverallWarn(cx.LR) && !!cx.labOverallManual(cx.LR));
  cx.LR.lab.rpt = { overall: "合格", basis: "x" }; ok("  以前连带存下来的（没有人选的标记）：提醒，但报告上不写人工判定", !!cx.labOverallWarn(cx.LR) && !cx.labOverallManual(cx.LR));
  cx.LR.lab.rpt = {}; vm.runInContext("labRptSet('overall','有条件通过')", cx); const s1 = cx.labOverallManual(cx.LR); vm.runInContext("labRptSet('overall','不合格')", cx); ok("  现在选的带标记；选回跟判定一样的就去掉", s1 === "有条件通过" && !cx.LR.lab.rpt.ovr && !("overall" in cx.LR.lab.rpt), JSON.stringify(cx.LR.lab.rpt));
  cx.LR.lab.rpt = {}; ok("  没人工选过：跟着判定走、不提醒", !cx.labOverallWarn(cx.LR) && vm.runInContext("labReportDefaults()", cx).overall === "不合格"); }

console.log("\n— 阻燃 16 CFR 1633 —");
const ft = (phrr, thr, rpt, o) => ({ fields: { phrr, thr }, cfr1633: { rpt: rpt || {}, ...o } });
const FV = (r) => (r.cfr1633 || {}).override || cx.ftVerdict(r);
for (const [n, a, w] of [["没填", ["", ""], ""], ["只填一个", ["50", ""], ""], ["PHRR 正好 200、THR 正好 15", ["200", "15"], "合格"], ["PHRR 超过 200", ["200.1", "5"], "不合格"], ["THR 超过 15", ["50", "15.1"], "不合格"], ["只填 THR 已超", ["", "16"], "不合格"], ["逗号小数", ["32,81", "5,99"], "合格"]]) same(n, "cfr1633", ft(...a), w, FV);
for (const [k, n] of cx.FT_OBS_J) same("数值合格、「" + n + "」不合格", "cfr1633", ft("30", "5", { [k]: "不合格" }), "不合格", FV);
same("观察项都合格", "cfr1633", ft("30", "5", { flameJ: "合格", burnJ: "合格" }), "合格", FV);
same("人工改判", "cfr1633", ft("300", "5", null, { override: "合格" }), "合格", FV);

console.log("\n— 测试板块 —");
const RV = (r) => cx.rlVerdict(r), rl = (type, roll) => ({ type, fields: {}, roll });
const grid = (pre, s, vals) => Object.fromEntries(vals.map((v, i) => [pre + "_" + s + "_" + i, v]));
const us = (hEnd, o = {}) => rl("rollus", { basis: "内控", lim_hmm: "2", lim_hpct: "8", lim_s: "20", j_ap: "OK", ...grid("h", "b", ["30", "30", "30"]), ...grid("h", "100k", hEnd), ...grid("s", "b", ["10", "10", "10"]), ...grid("s", "100k", ["11", "11", "11"]), ...o });
same("美标 在允许值内", "rollus", us(["29", "29", "29"]), "合格", RV);
same("美标 正好等于允许值", "rollus", us(["28", "28", "28"], { lim_hpct: "" }), "合格", RV);
same("美标 cm 超了", "rollus", us(["27.9", "27.9", "27.9"], { lim_hpct: "" }), "不合格", RV);
same("美标 cm 没超、% 超了", "rollus", us(["28.2", "28.2", "28.2"], { lim_hpct: "5" }), "不合格", RV);
same("美标 小数误差不误判（0.1+0.2）", "rollus", us(["29.7", "29.7", "29.7"], { lim_hmm: "0.3", lim_hpct: "" }), "合格", RV);
same("美标 少填一个测点：不判", "rollus", us(["20", "", "29"]), "", RV);
same("美标 压入量变化超了", "rollus", us(["29", "29", "29"], grid("s", "100k", ["13", "13", "13"])), "不合格", RV);
same("美标 外观没判", "rollus", us(["29", "29", "29"], { j_ap: "" }), "", RV);
same("美标 外观不合格", "rollus", us(["29", "29", "29"], { j_ap: "NG" }), "不合格", RV);
same("美标 无依据", "rollus", us(["20", "20", "20"], { basis: "无依据，仅记录" }), "仅记录", RV);
same("美标 人工结论", "rollus", us(["20", "20", "20"], { concl: "合格" }), "合格", RV);
const five = (v) => [v, v, v, v, v], eu = (h1, o = {}) => rl("rolleu", { basis: "内控", lim_hmm: "2", lim_hpct: "", lim_s: "20", lim_hs: "1", j_ap: "OK", ...grid("h", "h0", five("30")), ...grid("h", "h1", five(h1)), H_0: "10", H_1: "9", Hs_0: "5", Hs_1: "5.5", ...o });
same("欧标 在允许值内", "rolleu", eu("29"), "合格", RV);
same("欧标 高度超了", "rolleu", eu("27"), "不合格", RV);
same("欧标 硬度变化超了", "rolleu", eu("29", { H_1: "7" }), "不合格", RV);
same("欧标 软硬等级超了", "rolleu", eu("29", { Hs_1: "6.1" }), "不合格", RV);
same("欧标 少填一个测点：不判", "rolleu", eu("29", { h_h1_4: "" }), "", RV);
const cr = (v, o = {}) => rl("comprec", { basis: "内控", lim_rec: "95", H_0: "30", ...grid("H", "72h", Array(8).fill(v)), ...o });
same("压缩恢复 100%", "comprec", cr("30"), "合格", RV);
same("压缩恢复 正好 95%", "comprec", cr("28.5"), "合格", RV);
same("压缩恢复 94.9%", "comprec", cr("28.47"), "不合格", RV);
same("压缩恢复 少填一点：不判", "comprec", cr("20", { H_72h_7: "" }), "", RV);

console.log("\n— 报告编号查重 / 资料覆盖前的提示 —");
{
  const rec = { id: "r1", type: "lab" }; cx.metas = [{ id: "r2", type: "lab", rptNo: "26081001" }, { id: "r3", type: "lab", rptNo: "26081001-2" }, { id: "r1", type: "lab", rptNo: "26081001" }, { id: "x", type: "cfr1633", rptNo: "26081001-3" }];
  const next = (no) => { const m = /^(.*)-(\d+)$/.exec(no); return m ? m[1] + "-" + (+m[2] + 1) : no + "-2"; };
  /* 编号存在 rec.rpt、默认编号是 rec.base：真的板块里存在哪、怎么算，由板块规则的 rpt 说 */
  cx.RPT = { of: (r) => (r.rpt = r.rpt || {}), base: (r) => r.base, next }; const R = (base, o) => ({ ...rec, base, rpt: {}, ...o }), en = async (r) => { await cx.rptNoEnsure(r, () => {}); return r.rpt; };
  const r1 = await en(R("26081001")); ok("默认编号被占用：往后找一个没用过的（别的板块不算）", r1.no === "26081001-3", r1.no);
  const r2 = await en(R("26081002")); ok("  没重：打印时就定下来，纸上和系统一致", r2.no === "26081002" && cx.rptNoOf(r2, "26081002") === "26081002");
  ok("  之后改了批号 / 日期：定下的编号作废，跟着新的走", cx.rptNoOf(r2, "26081101") === "" && cx.rptNoOf({ no: "手填" }, "26081101") === "手填");
  const r4 = await en(R("26081001", { locked: 5 })); ok("  已提交的重印不换号（提交那一下照编：见 test-client 的 rptNoLock）", !("no" in r4), JSON.stringify(r4));
  const r3 = await en(R("26081001", { rpt: { no: "手填" } })); ok("  手填过的不动，重了只提醒", r3.no === "手填" && !!(await cx.rptNoWarn(rec, "26081001")) && !(await cx.rptNoWarn(rec, "没用过")));
  const M = (n) => Array.from({ length: n }, (_, i) => ["M" + i, "s"]); cx.asked = [];
  ok("现在是空的：直接导入", await cx.matDiffAsk([], M(3)) && !cx.asked.length);
  cx.answer = false; ok("会移除一半以上：红色提示，点取消就不导入", !(await cx.matDiffAsk(M(10), M(3))) && cx.asked[0][1].danger === true && /移除 7 项/.test(cx.asked[0][0]), JSON.stringify(cx.asked));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
