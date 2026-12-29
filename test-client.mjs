/**
 * 客户端同步层的单元测试。
 *
 * api() 长在前端脚本里、周围全是 DOM，整份在 node 里跑不起来；
 * 但 api() 自己只用 AbortController / fetch / setTimeout / Date / SYNC 这几样。
 * 所以这里**从源文件里现切**出 API_TIMEOUT 到 api() 结尾那一段，放进 vm 上下文用
 * 桩跑 —— 跟 qc-worker/test.mjs 直接 import 真的 worker.js 是同一个路子：测的是要
 * 发布的那份代码，不是抄一份出来测。抄一份的话，源文件改了这里不会红。
 *
 * 用法: node test-client.mjs [拼好的整份源文件路径]
 * 不给路径就测 前端/ 下当前这一份（frontend-source.js 拼起来的）。
 *
 * 带路径参数是为了验证这套断言**真的会红** —— 把改动前那一版的源文件抠出来指过去，
 * 该红的必须红。测不出回归的测试比没有测试更坏。
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { readFrontend } from "./frontend-source.js";

const src = process.argv[2]
  ? readFileSync(new URL("file://" + process.argv[2].replace(/\\/g, "/")), "utf8")
  : readFrontend();

/* 各板块规则（xx-板块规则.js 连在一起的那一段）：建索引、判断空记录、同步都要读它 */
const rulesSrc = src.slice(src.indexOf("const RULES=[]"), src.indexOf("/* ── tiny helpers ─────────────────────────────────────────────────── */"));

/* 按标记切，不按行号 —— 行号天天在动 */
const from = src.indexOf("const API_TIMEOUT =");
const fnAt = src.indexOf("async function api(path, opts={})", from);
const end = src.indexOf("\n}\n", fnAt);
if (from < 0 || fnAt < 0 || end < 0) {
  console.error("\n切不出 api() —— 源文件里的标记变了，先来改这个文件的切片逻辑。\n");
  process.exit(1);
}
const slice = src.slice(from, end + 2);

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, extra); }
};

/* 每个用例一个干净的上下文。计时器只记录排了多长，不真的开 —— 我们要验的就是
   「排了多少」；真开的话测试得等三分钟。 */
function mk(fetchFactory) {
  const delays = [];
  const state = { now: 1_000_000, SYNC: { err: null } };
  const ctx = vm.createContext({
    SYNC: state.SYNC,
    fetch: fetchFactory(state),
    AbortController,
    Error, Math, String, Number, Object, Promise, JSON,
    Date: { now: () => state.now },
    setTimeout: (fn, ms) => { delays.push(ms); return { fn }; },
    clearTimeout: () => {},
  });
  vm.runInContext(slice, ctx);
  return { api: vm.runInContext("api", ctx), delays, state };
}

const res = (init = {}) => ({
  status: init.status ?? 200,
  ok: (init.status ?? 200) < 400,
  json: init.json ?? (async () => ({ ok: true })),
  blob: init.blob ?? (async () => "BLOB"),
});
const okFetch = () => async () => res();

console.log("\n— 超时分档：按这次要送多少字节，不是按有没有 body —");
{
  const cases = [
    ["没有 body（拉索引/拉记录）", undefined, 30000],
    ["小 JSON 字符串（推一条普通记录）", JSON.stringify({ a: 1, b: "x" }), 30000],
    ["大 JSON 字符串（整份物料基础资料）", "x".repeat(200 * 1024), 180000],
    ["大 Blob（8MB 的 PDF 那一类）", new Blob([new Uint8Array(200 * 1024)]), 180000],
    ["小 Blob（缩过的照片，够不着阈值）", new Blob(["x"]), 30000],
  ];
  for (const [name, body, want] of cases) {
    const t = mk(okFetch);
    await t.api("/api/x", body === undefined ? {} : { body });
    ok(name + " → " + want / 1000 + " 秒", t.delays[0] === want, "实际 " + t.delays[0]);
  }
}

console.log("\n— 一档只算一次：响应头和 body 共用同一个截止时间戳 —");
{
  /* 头这段花掉 10 秒，body 那段就只该拿到剩下的 20 秒，而不是又一个完整的 30 秒。
     这条红了就说明「实际上限是常量的两倍」那个毛病回来了。 */
  const t = mk((state) => async () => { state.now += 10000; return res(); });
  const r = await t.api("/api/index");
  await r.json();
  ok("头排 30 秒", t.delays[0] === 30000, "实际 " + t.delays[0]);
  ok("头花掉 10 秒后，body 只排剩下的 20 秒", t.delays[1] === 20000, "实际 " + t.delays[1]);
}
{
  /* 额度已经用光还走到 body，那就立刻中止，不能变成负数排出去 */
  const t = mk((state) => async () => { state.now += 40000; return res(); });
  const r = await t.api("/api/index");
  await r.json();
  ok("额度用光时 body 排 0，不排负数", t.delays[1] === 0, "实际 " + t.delays[1]);
}

console.log("\n— 错误分类：runSync 靠这几样区分「没有后端」和「这次没打通」—");
{
  const t = mk(() => async () => res({ json: async () => { throw new SyntaxError("Unexpected token <"); } }));
  const r = await t.api("/api/index");
  let err = null;
  try { await r.json(); } catch (e) { err = e; }
  ok("响应体不是 JSON → 标记 noBackend（artifact 宿主回应用 HTML）",
     !!err && err.noBackend === true, String(err && err.message));
}
{
  const t = mk(() => async () => res({ status: 500 }));
  let err = null;
  try { await t.api("/api/index"); } catch (e) { err = e; }
  ok("HTTP 500 → 状态码挂在错误对象上（不用从消息文本里抠）",
     !!err && err.status === 500 && !err.noBackend, String(err && err.message));
}
{
  const t = mk(() => async () => res({ status: 404 }));
  let err = null;
  try { await t.api("/api/index"); } catch (e) { err = e; }
  ok("HTTP 404 → 状态码 404（runSync 拿它认 artifact 宿主）", !!err && err.status === 404);
}
{
  const t = mk(() => async () => res({ status: 401 }));
  let err = null;
  try { await t.api("/api/index"); } catch (e) { err = e; }
  ok("401 → 抛 unauthorized 并置 SYNC.err=auth",
     !!err && err.message === "unauthorized" && t.state.SYNC.err === "auth");
}
{
  const t = mk(() => async () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; });
  let err = null;
  try { await t.api("/api/index"); } catch (e) { err = e; }
  ok("握手阶段被 abort → 换成 timeout 标记", !!err && err.message === "timeout" && !err.noBackend);
}
{
  const t = mk(() => async () => res({ json: async () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; } }));
  const r = await t.api("/api/index");
  let err = null;
  try { await r.json(); } catch (e) { err = e; }
  ok("body 阶段被 abort → 也换成 timeout（不是误判成 noBackend）",
     !!err && err.message === "timeout" && !err.noBackend, String(err && err.message));
}
{
  const t = mk(() => async () => { throw new TypeError("Failed to fetch"); });
  let err = null;
  try { await t.api("/api/index"); } catch (e) { err = e; }
  ok("裸 fetch 失败原样抛（没有 status、没有 noBackend —— runSync 该判成「这次没打通」）",
     !!err && err.status === undefined && !err.noBackend && err.message !== "timeout");
}

console.log("\n— 返回形状：调用方只有 .json() / .blob() 两个口 —");
{
  const t = mk(okFetch);
  const r = await t.api("/api/x");
  ok("返回 {json, blob}", typeof r.json === "function" && typeof r.blob === "function");
  ok("不读 body 的调用一个计时器都不开", t.delays.length === 1, "排了 " + t.delays.length + " 个");
  ok("blob() 也走同一道 guard", (await r.blob()) === "BLOB" && t.delays.length === 2);
}

/* ── 板块规则：该登记的都登记了 ─────────────────────────────────────────
   加板块时漏登记一处，表现是「某类记录被当空记录删掉」「某个板块的内容没传上去」，都要到现场才发现。 */
console.log("\n— 制程工序设置（2026-12-28）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const make = (LANG, dict = []) => { const cx = vm.createContext({ LANG, I18N: new Map(dict), I18N_EN: {}, L3: (z) => z, P_COLON: "：", esc: String, tPair: (z, i) => (LANG === "id" && i) || z }); cx.tr = (z) => cx.I18N.get(z) || z;
    vm.runInContext(cut("const IPQC_WS=[", "/* ── 制程检验：检验要求与标准（SIP）") + cut("function ipqcWsOf(", "/* 所有工序去重后的完整列表") + cut("const IPQC_ALL_PROCS=", "/* 不良描述目录：key 是") + cut("const ipqcDefectsOf =", "\n") + "\n" + cut("function ipqcDescOptions(", "function ipqcDefectHtml(").replace('esc(tr(', 'esc((') + cut('const IPQC_CAT_ID="__ipqccat"', "/* 本机存着的那份读进来") + cut("const ipqcSame=", "const ipqcSetList=") + ";Object.assign(globalThis,{IPQC_WS,IPQC_DEFECTS,IPQC_ALL_PROCS,ipqcDefectsOf,ipqcProcsOf,ipPair,ipqcSame})", cx); return cx; };
  const X = make("zh"), snap = (x) => JSON.stringify([x.IPQC_WS.map((w) => [w.zh, w.id, !!w.off, w.procs.map((p) => [p[0], p[1], !!p[3]])]), Object.entries(x.IPQC_DEFECTS).map(([k, v]) => [k, v.map((d) => [d[0], d[1], !!d[3]])]), x.IPQC_ALL_PROCS]);
  const before = snap(X), cat = X.ipqcCatNow(), n = cat.ws.reduce((a, w) => a + w.procs.reduce((b, p) => b + p.defs.length, 0), 0);
  ok("内置目录整份存下再读回来，车间 / 工序 / 不良描述一条不差（" + n + " 条）", X.ipqcCatCheck(cat) === "" && X.ipqcCatApply(JSON.parse(JSON.stringify(cat))) && snap(X) === before && n > 300);
  const { catalogOk } = await import("./qc-worker/src/ipqc-catalog.js");
  ok("  服务端也收", catalogOk(JSON.parse(JSON.stringify(cat))));
  const c2 = JSON.parse(JSON.stringify(cat)); c2.ws[0].procs[0].off = 1; c2.ws[0].procs[1].defs[0].off = 1; c2.ws.push({ zh: "枕头车间", id: "Bantal", en: "Pillow", off: 0, procs: [{ zh: "灌装", id: "Isi", en: "Filling", off: 0, defs: [{ zh: "克重不足", id: "Berat kurang", en: "Underweight", off: 0 }] }] });
  ok("新加的车间、工序、不良描述用得上", X.ipqcCatApply(c2) && X.IPQC_WS.length === 3 && X.IPQC_ALL_PROCS.includes("灌装") && X.ipqcDefectsOf("枕头车间", "灌装")[0][0] === "克重不足");
  const off = c2.ws[0].procs[1].defs[0].zh, opt = (cur) => X.ipqcDescOptions("弹簧床垫车间", "缝纫", cur);
  ok("停用的不良描述不再出现；以前记录里填着的还在", !opt("").includes('value="' + off + '"') && opt(off).includes('value="' + off + '" selected'));
  ok("  停用的工序仍在筛选里，标着停用", X.IPQC_ALL_PROCS.includes("围边") && X.IPQC_WS[0].procs[0][3] === true);
  const bad = [["空的", null], ["没有车间", { ws: [] }], ["全部停用", { ws: cat.ws.map((w) => ({ ...w, off: 1 })) }], ["车间重名", { ws: [cat.ws[0], cat.ws[0]] }], ["名字空着", { ws: [{ zh: " ", procs: [] }, ...cat.ws] }], ["名字带竖线", { ws: [{ ...cat.ws[0], zh: "a|b" }] }], ["名字前后有空格", { ws: [{ ...cat.ws[0], zh: " a" }] }], ["缺工序", { ws: [{ zh: "a" }] }], ["缺不良", { ws: [{ zh: "a", procs: [{ zh: "b" }] }] }], ["不良重名", { ws: [{ zh: "a", procs: [{ zh: "b", defs: [{ zh: "c" }, { zh: "c" }] }] }] }], ["译文太长", { ws: [{ zh: "a", id: "x".repeat(161), procs: [{ zh: "b", defs: [] }] }] }], ["车间太多", { ws: Array.from({ length: 41 }, (_, i) => ({ zh: "车" + i, procs: [{ zh: "b", defs: [] }] })) }], ["工序重名", { ws: [{ zh: "a", procs: [{ zh: "b", defs: [] }, { zh: "b", defs: [] }] }] }], ["工序带竖线", { ws: [{ zh: "a", procs: [{ zh: "b|c", defs: [] }] }] }], ["英语太长", { ws: [{ zh: "a", en: "x".repeat(161), procs: [{ zh: "b", defs: [] }] }] }], ["译文不是文字", { ws: [{ zh: "a", id: {}, procs: [{ zh: "b", defs: [] }] }] }]];
  const s0 = snap(X), wrong = bad.filter(([, c]) => catalogOk(c) || (X.ipqcCatApply(c), snap(X) !== s0)).map((x) => x[0]);
  ok("残缺的目录：服务端不收，页面也不用、继续用手上那份", wrong.length === 0, wrong.join());
  const I = make("id", [["跳线", "Benang Lompat"], ["线头", "旧"]]), c3 = I.ipqcCatNow(); c3.ws.forEach((w) => w.procs.forEach((p) => p.defs.forEach((d) => { if (d.zh === "跳线") d.id = "Benang Loncat"; }))); c3.ws[0].procs[0].defs.push({ zh: "新不良", id: "NG Baru", en: "", off: 0 }); I.ipqcCatApply(c3);
  ok("印尼语：改过的译文盖掉词典，没改的不动，新加的补进去", I.I18N.get("跳线") === "Benang Loncat" && I.I18N.get("线头") === "旧" && I.I18N.get("新不良") === "NG Baru");
  const D = make("en", [["缝纫", "Sewing"], ["合格", "Pass"]]), c4 = D.ipqcCatNow(), sew = (i) => c4.ws[i].procs.find((p) => p.zh === "缝纫"); sew(0).en = "Sewing SPRING"; sew(1).en = "Sewing FOAM"; c4.ws[0].procs[0].defs.push({ zh: "合格", id: "", en: "Zzz", off: 0 }); D.ipqcCatApply(c4);
  ok("英语：两个车间的同名工序各用各的译文；新名字跟界面词重名时不动界面", D.tProc("弹簧床垫车间", "缝纫") === "Sewing SPRING" && D.tProc("海绵床垫车间", "缝纫") === "Sewing FOAM" && D.I18N.get("合格") === "Pass");
  const nm = (id, en, zh) => ({ zh, id, en, off: 0 }), F = make("en", [["缝纫", "Sewing"], ["包装", "Packing"], ["测试", "Test"], ["跳线", "Skipped"]]), c6 = F.ipqcCatNow(), before6 = JSON.stringify([...F.I18N]); c6.ws.push({ ...nm("", "Pillow", "枕头车间"), procs: [{ ...nm("", "Pillow packing", "包装"), defs: [nm("", "Skipped (pillow)", "跳线")] }, { ...nm("", "Weighing", "测试"), defs: [] }] }); F.ipqcCatApply(c6);
  ok("英语：新车间给同名工序、不良填的译文，不串到别的车间", F.tProc("弹簧床垫车间", "包装") === "Packing" && F.tProc("枕头车间", "包装") === "Pillow packing" && F.I18N.get("包装") === "Packing" && F.I18N.get("跳线") === "Skipped" && F.ipqcDescOptions("枕头车间", "包装", "").includes("Skipped (pillow)") && F.ipPair(F.IPQC_WS[2].procs[1]) === "Weighing" && F.I18N.get("测试") === "Test");
  ok("  跨车间的筛选把几种译法并列", F.tProcAny("包装") === "Packing / Pillow packing" && F.tProcAny("缝纫") === "Sewing");
  c6.ws.pop(); c6.ws[0].en = "Spring X"; F.ipqcCatApply(c6); const on6 = F.I18N.get("弹簧床垫车间"); c6.ws[0].en = ""; F.ipqcCatApply(c6); ok("  译文清空以后恢复原来的，不用刷新", on6 === "Spring X" && JSON.stringify([...F.I18N]) === before6);
  const lk = (list) => X.ipqcSetLike(list, ["procs", "defs"]), kw = (zh, k, procs = []) => ({ zh, _k: k, procs }), srv = await import("./qc-worker/src/ipqc-catalog.js"), same2 = ["枕头 车间", "Ａ（内）", "a(内)", "枕\u200b头", "测试"].every((z) => srv.sameName(z) === X.ipqcSame(z));
  ok("只差空格、全角半角、大小写的新名字拦下来，存过的不追究，两边规则一样", lk([kw("枕头车间", 1), kw("枕头 车间")]) && lk([kw("甲", 1, [{ zh: "A(内)", _k: 1, defs: [] }, { zh: "a（内）", defs: [] }])]) && !lk([kw("枕头车间", 1), kw("枕头 车间", 1), kw("乙")]) && same2);
  ok("目录里没有的车间，不拿别的车间的工序顶上", X.ipqcProcsOf("没见过的车间").length === 0 && X.ipqcProcsOf("").length > 0);
  const J3 = make("id"), c5 = J3.ipqcCatNow(), def = (id) => ({ zh: "新不良2", id, en: "", off: 0 }); c5.ws[0].procs[0].defs.push(def("Satu")); J3.ipqcCatApply(c5); c5.ws[0].procs[0].defs[c5.ws[0].procs[0].defs.length - 1].id = "Dua"; J3.ipqcCatApply(c5); ok("新译文再改一次，不用刷新就生效", J3.I18N.get("新不良2") === "Dua");
  const M = X.ipqcSetMerge, base = X.ipqcCatNow(), mine = JSON.parse(JSON.stringify(base)), theirs = JSON.parse(JSON.stringify(base)), nw = (zh) => ({ zh, id: "", en: "", off: 0, procs: [] });
  mine.ws[0].en = "我的"; mine.ws[0].procs[1].off = 1; mine.ws.push(nw("我加的")); theirs.ws[1].en = "别人的"; theirs.ws[0].procs[0].defs[0].off = 1; theirs.ws.push(nw("别人加的")); M(base, mine, theirs);
  ok("两个管理员都改了：合起来一样不少", theirs.ws[0].en === "我的" && theirs.ws[0].procs[1].off === 1 && theirs.ws[1].en === "别人的" && theirs.ws[0].procs[0].defs[0].off === 1 && theirs.ws.slice(-2).map((w) => w.zh).join() === "别人加的,我加的");
  const R = vm.runInNewContext(rulesSrc + ";typeRule('ipqccat')", {}); ok("设置只剩空壳时重新下载", R.hollow({}) && !R.hollow({ cat: 1 }));
  const FU = vm.runInNewContext(cut("const ipqcCatFull=", "function ipqcCatUse(") + ";ipqcCatFull"); ok("内容跟版本号对不上的（旧页面同步过）不拿来用", FU({ updatedAt: 5, ipqccat: { at: 5 } }) && !FU({ updatedAt: 6, ipqccat: { at: 5 } }) && !FU({ updatedAt: 6 }) && !FU(null));
  const E = make("en"); E.ipqcCatApply(c2); ok("英语：新加的车间、工序、不良描述都有译文", ["枕头车间", "灌装", "克重不足"].map((k) => E.I18N.get(k)).join() === "Pillow,Filling,Underweight");
}

console.log("\n— 板块规则 —");
{
  const X = vm.runInNewContext(rulesSrc + ";({ RULES, TYPE_RULE, typeRule, typesWith, keys: [...new Set(RULES.flatMap(b=>b.keys||[]))] })", {});
  const same = (a, b) => [...a].sort().join() === [...b].sort().join();
  ok("不是检验报告的类型", same(X.typesWith("notReport"), ["labstd", "iqcmat", "ipqcmat", "notice", "struct", "structjob", "structagent", "retain", "ncrcfg", "ncr", "ipqccat"]), X.typesWith("notReport").join());
  ok("照片可以只留服务器那份的类型", same(X.typesWith("photos"), ["fqc", "oqc", "cfr1633", "iqc", "lab", "rollus", "rolleu", "comprec", "ncr"]), X.typesWith("photos").join());
  ok("itemNo / po 是抄过来的类型", same(X.typesWith("copyNo"), ["lab", "iqc", "oqc", "ipqc"]), X.typesWith("copyNo").join());
  ok("随记录上传的数据键", same(X.keys, ["lab", "std", "iqc", "mat", "oqc", "ipqc", "cfr1633", "roll", "notice", "structjob", "structagent", "retain", "ncr", "ncrcfg", "ipqccat"]), X.keys.join());
  const all = Object.keys(X.TYPE_RULE), rep = all.filter((t) => !X.TYPE_RULE[t].notReport);
  ok("检验记录都写了索引字段和自动字段", rep.every((t) => X.TYPE_RULE[t].index && X.TYPE_RULE[t].auto), rep.join());
  const w = readFileSync(new URL("./qc-worker/src/record-types.js", import.meta.url), "utf8"), i = w.indexOf("const SYNC_TYPES = new Set(["), types = [...w.slice(i, w.indexOf("]", i + 30)).matchAll(/"(\w+)"/g)].map((m) => m[1]);
  ok("每个类型服务端都登记了（SYNC_TYPES）", types.length > 9 && all.every((t) => types.includes(t)), all.filter((t) => !types.includes(t)).join());
  const h = (t, m) => X.typeRule(t).hollow(m);
  ok("处理单 / 流程设置只剩空壳时重新下载", h("ncr", {}) && h("ncr", { nc: { st: "" } }) && !h("ncr", { nc: { st: "open" } }) && h("ncrcfg", { cfg: 0 }) && !h("ncrcfg", { cfg: 1 }) && !X.typeRule("fqc").hollow);
  /* 上传照片、页面切换、首页、搜索（2026-12-28） */
  const S = vm.runInNewContext(rulesSrc + ";({ RULES, SCREENS })", {}), keys = Object.keys(S.SCREENS);
  ok("每个板块的页面都登记了", same(keys, ["lab", "iqc", "oqc", "ipqc", "fqc", "cfr1633", "comprec", "rollus", "rolleu", "struct", "ncr"]) && keys.every((k) => /^#\w+$/.test(S.SCREENS[k].box) && src.includes('id="' + S.SCREENS[k].box.slice(1) + '"')), keys.join());
  const mods = [...src.slice(src.indexOf("const MODULES=["), src.indexOf("\n];", src.indexOf("const MODULES=["))).matchAll(/\bid:"(\w+)"/g)].map((m) => m[1]);
  ok("板块清单里的都有 enter，其余的都有 go", mods.length === 6 && keys.every((k) => !!S.SCREENS[k][mods.includes(k) ? "enter" : "go"] && !S.SCREENS[k][mods.includes(k) ? "go" : "enter"]), mods.join());
  const pb = S.RULES.filter((b) => Object.values(b.types).some((t) => t.photos));
  ok("有照片的板块都登记了页面、开着的那条、重画照片格", pb.length === 7 && pb.every((b) => b.box && b.open && b.slot) && S.RULES.filter((b) => b.slot).length === 7);
  ok("检验日期是哪个字段", rep.every((t) => (X.typeRule(t).day || "date") === ({ fqc: "inspDate", iqc: "date", ipqc: "date", oqc: "date" }[t] || "testDate")));
  ok("滚压 / 压缩恢复测试不进检验统计", same(X.typesWith("noStats"), ["comprec", "rollus", "rolleu"]) && same(X.typesWith("ngOf"), ["lab"]) && same(X.typesWith("pieces"), ["ipqc"]));
  const ng = (t, m) => X.typeRule(t).ng(m);
  ok("制程不良率四舍五入到 0.1% 后超过 5% 才算不合格", !ng("ipqc", { qty: "1000", bad: 50 }) && !ng("ipqc", { qty: "10000", bad: 504 }) && ng("ipqc", { qty: "10000", bad: 505 }) && !ng("ipqc", { qty: "", bad: 3 }) && ng("cfr1633", { ftVerdict: "不合格" }) && !ng("cfr1633", { ftVerdict: "合格" }));
  /* 启动、切换淡入、记录表的高度和点选、从问答里打开（2026-12-28） */
  const el = (sel) => sel.split(" ")[0], has = (sel) => /^#[\w-]+$/.test(el(sel)) && src.includes('id="' + el(sel).slice(1) + '"'), boxed = S.RULES.filter((b) => b.box);
  const cls = (sel) => (sel.match(/\.[\w-]+/g) || []).every((c) => new RegExp('class="[^"]*(?<![\\w-])' + c.slice(1) + '(?![\\w-])').test(src));
  ok("清单里的板块都写了打开网站时先露出哪一屏", mods.every((k) => typeof S.SCREENS[k].land === "function") && keys.every((k) => mods.includes(k) || !S.SCREENS[k].land));
  ok("每个板块都登记了记录表和要收住高度的表格框", boxed.length === 9 && boxed.every((b) => (b.list === ".nc-lwrap" || has(b.list)) && b.fit.length && b.fit.every((f) => has(f) && cls(f))) && S.RULES.flatMap((b) => b.fit || []).length === 14, boxed.map((b) => b.list).join());
  ok("记录表能点选的板块：表、提交按钮都在页面里", boxed.every((b) => ["#struct", "#ncr"].includes(b.box) ? !b.row : !!(b.row && has(b.row.table) && has(b.row.lock) && b.open && b.row.load && b.row.key)));
  ok("打开网站时要做一次的：实验室补编号、装柜补字段、不合格处理读角标", same(S.RULES.filter((b) => b.boot).map((b) => b.box), ["#lab", "#oqc", "#ncr"]));
  ok("不在清单里的板块，从问答里打开记录都另写了", keys.every((k) => mods.includes(k) !== !!X.typeRule(k).openRec));
  /* 同步前后、多标签页（2026-12-28） */
  const bx = (l) => l.map((b) => b.box);
  ok("每个板块都登记了同步徽标，页面里都有", boxed.every((b) => /^#\w+$/.test(b.badge || "") && has(b.badge)) && new Set(boxed.map((b) => b.badge)).size === 9, boxed.map((b) => b.badge).join());
  ok("别的标签页改了、服务端盖下来要重读：七个检验和测试板块；处理单、结构图不在内", same(bx(S.RULES.filter((b) => b.reopen)), ["#mod", "#lab", "#iqc", "#ipqc", "#oqc", "#cfr1633", "#roll"]) && boxed.every((b) => ["#struct", "#ncr"].includes(b.box) ? !b.reopen : !!(b.reopen && b.open)));
  ok("同步完各板块自己要做的：成品、制程（工序设置）、不合格处理；对钟只有不合格处理", same(bx(S.RULES.filter((b) => b.synced)), ["#mod", "#ipqc", "#ncr"]) && same(bx(S.RULES.filter((b) => b.clock)), ["#ncr"]));
  ok("观察者能传的只有不合格处理单（服务端 viewerNcrWrite 也只放这一种）", same(X.typesWith("viewer"), ["ncr"]));
  {
    const lost = Object.assign({}, ...S.RULES.map((b) => b.lost)), why = ["nctaken", "ncno", "nceng", "ncbad", "ncfull"];
    ok("处理单没存上去的五种原因都有话说，印尼语和英语都有译文", same(Object.keys(lost), why) && Object.values(lost).every((t) => src.split('"' + t + '":').length === 3), "两份词典都要有这句的译文");
    const i = src.indexOf("const unsent = "), j = src.indexOf("async function runSync(){", i), cx = vm.createContext({ typeRule: X.typeRule, V: false, WHO: null });
    vm.runInContext("const isViewer=()=>V;" + src.slice(i, j) + "globalThis.f=[unsent,maySend];", cx);
    const [un, may] = cx.f, m = (t) => ({ type: t }), as = (v, w) => { cx.V = v; cx.WHO = w; return ["fqc", undefined, "iqc", "ncr", "ncrcfg"].map((t) => +may(m(t))).join(""); };
    ok("谁能传：检验员和管理员都能；个人观察者只能传处理单；共用观察者一条不传", as(false, null) === "11111" && as(false, { username: "a" }) === "11111" && as(true, { username: "a" }) === "00010" && as(true, null) === "00000");
    ok("没传上去的：改动时间和上次传的对不上，或照片没传完", un({ updatedAt: 2, syncedAt: 1 }) && un({ updatedAt: 1 }) && !un({ updatedAt: 1, syncedAt: 1 }) && un({ updatedAt: 1, syncedAt: 1, photoPending: 1 }) && !un({}));
  }
  const D = S.RULES.find((b) => b.box === "#ncr").drawn;
  ok("处理单的记录表要等表身，没画出来不算画好", vm.runInNewContext("(" + D + ")", { NC_VIEW: "list" })(null, true) === false && vm.runInNewContext("(" + D + ")", { NC_VIEW: "list" })({}, true) === true && vm.runInNewContext("(" + D + ")", { NC_VIEW: "det", $: () => ({ firstElementChild: {} }) })(null, true) === true);
  ok("认不出的类型拿到空规则", Object.keys(X.typeRule("没有这种")).length === 0 && Object.keys(X.typeRule("toString")).length === 0);
}

/* ── 阻燃的测试类别：索引、筛选、报告同一个口径 ── */
console.log("\n— 阻燃：测试类别 —");
{
  const at = src.indexOf('const FT_KIND_DEF='), end = src.indexOf("\n", src.indexOf("const ftKindOf", at));
  const K = vm.runInContext(src.slice(at, end) + "; ftKindOf", vm.createContext({}));
  ok("没选过的按留样观察算，选过的照选的", K({}) === "留样观察" && K({ cfr1633: { rpt: {} } }) === "留样观察" && K({ cfr1633: { rpt: { kind: "研发筛选" } } }) === "研发筛选");
  const opts = (s) => [...(s || "").split("</select>")[0].matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]).filter(Boolean).join(), opt = (tag) => opts(src.split(tag)[1]);
  const want = "研发筛选,首件确认,留样观察", two = src.split('data-ftr="kind">').slice(1);
  ok("测试信息、报告信息、记录表、数据分析的类别选项一致", two.length === 2 && two.every((s) => opts(s) === want) && opt('id="ftrec-kind">') === want && opt('id="ftd-kind">') === want);
}

/* ── isBlankReport：配置记录永远不能被判成空壳 ─────────────────────────
   2026-09-08 线上事故：加公告（type:"notice"）时，isBlankReport 和 cleanupBlanks
   里那两份**各自硬写的**配置类型清单都没跟着加。公告记录没有 fields、没有照片、
   AUTO_FIELDS 里也查不到，一路走到底被判成空白 —— 满 BLANK_TTL（1 小时）就被
   cleanupBlanks 清掉，而且 syncedAt>0 时连服务端一起 DELETE。
   现场表现：昨天发的公告第二天全没了，payload 被清空、救不回来。
   现在两处都改成读 CFG_TYPES，这里钉住它。 */
console.log("\n— isBlankReport：配置记录不算空壳 —");
{
  const cfgAt = src.indexOf("const CFG_TYPES=");
  const cfgEnd = src.indexOf("\n", cfgAt);
  const fnAt2 = src.indexOf("function isBlankReport(rec){");
  const end2 = src.indexOf("\n}\n", fnAt2);
  if (cfgAt < 0 || fnAt2 < 0 || end2 < 0) {
    ok("切得出 isBlankReport", false, "源文件标记变了，先改切片逻辑");
  } else {
    /* rlHasData 是滚压测试板块的函数，依赖 ROLL_DEF_BASIS / CR_STORE 一串常量；这里只验
       isBlankReport 本身，给一个最简桩：rec.roll 里有任何值就算有数据 */
    const ctx = vm.createContext({ lnum: v => Number(v) || 0,
      rlHasData: rec => Object.values((rec && rec.roll) || {}).some(v => String(v == null ? "" : v).trim()) });
    vm.runInContext(rulesSrc + src.slice(cfgAt, cfgEnd) + "\n" + src.slice(fnAt2, end2 + 2), ctx);
    const blank = (type, extra) => Object.assign(
      { type, fields: {}, photos: {}, photoOps: {}, caps: {}, flags: {}, fits: {} }, extra || {});

    /* 出事的那一条 */
    ok("公告记录不算空壳（否则满 1 小时被连服务端一起删）",
       ctx.isBlankReport(blank("notice", { notice: [{ id: "n1", text: "公告", at: 1 }] })) === false);
    /* 连正文都空的公告记录也不能收 —— 它仍然是配置记录，判据是 type 不是内容 */
    ok("空的公告记录也不算空壳", ctx.isBlankReport(blank("notice")) === false);
    /* 原有三类不能因为改用 CFG_TYPES 而回归 */
    for (const t of ["labstd", "iqcmat", "ipqcmat"])
      ok(t + " 仍然不算空壳", ctx.isBlankReport(blank(t)) === false);

    /* 反面：真空壳还得能被认出来，否则这组断言是假的 */
    ok("真·空白 fqc 仍然判为空壳",
       ctx.isBlankReport(blank("fqc", { fields: { inspDate: "08/09/2026" } })) === true);
    ok("填过字的 fqc 不算空壳",
       ctx.isBlankReport(blank("fqc", { fields: { itemNo: "A-1" } })) === false);
    ok("还没编号、也没有车间 / 供应商的处理单不算空记录", ctx.isBlankReport(blank("ncr", { fields: { itemNo: "", po: "" }, ncr: { no: "", status: "open" } })) === false);
    ok("已提交锁定的绝不算空壳",
       ctx.isBlankReport(blank("fqc", { locked: 1 })) === false);

    /* ── 六个板块的自动清理都不能被这次改动影响 ──────────────────────
       改的是共用函数，集合从 {labstd,iqcmat,ipqcmat} 变成多一个 notice。
       理论上只多挡一种 type，但「理论上」不算数：每个板块各验一对
       —— 只有建记录时自动填的那几格 → 仍然清得掉；人动过一下 → 保得住。
       任何一条翻了，就是把别的板块的空壳清理弄坏了。 */
    const CASES = [
      ["fqc",     { inspDate: "08/09/2026" },                    { desc: "床垫" }],
      ["lab",     { testDate: "08/09/2026", itemNo: "M1", po: "B1" }, { inspector: "阿明" }],
      ["iqc",     { date: "08/09/2026", itemNo: "M1", po: "供应商" },  { inspector: "阿明" }],
      ["ipqc",    { date: "08/09/2026", itemNo: "车间", po: "工序" },   { qty: "100" }],
      ["oqc",     { date: "08/09/2026" },                        { container: "CONT-1" }],
      ["cfr1633", { testDate: "08/09/2026", itemNo: "M1", po: "P1" },  { sku: "S-1" }],
    ];
    for (const [type, autoOnly, touched] of CASES) {
      ok(type + "：只有自动填的字段 → 仍判为空壳（清理照常）",
         ctx.isBlankReport(blank(type, { fields: autoOnly })) === true);
      ok(type + "：人动过一格 → 保得住",
         ctx.isBlankReport(blank(type, { fields: Object.assign({}, autoOnly, touched) })) === false);
    }
    /* 各板块存在 fields 之外的内容也要继续保护住 */
    ok("lab：有读数就保得住",
       ctx.isBlankReport(blank("lab", { fields: { testDate: "08/09/2026" },
                                        lab: { v: { density: ["21.5", "", ""] } } })) === false);
    ok("ipqc：有不良明细就保得住",
       ctx.isBlankReport(blank("ipqc", { fields: { date: "08/09/2026" },
                                         ipqc: { defects: [{ model: "", desc: "起皱", n: 2 }] } })) === false);
    ok("oqc：勾了检查项就保得住",
       ctx.isBlankReport(blank("oqc", { fields: { date: "08/09/2026" },
                                        oqc: { checks: { c1: { r: "ok" } } } })) === false);
    ok("iqc：检查项开了就保得住",
       ctx.isBlankReport(blank("iqc", { fields: { date: "08/09/2026" },
                                        iqc: { items: { i1: { on: true } } } })) === false);
    ok("有照片就保得住",
       ctx.isBlankReport(blank("fqc", { fields: { inspDate: "08/09/2026" },
                                        photos: { p1: {} } })) === false);
    /* 2026-12-19：照片只在服务器上（本机没下载 / 7 天清理收掉了）也是有内容 */
    ok("照片只在服务器上（serverPhotos）也保得住",
       ctx.isBlankReport(blank("lab", { fields: { testDate: "08/09/2026" },
                                        serverPhotos: { lph_1: { updatedAt: 5, size: 9 } } })) === false);
    ok("阻燃只填了报告信息格（cfr1633.rpt）也保得住",
       ctx.isBlankReport(blank("cfr1633", { fields: { testDate: "08/09/2026" },
                                            cfr1633: { rpt: { client: "Walmart" } } })) === false);
    ok("阻燃报告信息格全是空串 → 仍判空壳",
       ctx.isBlankReport(blank("cfr1633", { fields: { testDate: "08/09/2026" },
                                            cfr1633: { rpt: { client: "  " } } })) === true);
  }
}

const cutSrc = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j) + "\n"; };
/* ── pushOne：照片待办 ─────────────────────────────────────────────
   2026-11-24：删完照片马上「提交并锁定」，屏幕上开着的那份把旧待办写回库，锁定之后每轮重试、
   每轮 403。两条都要盯住：做完的待办从开着的那份里也清掉；锁定后删除被拒就放弃。 */
console.log("\n— pushOne 照片待办 —");
{
  const a = src.indexOf("let ROLE_TOLD=false;"), b = src.indexOf("\n}\n", src.indexOf("async function pushOne(rec){"));
  ok("能从源文件切出 pushOne", a > 0 && b > a);
  const mkRec = (ops, photos = {}) => ({ id: "r1", type: "oqc", updatedAt: 100, syncedAt: 100, fields: {}, locked: 0,
    photos, photoOps: { ...ops }, photoAt: {}, serverPhotos: {}, photosChecked: true });
  const clone = (r) => ({ ...r, photos: { ...r.photos }, photoOps: { ...r.photoOps }, photoAt: { ...r.photoAt }, photoFill: { ...r.photoFill }, fields: { ...r.fields } });
  const run = async (store, open, reply, during, o = {}) => {
    const ctx = vm.createContext({ UP_NEXT: new Map(), UP_WAIT: new Map(), upGot() {}, rptNoAsk: () => "", upMark() {}, lockRepaint() {}, upSettle() {}, Set, Map, setTimeout, clearTimeout, console, REC_GONE: new Set(o.gone || []), late: [], delHas: () => false, delLate: (r) => ctx.late.push([r.id, r.updatedAt]), CFG_TYPES: ["pmat"], reopened: [], deleted: [], calls: [], said: [], WHO: { username: "ani" },
      isBlankReport: () => !!o.blank, isViewer: () => false, tr: (x) => x, toast: (m) => ctx.said.push(m), tabTell: () => {}, scheduleSync: () => {}, hydratePhotos: async () => { ctx.hyd = 1; }, photoRepaint: (id, x) => ctx.said.push("画 " + x), PHOTO_ASK: new Map(), PHOTO_LIST_OK: new Set(), PHOTO_LIST_AT: new Map(),
      dbGet: async () => store.rec, dbPut: async (r) => { store.rec = clone(r); }, dbDelete: async (id) => { ctx.deleted.push(id); store.rec = null; }, recReopen: async (id) => { ctx.reopened.push(id); }, SYNC: { err: null }, LOST: [], CLOCK_HELD: false, CLOCK_BAD: false, R: null, LR: null, IR: null, PR: null, FT: null, RL: null, NC: null, OR: open,
      payloadOf: (r) => ({ fields: r.fields }), photosOf: (rows) => Object.fromEntries((rows || []).filter((p) => !p.deleted).map((p) => [p.slot, p])), Object, String, Number, Math, JSON, Date, Promise, encodeURIComponent,
      $: () => ({ hidden: true }), adoptServer: (f) => ({ fields: f.fields || {}, updatedAt: f.updatedAt, syncedAt: f.updatedAt }),
      api: async (p, o) => { ctx.calls.push(((o || {}).method || "GET") + " " + p.replace("/api/", "")); if (during) during(p, o, ctx); const r = reply(p, o); if (r.status > 0) { const e = new Error("x"); e.status = r.status; e.info = r.info; throw e; } return { json: async () => r }; },
      patchRec: async (id, fn) => { if (!store.rec) return null; fn(store.rec); return store.rec; },
      recSwap: async (id, fn) => { const x = fn(store.rec || undefined); if (x) store.rec = clone(x); return x || null; } });
    vm.runInContext(rulesSrc + cutSrc("const SAVE_PEND=new Map();", "/* 同一个浏览器开了两个标签页") + cutSrc("function recRevive(rec, at){", "/* 收到别人的删除") + src.slice(a, b + 2), ctx);
    try { await vm.runInContext("pushOne", ctx)(clone(store.rec)); } catch (e) { ctx.thrown = e; }
    return ctx;
  };
  let store = { rec: mkRec({ s16: "del", s17: "del" }) }, open = clone(store.rec);
  await run(store, open, () => ({ status: 0, ok: 1 }));
  ok("删成功：库里待办清掉", !Object.keys(store.rec.photoOps).length);
  ok("删成功：屏幕上开着的那份也清掉（提交时不会写回去）", !Object.keys(open.photoOps).length, JSON.stringify(open.photoOps));

  store = { rec: mkRec({ s1: "put" }, { s1: { size: 10 } }) }; open = clone(store.rec);
  await run(store, open, () => ({ updatedAt: 777 }));
  ok("传成功：开着的那份也清掉，并记下服务端版本", !("s1" in open.photoOps) && open.photoAt.s1 === 777);

  store = { rec: mkRec({ s1: "put" }, { s1: { size: 10 } }) }; open = clone(store.rec);
  await run(store, open, () => ({ updatedAt: 777 }), () => { open.photos.s1 = { size: 99 }; });
  ok("上传期间重拍了一张：开着的那份待传标记留着（新图不能丢），服务器那一格的版本照记", open.photoOps.s1 === "put" && open.photoAt.s1 === 777);

  store = { rec: mkRec({ s1: "del" }) }; open = clone(store.rec);
  await run(store, open, () => ({ ok: 1 }), () => { open.photoOps.s1 = "put"; open.photos.s1 = { size: 5 }; });
  ok("删除期间同一格重拍：开着的那份的待传标记留着", open.photoOps.s1 === "put");

  store = { rec: mkRec({ s1: "put" }, { s1: { size: 10 } }) }; open = { ...mkRec({ s1: "put" }), id: "other" };
  await run(store, open, () => ({ updatedAt: 777 }));
  ok("开着的是别的记录：不碰", open.photoOps.s1 === "put");

  store = { rec: mkRec({ s1: "del" }) }; open = clone(store.rec);
  let c = await run(store, open, () => ({ status: 403 }));
  ok("锁定后删除被拒（403）：放弃这次删除，不再重试", !("s1" in store.rec.photoOps) && !("s1" in open.photoOps));
  ok("  下次打开会重新问服务器照片清单（照片恢复显示），并提示一次已锁定",
     store.rec.photosChecked === false && open.photosChecked === false && c.LOST.length === 1 && c.LOST[0].why === "locked");

  store = { rec: mkRec({ s1: "put" }, { s1: { size: 10 } }) }; open = clone(store.rec);
  await run(store, open, () => ({ status: 403 }));
  ok("锁定后上传被拒（403）：待传标记照旧留着（照片不能丢）", store.rec.photoOps.s1 === "put" && open.photoOps.s1 === "put");

  /* ── 2026-12-23 审查后修的几处 ── */
  const dirty = (o = {}) => Object.assign(mkRec({ s1: "put", s2: "put" }, { s1: { size: 10 }, s2: { size: 20 } }), { updatedAt: 200, locked: 1, serverPhotos: { s1: { updatedAt: 50, size: 9 } }, photoAt: { s1: 50 } }, o);
  const srvS1 = { photos: [{ slot: "s1", updated_at: 50, size: 9 }] };
  const saved = (p, o) => !(o && o.method) ? srvS1 : p.includes("/photo/") ? { updatedAt: 200 } : { status: "saved" };
  const okRep = (p, o) => { const r = saved(p, o); return r.status ? { ...r, status: r.status } : r; };
  store = { rec: dirty() }; open = clone(store.rec);
  c = await run(store, open, okRep);
  ok("重拍再锁定：先换照片，再上锁，空格子的照片在后", c.calls.join() === "GET report/r1,PUT photo/r1/s1,PUT report/r1,PUT photo/r1/s2", c.calls.join());
  ok("  都传成了", !Object.keys(store.rec.photoOps).length && store.rec.syncedAt === 200 && open.syncedAt === 200);
  store = { rec: dirty() }; open = clone(store.rec);
  c = await run(store, open, (p, o) => p.includes("/s1") ? { status: 503 } : okRep(p, o));
  ok("  重拍的那张没传成：锁定先不上去，等下一轮", !c.calls.includes("PUT report/r1") && store.rec.syncedAt === 100 && store.rec.photoOps.s1 === "put", c.calls.join());
  /* 装柜「−」把后面的照片往前挪一格、再收最后一格（s3 → s2，删 s3） */
  const mv = () => dirty({ photos: { s1: { size: 11 }, s2: { size: 12 } }, photoOps: { s3: "del", s1: "put", s2: "put" }, photoAt: {}, serverPhotos: {} });
  store = { rec: mv() }; c = await run(store, clone(store.rec), okRep);
  ok("  挪过格子再锁定：先传完，再删最后一格，最后上锁", c.calls.join() === "GET report/r1,PUT photo/r1/s1,PUT photo/r1/s2,DELETE photo/r1/s3,PUT report/r1", c.calls.join());
  store = { rec: mv() }; c = await run(store, clone(store.rec), (p, o) => p.includes("/s2") ? { status: 503 } : okRep(p, o));
  ok("  挪过去的没传成：不删原来那格，也不上锁", !c.calls.some((x) => /^DELETE|PUT report/.test(x)) && store.rec.photoOps.s3 === "del" && store.rec.photoOps.s2 === "put", c.calls.join());
  store = { rec: dirty() }; open = clone(store.rec);
  c = await run(store, open, (p, o) => p.endsWith("report/r1") && o && o.method ? { status: 500 } : okRep(p, o));
  ok("  照片传完、记录没传上去：照片不用再传一遍", !!c.thrown && !store.rec.photoOps.s1 && !open.photoOps.s1 && store.rec.photoAt.s1 === 200 && store.rec.photoOps.s2 === "put" && store.rec.syncedAt === 100);
  store = { rec: dirty({ locked: 0, photoOps: {} }) }; open = clone(store.rec);
  c = await run(store, open, (p, o) => o && o.method ? { status: "saved", revived: true } : {});
  ok("保存把已删的记录恢复了：手上的照片全部重新上传", store.rec.photoOps.s1 === "put" && store.rec.photoOps.s2 === "put" && open.photoOps.s2 === "put" && !Object.keys(store.rec.photoAt).length && c.LOST[0].why === "revived");
  /* 恢复的那一刻就要排上重传：传第一张时收到通知去核对清单、或者中间断了，都不能把本机那几张当成别人删的 */
  store = { rec: dirty({ locked: 0, photoOps: { s2: "put" }, photoAt: { s1: 50 } }) }; open = clone(store.rec); let seen = null;
  c = await run(store, open, (p, o) => p.includes("/photo/") ? { status: 401 } : { status: "saved", revived: true }, (p) => { if (p.includes("/photo/") && !seen) seen = [store.rec.photoOps.s1, open.photoOps.s1]; });
  ok("  传第一张之前就已经排上，库里和开着的那份都是", seen && seen.join() === "put,put", JSON.stringify(seen));
  store = { rec: dirty({ locked: 0, photoOps: {}, photoAt: { s1: 50, s2: 50 } }) }; open = clone(store.rec);
  c = await run(store, open, (p, o) => o && o.method ? { status: "saved", gone: ["s2", "s9"] } : {});
  ok("上次恢复的回包丢了 / 别的设备先恢复的：服务器说缺哪几格就重传哪几格", store.rec.photoOps.s2 === "put" && open.photoOps.s2 === "put" && !store.rec.photoOps.s1 && !("s9" in store.rec.photoOps) && store.rec.photoAt.s1 === 50 && !("s2" in store.rec.photoAt) && !c.LOST.length, JSON.stringify(store.rec));
  store = { rec: dirty() }; open = clone(store.rec);
  c = await run(store, open, (p, o) => p.endsWith("report/r1") && o && o.method ? { status: "saved", revived: true } : okRep(p, o));
  ok("  锁定前先传的那张也跟着没了：这一轮再传一次", c.calls.filter((x) => x === "PUT photo/r1/s1").length === 2 && !Object.keys(store.rec.photoOps).length, c.calls.join());
  /* 补传的只填空格子：别人拍的新照片不盖，人删掉的不许回来，要删的先告诉服务器 */
  const hs = [], fill = (o) => dirty({ locked: 0, updatedAt: 100, photoOps: { s1: "put", s2: "put" }, photoFill: { s1: { n: 10, at: 50 }, s2: { n: 99, at: 50 } }, photoAt: {}, ...o });
  store = { rec: fill() }; open = clone(store.rec);
  c = await run(store, open, (p, o) => { hs.push(p.slice(-2) + (o.headers["x-fill"] || "") + "@" + o.headers["x-updated-at"]); return { status: "stale" }; });
  ok("补传的带上标记和照片原来的版本；同一格重拍过的按平常的传", hs.join() === "s11@50,s2@100", hs.join());
  ok("  补传没收：不说「已被其他人修改」，换回服务器那张", store.rec.photoAt.s1 === 0 && !store.rec.photoOps.s1 && store.rec.photosChecked === false && c.hyd === 1 && c.LOST.length === 1, JSON.stringify([store.rec, c.LOST]));
  store = { rec: fill({ photoOps: { s1: "put" } }) }; open = clone(store.rec);
  c = await run(store, open, () => ({ status: "dropped" }));
  ok("  人已经删掉的：本机那张也去掉，画面跟着更新", !store.rec.photos.s1 && !open.photos.s1 && !open.photoOps.s1 && c.said.join() === "画 s1" && !c.LOST.length, JSON.stringify([store.rec, c.said]));
  store = { rec: dirty({ photos: { s1: { size: 10 } }, photoOps: { s1: "put", s3: "del" } }) }; open = clone(store.rec);
  c = await run(store, open, (p, o) => !(o && o.method) ? { deleted: true, photos: [] } : p.endsWith("report/r1") ? { status: "saved", revived: true } : { updatedAt: 200 });
  ok("记录已删、本机又重拍又删过再锁定：先存记录，先删后传", c.calls.join() === "GET report/r1,PUT report/r1,DELETE photo/r1/s3,PUT photo/r1/s1" && !Object.keys(store.rec.photoOps).length, c.calls.join());
  store = { rec: dirty({ locked: 0, updatedAt: 100 }) }; open = clone(store.rec);
  c = await run(store, open, () => ({ status: "report_deleted", updatedAt: 900 }));
  ok("只剩照片没传、记录已被删：整条留住重传", store.rec.updatedAt > 900 && store.rec.updatedAt !== store.rec.syncedAt && store.rec.photoOps.s1 === "put" && c.calls.length === 1 && !c.deleted.length, JSON.stringify([c.calls, c.deleted]));
  store = { rec: dirty({ locked: 0 }) }; open = clone(store.rec);
  c = await run(store, open, okRep);
  ok("  没锁定的照旧：先记录后照片", c.calls[0] === "PUT report/r1", c.calls.join());

  store = { rec: dirty({ updatedAt: 100, photoOps: { s1: "put" } }) }; open = clone(store.rec);
  c = await run(store, open, () => ({ status: "kept", size: 9 }));
  ok("锁定后重拍、服务器没换：不当传成功，去下载服务器那张并提示", store.rec.photoAt.s1 === 0 && store.rec.photosChecked === false && c.LOST.map((x) => x.why).join() === "locked", JSON.stringify([store.rec.photoAt, c.LOST]));
  store = { rec: dirty({ updatedAt: 100, photoOps: { s1: "put" } }) }; open = clone(store.rec);
  c = await run(store, open, () => ({ status: "kept", size: 10, updatedAt: 90 }));
  ok("  大小一样 = 上次就传到了：当传完，不提示", store.rec.photoAt.s1 === 90 && !c.LOST.length && !store.rec.photoOps.s1);

  store = { rec: dirty({ locked: 0 }) }; open = clone(store.rec);
  c = await run(store, open, () => ({ status: 403, info: { error: "forbidden", role: "viewer" } }));
  ok("账号中途改成观察者：本机内容和待传照片都留着，不拿服务器的盖", !!c.thrown && c.calls.length === 1 && store.rec.updatedAt === 200 && store.rec.photoOps.s1 === "put" && c.said.length === 1 && !c.LOST.length, JSON.stringify([c.calls, c.said]));

  const del = (p, o) => o && o.method ? { status: "stale" } : { deleted: true, updatedAt: 5e12 };
  store = { rec: dirty({ locked: 0, photoOps: { s3: "del" }, fields: { po: "x" } }) }; open = clone(store.rec);
  c = await run(store, open, del);
  ok("服务器上已删、本机离线填了内容：留住，按更晚的时间重传，照片全部重传", store.rec.fields.po === "x" && store.rec.updatedAt > 5e12 && store.rec.updatedAt !== store.rec.syncedAt && store.rec.photoOps.s1 === "put" && store.rec.photoOps.s2 === "put" && c.calls.includes("DELETE photo/r1/s3") && !Object.keys(store.rec.photoAt).length, JSON.stringify(store.rec));
  ok("  开着的那份一起跟上，并说明", open.updatedAt > 5e12 && open.photoOps.s1 === "put" && c.LOST[0].why === "revived" && !c.reopened.length);
  store = { rec: dirty({ locked: 0 }) }; c = await run(store, clone(store.rec), del, null, { blank: true });
  ok("  本来就是空记录：跟着删", c.deleted.join() === "r1" && !c.LOST.length);
  store = { rec: dirty({ locked: 0, photoOps: {} }) }; c = await run(store, clone(store.rec), (p, o) => o && o.method ? { status: 403, info: { error: "locked" } } : { deleted: true, updatedAt: 5e12 });
  ok("  锁定后被管理员删掉：跟着删，不会没完没了地重传", c.deleted.join() === "r1" && c.LOST[0].why === "locked");

  store = { rec: dirty({ locked: 0, photoOps: {} }) }; open = clone(store.rec);
  c = await run(store, open, (p, o) => o && o.method ? { status: "stale" } : { updatedAt: 300, fields: { po: "别人" } }, (p, o, x) => {
    if (!(o && o.method)) { open.fields.po = "我刚填的"; open.updatedAt = 250; vm.runInContext("saveSoon", x)(open, 400); } });
  ok("收到别人版本时正在填：刚填的先写进库，不被盖掉", store.rec.fields.po === "我刚填的" && store.rec.updatedAt === 250 && !c.LOST.length, JSON.stringify(store.rec.fields));

  store = { rec: dirty({ locked: 0, photoOps: {} }) }; const store0 = store.rec.updatedAt; c = await run(store, null, okRep, () => { store.rec = null; }, { gone: ["r1"] });
  ok("上传途中在本机删掉：把刚传上去的那一版交给删除那边，服务器上也删掉", c.calls.join() === "PUT report/r1" && c.late.join() === "r1," + store0, JSON.stringify([c.calls, c.late]));
}

/* 打开记录时核对照片清单 / 收到删除（2026-12-23）：单独删的跟着删，跟着整条记录一起删的重传，分不清的不动 */
console.log("\n— 照片墓碑 —");
{
  const grab1 = (a) => { const i = src.indexOf(a); return src.slice(i, src.indexOf("\n}\n", i) + 3) + "\n"; };
  const run = async (o = {}) => {
    const mk = () => ({ id: "r1", type: o.type || "oqc", updatedAt: 200, syncedAt: 200, photos: { a: { size: 1 }, b: { size: 2 }, c: { size: 3 }, d: { size: 4 } }, photoOps: { d: "put" }, photoAt: { a: 50, b: 50, c: 50 }, serverPhotos: {}, photosChecked: true });
    let rec = mk(); const open = mk();
    const ctx = vm.createContext({ Object, Array, Map, Set, JSON, Date, Math, Promise, String, encodeURIComponent, SYNC: { enabled: true }, PHOTO_ASK: new Map(), PHOTO_LIST_OK: new Set(), PHOTO_LIST_AT: new Map(), PHOTO_FAILED: new Set(), PHOTO_LOADING: new Set(), CFG_TYPES: ["pmat"],
      R: null, OR: open, FT: null, IR: null, LR: null, RL: null, NC: null, PR: null, sched: 0, writes: 0, isViewer: () => !!o.viewer, photoOpenedMark() {}, photoRepaint() {}, oqcFitPn: () => false, isBlankReport: () => false, recStamp: () => Date.now(),
      scheduleSync() { ctx.sched++; }, saveFlush: async () => {}, dbGet: async () => rec, dbDelete: async () => { rec = null; }, recSwap: async (id, fn) => { const x = fn(rec || undefined); if (x) { rec = x; ctx.writes++; } return x || null; }, recQueue: async (id, fn) => fn(),
      patchRec: async (id, fn) => { fn(rec); ctx.writes++; return rec; },
      api: async () => ({ json: async () => ({ id: "r1", deleted: false, photos: [{ slot: "a", deleted: 1, size: -1, updated_at: 9 }, { slot: "b", deleted: 1, size: -2, updated_at: 9 }, { slot: "c", deleted: 1, size: 0, updated_at: 9 }, { slot: "d", deleted: 1, size: -1, updated_at: 9 }] }) }) });
    vm.runInContext(rulesSrc + cutSrc("function recRevive(rec, at){", "/* ── 16 CFR 1633 防火检测") + cutSrc("const photosOf = rows", "/* 服务端那份 → 本地记录") + grab1("async function hydratePhotos("), ctx);
    return { ctx, open, get rec() { return rec; } };
  };
  let t = await run(); await vm.runInContext("hydratePhotos", t.ctx)("r1");
  const good = (r) => !r.photos.a && r.photos.b && r.photoOps.b === "put" && r.photos.c && !r.photoOps.c && r.photos.d && r.photoOps.d === "put";
  ok("单独删的去掉；跟着记录删的留住并重传；分不清的、正等着传的不动", good(t.rec) && good(t.open) && t.rec.photoFill.b.at === 50 && !t.rec.photoFill.d && t.ctx.sched === 1, JSON.stringify([t.rec, t.open]));
  t = await run({ viewer: true }); await vm.runInContext("hydratePhotos", t.ctx)("r1");
  ok("  观察者：留着，但不排重传", t.rec.photos.b && !t.rec.photoOps.b && !t.ctx.sched);
  t = await run(); t.rec.updatedAt = 300; const peer = vm.runInContext("recPeerDeleted", t.ctx);
  await peer({ id: "r1", updated_at: 1000 }); const at1 = t.rec.updatedAt, w1 = t.ctx.writes;
  ok("收到删除、本机有没传的内容：留住，照片全部排上重传", at1 > 1000 && t.rec.photoOps.a === "put" && t.rec.photoOps.c === "put" && t.ctx.sched === 1);
  await peer({ id: "r1", updated_at: 1000 });
  ok("  同一条删除再收到：不反复改写、不反复排同步", t.rec.updatedAt === at1 && t.ctx.writes === w1 && t.ctx.sched === 1);
}

/* 自动清空记录：服务器上有的只让管理员的设备清 */
console.log("\n— cleanupBlanks 权限 —");
{
  const a = src.indexOf("async function cleanupBlanks(){"), b = src.indexOf("\n}\n", a);
  const run = async (admin, o = {}) => {
    const sent = [], gone = [], hdrs = [];
    const rows = [{ id: "synced", type: "ipqc", updatedAt: 1 }, { id: "local", type: "ipqc", updatedAt: 1 }];
    const ctx = vm.createContext({ R: null, LR: null, IR: null, OR: null, PR: null, FT: null, RL: null, NC: null, CFG_TYPES: [], BLANK_TTL: 1, Date, encodeURIComponent, String,
      SYNC: Object.assign({ enabled: true, err: null, stuck: 0, at: 1 }, o.sync || {}),
      navigator: { onLine: o.offline ? false : true }, isAdmin: () => admin, isBlankReport: () => true,
      metaAll: async () => rows, dbGet: async (id) => ({ id, updatedAt: 5, syncedAt: id === "synced" ? 5 : 0 }),
      dbDelete: async (id) => { gone.push(id); },
      api: async (p, opt) => { sent.push(p); hdrs.push((opt && opt.headers) || {});
        if (o.status) { const e = new Error("x"); e.status = o.status; throw e; } } });
    vm.runInContext(rulesSrc + src.slice(a, b + 2), ctx);
    await vm.runInContext("cleanupBlanks", ctx)();
    return { sent, gone, hdrs };
  };
  let r = await run(false);
  ok("检验员：不发删除请求，本机独有的空记录照清", r.sent.length === 0 && r.gone.join() === "local", JSON.stringify(r));
  r = await run(true);
  ok("管理员：照旧连服务器一起清", r.sent.length === 1 && r.gone.join() === "synced,local", JSON.stringify(r));
  /* 2026-12-19：判空用的是本机副本，只有同步完全成功时它才可信 */
  ok("  删除请求带上判空时那一版（x-updated-at）", r.hdrs[0]["x-updated-at"] === "5", JSON.stringify(r.hdrs));
  ok("  并标明是自动清理（x-blank）", r.hdrs[0]["x-blank"] === "1");
  r = await run(true, { status: 409 });
  ok("服务器那份更新（409）：本机也不删，下次同步拉回来", r.gone.join() === "local", JSON.stringify(r));
  r = await run(true, { sync: { err: "net" } });
  ok("这次同步失败：一条都不清", r.sent.length === 0 && r.gone.length === 0, JSON.stringify(r));
  r = await run(true, { sync: { stuck: 2 } });
  ok("有推不上去的记录：一条都不清", r.sent.length === 0 && r.gone.length === 0, JSON.stringify(r));
  r = await run(true, { sync: { at: 0 } });
  ok("这次打开还没成功同步过：一条都不清", r.sent.length === 0 && r.gone.length === 0, JSON.stringify(r));
  r = await run(true, { offline: true });
  ok("离线：服务器有的跳过（不只删本机那份），本机独有的照清", r.sent.length === 0 && r.gone.join() === "local", JSON.stringify(r));
  r = await run(true, { sync: { enabled: false, at: 0 } });
  ok("没有后端（单机副本）：本机独有的空壳照清，同步过的不只删本机那份", r.gone.join() === "local", JSON.stringify(r));
}

/* tx()：存储满时浏览器只中止事务，Promise 必须 reject，不能永远挂着（2026-12-19） */
console.log("\n— tx() 事务中止 —");
{
  const a = src.indexOf("async function tx(stores,mode,fn,again){"), b = src.indexOf("\n}\n", a);
  const qa = src.indexOf("let QUOTA_TOAST_AT=0;"), qb = src.indexOf("\n}\n", qa);
  ok("能切出 tx 和 quotaToast", a > 0 && b > a && qa > b && qb > qa);
  const toasts = [];
  const mkDb = (how) => ({ transaction: () => { const t = { objectStore: () => ({}) };
    setTimeout(() => { if (how === "abort") { t.error = { name: "QuotaExceededError" }; t.onabort && t.onabort(); }
                       else if (how === "ok") t.oncomplete(); }, 5); return t; } });
  const ctx = vm.createContext({ Date, setTimeout, Promise, toast: (m) => toasts.push(m), tr: (x) => x, db: null, dbp: null });
  vm.runInContext(src.slice(a, b + 2) + "\n" + src.slice(qa, qb + 2), ctx);
  ctx.db = async () => mkDb("abort");
  const res = await Promise.race([
    vm.runInContext("tx", ctx)("s", "readwrite", () => ({})).then(() => "resolved", (e) => "rejected:" + (e && e.name)),
    new Promise((r) => setTimeout(() => r("hung"), 300)),
  ]);
  ok("配额满、只触发 onabort → reject（原来永远挂着）", res === "rejected:QuotaExceededError", res);
  ok("  提示一次存储空间不足", toasts.length === 1, JSON.stringify(toasts));
  await vm.runInContext("tx", ctx)("s", "readwrite", () => ({})).catch(() => {});
  ok("  30 秒内再失败不重复弹", toasts.length === 1);
  ctx.db = async () => mkDb("ok");
  ok("正常完成照旧 resolve", (await vm.runInContext("tx", ctx)("s", "readonly", () => 42)) === 42);
}

/* 实验室标准表：本机没有时内置种子只放内存，不能以「现在」为版本落库盖服务器（2026-12-19） */
console.log("\n— 实验室标准表种子 —");
{
  const a = src.indexOf("let LAB_STD_SEEDED=false"), b = src.indexOf("/* ── a batch", a);
  ok("能切出 loadLabStd / saveLabStd", a > 0 && b > a);
  const mk = (o = {}) => {
    const puts = [], toasts = [];
    const ctx = vm.createContext({ Date, Array, LAB_STD: [], NC_CFG_ID: "__ncrcfg", LAB_STD_ID: "__labstd", LAB_SEED: [["M1", 25, 50, 40, 110, 7]],
      SYNC: Object.assign({ enabled: true, at: 0 }, o.sync || {}), isAdmin: () => o.admin !== false,
      dbGet: async () => o.local || null, dbPut: async (r) => { puts.push(r); }, scheduleSync: () => {},
      toast: (m) => toasts.push(m), tr: (x) => x });
    vm.runInContext(src.slice(a, b).replace(/^let /m, "var "), ctx);
    return { ctx, puts, toasts };
  };
  let t = mk();
  await t.ctx.loadLabStd();
  ok("本机没有：用种子，但不写库", t.ctx.LAB_STD.length === 1 && t.puts.length === 0, JSON.stringify(t.puts));
  ok("  没改过就离开标准表：不写库", (await t.ctx.saveLabStd()) === true && t.puts.length === 0);
  t.ctx.LAB_STD_DIRTY = true;
  ok("  改了种子、这次还没同步成功过：拒绝保存并提示", (await t.ctx.saveLabStd()) === false && t.puts.length === 0 && t.toasts.length === 1);
  t = mk({ sync: { at: 123 } });
  await t.ctx.loadLabStd(); t.ctx.LAB_STD_DIRTY = true;
  ok("同步成功过（服务器确实没有标准表）：改了种子照常保存", (await t.ctx.saveLabStd()) === true && t.puts.length === 1);
  ok("  保存后清掉改动标记", t.ctx.LAB_STD_DIRTY === false);
  t = mk({ local: { std: [{ m: "X" }] } });
  await t.ctx.loadLabStd(); t.ctx.LAB_STD_DIRTY = true;
  ok("本机有标准表、改过：保存（不受同步状态限制）", (await t.ctx.saveLabStd()) === true && t.puts.length === 1 && t.ctx.LAB_STD[0].m === "X");
  t = mk({ admin: false }); await t.ctx.loadLabStd(); t.ctx.LAB_STD_DIRTY = true;
  ok("非管理员：从不写库", (await t.ctx.saveLabStd()) === true && t.puts.length === 0);
}

console.log("\n— 换域名：旧地址先传完再跳（moveMaybe，2026-12-20）—");
{
  const a = src.indexOf('const MOVE_FROM="qc.prestova.workers.dev"');
  const fa = src.indexOf("async function moveMaybe(){", a);
  const b = src.indexOf("\n}\n", fa);
  if (a < 0 || fa < 0 || b < 0) { console.error("切不出 moveMaybe —— 标记变了"); process.exit(1); }
  const mv = src.slice(a, b + 2);
  /* 脚本最前面那段：读 # 后面的 qcmv= */
  const h0 = src.indexOf('try{ if(location.hash.indexOf("#qcmv=")===0){');
  const h1 = src.indexOf("} }catch(e){}", h0);
  const head = src.slice(h0, h1 + "} }catch(e){}".length);

  const mk = (o = {}) => {
    const t = { to: null, toasts: [], asked: null, store: { "qc-lang": "id", "qc-theme": "dark", "qc-other": "x" } };
    const ctx = vm.createContext({
      location: { hostname: o.host ?? "qc.prestova.workers.dev", hash: o.hash ?? "", replace: (u) => { t.to = u; } },
      SYNC: { enabled: true, err: o.err ?? null, pending: o.pending ?? 0 },
      navigator: { onLine: o.online ?? true },
      document: { hidden: !!o.hidden },
      localStorage: { getItem: (k) => (k in t.store ? t.store[k] : null) },
      fetch: async (u) => { t.asked = u; if (o.down) throw new TypeError("net"); return { ok: true, json: async () => (o.health ?? { app: "prestova-qc" }) }; },
      updSafe: () => o.safe ?? true,
      refreshPending: async () => { if (o.pendingAfter != null) ctx.SYNC.pending = o.pendingAfter; },
      syncTimer: null, syncInflight: null,
      toast: (m) => t.toasts.push(m), tr: (x) => x,
      JSON, encodeURIComponent, Object, String,
    });
    vm.runInContext(mv, ctx);
    t.run = () => vm.runInContext("moveMaybe()", ctx);
    t.ctx = ctx;
    return t;
  };
  let t = mk(); await t.run();
  ok("旧地址、都传完了、新地址通 → 跳到新地址", !!t.to && t.to.startsWith("https://prestova.app/#qcmv=") && t.asked === "https://prestova.app/api/health");
  {
    const o = t.to ? JSON.parse(decodeURIComponent(t.to.split("#qcmv=")[1])) : {};
    ok("  带上语言、深浅色，不带别的本机数据", o["qc-lang"] === "id" && o["qc-theme"] === "dark" && !("qc-other" in o));
  }
  t = mk({ hash: "#/fqc-123" }); await t.run();
  ok("  带上当前板块", !!t.to && JSON.parse(decodeURIComponent(t.to.split("#qcmv=")[1])).r === "#/fqc-123");
  t = mk({ pending: 3 }); await t.run();
  ok("还有 3 条没上传 → 不跳，提示一次", t.to === null && t.toasts.length === 1 && t.toasts[0].includes("3"));
  await t.run();
  ok("  下一轮还没传完 → 不再重复提示", t.toasts.length === 1 && t.to === null);
  t.ctx.SYNC.pending = 0; t.ctx.updSafe = () => true; await t.run();
  ok("  传完了、此刻不打断人 → 跳", !!t.to);
  t = mk({ err: "net" }); await t.run();
  ok("同步出错 → 不跳", t.to === null && t.asked === null);
  t = mk({ online: false }); await t.run();
  ok("离线 → 不跳", t.to === null);
  t = mk({ down: true }); await t.run();
  ok("新地址不通 → 不跳", t.to === null);
  t = mk({ health: { app: "something-else" } }); await t.run();
  ok("新地址回的不是这套系统（停放页之类）→ 不跳", t.to === null);
  t = mk({ host: "prestova.app" }); await t.run();
  ok("已经在新地址 → 什么都不做", t.to === null && t.asked === null);
  t = mk({ host: "ab12cd34-qc.prestova.workers.dev" }); await t.run();
  ok("版本预览地址 → 不跳", t.to === null);
  t = mk({ hidden: true }); await t.run();
  ok("页面在后台（拍照中）→ 不跳", t.to === null);
  t = mk({ safe: false }); await t.run();
  ok("打开后第一轮不看 updSafe（还没人动过东西）→ 跳", !!t.to);
  t = mk({ safe: false, pending: 1 }); await t.run();
  t.ctx.SYNC.pending = 0; await t.run();
  ok("之后的轮次正在填东西（updSafe 否）→ 先不跳", t.to === null);
  t = mk({ pendingAfter: 1 }); await t.run();
  ok("问新地址的工夫里又改了一条 → 这轮不跳", t.to === null);

  const runHead = (hash) => {
    const st = {}, hist = [];
    const ctx = vm.createContext({
      location: { hash, pathname: "/", search: "" },
      localStorage: { setItem: (k, v) => { st[k] = v; } },
      history: { replaceState: (_a, _b, u) => hist.push(u) },
      JSON, decodeURIComponent, Object,
    });
    vm.runInContext(head, ctx);
    return { st, hist };
  };
  const enc = (o) => "#qcmv=" + encodeURIComponent(JSON.stringify(o));
  let h = runHead(enc({ "qc-lang": "id", "qc-theme": "dark", r: "#/fqc-1" }));
  ok("新地址收到设置：存下语言、深浅色", h.st["qc-lang"] === "id" && h.st["qc-theme"] === "dark");
  ok("  地址栏抹掉 qcmv、回到原来的板块", h.hist[0] === "/#/fqc-1");
  h = runHead(enc({ "qc-lang": "<x>", qc_session: "evil", "qc-theme": "pink", r: "javascript:alert(1)" }));
  ok("  不认的键、不认的值一律不存", Object.keys(h.st).length === 0 && h.hist[0] === "/");
  h = runHead("#/fqc-1");
  ok("  普通的板块地址不碰", Object.keys(h.st).length === 0 && h.hist.length === 0);
}

/* ── 不合格处理（2026-12-22）：供应商评分的日期、同步回写 ── */
console.log("\n— 不合格处理 —");
{
  const grab = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const ctx = vm.createContext({ console });
  vm.runInContext(grab("function parseDMY(s){", "const ymOf") + grab("/*==ncr-flow:start==*/", "/*==ncr-flow:end==*/")
    + "const NC_H=3600e3; let NC_IQC_METAS=[]; const metaIsNg=m=>m.verdict==='reject'; let NCCFG=NCF.cfgNorm({sup:{a1:['pur',''],b1:['wh','']}}); const ncMe=()=>({role:'admin',u:'ad',n:'AD',mgr:''});"
    + "const ncIsIqc=t=>t.src==='iqc'; const NC_LANE_A=['a1','a2','a3','a4'], NC_LANE_B=['b1','b2','b3','b4']; const ncA4Rdy=t=>NCF.a4Rdy(t);" + grab("const ncLaneDrivenStep=", "const ncCellJob=") + grab("const ncLate=", "function ncIsMineCell(") + grab("function ncStepCls(", "const ncTotal=")
    + grab("const NC_DEF_NONE=", "/* 面板：图标") + grab("const ncEndAt=", "\n") + "\n" + grab("const ncEngLate=", "\n") + "\n" + grab("function ncClosedAt(", "\n") + grab("function ncStepStats(", "let NC_MON=[]") + grab("function ncSupScores(all, now, lots){", "/* ── 流程设置 ── */") + "const ncOpMe=()=>ncMe();" + grab("function ncTakeServer(", "async function ncLoadAll(){")
    + "globalThis.X={ncTLate,ncTEsc,ncKLate,ncKEsc,ncStepCls,ncSupScores:(a,n)=>ncSupScores(a,n,NC_IQC_METAS),ncDefKey,ncStepStats,ncMonStats,ncLateB,ncClosedAt,ncEndAt,ncTakeServer,NCF,cfg:NCCFG,metas:m=>{NC_IQC_METAS=m}};", ctx);
  const { X } = ctx, now = +new Date(2026, 11, 22, 10);
  {
    /* 工厂内部的报废（2026-12-22）：只有出库超时，要认得出是哪一格；等出库的不算关单，关单时间取真正结案那一刻 */
    const H = 3600e3, T = Date.now(), c0 = X.NCF.cfgNorm({ rules: [{ src: "*", where: "*", s3: ["x", ""], s4: ["x", ""] }], sup: { b1: ["wh", ""] } }), ad = { role: "admin", u: "ad", n: "AD", mgr: "" };
    const run = (src, at, ...ops) => { const rec = { locked: 0, ncr: X.NCF.make("z", { src, qty: 10, at, by: { u: "q", n: "Q" } }, c0) }; ops.forEach((o, i) => { const w = X.NCF.apply(rec, { id: "o" + i, r: 1, ...o }, c0, ad); if (w) throw new Error(w + i); }); return rec.ncr; };
    const s2 = { k: "step", step: 2, at: T - 40 * H, d: { tag: true, qty: 10 } }, s3 = (d) => ({ k: "step", step: 3, at: T - 30 * H, d: { sev: "minor", ...d } }), s4 = { k: "step", step: 4, at: T - 5 * H, d: { cat: ["man"], cause: "a", fix: "b" } }, s5 = { k: "step", step: 5, at: T - 4 * H, d: { ver: "ok" } };
    let k = run("ipqc", T - 41 * H, s2, s3({ scrap: 10 }));
    ok("制程报废：只有出库超时 → 认得出是出库那一格", X.ncTLate(k) && X.ncLateB(k) === "b1");
    k = run("ipqc", T - 41 * H, s2, s3({ scrap: 10 }), s4, s5);
    ok("  验证完、等出库 → 仍算超时，不算关单", k.status === "qclosed" && X.ncLateB(k) === "b1" && X.ncClosedAt(k) === 0);
    k = run("ipqc", T - 41 * H, s2, s3({ scrap: 10 }), s4, s5, { k: "lane", key: "b1", act: "ok", at: T - H, d: { q: 10 } });
    ok("  出库后 → 关单时间是出库那一刻，不再超时", k.status === "closed" && X.ncClosedAt(k) === T - H && !X.ncTLate(k) && X.ncLateB(k) === "");
    /* 来料：关单统计固定按品质关单那天，扣款走完不改（用户 2026-12-22）；「全部结案」的用时仍算到真正结案 */
    const D = 24 * H, i0 = +new Date(2026, 9, 28, 10), ln = (key, at, d, act = "ok") => ({ k: "lane", key, act, at, d: d || {} });
    const q = [{ ...s2, at: i0 }, { ...s3({ ret: 10, claim: 5 }), at: i0 }, ln("a1", i0), { k: "file", slot: "nfa2_1", at: i0, f: { n: "8d.pdf", sz: 3 } }, ln("a2", i0), ln("a3", i0), ln("b1", i0, { q: 10 }), ln("a4", i0 + 2 * D, {}, "man")];
    const debit = [ln("b2", i0 + 9 * D, { q: 10, a: 5 }), ln("b3", i0 + 9 * D, { n: "1", a: 5 }), ln("b4", i0 + 33 * D, { p: "11 月" })];
    const k1 = run("iqc", i0, ...q), k2 = run("iqc", i0, ...q, ...debit), mon = (k) => X.ncMonStats([k], now).map((x, i, a) => x.c ? x.d.getMonth() + 1 : 0).filter(Boolean).join();
    ok("来料品质关单、扣款还没完 → 计入品质关单那个月", k1.status === "qclosed" && X.ncClosedAt(k1) === i0 + 2 * D && mon(k1) === "10", mon(k1));
    ok("  扣款次月走完 → 还是原来那个月，不改", k2.status === "closed" && X.ncClosedAt(k2) === X.ncClosedAt(k1) && mon(k2) === "10", mon(k2));
    ok("  「全部结案」的用时算到扣款完成", X.ncEndAt(k2) === i0 + 33 * D);
    const eng = { k: "eng", r: 0, to: "te", w: "看一下", at: i0 }, k3 = run("iqc", i0, ...q.slice(0, 2), eng, ...q.slice(2)), k4 = run("iqc", i0, ...q.slice(0, 2), eng, ...q.slice(2), ln("e1", i0 + 5 * D, { t: "好了" })), k5 = run("iqc", i0, ...q.slice(0, 2), eng, ...q.slice(2), ln("e1", i0 + 5 * D, { t: "好了" }), ...debit);
    ok("  工艺处理后做完 → 没完不算，完了算那天，扣款走完也不改", X.ncClosedAt(k3) === 0 && k4.status === "qclosed" && X.ncClosedAt(k4) === i0 + 5 * D && X.ncClosedAt(k5) === i0 + 5 * D, JSON.stringify([k3.status, k4.status]));
    k = run("ipqc", T - 41 * H, s2, s3({ rework: 10 }));
    ok("  只返工 → 不受影响", !X.ncTLate(k) && X.ncLateB(k) === "");
  }
  const m = (date, v = "accept") => ({ po: "甲", locked: 1, date, verdict: v, updatedAt: now });
  X.metas([m("01/12/2026"), m("09/11/2026", "reject"), m("22/09/2026"), m("20/12/2026"), m("31/10/2026"),
           m("21/09/2026"), m("25/01/2026"), m("30/08/2026"), m("28/12/2025")]);
  const s = X.ncSupScores([], now)[0];
  ok("近 3 个月：每月 1~20 号的批次也算，早于 3 个月的不算", s.lots === 5 && s.pass === 4, JSON.stringify([s.lots, s.pass]));
  ok("  分数 4/5 → 90 分 A", s.tot === 90 && s.gr === "A");

  /* 数据分析：各步用时、每月开单 / 关单；自动开单默认打开 */
  {
    const H = 3600e3, st = (h, lim) => ({ s: 1, e: h ? 1 + h * H : 0, lim });
    const R = Object.fromEntries(X.ncStepStats([
      { src: "iqc", steps: [st(1, 1), st(2, 4), st(10, 24), st(200, 168), st(300, 0)] },
      { src: "ipqc", lanes: { e1: st(30, 24) }, steps: [st(1, 1), st(6, 4), st(0, 24), st(36, 72), st(12, 24)] } ]).map((r) => [r.k, r]));
    ok("各步用时：来料效果验证没有时限 → 不算超时", R.s5.n === 1 && R.s5.late === 0);
    ok("  供应商 8D 单独一行，不跟原因与纠正混着算", R.s4.n === 1 && R.s4.late === 0 && R.s4i.n === 1 && R.s4i.late === 1);
    ok("  没做完的步骤不进来，超时按各自时限", R.s3.n === 1 && R.s2.n === 2 && R.s2.late === 1);
    ok("  工艺处理单独一行", R.e1.n === 1 && R.e1.late === 1 && R.s5.n === 1);
    const tk = (y, mo, d, c) => ({ at: +new Date(y, mo, d), status: c ? "closed" : "open", steps: [{}, {}, {}, {}, { e: 0 }], log: c ? [{ k: "closed", t: +c }] : [] });
    let M = X.ncMonStats([tk(2026, 11, 1), tk(2026, 10, 30, new Date(2026, 11, 3))], now);
    ok("每月开单 / 关单：固定 12 个月，按开单月、关单月分别数", M.length === 12 && M[10].o === 1 && M[10].c === 0 && M[11].o === 1 && M[11].c === 1);
    M = X.ncMonStats([tk(2025, 0, 5, new Date(2025, 2, 1)), tk(2026, 0, 31)], now);
    ok("  最多 12 个月，更早的不画", M.length === 12 && M.reduce((n, m) => n + m.o, 0) === 1 && M[0].o === 1);
    /* 来料第 4 步：小步超时、整步超时都算；小步的圈不受整步影响 */
    const ago = (hr) => Date.now() - hr * H, open = (hr, lim) => ({ s: ago(hr), e: 0, lim }), dn = { s: 1, e: 2 };
    const t4 = (whole, small, o = {}) => ({ src: "iqc", status: "open", cur: 4, steps: [dn, dn, dn, open(whole, 168), {}], lanes: { a1: dn, a2: open(small, 120) }, ...o });
    const rl = (t) => [X.ncTLate(t), X.ncTEsc(t), X.ncStepCls(t, 4), X.ncKLate(t, "a2"), X.ncKEsc(t, "a2")].join();
    ok("来料第 4 步：都没超 → 不算超时", rl(t4(100, 50)) === "false,false,c,false,false", rl(t4(100, 50)));
    ok("  整步超、小步没超 → 算超时；超 2 倍 → 升级", rl(t4(200, 1)) === "true,false,x,true,false" && rl(t4(340, 1)) === "true,true,x,true,true", rl(t4(340, 1)));
    ok("  小步超、整步没超 → 照旧算超时", rl(t4(150, 130)) === "true,false,x,true,false", rl(t4(150, 130)));
    ok("  品质关闭、作废、已到第 5 步的不看第 4 步", !X.ncTLate(t4(999, 1, { status: "qclosed" })) && !X.ncTLate(t4(999, 1, { status: "void" })) && !X.ncTLate(t4(999, 1, { cur: 5 })));
    ok("  退货扣款那条线不受 8D 总时限影响", !X.ncKLate(t4(999, 1, { lanes: { a2: open(1, 120), b1: open(1, 24) } }), "b1"));
    const dk = (src, def) => X.ncDefKey({ src, def });
    ok("不合格内容归类：阻燃不看实测数，装柜不看备注，其他照旧", dk("cfr1633", "PHRR 231,5 kW（≤ 200）；THR 18 MJ（≤ 15）") === "PHRR > 200 kW" && dk("cfr1633", "THR 18 MJ（≤ 15）") === "THR > 15 MJ"
      && dk("oqc", "纸箱破损/严重变形（两箱；压扁）；柜内未放干燥剂") === "纸箱破损/严重变形" && dk("oqc", "（急）返工") === "（急）返工" && dk("ipqc", "跳线（左） ×3；脏污 ×1") === "跳线（左）");
    { const S = (a) => X.NCF.cfgNorm({ auto: a }).auto, six = ["iqc", "ipqc", "fqc", "lab", "oqc", "cfr1633"];
      ok("自动开单默认关闭、来源一个都不勾；关着时存过的勾选不算；开着的照存的来", X.NCF.cfgNorm().auto.on === false && !X.NCF.cfgNorm().auto.srcs.length && !S({ on: false, srcs: six }).srcs.length && !S({ on: true }).srcs.length && S({ on: true, srcs: six }).srcs.length === 6 && S({ on: true, srcs: ["fqc", "x"] }).srcs.join() === "fqc"); }
  }

  /* 2026-12-22 审查后补的（清单第 6、18、19、20、31、38 条） */
  {
    const H = 3600e3, D = 24 * H, T = +new Date(2026, 10, 10, 10), c0 = X.NCF.cfgNorm(), ad = { role: "admin", u: "ad", n: "AD", mgr: "" };
    const mk = () => ({ locked: 0, ncr: X.NCF.make("z", { src: "iqc", where: "乙", qty: 10, at: T, by: { u: "q", n: "Q" } }, c0) }); let n = 0;
    const go = (rec, o) => { const w = X.NCF.apply(rec, { id: "x" + (++n), r: 1, ...o }, c0, ad); if (w) throw new Error(w + JSON.stringify(o)); return rec; };
    const ln = (key, at, r = 1, act = "ok", d = {}) => ({ k: "lane", key, act, at, r, d }), fl = (at, r = 1) => ({ k: "file", slot: "nfa2_" + (++n), at, r, f: { n: "8d" } });
    const to3 = (rec) => { go(rec, { k: "step", step: 2, at: T, d: { tag: true, qty: 10 } }); go(rec, { k: "step", step: 3, at: T, d: { sev: "minor", rework: 10 } }); return go(rec, ln("a1", T)); };
    X.metas([]);
    /* 首次第 7 天才交（限 5 天），退回后 1 天就重交：仍算迟交 */
    let r = to3(mk()); go(r, fl(T + 7 * D)); go(r, ln("a2", T + 7 * D)); go(r, ln("a3", T + 7 * D, 1, "no")); go(r, fl(T + 8 * D, 2)); go(r, ln("a2", T + 8 * D, 2));
    let sc = X.ncSupScores([r.ncr], T + 20 * D)[0];
    ok("8D 按时：首次迟交，退回重交再快也算迟交", sc.d8 === 1 && sc.d8ok === 0, JSON.stringify([sc.d8, sc.d8ok]));
    r = to3(mk()); go(r, fl(T + D)); go(r, ln("a2", T + D)); go(r, ln("a3", T + D, 1, "no"));
    sc = X.ncSupScores([r.ncr], T + 20 * D)[0];
    ok("  首次按时、退回后还没重交 → 仍算按时，不重复计", sc.d8 === 1 && sc.d8ok === 1, JSON.stringify([sc.d8, sc.d8ok]));
    sc = X.ncSupScores([to3(mk()).ncr], T + 20 * D)[0];
    ok("  一直没交、超过时限 → 算一次没按时", sc.d8 === 1 && sc.d8ok === 0);
    ok("  还没到时限 → 不计", X.ncSupScores([to3(mk()).ncr], T + D)[0].d8 === 0);
    /* 没有判定的批次不计入 */
    X.metas([{ po: "乙", locked: 1, date: "01/11/2026", verdict: "", updatedAt: T }, { po: "乙", locked: 1, date: "01/11/2026", verdict: "accept", updatedAt: T }]);
    ok("评分：没有判定的来料批次不算", X.ncSupScores([], T)[0].lots === 1);
    /* 月末：5 月 31 日往前三个月从 2 月 28 日算起 */
    X.metas([{ po: "乙", locked: 1, date: "28/02/2026", verdict: "accept", updatedAt: T }, { po: "乙", locked: 1, date: "27/02/2026", verdict: "accept", updatedAt: T }]);
    ok("评分：月末往前三个月不少算", X.ncSupScores([], +new Date(2026, 4, 31, 9))[0].lots === 1);
    /* 正在超时的、扣款各步都进超时率 */
    const c = (h, lim, e) => ({ s: T - h * H, e: e ? T : 0, lim }), S = Object.fromEntries(X.ncStepStats([
      { src: "iqc", status: "open", steps: [{}, c(10, 4, 1), c(30, 24), {}, {}], lanes: { b1: c(90, 24), b2: c(5, 72) } },
      { src: "iqc", status: "void", steps: [{}, c(900, 4), {}, {}, {}], lanes: {} } ], T).map((x) => [x.k, x]));
    ok("超时率：正在超时的步骤和出库 / 扣款都算，没到时限的、作废的不算", S.s3.od === 1 && S.s3.late === 1 && S.s3.n === 0 && S.b1.od === 1 && S.b2.od === 0 && S.s2.n === 1 && S.s2.od === 0, JSON.stringify([S.s3, S.b1, S.b2, S.s2]));
    /* 解锁后再结案：关单日期不变 */
    r = to3(mk()); go(r, fl(T)); go(r, ln("a2", T)); go(r, ln("a3", T)); go(r, ln("a4", T + 2 * D, 1, "man"));
    const day = X.ncClosedAt(r.ncr); go(r, { k: "unlock", at: T + 40 * D });
    ok("来料解锁后没再确认：不算已关单", r.ncr.status === "open" && X.ncClosedAt(r.ncr) === 0);
    go(r, ln("a4", T + 41 * D, 2, "man"));
    ok("  再确认一次就结案，关单日期保留原来那天", r.ncr.status === "closed" && !!r.locked && X.ncClosedAt(r.ncr) === day && X.ncEndAt(r.ncr) === day, JSON.stringify([r.ncr.status, day, X.ncClosedAt(r.ncr), X.ncEndAt(r.ncr)]));
    /* 工艺处理比效果验证晚做完：关单日期是工艺处理那天，解锁再结案也不能退回效果验证那天 */
    r = to3(mk()); go(r, fl(T)); go(r, ln("a2", T)); go(r, ln("a3", T)); go(r, { k: "eng", to: "te", w: "看", at: T, r: 0 }); go(r, ln("a4", T + 2 * D, 1, "man")); go(r, ln("e1", T + 9 * D, 1, "ok", { t: "好" }));
    const day2 = X.ncClosedAt(r.ncr); go(r, { k: "unlock", at: T + 40 * D }); go(r, ln("a4", T + 41 * D, 2, "man"));
    ok("  工艺处理比效果验证晚做完的，解锁再结案日期也不变", day2 === T + 9 * D && X.ncClosedAt(r.ncr) === day2 && X.ncEndAt(r.ncr) === day2, JSON.stringify([day2 - T, X.ncClosedAt(r.ncr) - T]));
    const dk = (def) => X.ncDefKey({ src: "iqc", def });
    ok("  多个检查项时，外观照样连反馈一起比", dk("外观；厚度（发霉）") === "外观（发霉）" && dk("外观；厚度（破损）") !== dk("外观；厚度（发霉）"));
    ok("重复问题：默认文字不算；按检查项归类，外观连反馈一起比", dk("来料检验 NG") === "" && dk("尺寸；外观（破损）") === "尺寸" && dk("尺寸（偏小 3mm）") === "尺寸" && dk("外观（破损）") === "外观（破损）");
  }

  /* 发送途中又做了一个操作：换上服务端的单之后它还在、还待发；没通过的文件不再上传 */
  const at = now - 9e6, base = { locked: 0, ncr: X.NCF.make("t", { src: "iqc", where: "甲", qty: 10, at }, X.cfg) }, me = { role: "admin", u: "ad", n: "AD", mgr: "" };
  const run = (r, o) => X.NCF.apply(r, { at: at + 1000, r: 1, ...o }, X.cfg, me), clone = (o) => JSON.parse(JSON.stringify(o));
  run(base, { id: "1", k: "step", step: 2, d: { tag: true, qty: 10 } }); run(base, { id: "2", k: "step", step: 3, d: { ret: 10, sev: "minor" } });
  const mine = clone(base), srv = clone(base);
  const o3 = { id: "3", at, r: 1, k: "lane", key: "a1", act: "ok", d: {} }, of = { id: "f", at, k: "file", slot: "ps2_1x", f: { n: "x" } }, o4 = { id: "4", at, r: 1, k: "lane", key: "b1", act: "ok", d: { q: 10 } };
  Object.assign(mine, { ncOps: [o3, of, o4], photos: { ps2_1x: 1 }, photoOps: { ps2_1x: "put" }, updatedAt: 9 });
  run(srv, o3);
  X.ncTakeServer(mine, { ncr: srv.ncr, locked: 0, updatedAt: now, rejected: [{ id: "f", why: "no" }] }, new Set(["3", "f"]));
  ok("发送途中做的操作不丢：重放在新单上，留着下一轮发", mine.ncOps.length === 1 && !!mine.ncr.lanes.b1.e && !!mine.ncr.lanes.a1.e && mine.updatedAt > mine.syncedAt);
  ok("没通过的文件：不再上传", !mine.photoOps.ps2_1x && !mine.photos.ps2_1x);
  X.ncTakeServer(mine, { ncr: srv.ncr, locked: 0, updatedAt: now + 5, rejected: [] }, new Set(["4"]));
  ok("都发完了 → 不再待同步", mine.ncOps.length === 0 && mine.updatedAt === mine.syncedAt);
}

/* ── 不合格处理：自动开单、数批、登记信息、换人登录、流程设置合并（2026-12-22 审查后补）── */
console.log("\n— 不合格处理：自动开单 / 数批 / 换人登录 —");
{
  const grab = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const H = 3600e3, D = 24 * H, NOW = Date.now(), dmy = (t) => { const d = new Date(t); return String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear(); };
  const mk = (o = {}) => {
    const db = new Map([["__ncrcfg", { id: "__ncrcfg", type: "ncrcfg", updatedAt: 1, syncedAt: 1, ncrcfg: { auto: { on: true, srcs: ["iqc", "ipqc", "fqc", "lab", "oqc", "cfr1633"] } } }]]), gone = new Set(o.gone || []);      /* 自动开单默认关闭，这里先勾上 */
    const ctx = vm.createContext({ UP_NEXT: new Map(), UP_WAIT: new Map(), upGot() {}, rptNoAsk: () => "", upMark() {}, lockRepaint() {}, upSettle() {}, console, Date, Math, JSON, Object, Array, Promise, Set, Map, String, Number, setTimeout, encodeURIComponent, parseFloat, isFinite, navigator: { onLine: false },
      db, SYNC: { enabled: true, err: null }, LOST: [], CLOCK_HELD: false, CLOCK_BAD: false, LIVE_SEEDED: true, NC_GONE: new Set(), ncAskGone: () => {}, NC_IS_PREVIEW: false, NC_RECON: false, NCCFG: null, NC: null, NC_SINCE: NOW - 5 * D, NC_SINCE_OK: true, NC_FLOOR: 0, LANG: "zh", LATIN: false, ROLE: "qc",
      who: { username: "ani", name: "Ani" }, role: "qc", uidN: 0, R: null, OR: null, FT: null, IR: null, LR: null, RL: null, PR: null, PHOTO_ASK: new Map(), PHOTO_LIST_OK: new Set(), PHOTO_LIST_AT: new Map(), CFG_TYPES: ["ncrcfg"], REC_GONE: new Set(), delHas: () => false, delLate() {}, saveFlush: async () => {}, savePending: () => false, roleLost: () => false, recReopen: async () => {},
      tr: (x) => x, toast: () => {}, scheduleSync: () => {}, ncT: (x) => x, labNgOf: async () => new Set(), NC_CFG_ID: "__ncrcfg", LAB_STD_ID: "__labstd", LAB_STD_SEEDED: false, $: () => ({ hidden: true }),
      IQC_ITEMS: [{ k: "s", zh: "尺寸" }, { k: "ap", zh: "外观" }], IQC: 0,
      dbGet: async (id) => db.has(id) ? structuredClone(db.get(id)) : undefined, dbGetMany: async (ids) => ids.map((i) => db.get(i) && structuredClone(db.get(i))), dbPut: async (r) => { db.set(r.id, structuredClone(r)); },
      recQueue: (id, fn) => fn(), structuredClone,
      api: async (p, q) => { const rid = decodeURIComponent(p.split("/").pop()); ctx.calls.push([p, q]); if (o.api) return { json: async () => o.api(p, q, ctx) }; if (gone.has(rid)) { const e = new Error("x"); e.status = 404; throw e; } throw new Error("net"); }, calls: [] });
    vm.runInContext(rulesSrc + "const isViewer=()=>role==='viewer', isAdmin=()=>role==='admin'; Object.defineProperty(globalThis,'WHO',{get:()=>who}); const uid=()=>'u'+(++uidN);"
      + "const metaIsNg=m=>m.verdict==='reject'; const metaAll=async()=>[...db.values()].map(r=>({id:r.id,type:r.type,updatedAt:r.updatedAt,syncedAt:r.syncedAt,locked:r.locked?1:0,verdict:r.v,date:(r.fields||{}).date,po:(r.fields||{}).supplier,itemNo:(r.fields||{}).code,name:(r.fields||{}).name}));"
      + grab("function parseDMY(s){", "const ymOf") + grab("/*==ncr-flow:start==*/", "/*==ncr-flow:end==*/") + grab("const ncCfgNorm=", "/* ── 人 ── */") + "const ncName=u=>u;"
      + grab("const NC_H=", "\n") + "\n" + grab("const NC_SRC_TYPES=", "\n") + "\n" + grab("const ncUsd=", "\n") + "\n" + grab("const ncNum=", "const ncDefTx=") + "const ME=()=>who?who.username:'';" + grab("const ncIsIqc=", "\n") + "\n"
      + grab("function ncMake(o){", "/* 日志里存的是") + grab("const ncMe=", "\n") + "\n" + grab("const ncWho=", "async function ncAct(") + grab("function ncTakeServer(", "async function ncLoadAll(){")
      + grab("const FT_OBS_J=", "function ftVerdict(") + grab("function ncSrcInfo(rec){", "/* runSync 跑完一轮调") + "const PAYLOAD_KEYS=['iqc','ncr','ncrcfg'];" + grab("function payloadOf(r){", "/* 页面开着的时候账号被改成观察者")
      + grab("/* 补传（2026-12-23）", "function recReviveOpen(") + "const patchRec=async(id,fn)=>{const c=db.get(id);fn(c);return c;}; const adoptServer=()=>({});" + grab("async function pushOne(rec){", "\n}\n") + "\n}\n"
      + "globalThis.X={ncReconcile,ncAutoFrom,ncRecDay,ncSrcInfo,pushOne,ncCfgMerge,ncCfgNorm,ncCfgLoad,ncMayPush,NCF,ncUsdNum,ncUsd,ncUsdIn,ncDefTr,ncEq,ncSum,ncMake,held:()=>[...NC_HELD]};", ctx);
    return ctx;
  };
  const iq = (id, o = {}) => ({ id, type: "iqc", v: "reject", locked: NOW - H, updatedAt: NOW - H, syncedAt: NOW - H, photos: {}, photoOps: {},
    fields: { supplier: "甲", code: "M1", name: "布", date: dmy(NOW - H), qty: "10", unit: "卷", inspector: "Ani", ...(o.f || {}) },
    iqc: { fb: "偏小", items: { s: { on: true, rows: [{ result: "accept" }, { result: "reject" }] }, ap: { on: false, rows: [{ result: "reject" }] } }, ...(o.i || {}) }, ...(o.r || {}) });

  /* 登记信息 */
  let c = mk(); const inf = (o) => c.X.ncSrcInfo(iq("a", o));
  ok("来料登记：不合格项 + 结论 / 反馈（反馈存在 iqc.fb）；没勾的不算", inf().def === "尺寸（偏小）", inf().def);
  ok("  只有反馈 / 只有改判理由 / 都没有", inf({ i: { items: {} } }).def === "偏小" && inf({ i: { items: {}, fb: "", why: "色差" } }).def === "色差" && inf({ i: { items: {}, fb: "" } }).def === "来料检验 NG");
  ok("  数量：1.500.000 是一百五十万；1,500 分不清，留给隔离那一步填，批量照抄", inf({ f: { qty: "1.500.000" } }).qty === 1500000 && inf({ f: { qty: "1,500" } }).qty === 0 && inf({ f: { qty: "1,500" } }).lot === "1,500 卷" && inf({ f: { qty: "3,5" } }).qty === 3.5);
  ok("  数量：两种符号都有的，后面那个是小数点；带单位的照样认", [["1,500.5", 1500.5], ["1.500,5", 1500.5], ["1.500.000,5", 1500000.5], ["1,500 kg", 0], ["12,500pcs", 0], ["250", 250], ["", 0]].every(([a, b]) => inf({ f: { qty: a } }).qty === b));
  { const u = [["4,500", 4500], ["4.500", 4500], ["1,234.50", 1234.5], ["1.234,50", 1234.5], ["12.5", 12.5], ["12,5", 12.5], ["0.05", 0.05], ["1.500.000", 1500000], ["US$ 800", 800], ["$99.99", 99.99], ["1500.25", 1500.25],
      ["12.3456", 0], ["1,23,456", 0], ["1,234,50", 0], ["-5", 0], ["abc", 0], ["", 0], [null, 0]], bad = u.filter(([a, b]) => c.X.ncUsdNum(a) !== b);
    ok("美金金额：两种小数写法都收，认不出来的回 0", !bad.length, JSON.stringify(bad.map(([a]) => [a, c.X.ncUsdNum(a)])));
    ok("  显示：整数不带小数，有角分写两位；带进输入框再读回来不变", c.X.ncUsd(4500) === "US$ 4,500" && c.X.ncUsd(1234.5) === "US$ 1,234.50" && c.X.ncUsd(0.1 + 0.2) === "US$ 0.30" && c.X.ncUsd(0) === "US$ 0" && c.X.ncUsd(1e6) === "US$ 1,000,000" && [4500, 1234.5, 0.07, 1e6, 999.99].every((n) => c.X.ncUsdNum(c.X.ncUsdIn(n)) === n)); }
  ok("小数合计按误差比", c.X.ncEq(c.X.ncSum([1.1, 2.2]), 3.3));

  /* 自动开单 */
  const recon = async (c, ...rs) => { rs.forEach((r) => c.db.set(r.id, r)); await c.X.ncReconcile(); return [...c.db.values()].filter((r) => r.type === "ncr"); };
  { /* 2026-12-23：起点以前的旧不合格积满 30 条，新的也要轮得到 */
    const c = mk(), old = Array.from({ length: 40 }, (_, i) => iq("old" + i, { f: { date: dmy(NOW - 60 * D) } })), n = await recon(c, ...old, iq("new1"));
    ok("自动开单：旧的不合格再多，也不挡新的", n.length === 1 && n[0].id === "nc_new1", String(n.length)); }
  let t = await recon(mk(), iq("a"), iq("b", { r: { v: "accept" } }), iq("d", { r: { locked: 0 } }));
  ok("自动开单：只有已提交的不合格记录开", t.length === 1 && t[0].id === "nc_a" && t[0].ncr.auto === 1 && t[0].ncr.def === "尺寸（偏小）");
  c = mk(); await recon(c, iq("a")); const n1 = (await recon(c)).length;
  ok("  再跑一遍不重复开", n1 === 1);
  t = await recon(mk(), iq("old", { r: { locked: NOW - 9 * D, updatedAt: NOW - 9 * D } }), iq("re", { f: { date: dmy(NOW - 30 * D) } }), iq("nd", { f: { date: "" } }));
  ok("  上线前提交的不开；上线前检验、现在重新提交的也不开；没填日期的照开", t.map((x) => x.id).join() === "nc_nd", t.map((x) => x.id).join());
  c = mk(); c.role = "viewer"; const v0 = (await recon(c, iq("a"))).length; c = mk(); c.NC_SINCE_OK = false; const v1 = (await recon(c, iq("a"))).length;
  c = mk(); const v2 = (await recon(c, iq("a"), { id: "__ncrcfg", type: "ncrcfg", updatedAt: 1, syncedAt: 1 })).length;
  const v3 = (await recon(mk(), iq("a"), { id: "__ncrcfg", type: "ncrcfg", updatedAt: 1, syncedAt: 1, ncrcfg: { auto: { on: false } } })).length;
  ok("  观察者、没跟服务器对过时间、流程设置只剩空壳、关了自动开单 → 都不开", !v0 && !v1 && !v2 && !v3, [v0, v1, v2, v3].join());

  { /* 关掉后重新勾选：从重新勾选那一刻算 */
    const N = c.X.ncCfgNorm, at = NOW - H / 2, F = (p, q) => c.X.ncAutoFrom(N({ auto: p }), N({ auto: q }), at).auto.from, some = ["iqc", "fqc"], six = ["iqc", "ipqc", "fqc", "lab", "oqc", "cfr1633"];
    ok("勾上自动开单：六个来源都从那一刻算；一直开着、还关着的不动", Object.values(F({}, { on: true, srcs: six })).join() === Array(6).fill(at).join() && !Object.keys(F({ on: true, srcs: six }, { on: true, srcs: six })).length && !Object.keys(F({}, {})).length);
    const one = F({ on: true, srcs: ["fqc"], from: { fqc: 5 } }, { on: true, srcs: some, from: { fqc: 5 } });
    ok("  只重新勾一个来源：只改那一个，别的起点留着", one.iqc === at && one.fqc === 5 && Object.keys(one).length === 2, JSON.stringify(one));
    c = mk(); c.db.delete("__ncrcfg"); const none = (await recon(c, iq("a"))).length; ok("  从来没设置过（刚上线）→ 不开单", none === 0, String(none));
    const cfg = (from) => ({ id: "__ncrcfg", type: "ncrcfg", updatedAt: 1, syncedAt: 1, ncrcfg: { auto: { on: true, srcs: six, from } } }), late = { r: { locked: at + 6e4, updatedAt: at + 6e4 } };
    const g = (await recon(mk(), cfg({ iqc: at }), iq("off"), iq("on", late), iq("fix", { f: { date: dmy(NOW - 2 * D) }, ...late }))).map((x) => x.id).join();
    ok("  关闭期间提交的、关闭期间检验后来重新提交的都不补开，之后提交的照开", g === "nc_on", g);
    ok("  别的来源重新勾选不影响来料", (await recon(mk(), cfg({ lab: at }), iq("a"))).length === 1); }

  { /* 实验室：看测试日期，不看批号里的发泡日期（发泡通常早一天）。起点之后第一天测的、上线前发的泡，照样开 */
    const c = mk(), lab = (id, ymd, td) => ({ id, type: "lab", ymd, testDate: td }), d = (m) => { const x = c.X.ncRecDay(m); return x && dmy(+x); };
    ok("  实验室按测试日期判断，没填才用批号日期", d(lab("a", "261219", "22/12/2026")) === "22/12/2026" && d(lab("a", "261219", "")) === "19/12/2026" && d(lab("a", "20261219", "")) === "19/12/2026" && d(lab("a", "", "")) === null); }

  /* 数批 */
  const a4 = async (c, lots = [], ng = "") => {
    const src0 = iq("src", { r: { locked: NOW - 4 * D, updatedAt: NOW - 4 * D }, f: { date: dmy(NOW - 4 * D) } }); await recon(c, src0);
    const r = c.db.get("nc_src"), s = NOW - 3 * D, ad = { role: "admin", u: "ad", n: "AD", mgr: "" }; let n = 0;
    const go = (o) => { const w = c.X.NCF.apply(r, { id: "s" + (++n), at: s, r: 1, ...o }, c.NCCFG, ad); if (w) throw new Error(w); };
    go({ k: "step", step: 2, d: { tag: true, qty: 10 } }); go({ k: "step", step: 3, d: { sev: "minor", rework: 10 } }); go({ k: "lane", key: "a1", act: "ok" });
    go({ k: "file", slot: "nfa2_1", f: { n: "8d" } }); go({ k: "lane", key: "a2", act: "ok" }); go({ k: "lane", key: "a3", act: "ok" });
    r.ncr.lanes.a4.d = { lots, ng }; r.syncedAt = r.updatedAt; return r;
  };
  const lot = (id, d, v = "accept", f = {}) => iq(id, { r: { v, locked: NOW - d * D, updatedAt: NOW - d * D, syncedAt: NOW - d * D }, f: { date: dmy(NOW - d * D), ...f } }), lots = (c) => c.db.get("nc_src").ncr.lanes.a4.d.lots.join();
  c = mk(); await a4(c); await recon(c, lot("l1", 2), lot("l2", 1), lot("x1", 1, "accept", { supplier: "乙" }), lot("x2", 1, "accept", { code: "M2" }), lot("x3", 1, ""));
  ok("数批：同供应商同物料才算，没有判定的不算", lots(c) === "l1,l2", lots(c));
  await recon(c, lot("l3", 0.5)); ok("  满 3 批 → 待确认，不自动关单", lots(c) === "l1,l2,l3" && c.db.get("nc_src").ncr.status === "open" && c.X.NCF.lotsFull(c.db.get("nc_src").ncr));
  c = mk(); await a4(c); await recon(c, lot("l1", 2), lot("bad", 1.5, "reject"), lot("l2", 1)); ok("  中间一批不合格 → 从头数", lots(c) === "l2", lots(c));
  c = mk(); await a4(c); await recon(c, lot("l1", 2), iq("ancient", { r: { v: "accept", locked: NOW - H, updatedAt: NOW - H }, f: { date: dmy(NOW - 90 * D) } })); ok("  几个月前的旧批次重新提交 → 不算", lots(c) === "l1", lots(c));
  c = mk({ gone: ["l0"] }); await a4(c, ["l0", "l1"]); await recon(c, lot("l1", 2), lot("l2", 1)); ok("  已计入的批次被删 → 重新数，不再卡住", lots(c) === "l1,l2", lots(c));
  c = mk(); await a4(c, ["l0", "l1"]); await recon(c, lot("l1", 2), lot("l2", 1)); ok("  问不到服务器（可能只是还没同步到）→ 先不动", lots(c) === "l0,l1", lots(c));

  c = mk(); const tr0 = await a4(c, ["l1", "l2", "l3"]); tr0.ncr.end0 = NOW - 2 * D; await recon(c, lot("l1", 2), lot("l2", 1.5), lot("l3", 1), lot("ng9", 0.2, "reject"));
  ok("  解锁后等重新确认的：后来的不合格批次不冲掉已数的", lots(c) === "l1,l2,l3" && c.X.NCF.a4Rdy(c.db.get("nc_src").ncr), lots(c));
  c = mk(); const tr1 = await a4(c); tr1.ncOps = [{ id: "h", k: "cmt", w: "x", at: NOW, n: "budi", u: "budi", ro: "qc" }]; await recon(c, lot("l1", 2));
  ok("  本机还有别人没上传的操作 → 先不数（不会来回不停地发）", lots(c) === "" && tr1.ncOps.length === 1, lots(c));

  c = mk(); await a4(c); await recon(c, lot("l1", 2), { ...lot("l2", 1), syncedAt: 0 });
  ok("  还没传上去的批次先不数", lots(c) === "l1", lots(c));
  { /* 别的设备手上的批次不一样，把数改了回去：这台只提一次，不来回改；批次有变化才再提 */
    const c = mk(); await a4(c); await recon(c, lot("l1", 2)); const back = () => { const r = c.db.get("nc_src"); r.ncr.lanes.a4.d = { lots: [], ng: "" }; r.ncOps = []; };
    const n = []; for (let i = 0; i < 3; i++) { back(); await recon(c); n.push(lots(c)); }
    back(); await recon(c, lot("l2", 1)); ok("  两台设备数得不一样 → 不会没完没了地互相改", n.join("/") === "//" && lots(c) === "l1,l2", JSON.stringify([n, lots(c)])); }

  /* 换人登录：各人的操作只由本人上传 */
  const reply = (p, q, x) => { if (q && q.method === "PUT" && p.startsWith("/api/report/")) { const b = JSON.parse(q.body); x.sent = b; const r = { locked: 0, ncr: structuredClone(x.srv) }; b.ops.forEach((o) => x.X.NCF.apply(r, o, x.NCCFG, { role: "qc", u: x.who.username, n: x.who.name, mgr: "" })); return { status: "saved", updatedAt: NOW + 5, ncr: r.ncr, locked: 0, rejected: [] }; } x.ph.push(p); return { updatedAt: 9 }; };
  c = mk({ api: reply }); await recon(c, iq("a")); c.ph = []; const tk = c.db.get("nc_a"); c.srv = structuredClone(tk.ncr); tk.syncedAt = tk.updatedAt;
  const add = (o, u, ro = "qc") => { const op = { id: "p" + (c.uidN++), at: NOW, n: u, u, ro, ...o }; const w = c.X.NCF.apply(tk, op, c.NCCFG, { role: ro, u, n: u, mgr: "" }); if (w) throw new Error(w); tk.ncOps.push(op); tk.updatedAt = NOW; };
  add({ k: "cmt", w: "前一个人写的" }, "budi"); add({ k: "file", slot: "ps2_1", f: { n: "x" }, r: 1 }, "budi"); tk.photos.ps2_1 = { size: 3 }; tk.photoOps.ps2_1 = "put"; add({ k: "cmt", w: "我写的" }, "ani");
  await c.X.pushOne(structuredClone(tk));
  ok("换人登录：只发自己的操作，不带内部标记", c.sent.ops.length === 1 && c.sent.ops[0].w === "我写的" && !("u" in c.sent.ops[0]) && !("ro" in c.sent.ops[0]), JSON.stringify(c.sent.ops));
  ok("  前一个人的操作、照片原样留在本机，界面上也还在", tk.ncOps.length === 2 && tk.photoOps.ps2_1 === "put" && !c.ph.length && !!tk.ncr.files.ps2_1 && tk.ncr.log.filter((l) => l.k === "cmt").length === 2 && tk.updatedAt !== tk.syncedAt, JSON.stringify([tk.ncOps.length, tk.photoOps, c.ph]));
  ok("  并提示是谁的", c.X.held().join() === "budi", c.X.held().join());
  c.who = { username: "budi", name: "Budi" }; c.srv = structuredClone(tk.ncr); c.srv.files = {}; c.srv.log = c.srv.log.filter((l) => l.k !== "cmt" && l.k !== "file"); await c.X.pushOne(structuredClone(tk));
  ok("  本人登录后补传，照片也传", c.sent.ops.length === 2 && c.ph.length === 1 && tk.ncOps.length === 0 && !tk.photoOps.ps2_1 && tk.updatedAt === tk.syncedAt, JSON.stringify([c.sent.ops.length, c.ph, tk.photoOps]));
  { /* 前一个人断网做完第 2 步，后一个人接着做第 3 步：第 3 步接不上，留着、不报「没保存」；前一个人登录后两步都传得上去 */
    let srv; const rp = (p, q, x) => { if (q && q.method === "PUT") { const b = JSON.parse(q.body), r = { locked: 0, ncr: srv }, rej = []; b.ops.forEach((o) => { const w = x.X.NCF.apply(r, o, x.NCCFG, { role: "admin", u: x.who.username, n: x.who.name, mgr: "" }); if (w) rej.push({ id: o.id, why: w }); }); return { status: "saved", updatedAt: Date.now(), ncr: structuredClone(srv), locked: 0, rejected: rej }; } return { updatedAt: 9 }; };
    const c = mk({ api: rp }); c.role = "admin"; await recon(c, iq("a")); const k = c.db.get("nc_a"); srv = structuredClone(k.ncr); k.syncedAt = k.updatedAt;
    const put = (o, u) => { const op = { id: "q" + (c.uidN++), at: NOW, r: 1, n: u, u, ro: "admin", ...o }; const w = c.X.NCF.apply(k, op, c.NCCFG, { role: "admin", u, n: u, mgr: "" }); if (w) throw new Error(w); k.ncOps.push(op); k.updatedAt = Date.now(); };
    put({ k: "step", step: 2, d: { tag: true, qty: 10 } }, "budi"); put({ k: "step", step: 3, d: { sev: "minor", rework: 10 } }, "ani");
    await c.X.pushOne(structuredClone(k));
    ok("接在别人没上传的步骤后面做的：留着，不丢、不误报", k.ncOps.length === 2 && k.ncr.cur === 4 && srv.cur === 2 && !c.LOST.length, JSON.stringify([k.ncOps.length, k.ncr.cur, srv.cur, c.LOST]));
    c.who = { username: "budi", name: "Budi" }; await c.X.pushOne(structuredClone(k)); c.who = { username: "ani", name: "Ani" }; await c.X.pushOne(structuredClone(k));
    ok("  两个人先后登录 → 两步都到服务器", !k.ncOps.length && srv.cur === 4 && k.updatedAt === k.syncedAt, JSON.stringify([k.ncOps.length, srv.cur])); }
  { /* 弹窗：连点两次只提交一次；提交失败能再点 */
    const f = { querySelector: () => null, querySelectorAll: () => [] }, dlg = {}; let n = 0, go, hid = 0;
    const cx = vm.createContext({ console: { error() {} }, $: (x) => x === "form" ? f : dlg, toast: () => {}, tr: (x) => x, ncDlgShow: () => {}, pmClose: () => {}, ncDlgHide: () => { hid++; } });
    vm.runInContext(grab("function ncDlg(html, onOk){", "function ncDlgImg(") + "globalThis.dlg=ncDlg;", cx);
    cx.dlg("", () => { n++; return new Promise((r) => { go = r; }); }); const e = { preventDefault() {} }, p1 = f.onsubmit(e); await f.onsubmit(e); go(false); await p1; const a = [n, hid]; const p2 = f.onsubmit(e); go(true); await p2;
    ok("弹窗连点两次只提交一次；没通过的可以再提交", a.join() === "1,0" && n === 2 && hid === 1, JSON.stringify([a, n, hid])); }
  { /* 手动开单的候选；数据分析的「车间 / 供应商」下拉 */
    const cx = vm.createContext({ PM_LIMIT: 50, tr: (x) => x, esc: (x) => x, ncT: (x) => x, PMAT_BY_M: { "S-1": ["S-1", "", "弹簧床垫"] }, FQC_ITEM_KEYS: [], CHECKS: [], OQC_CHECKS: [], OQC_ITEM_SHORT: {}, ncClosedAt: (t) => t.end || 0, ncSrcOf: (t) => t.src, 
      PMAT: [["N-2503M02055-14-Q-GJ", "182*213*35cm", "弹簧床垫"], ["A-2503M02801-10-Q-GJ", "", ""]], IQC_MAT: [["1M0965", "低值易耗品", "左下可动压板", "lower left", "个"], ["1G02055", "商标类", "防火标", "9.5*10.2cm", "个"]],
      IQC_MAT_BY_CODE: {}, NC_IQC_METAS: [{ po: "CY" }, { po: "BKD " }, { po: "BKD" }, { po: "" }], NC_ALL: [{ ncr: { src: "iqc", where: "XYZ" } }, { ncr: { src: "ipqc", where: "弹簧床垫车间" } }], NC_D: { src: "", where: "" }, LAB_STD: [{ m: "HL-25" }, { m: "GJ-30" }], lnum: (x) => (x == null || x === "" ? null : +String(x).replace(",", ".")), LAB_ITEMS: [], labBounds: () => null, labBatchNo: () => "B1" });
    cx.IQC_MAT.forEach((m) => { cx.IQC_MAT_BY_CODE[m[0]] = m; });
    vm.runInContext(grab("function oqTypeOf(g){", "async function oqcDashAgg(") + grab("const NC_KIND=", "/* 实验室哪些要开单") + grab("const ncMatLabel=", "async function ncDlgNew(){") + grab("const ncWhereKey=", "function ncDashHtml(){") + "globalThis.X={ncCabOf,ncSrcInfo,ncPmRows,ncMatOf,ncSupNames,ncDashWhere,ncWhereKey};", cx); vm.runInContext(grab("const FT_OBS_J=", "function ftVerdict("), cx);
    const X = cx.X, L = (k, q) => X.ncPmRows(k, q).map((r) => r[0]).join();
    ok("手动开单：供应商提示用过的，常用的在前，车间不混进来", X.ncSupNames().join() === "BKD,CY,XYZ" && L("ncsup", "y") === "CY,XYZ" && L("ncsup", "") === "", X.ncSupNames().join());
    ok("  物料按品号 / 品名 / 规格找；型号按几段拆开找，型号在前、物料在后", L("ncmat", "1m09") === "左下可动压板 · 1M0965" && L("ncmat", "10.2") === "防火标 · 1G02055" && L("ncmat", "a-2503") === "" && L("ncmodel", "gj 2055 14") === "N-2503M02055-14-Q-GJ" && L("ncmodel", "2055") === "N-2503M02055-14-Q-GJ,防火标 · 1G02055", L("ncmodel", "2055"));
    ok("  选出来的、只打品号的认得是哪一项；自己写的不认", X.ncMatOf("左下可动压板 · 1M0965")[0] === "1M0965" && X.ncMatOf("1M0965")[0] === "1M0965" && !X.ncMatOf("别的 · 1M0965") && !X.ncMatOf(""));
    const cab = (...a) => X.ncCabOf(a.map(([dept, sku]) => ({ dept, sku }))), oq = X.ncSrcInfo({ type: "oqc", fields: { container: "C1", podi: "PO-柜1" }, oqc: { goods: [{ dept: "N-海绵床垫" }, { sku: "S-1" }], checks: {} } }), fq = X.ncSrcInfo({ type: "fqc", fields: { mattress: "弹簧床垫", desc: "B-2509M02909-8-T-GJ", itemNo: "PO-10257", po: "INV-1" }, checks: {} });
    ok("装柜按货物分海绵柜 / 弹簧柜 / 混合柜，没填类型的查基础资料；成品按床垫类型；都不按 PO", cab(["N-海绵床垫"], ["海绵垫"]) === "海绵柜" && cab(["B-弹簧床垫"], ["", "S-1"]) === "弹簧柜" && cab(["A-海绵床垫"], ["B-弹簧床垫"], ["B-压缩沙发"]) === "混合柜" && cab() === "" && oq.where === "混合柜" && oq.model === "C1 · PO-柜1" && fq.where === "弹簧床垫" && fq.model === "B-2509M02909-8-T-GJ · PO-10257", JSON.stringify([oq, fq]));
    const ff = (t) => X.ncSrcInfo({ type: "cfr1633", fields: { productType: t, sku: "S", phrr: "250" } }), lb = X.ncSrcInfo({ type: "lab", lab: { model: "GJ-30" } });
    ok("阻燃按床垫类型，不再写成车间；实验室固定海绵床垫车间 · 发泡，型号从标准表找", ff("弹簧床垫").where === "弹簧床垫" && ff("海绵床垫").where === "海绵床垫" && ff("").where === "" && lb.where === "海绵床垫车间" && lb.proc === "发泡" && L("nclab", "gj") === "GJ-30" && L("nclab", "2055") === "", JSON.stringify([ff("弹簧床垫"), lb]));
    const ts = [{ src: "cfr1633", where: "弹簧床垫", at: 5 }, { src: "cfr1633", where: "海绵床垫", at: 5 }, { src: "iqc", where: "CY", at: 5 }, { src: "iqc", where: "OLD", at: 1 }, { src: "iqc", where: "BKD", at: 1, end: 6 }, { src: "ipqc", where: "弹簧床垫车间", at: 5 }, { src: "fqc", where: "海绵床垫", at: 5 }, { src: "oqc", where: "混合柜", at: 5 }, { src: "other", where: "仓库", at: 5 }, { src: "lab", where: "", at: 5 }], D = () => X.ncDashWhere(ts, (x) => x >= 5 && x < 9).replace(/<option value="[^"]*"( selected)?>|<\/opt\w+>/g, "$1,");
    cx.NC_D.where = "src_fqc|海绵床垫"; const af = D(); cx.NC_D.where = "";
    ok("  成品和阻燃都有「海绵床垫」：选成品的只选中成品那个，也不算阻燃的单", af.split(" selected").length === 2 && af.indexOf(" selected,海绵床垫") > af.indexOf("src_fqc") && af.indexOf(" selected") < af.indexOf("src_oqc") && ts.filter((t) => X.ncWhereKey(t) === "src_fqc|海绵床垫").length === 1, af);
    const a0 = D(); cx.NC_D.where = "f_sup|OLD"; const a1 = D(); cx.NC_D.where = "f_sup|CY"; cx.NC_D.src = "ipqc"; const a2 = D();
    ok("数据分析「车间 / 供应商」：只列区间里开单或关单的，分车间 / 供应商 / 成品 / 装柜 / 阻燃；选中的不在区间里也留着；跟着来源变", /f_ws">,仓库,,弹簧床垫车间/.test(a0) && /f_sup">,BKD,,CY,/.test(a0) && /src_fqc">,海绵床垫/.test(a0) && /src_oqc">,混合柜/.test(a0) && /src_cfr1633">,弹簧床垫,,海绵床垫/.test(a0) && !a0.includes("OLD") && a1.includes(" selected,OLD") && a2.includes(" selected,CY") && !a2.includes("BKD") && a2.includes("弹簧床垫车间"), JSON.stringify([a0, a1, a2])); }
  { /* 记录表点选（固定）的那一条：重画、切走再回来都还在；进录入页、重进板块、删掉才清 */
    const cx = vm.createContext({});
    vm.runInContext(grab("const REC_SEEN={};", "/* ── tiny helpers") + "globalThis.Y={REC_SEEN,ROW_PICK,ROW_ACTS,rowCur,rowNext,rowSeen,rowReset,rowUnpick};", cx);
    const Y = cx.Y, A = { id: "a" }, B = { id: "b" }; let n = 0; Y.ROW_ACTS.push(() => n++);
    ok("记录表：自动打开的那条不标；看过的标", !Y.rowCur("iqc", "a", A) && (Y.rowSeen("iqc"), Y.rowCur("iqc", "a", A)));
    ok("  没点选：自动载入最近改过的", Y.rowNext("iqc", [A, B]) === "a");
    Y.ROW_PICK.iqc = "b";
    ok("  点选了 b：重画只标 b（a 还没换下来也一样），别的板块不受影响", Y.rowCur("iqc", "b", A) && !Y.rowCur("iqc", "a", A) && !Y.rowCur("oqc", "b", B));
    ok("  点选了 b：自动载入不抢，b 不在了才取最近的", Y.rowNext("iqc", [A, B]) === "b" && Y.rowNext("iqc", [A]) === "a" && Y.rowNext("oqc", [A, B]) === "a");
    Y.rowUnpick("a"); const keep = Y.ROW_PICK.iqc === "b"; Y.rowUnpick("b");
    ok("  删的是别的不动；删掉这一条 → 清掉，按钮重新核对", keep && !Y.ROW_PICK.iqc && n === 2);
    Y.ROW_PICK.iqc = "b"; Y.rowReset("iqc"); ok("  重新进板块 → 都清", !Y.rowCur("iqc", "b", B) && !Y.ROW_PICK.iqc); }
  { /* 来料数据分析：先开始、后读完的那次不能盖掉新的 */
    const els = {}, wait = [], cx = vm.createContext({ Map, Math, $: (s) => (els[s] = els[s] || { value: "" }), qWait: () => {}, qMixDraw: () => {}, tr: (x) => x, esc: (x) => x, fmtD: () => "", pctS: () => "1", iqcKpi: (n) => "[" + n + "]", nfmt: (x) => x, iqcTrendMonths: () => [], iqcTrendDraw: () => {}, iqScoreRender: () => {}, iqSpcRender: () => {}, liveSee: () => {}, iqcDashMeta: async () => [], iqcDashAgg: () => new Promise((r) => wait.push(r)), IQ_TREND: null });
    vm.runInContext(grab("let IQ_DASH_SEQ=0;", "/* 供应商评分（算法见 ncSupScores）") + "globalThis.f=idashRender;", cx);
    const A = (n) => ({ batches: n, pending: 0, bad: 0, badQty: 0, inQty: 0, inspQty: 0, items: [], byCat: [], bySupplier: [] }), p1 = cx.f(), p2 = cx.f();
    wait[1](A(3)); await p2; wait[0](A(303)); await p1;
    ok("来料数据分析：前一次慢的后读完，不盖掉新的", els["#id-kpis"].innerHTML.startsWith("[3]"), els["#id-kpis"].innerHTML); }
  { /* 来料供应商筛选：区间内有来料的，模糊找；全名只算一家 */
    const cx = vm.createContext({ ncPmHit: (q, a) => { const t = a.filter(Boolean).join(" ").toLowerCase(); return q.every((w) => t.includes(w)); } });
    vm.runInContext(grab("const IQ_SUPS=", "/* 下拉而不是输入框") + "globalThis.X={iqSupList,iqSupFind,iqSupMatch};", cx);
    const X = cx.X, R = ["CY", "CYX Foam", "cy ", "PT Maju Jaya", ""].map((po) => ({ po })), L = X.iqSupList(R), F = (q) => X.iqSupFind(L, q).map((s) => s.w + s.n).join(), M = (q) => R.filter((r) => X.iqSupMatch(R, q)(r.po)).map((r) => r.po).join("/");
    ok("来料供应商候选：批次多的在前，大小写合并，空的不列；几段拆开也找得到", F("") === "CY2,CYX Foam1,PT Maju Jaya1" && F("jaya pt") === "PT Maju Jaya1" && F("cy") === "CY2,CYX Foam1" && F("zz") === "", F(""));
    ok("  填全名只筛这一家，填一部分按包含，不填是全部", M("CY") === "CY/cy " && M("cyx") === "CYX Foam" && M("c") === "CY/CYX Foam/cy " && M("maju pt") === "PT Maju Jaya" && M(" ") === R.map((r) => r.po).join("/"), M("CY")); }
  { /* 整张换成服务端那份时，别人没上传的操作和文件留着 */
    const cx = vm.createContext({ Object, Date, Math, blank: () => ({}), photosOf: (x) => x || {}, payloadOf: (p) => p, defaultChecks: () => ({}), PAYLOAD_KEYS: ["ncr"], ncOpMine: (o) => o.u === "ani", CFG_TYPES: ["pmat"], isViewer: () => false, sched: 0, scheduleSync() { cx.sched++; } });
    vm.runInContext(rulesSrc + grab("const photosGone = ", "/* 服务端那份 → 本地记录") + grab("/* 补传（2026-12-23）", "function recReviveOpen(") + grab("function adoptServer(full, base, id){", "async function pullAll(") + "globalThis.f=adoptServer;", cx);
    { const g = cx.f({ type: "oqc", updatedAt: 20, payload: {}, photos: [{ slot: "a", deleted: 1, size: -1 }, { slot: "b", deleted: 1, size: -2 }] }, { id: "o", type: "oqc", photos: { a: 1, b: 1 }, photoOps: {}, photoAt: { a: 5, b: 5 } }, "o");
      ok("拉到被恢复过的记录：跟着记录删掉的照片重传，单独删的跟着删", !g.photos.a && g.photos.b && g.photoOps.b === "put" && cx.sched === 1, JSON.stringify(g)); }
    const b = { id: "n", type: "ncr", updatedAt: 9, syncedAt: 5, photos: { ps2_1: 1, ps2_2: 1 }, photoOps: { ps2_1: "put", ps2_2: "put" }, ncOps: [{ k: "file", slot: "ps2_1", u: "budi" }, { k: "file", slot: "ps2_2", u: "ani" }] };
    const o = cx.f({ type: "ncr", updatedAt: 20, payload: { ncr: { files: {} } } }, structuredClone(b), "n"), o2 = cx.f({ type: "ncr", updatedAt: 20, payload: { ncr: { files: {} } } }, { ...structuredClone(b), ncOps: [] }, "n");
    ok("服务端那份盖下来：别人没上传的留着，自己的作废", o.ncOps.length === 1 && o.ncOps[0].u === "budi" && o.photoOps.ps2_1 === "put" && !o.photoOps.ps2_2 && o.photos.ps2_1 && o.updatedAt > o.syncedAt && o2.updatedAt === o2.syncedAt, JSON.stringify([o.ncOps, o.photoOps])); }
  { /* 附件带上是第几轮；别人没上传的文件删不了 */
    const c = mk(); await recon(c, iq("a")); Object.assign(c, { ncSameNg: (w) => !w, NC_ALL: [], ncIndex: () => {}, msgs: [], ncCell: (t, k) => c.X.NCF.cell(t, k) }); c.toast = (x) => c.msgs.push(x);
    vm.runInContext(grab("async function ncAct(op, put){", "/* 服务端执行完的结果换进") + "globalThis.act=ncAct;", c);
    const k = c.db.get("nc_a"); k.ncr.steps[1].r = 2; k.ncOps = [{ id: "z", k: "file", slot: "ps2_8", f: { n: "a" }, u: "budi", n: "Budi", ro: "qc", at: NOW, r: 2 }]; k.ncr.files = { ps2_8: { n: "a", key: "s2", by: "budi", r: 2 } }; k.photos = { ps2_8: 1 }; k.photoOps = { ps2_8: "put" }; c.NC = structuredClone(k);
    await c.act({ k: "file", slot: "ps2_1", f: { n: "b.jpg", t: "image/jpeg", s: 1 } }, { ps2_1: 1 }); const k1 = c.db.get("nc_a"), op = k1.ncOps.find((o) => o.slot === "ps2_1");
    ok("加附件的操作带上当时是第几轮", !!op && op.r === 2, JSON.stringify([op, c.msgs]));
    const w = await c.act({ k: "delf", slot: "ps2_8" }), k2 = c.db.get("nc_a");
    ok("  别人加的、还没上传的文件：不让删，提示等本人", w === false && k2.photoOps.ps2_8 === "put" && k2.photos.ps2_8 === 1 && c.msgs.join() === "heldOps", JSON.stringify(c.msgs)); }
  { /* 不合格内容译文：换行、括号里有分号、查不到的都不能出错 */
    const c = mk(); c.LANG = "id"; c.LATIN = true; c.tr = (x) => ({ "尺寸": "Dimensi", "外观": "Penampilan" })[x] || x;
    ok("不合格内容译文：换行的不报错，件数照抄，查不到的原样", c.X.ncDefTr("尺寸 ×3；外观") === "Dimensi ×3; Penampilan" && c.X.ncDefTr("边角破损\n发霉") === "边角破损\n发霉" && c.X.ncDefTr("外观（两箱；压扁）") === "Penampilan (两箱；压扁)" && c.X.ncDefTr("") === "", JSON.stringify(c.X.ncDefTr("边角破损\n发霉"))); }
  { /* 起点按服务器时间校准：钟慢 30 天的设备 */
    const st = {}, cx = vm.createContext({ Date, Math, String, localStorage: { getItem: (k) => st[k] ?? null, setItem: (k, v) => { st[k] = v; } } });
    st["qc-nc-since"] = String(NOW - 30 * D); vm.runInContext(grab('const NC_SINCE_KEY=', "\n}\n") + "\n}\nglobalThis.get=()=>[NC_SINCE,NC_SINCE_OK]; globalThis.fix=ncSinceFix;", cx);
    const a = cx.get(); cx.fix(NOW + 30 * D); const b = cx.get(); cx.fix(NOW + 90 * D);
    ok("自动开单起点：没校准过不开；校准一次后不再动", a[1] === false && b[1] === true && Math.abs(b[0] - NOW) < 5000 && cx.get()[0] === b[0] && st["qc-nc-since-ok"] === "1", JSON.stringify([a, b])); }
  const nw = { type: "ncr", syncedAt: 0, ncBy: "budi" }; c.who = { username: "ani", name: "Ani" };
  ok("  别人手动开的、还没上传的单不代传；自动开的谁都能传，观察者除外", !c.X.ncMayPush(nw) && c.X.ncMayPush({ syncedAt: 0 }) && c.X.ncMayPush({ syncedAt: 5, ncBy: "budi" }) && (c.role = "viewer", !c.X.ncMayPush({ syncedAt: 0 })));
  /* 手机时间快过几天，后来校准：按现在的时间发 */
  c = mk({ api: reply }); await recon(c, iq("a")); c.ph = []; const f = c.db.get("nc_a"); c.srv = structuredClone(f.ncr); f.syncedAt = f.updatedAt; f.ncOps = [{ id: "fut", k: "cmt", w: "x", at: NOW + 3 * D, n: "Ani", u: "ani", ro: "qc" }]; f.updatedAt = NOW + 3 * D;
  await c.X.pushOne(structuredClone(f));
  ok("手机时间快过几天、校准以后：照样传得上去", c.sent.updatedAt <= Date.now() && c.sent.ops[0].at <= Date.now() && f.updatedAt === f.syncedAt, JSON.stringify([c.sent.updatedAt - NOW, f.updatedAt - f.syncedAt]));

  /* 两个管理员同时改流程设置 */
  const base = c.X.ncCfgNorm({ auto: { on: true, srcs: ["iqc", "ipqc", "fqc", "lab", "oqc", "cfr1633"] }, mgr: "m0", rules: [{ src: "*", where: "*", s3: ["a", ""] }, { src: "ipqc", where: "一车间", s3: ["b", ""] }] }), A = structuredClone(base), B = structuredClone(base);
  A.lim[1] = 8; A.rules[1].s3[0] = "bb"; A.rules.push(c.X.ncCfgNorm({ rules: [{ src: "fqc", where: "*" }] }).rules[0]); A.auto.srcs = A.auto.srcs.filter((x) => x !== "lab");
  B.lim[2] = 12; B.mgr = "m1"; B.rules[0].s3[0] = "aa"; B.sup.a1[0] = "sq";
  const M = c.X.ncCfgMerge(base, B, A);
  ok("两个管理员同时改流程设置：各自改的都留下", M.lim[1] === 8 && M.lim[2] === 12 && M.mgr === "m1" && M.sup.a1[0] === "sq" && M.rules.length === 3 && M.rules[0].s3[0] === "aa" && M.rules[1].s3[0] === "bb" && M.auto.srcs.join() === "iqc,ipqc,fqc,oqc,cfr1633", JSON.stringify([M.rules, M.auto]));
  const Bd = structuredClone(base); Bd.rules.splice(1, 1); ok("  删掉的那行不会被带回来", c.X.ncCfgMerge(base, Bd, base).rules.length === 1);
}

/* ── 2026-12-29：记录表的日期框跟着今天；同一浏览器换了人登录；处理单升级后品质负责人能做 ── */
console.log("\n— 记录表日期 / 换人登录 / 处理单权限 —");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j) + "\n"; };
  const els = { "#d": { value: "" }, "#r": { value: "day" } }; let day = "28/12/2026";
  const c = vm.createContext({ Date, String, Infinity, document: { activeElement: null }, $: (s) => els[s], today: () => day, RULES: [] });
  vm.runInContext(cut("function parseDMY(s){", "const ymOf") + cut("const toDateInput = ", "\n};\n") + "};\n" + cut("const fromDateInput = ", "\n};\n") + "};\n" + cut("const RANGE_TOUCHED = {};", "/* get(row) 要返回") + cut("function rangeFilter(", "\n}\n") + "}\nglobalThis.X={rangeFilter,rangeToday,rangeWire,RANGE_TOUCHED};", c);
  const rows = [{ d: "28/12/2026" }, { d: "29/12/2026" }, { d: "" }], see = () => c.X.rangeFilter("#r", "#d", rows, (r) => r.d).map((r) => r.d).join();
  c.X.rangeToday("#d"); ok("「当天」：看到今天的和没填日期的", see() === "28/12/2026,", see());
  day = "29/12/2026"; ok("页面开着过了零点：日期框自己换到今天，新建的看得到", see() === "29/12/2026," && els["#d"].value === "2026-12-29", see());
  let onDate; els["#d"].addEventListener = (_, f) => { onDate = f; }; els["#r"].addEventListener = () => {}; c.X.rangeWire("#r", "#d", () => {});
  els["#d"].value = "2026-12-28"; onDate(); ok("  人自己选了别的日期：不动", see() === "28/12/2026,", see());
  els["#d"].value = "2026-12-29"; onDate(); day = "30/12/2026"; see(); ok("  选回今天以后，又跟着今天走", els["#d"].value === "2026-12-30");
  day = "29/12/2026"; els["#d"].value = ""; onDate(); ok("  日期框清空：按今天算", see() === "29/12/2026,", see());

  let ck = "ani|qc|Ani", re = 0, sv = 0; const w = vm.createContext({ WHO: { username: "ani" }, readCookie: () => ck, toast() {}, L3: (z) => z, saveFlush: async () => { sv++; }, setTimeout: (f) => f(), location: { reload: () => { re++; } }, Promise, Math });
  vm.runInContext(cut("let WHO_SWAP=false;", "document.addEventListener(\"visibilitychange\",()=>{ if(!document.hidden) whoSwapped(); });"), w);
  const sw = vm.runInContext("whoSwapped", w); const same1 = sw(); ck = ""; const out = sw(); ck = "budi|qc|Budi"; const other = sw(); await new Promise((r) => setTimeout(r, 5));
  ok("另一个窗口换了人登录：停止同步、存好没写完的、重新载入；本人的、已退出的不算", !same1 && !out && other && re === 1 && sv === 1, JSON.stringify([same1, out, other, re, sv]));

  const f = vm.createContext({ Math, String, Number, Object, Array, JSON, Date }); vm.runInContext(cut("/*==ncr-flow:start==*/", "/*==ncr-flow:end==*/") + "globalThis.N=NCF;", f);
  const t = { id: "n1", ncr: f.N.make("n1", { src: "iqc", srcId: "s", by: { u: "adm", n: "Adm", x: 1 }, def: "x", where: "w", qty: 1, at: 1 }, f.N.cfgNorm({})) }; t.ncr.lanes = { a4: { s: 1, r: 1, who: "", dep: "" } };
  const may = (me) => f.N.may(t.ncr, "a4", me); ok("检验员的步骤：品质负责人也能做，别人不能；开单的不是检验员会记下来", may({ role: "qc", u: "a", mgr: "" }) && may({ role: "viewer", u: "boss", mgr: "boss" }) && !may({ role: "viewer", u: "x", mgr: "boss" }) && t.ncr.by.x === 1, JSON.stringify([may({ role: "viewer", u: "boss", mgr: "boss" }), t.ncr.by]));
}

/* ── 2026-12-23 审查后：保存、断线重连、照片清单、计划表导入、自动开单条数 ── */
console.log("\n— 保存：切换记录 / 重试 / 改动时间 —");
{
  const mk = () => {
    const c = vm.createContext({ UP_NEXT: new Map(), UP_WAIT: new Map(), upGot() {}, rptNoAsk: () => "", upMark() {}, lockRepaint() {}, upSettle() {}, console: { error() {} }, Date, Math, Map, Promise, Object, setTimeout, clearTimeout, WHO: { username: "ani" }, db: new Map(), fail: null, said: [], tr: (x) => x, tabTell: () => {},
      toast: (m) => c.said.push(m), dbGet: async (id) => c.db.get(id) && structuredClone(c.db.get(id)),
      dbPut: async (r) => { if (c.fail) { const e = new Error("x"); e.name = c.fail; throw e; } c.db.set(r.id, structuredClone(r)); } });
    vm.runInContext(rulesSrc + cutSrc("const SAVE_PEND=new Map();", "/* 同一个浏览器开了两个标签页") + "globalThis.X={saveSoon,saveFlush,savePending,saveDrop,recRead,recStamp};", c);
    return c;
  };
  let c = mk(), A = { id: "a", v: 1 }, B = { id: "b", v: 1 }, after = 0;
  c.X.saveSoon(A, 400, () => { after++; }); A.v = 2;
  await c.X.recRead("b"); c.X.saveSoon(B, 400);
  ok("改完马上切到另一条：前一条的改动已经在库里", c.db.get("a")?.v === 2 && after === 1 && !c.X.savePending("a"));
  await c.X.saveFlush(); ok("  后一条各存各的", c.db.get("b")?.v === 1);
  c = mk(); c.fail = "UnknownError"; A = { id: "a", v: 3 };
  const p = c.X.saveSoon(A, 1); ok("写库失败：回 false，提示会重试（不说空间满）", (await p) === false && c.said.join() === "保存失败，将自动重试", c.said.join());
  ok("  切走再切回来，看到的还是没存下来的那份", (await c.X.recRead("a")) === A);
  c.fail = null; await c.X.saveFlush(); ok("  恢复后补存", c.db.get("a").v === 3 && !c.X.savePending("a"));
  c = mk(); c.fail = "QuotaExceededError"; await c.X.saveSoon({ id: "a" }, 1); ok("  空间满照旧提示空间", c.said[0] === "保存失败，存储空间可能已满"); c.X.saveDrop("a");
  c = mk(); let slow; c.dbPut = (r) => new Promise((f) => { slow = () => { c.db.set(r.id, structuredClone(r)); f(); }; });
  const D = { id: "d", v: 1 }; c.X.saveSoon(D, 1); await new Promise((f) => setTimeout(f, 20)); D.v = 2; c.X.saveSoon(D, 5000); slow(); await new Promise((f) => setTimeout(f, 5));
  ok("写库途中又改了：后一次仍然待写", c.X.savePending("d")); c.X.saveDrop("d");
  const now = Date.now(), st = c.X.recStamp;
  ok("改动时间：比手里这版晚（钟慢的设备也是），也不早于现在", st({ updatedAt: now + 60000, syncedAt: now + 60000 }) === now + 60001 && st({ updatedAt: 1, syncedAt: 1 }) >= now);
  ok("  钟快过几天、校准以后：回到现在的时间", st({ updatedAt: now + 3 * 864e5, syncedAt: now - 5 }) < now + 1000);
}
{
  const c = vm.createContext({ Date, Promise, setTimeout, console, toast() {}, tr: (x) => x, quotaToast() {}, DB: "x", STORE: "s", META: "m", opens: 0 });
  const conn = () => { const d = { dead: false, close() { d.dead = true; }, transaction: () => { if (d.dead) { const e = new Error("closed"); e.name = "InvalidStateError"; throw e; } const t = { objectStore: () => ({}) }; setTimeout(() => t.oncomplete(), 1); return t; } }; return d; };
  c.indexedDB = { open: () => { c.opens++; const r = { result: conn() }; c.cur = r.result; setTimeout(() => r.onsuccess(), 1); return r; } };
  vm.runInContext(cutSrc("let dbp;\nfunction db(){", "const dbPut") + "globalThis.tx1=tx;", c);
  await c.tx1("s", "readonly", () => 1); c.cur.dead = true;
  ok("数据库连接断了：下一次自动重新打开，不用刷新页面", (await c.tx1("s", "readonly", () => 7).catch((e) => e.name)) === 7 && c.opens === 2, String(c.opens));
  c.cur.onclose(); await c.tx1("s", "readonly", () => 1); ok("  收到断开通知也重新打开", c.opens === 3);
}

console.log("\n— 装柜计划表重复导入 —");
{
  const c = vm.createContext({ String, Object });
  vm.runInContext(cutSrc("function oqcGoodsMerge(", "\n}\n") + "}\nglobalThis.f=oqcGoodsMerge;", c);
  const g = (sku, po, inv, plan, o = {}) => ({ sku, po, inv, plan, actual: "", order: "", remark: "", ...o });
  const olds = [g("A", "1", "i1", "10", { actual: "10", order: "1" }), g("A", "1", "i2", "20", { actual: "18", remark: "少 2" }), g("A", "1", "i1", "30", { order: "3" })];
  const strip = (r) => r.map((x) => [x.inv, x.plan, x.actual, x.order, x.remark].join(":")).join("|");
  ok("同一 SKU + PO 有几行：各拿回自己填的", strip(c.f(olds, [g("A", "1", "i1", "30"), g("A", "1", "i1", "10"), g("A", "1", "i2", "20")])) === "i1:30::3:|i1:10:10:1:|i2:20:18::少 2", strip(c.f(olds, [g("A", "1", "i1", "30"), g("A", "1", "i1", "10"), g("A", "1", "i2", "20")])));
  ok("  计划数改了：按发票号对上，用新的计划数", strip(c.f(olds, [g("A", "1", "i1", "10"), g("A", "1", "i2", "25"), g("A", "1", "i1", "30")])) === "i1:10:10:1:|i2:25:18::少 2|i1:30::3:");
  const man = g("Z", "", "", "", { man: 1 }), r = c.f([...olds, man, g("B", "2", "", "5", { actual: "5" })], [g("A", "1", "i1", "10")]);
  ok("  新表里没有的：手动加的、填过内容的留着；只有计划表自带数量的去掉", r.length === 4 && r.some((x) => x.man) && !r.some((x) => x.sku === "B"), strip(r));
}

console.log("\n— 照片清单 / 处理结果的提示 —");
{
  const a = src.indexOf("  const canPut = "), line = src.slice(a, src.indexOf("\n", a)), c = vm.createContext({ svAt: () => 50 });
  vm.runInContext(line + "globalThis.f=canPut;", c);
  ok("下载完再贴：这期间删掉的、重拍过的不贴回去", c.f({ serverPhotos: { s: {} }, photoAt: {} }, "s") && !c.f({ serverPhotos: {}, photoAt: {} }, "s") && !c.f({ serverPhotos: { s: {} }, photoAt: { s: 90 } }, "s") && !c.f({ serverPhotos: { s: {} }, photoOps: { s: "del" } }, "s"));
}

console.log("\n— 同步途中又改了一处：等这一轮结束马上再跑一轮（2026-12-22）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); return i < 0 || j < 0 ? "" : src.slice(i, j + b.length); };
  const code = cut("let syncTimer=null;", "\n") + cut("function scheduleSync(delay=1600){", "\n}\n") +
               cut("let syncInflight=null;", "\n") + cut("function syncNow(){", "\n}\n") +
               cut("let syncAgain=false;", "\n") + cut("function syncSoon(){", "\n}\n");
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const mkS = () => {
    const runs = [], timers = [];
    const ctx = vm.createContext({ UP_NEXT: new Map(), UP_WAIT: new Map(), upGot() {}, rptNoAsk: () => "", upMark() {}, lockRepaint() {}, upSettle() {}, Promise, SYNC: { enabled: true }, moveMaybe: async () => {},
      runSync: () => new Promise((res, rej) => runs.push({ res, rej })),
      setTimeout: (fn) => timers.push(fn), clearTimeout: () => {} });
    vm.runInContext(code, ctx);
    return { runs, fire: () => { vm.runInContext("scheduleSync(300)", ctx); timers.pop()(); }, ev: (x) => vm.runInContext(x, ctx) };
  };
  let m = mkS(); m.fire(); await flush();
  ok("没有同步在跑 → 跑一轮", m.runs.length === 1);
  m.runs[0].res(); await flush();
  ok("  期间没有新改动 → 不多跑", m.runs.length === 1);
  m = mkS(); m.fire(); m.fire(); m.fire(); m.fire(); await flush();
  ok("正在跑时又改了几处 → 先不插队", m.runs.length === 1);
  m.runs[0].res(); await flush();
  ok("  结束后马上补一轮，只补一轮", m.runs.length === 2, m.runs.length);
  m.runs[1].res(); await flush();
  ok("  补完就停，不会一直循环", m.runs.length === 2, m.runs.length);
  m = mkS(); m.fire(); m.fire(); m.runs[0].rej(new Error("x")); await flush();
  ok("那一轮失败了 → 照样补一轮", m.runs.length === 2, m.runs.length);
  m = mkS(); m.ev("var pull; syncInflight=new Promise(r=>{pull=r}).finally(()=>{syncInflight=null})"); m.fire(); await flush();
  ok("通知通道正在拉别人的改动 → 等它", m.runs.length === 0);
  m.ev("syncInflight.then(()=>{ syncInflight=new Promise(r=>{pull=r}).finally(()=>{syncInflight=null}) }); pull()"); await flush();
  m.ev("pull()"); await flush();
  ok("  拉完（哪怕接着又拉一次）→ 自己的改动照样发出去", m.runs.length === 1, m.runs.length);
}

console.log("\n— 导入历史记录表：疲劳抗压减少按 N 原样存 / 三种测试打印叫测试报告（2026-12-23）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const ctx = vm.createContext({});
  vm.runInContext('const LAB_POS=["上","中","下"];' + cut("const XLS_COLS=", "/* ── 历史记录的 id") + cut("const lnum = v", "const r2 ") + cut("function fatIfdPct(", "/* 2026-08-04: 疲劳的两个阈值"), ctx);
  const row = (m, no, ifd, h, n) => { const r = []; r[2] = m; r[3] = no; r[11] = ifd; r[17] = h; r[19] = n; r[20] = "合格"; return r; };
  ctx.book = { "标准": [null, null, null, [null, "F2570-A", 25, , , , , , , 140]],
    "05月": [null, null, null, null, null, row("F2570-A", "26051902A01上", 131.7), row("F2570-A", "26051902A01中", 135.3, 2.61, 49.75), row("新品号", "26051903A01中", 100, 1, 30)] };
  const { recs, stat } = vm.runInContext("xlsxToBatches(book)", ctx), f = recs[0].f;
  ok("抗压减少存旧表的 N，不换算", f.i === 49.75 && f.h === 2.61 && f.at === 1 && stat.fat === 2, JSON.stringify(recs[0]));
  ctx.a = f.i; ctx.b = recs[0].v.ifd[f.at];
  ok("  显示时只除一次：36.8%", Math.abs(vm.runInContext("fatIfdPct(a,b)", ctx) - 36.77) < 0.01);
  ok("  标准页里没有的品号也不丢", recs[1].f.i === 30);
  ok("压缩恢复、美标 / 欧标滚压打印都叫「测试报告」，存 PDF 的文件名也是", src.includes('title:"压缩床垫恢复测试报告"') && src.split('title:"床垫滚压耐久测试报告（').length === 3 && !/title:"[^"]*测试记录/.test(src) && src.includes('ROLL_SPEC[RL.type].zh+"报告-"+'));
}

console.log("\n— 压缩恢复测试：默认内控 / 95%，自动判定（2026-12-26）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const ctx = vm.createContext({ uid: () => "u", today: () => "26/12/2026" });
  vm.runInContext(cut("const lnum = v", "const r2 ") + cut("const ROLL_SPEC=", "/* ── 录入页：按标准画卡片") + cut("const rlHasData =", "/* 判定依据、允许值、存放条件的默认值") + ";globalThis.K={blank:rlBlank,verdict:rlVerdict,has:rlHasData};", ctx);
  const K = ctx.K, rec = (h, x = {}) => { const r = K.blank("comprec"); r.roll.H_0 = "100"; if (h !== "") for (let i = 0; i < 8; i++) r.roll["H_72h_" + i] = h; Object.assign(r.roll, x); return r; };
  const b = K.blank("comprec");
  ok("新记录默认内控、允许值 95", b.roll.basis === "内控" && b.roll.lim_rec === "95");
  ok("只有默认值的算空记录", K.has(b) === false && K.has(rec("")) === true && K.has(K.blank("rollus")) === false);
  ok("美标 / 欧标默认不变", K.blank("rollus").roll.basis === "无依据，仅记录" && !("lim_rec" in K.blank("rolleu").roll));
  ok("72 小时高度没填：未判定", K.verdict(rec("")) === "");
  ok("97.5% 合格、94.9% 不合格", K.verdict(rec("97.5")) === "合格" && K.verdict(rec("94,9")) === "不合格");
  ok("显示成 95.0% 的 94.96% 算合格", K.verdict(rec("94.96")) === "合格" && K.verdict(rec("94.94")) === "不合格");
  ok("人选的结论优先；以前的「仅记录」照旧", K.verdict(rec("90", { concl: "合格" })) === "合格" && K.verdict(rec("90", { basis: "无依据，仅记录", lim_rec: "" })) === "仅记录");
}

console.log("\n— 留样清单：重新导入按表更新已有的件（2026-12-24）—");
{
  const i = src.indexOf("function rtTypeNorm("), j = src.indexOf("async function rtSave(", i), k = src.indexOf("function pmSize3("), k2 = src.indexOf("\n}\n", k) + 3;
  if (i < 0 || j < 0 || k < 0) throw new Error("切不出 rtMerge");
  const ctx = vm.createContext({});
  vm.runInContext('let RT=[], PMAT_BY_M={"C-GJ":["C-GJ","152*203*35cm","弹簧床垫"]}; const RT_PLAN_M={"立即":0,"2个月":2,"6个月":6}; const rtYmAdd=(ym,n)=>ym+"+"+n;' +
    src.slice(k, k2) + src.slice(i, j) + ";globalThis.set=v=>{RT=v}; globalThis.get=()=>RT;", ctx);
  const it = (id, sku, x = {}) => ({ id, ym: "2027-01", sku, type: "海绵床垫", size: "152*203*35cm", reason: "新SPU", n: 1, of: 1, plan: "立即", due: "2027-01+0", ...x });
  const g = (sku, x = {}) => ({ sku, sys: "", type: "海绵床垫", size: "203.00*152.00*35.00", reason: "新SPU", qty: 1, plan: "立即", ...x });
  const run = (rt, gs) => { ctx.set(rt); ctx.gs = gs; return vm.runInContext('rtMerge("2027-01",gs)', ctx); };
  const old = [it("2701-01", "A", { type: "弹簧-独立袋", size: "203.00*152.00*35.00", remark: "0" }), it("2701-02", "B"), it("2701-03", "C", { type: "2513" }), it("2612-01", "A", { ym: "2026-12", type: "弹簧-大芯网", remark: "x" })];
  const snap = JSON.stringify(old);
  let m = run(old, [g("A", { type: "弹簧-独立袋" }), g("C", { type: "2513", size: "" }), g("D", { type: "弹簧-大芯网" })]);
  const by = Object.fromEntries(m.items.map(x => [x.id, x]));
  ok("新增 1、更新 2，编号不变", m.added === 1 && m.updated === 2 && m.items.length === 5 && by["2701-04"].sku === "D", JSON.stringify([m.added, m.updated]));
  ok("类型归成两种；2513 看产品资料", by["2701-01"].type === "弹簧床垫" && by["2701-03"].type === "弹簧床垫" && by["2701-04"].type === "弹簧床垫");
  ok("旧备注清掉，长*宽 写反的尺寸调成 宽*长", !("remark" in by["2701-01"]) && by["2701-01"].size === "152*203*35cm" && by["2701-03"].size === "152*203*35cm");
  ok("表里没有的件、别的月都不动", JSON.stringify(by["2701-02"]) === JSON.stringify(old[1]) && JSON.stringify(by["2612-01"]) === JSON.stringify(old[3]));
  ok("没改传进来的那份（点了取消不会留下半截改动）", JSON.stringify(old) === snap);
  m = run(m.items, [g("A", { type: "弹簧-独立袋" }), g("C", { type: "2513", size: "" }), g("D", { type: "弹簧-大芯网" })]);
  ok("原样再导一次 → 新增 0、更新 0", m.added === 0 && m.updated === 0);
  m = run([it("2701-01", "A"), it("2701-02", "A", { plan: "6个月", due: "2027-01+6" })], [g("A", { plan: "6个月" }), g("A")]);
  ok("同 SKU 两行换了行序 → 两件的测试时间不对调", m.updated === 0 && m.added === 0);
  m = run([it("2701-01", "A")], [g("A", { plan: "2个月" })]);
  ok("测试时间改了 → 到期月跟着改", m.items[0].plan === "2个月" && m.items[0].due === "2027-01+2");
  m = run([it("2701-01", "A", { off: { note: "报废", by: "x", at: 1 } })], [g("A", { plan: "2个月" })]);
  ok("手动划掉的件重新导入 → 仍是划掉、不另补一件", m.added === 0 && m.items.length === 1 && m.items[0].off.note === "报废" && m.items[0].plan === "2个月");
  m = run([it("2701-01", "A")], [g("A", { plan: "", reason: "", type: "", size: "" })]);
  ok("表里是空格子 → 留原值", m.updated === 0);
  ctx.a = [it("2608-03", "Z", { type: "弹簧-独立袋" }), it("2608-04", "C", { type: "2513", size: "203.00*152.00*35.00" }), it("2608-05", "Z")];
  const nz = vm.runInContext("rtNorm(a)", ctx);
  ok("早先导入的件读出来也归一；本来就对的原样返回", nz[0].type === "弹簧床垫" && nz[1].type === "弹簧床垫" && nz[1].size === "152*203*35cm" && nz[2] === ctx.a[2] && ctx.a[0].type === "弹簧-独立袋");
}

console.log("\n— 留样清单：手动划掉 / 恢复，不冲掉别人的改动（2026-12-26）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const code = 'let RT=[], RT_USE={}; const RT_ID="__retain", RT_BURN=2, rtNorm=x=>x, rtFind=id=>RT.find(x=>x.id===id), rtFireUses=(id,x)=>(RT_USE[id]||[]).filter(u=>u.type==="cfr1633"&&u.id!==x);' +
    cut("function recStamp(rec){", "/* 同一个浏览器开了两个标签页") + cut("async function rtLoad(){", "async function rtRefreshUse") + cut("const RT_HAD=", "/* 尺寸：导入时") + cut("async function rtSave(items){", "let RT_TOK=0;") +
    ";globalThis.strike=rtStrike; globalThis.gone=(it,id)=>rtGone(it,id); globalThis.had=k=>RT_HAD.add(k);";
  const wait = ms => new Promise(r => setTimeout(r, ms)), cl = x => structuredClone(x), T = Date.now() - 1e5;
  const I = off => ["X", "Y", "Z"].map(id => ({ id, ...(off && off[id] ? { off: { note: off[id] } } : {}) }));
  const mk = (db, srv, o = {}) => {
    const w = { db, srv, up: true, toasts: 0, armed: 0 };
    const push = () => { if (w.db.updatedAt > w.srv.at) w.srv = { at: w.db.updatedAt, items: cl(w.db.retain.items) }; else w.db = { ...w.db, updatedAt: w.srv.at, retain: { items: cl(w.srv.items) } }; w.db.syncedAt = w.db.updatedAt; };
    const ctx = vm.createContext({ setTimeout, clearTimeout, netWhy: (e) => e ? "WHY" : "NET", L3: (z) => z, navigator: { onLine: true }, SYNC: { lost: "" }, $: () => ({ classList: { remove() {} } }), WHO: { name: "A" }, toast: () => { w.toasts++; }, tr: s => s, scheduleSync() {}, syncNow: async () => { await wait(1); if (w.up) push(); },
      dbGet: async () => w.db && cl(w.db), dbPut: async r => { w.db = cl(r); }, api: async () => { if (o.off) throw 0; const s = cl(w.srv); await wait(1); if (o.mid) o.mid(w); return { json: async () => ({ reports: s.at ? [{ payload: { retain: { items: s.items } }, updatedAt: s.at }] : [] }) }; } });
    vm.runInContext(code, ctx); w.ctx = ctx; w.push = push; w.txt = r => r.map(i => i.id + ":" + ((i.off || {}).note || "-")).join(" "); return w; };
  const rec = (at, sy, off) => ({ id: "__retain", updatedAt: at, syncedAt: sy, retain: { items: I(off) } });
  let w = mk(rec(T, T), { at: T, items: I() });
  await w.ctx.strike("X", "n1"); await w.ctx.strike("Z", "n2"); w.push();
  ok("连着划两件 → 两件都在", w.txt(w.srv.items) === "X:n1 Y:- Z:n2", w.txt(w.srv.items));
  await w.ctx.strike("X", null); w.push();
  ok("恢复 → 去掉备注，别的不动", w.txt(w.srv.items) === "X:- Y:- Z:n2" && !("off" in w.srv.items[0]));
  w = mk(rec(T + 9, T + 9, { X: "n1" }), { at: T, items: I() });
  await w.ctx.strike("Z", "n2");
  ok("服务器回包比本机旧（上一次刚传到）→ 不拿旧的盖", w.txt(w.db.retain.items) === "X:n1 Y:- Z:n2", w.txt(w.db.retain.items));
  w = mk(rec(T + 1, T, { X: "mine" }), { at: T + 5e4, items: I({ Y: "B" }) });
  await w.ctx.strike("Z", "n2"); w.push();
  ok("本机有没传上去的改动、别人又划了一件 → 别人的还在", /Y:B Z:n2/.test(w.txt(w.srv.items)), w.txt(w.srv.items));
  w = mk(rec(T + 1, T, { X: "mine" }), { at: T, items: I() }); w.up = false;
  ok("上一次的传不上去 → 不让改、提示", (await w.ctx.strike("Z", "n2")) === false && w.toasts === 1 && w.txt(w.db.retain.items) === "X:mine Y:- Z:-");
  w = mk(rec(T, T), { at: Date.now() + 6e4, items: I({ Y: "B" }) });
  await w.ctx.strike("X", "n1"); w.push();
  ok("上一版是钟快 1 分钟的电脑存的 → 这次照样传得上", w.txt(w.srv.items) === "X:n1 Y:B Z:-", w.txt(w.srv.items));
  w = mk(rec(T, T), { at: T, items: I() }, { off: true });
  ok("断网 → 不改", (await w.ctx.strike("X", "n1")) === false && w.txt(w.db.retain.items) === "X:- Y:- Z:-");
  w.ctx.had("r1|X");
  ok("划掉的件别的记录不能选，原来就选了它的那条照样能用", w.ctx.gone({ id: "X", off: { note: "a" } }, "r2") && w.ctx.gone({ id: "X", off: { note: "a" } }) && !w.ctx.gone({ id: "X", off: { note: "a" } }, "r1"));
}

console.log("\n— 搜索（Ctrl+K）：每种记录的标题、日期、能不能搜到（2026-12-27）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const code = rulesSrc + cut("const reportDate=", "function reportDayOf(m){") + cut("function parseDMY(s){", "\n}\n") + "\n}\n" + cut("function pickLabel(r){", "\n}\n") + "\n}\n" +
    cut("const ckNorm=", "\n") + "\n" + cut("const ckDay=", "\n") + "\n" + cut("const ckRecs=", "\n") + "\n" + cut("function ckRec(m){", "\n}\n") + "\n}\n" + cut("const ncDefOne=", "const ncDefTx=") + cut("const ncDefTx=", "\n") + ";globalThis.run=ckRecs;globalThis.day=ckDay;";
  const DAY = new Date(2026, 11, 27).getTime(), n = (id, type, o) => ({ id, type, updatedAt: DAY, itemNo: "", po: "", testDate: "", ...o });
  const metas = [
    n("nc1", "ncr", { itemNo: "NCR-261203-01", po: "弹簧车间", nc: { no: "NCR-261203-01", src: "ipqc" } }), n("nc2", "ncr", { nc: undefined }),
    n("ru", "rollus", { sku: "SKU-US", sampleNo: "2612-01", testDate: "05/12/2026" }), n("cr", "comprec", { sku: "SKU-CR", testDate: "" }),
    n("l1", "lab", { itemNo: "D28", po: "26120301A01", model: "D28", ymd: "261203", testDate: "04/12/2026" }), n("l2", "lab", { itemNo: "D28", po: "26120302A01", model: "D28", ymd: "261203", testDate: "04/12/2026" }),
    n("fq", "fqc", { itemNo: "02538", po: "PO-9", inspDate: "06/12/2026", desc: "MATTRESS" }), n("iq", "iqc", { itemNo: "1A01", po: "SUP-A", name: "布料", date: "07/12/2026" }),
    n("ip", "ipqc", { ws: "弹簧车间", proc: "串簧", date: "08/12/2026" }), n("oq", "oqc", { container: "CONT1", podi: "PO-7", seal: "S-1", date: "09/12/2026" }),
    n("cf", "cfr1633", { sku: "FR-1", videoNo: "V-3", testDate: "10/12/2026" }), n("st", "struct", {}),
    n("ncv", "ncr", { nc: { no: "NCR-261203-02" } }), n("ncc", "ncr", { nc: { no: "NCR-261203-03" } }),
    ...["fqc", "iqc", "ipqc", "oqc", "lab", "cfr1633"].map(t => n("nd-" + t, t, { sku: "X", container: "X" })) ];
  const DICT = { "弹簧车间": "Spring Workshop", "串簧": "Coiling", "脏污": "Stain" };
  let DAYF;
  const mk = async lang => {
    const ctx = vm.createContext({ LANG: lang, LATIN: lang !== "zh", tr: s => lang === "zh" ? s : DICT[s] || s, tProc: (w, p) => p, ncT: k => k === "ncr" ? "不合格处理" : k, ncNo: t => t.no,
      metaAll: async () => metas, CFG_TYPES: ["struct", "ncr"], ROLL_SPEC: { rollus: { zh: "美标滚压测试" }, comprec: { zh: "压缩恢复测试" } }, moduleById: id => ({ fqc: 1, iqc: 1, ipqc: 1, oqc: 1, lab: 1, cfr1633: 1 })[id] && { zh: "板块" + id },
      NC_ALL: [{ id: "nc1", ncr: { no: "NCR-261203-01", at: new Date(2026, 11, 3, 9).getTime(), where: "弹簧车间", proc: "串簧", model: "SPR-88", def: "脏污 ×3", lot: "全检", status: "open" } },
        { id: "ncv", ncr: { no: "NCR-261203-02", at: new Date(2026, 11, 3, 9).getTime(), model: "A", status: "void" } }, { id: "ncc", ncr: { no: "NCR-261203-03", at: new Date(2026, 11, 3, 9).getTime(), model: "B", status: "closed" } }] });
    vm.runInContext(code, ctx);
    DAYF = ctx.day;
    return Object.fromEntries((await ctx.run()).map(r => [r.id, r]));
  };
  const z = await mk("zh"), e = await mk("en"), has = (r, ...w) => w.every(x => r.hay.includes(x.toLowerCase()));
  ok("处理单：型号、问题、车间、工序、检验方式都搜得到", has(z.nc1, "spr-88", "脏污", "弹簧车间", "串簧", "全检") && z.nc1.vals.includes("spr-88"), z.nc1.hay);
  ok("处理单：显示开单日和型号，不是最后修改日", z.nc1.s === "不合格处理 · 03/12/2026 · SPR-88 · 弹簧车间", z.nc1.s);
  ok("英语：车间显示译文，中文和译文都搜得到", e.nc1.s.endsWith("SPR-88 · Spring Workshop") && has(e.nc1, "spring workshop", "coiling", "stain", "弹簧车间", "脏污"), e.nc1.s);
  ok("一条坏的处理单不影响别的记录", z.nc2 && z.nc2.t === "NCR" && Object.keys(z).length === metas.length - 1, Object.keys(z).join());
  ok("滚压测试显示测试日期；没填的不显示日期", z.ru.s === "美标滚压测试 · 05/12/2026" && z.cr.s === "压缩恢复测试", z.ru.s + " | " + z.cr.s);
  ok("六个检验板块没填日期的也不显示日期（不拿修改日充数）", ["fqc", "iqc", "ipqc", "oqc", "lab", "cfr1633"].every(t => !/\d\d\/\d\d\/\d{4}/.test(z["nd-" + t].s + z["nd-" + t].hay)), z["nd-ipqc"].s);
  ok("处理单：作废、关闭的标出状态，进行中的不标", z.ncv.s.startsWith("不合格处理 · st_void · 03/12/2026") && z.ncc.s.startsWith("不合格处理 · st_closed · ") && has(z.ncv, "st_void") && !z.nc1.s.includes("st_"), z.ncv.s + " | " + z.ncc.s);
  ok("日期几种写法都认，品号不会被当成日期", DAYF("2026-11-03") === "03/11/2026" && DAYF("2026/11/3") === "03/11/2026" && DAYF("2026-11") === "/11/2026" && !DAYF("02538-16") && !DAYF("26120301a01"), [DAYF("2026-11-03"), DAYF("2026/11/3"), DAYF("2026-11")].join());
  ok("实验室同一天同型号的两批分得开", z.l1.t === "D28 · 26120301A01" && z.l2.t === "D28 · 26120302A01", z.l1.t + " | " + z.l2.t);
  ok("成品、来料、制程、装柜、阻燃的标题和日期", [z.fq, z.iq, z.ip, z.oq, z.cf].map(r => r.t + "@" + (r.s.match(/\d\d\/\d\d\/\d{4}/) || [""])[0]).join("|") ===
    "02538 · PO-9@06/12/2026|1A01 · SUP-A@07/12/2026|弹簧车间 · 串簧@08/12/2026|CONT1 · PO-7@09/12/2026|FR-1@10/12/2026", [z.fq, z.iq, z.ip, z.oq, z.cf].map(r => r.t).join("|"));
}

/* 侧边栏滚动条：只在鼠标停在侧边栏上时出现。点过菜单后焦点会留在菜单上，用 :focus / :focus-within 显示就一直不消失（2026-12-27 出过） */
{
  const css = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const show = [...css.matchAll(/([^{}]*#sidenav[^{}]*)\{([^{}]*)\}/g)].filter(m => /scrollbar-thumb/.test(m[1]) || /scrollbar-color/.test(m[2])).filter(m => !/^\s*(background:transparent|scrollbar-width:thin;scrollbar-color:transparent transparent)/.test(m[2]));
  ok("侧边栏滚动条只跟鼠标走，移开就消失", show.length >= 2 && show.every(m => m[1].split(/,(?![^(]*\))/).every(s => /#sidenav:hover/.test(s) && !/:focus/.test(s))), show.map(m => m[1].trim()).join(" | "));
}

console.log("\n— 有没有传上去：顶栏、提交以服务器收到为准（2026-12-29）—");
{
  const a = src.indexOf("const UP_DIRTY="), b = src.indexOf("/* ── 点顶栏那颗云", a), d = src.indexOf("const LOCK_BUSY=new Set()"), e = src.indexOf("function lockRepaint(id){", d);
  const u0 = src.indexOf("const unsent = "), code = src.slice(u0, src.indexOf("\n", u0)) + "\n" + src.slice(a, b) + src.slice(d, e) + ";function lockRepaint(){}";
  const mkU = () => { const sched = [], cx = vm.createContext({ Date, Math, Map, Set, Promise, String, setTimeout, clearTimeout, console, L3: (z) => z, tr: (z) => z, navigator: { onLine: true }, syncTimer: 0,
    SYNC: { enabled: true, at: 1, pending: 0, busy: false, err: null }, paintSync() {}, scheduleSync: () => sched.push(1), syncSoon: () => sched.push(2), toast() {}, paintLockUI() {}, openRecs: () => [], UP_TRY: 0, dels: [], delRows: () => cx.dels, delAll: () => Object.fromEntries(cx.dels.map((d) => [d.id, d])), delHas: (id) => cx.dels.some((d) => d.id === id), delFails: () => cx.dels.filter((d) => d.bad).length, CLOCK_BAD: false, clockMsg: (h) => h ? "因时间没传上去" : "时间不准" });
    vm.runInContext(code, cx); return { cx, sched, ev: (x) => vm.runInContext(x, cx) }; };
  let u = mkU(); const st = () => u.ev("upState()").slice(0, 2).join("|"), M = (id, o = {}) => ({ id, updatedAt: 5, syncedAt: 5, ...o });
  ok("全部传好：打勾、没有文字", st() === "ok|", st());
  u.cx.SYNC.busy = true; ok("  后台在拉别人的：照样打勾，不写字", st() === "ok|", st()); u.cx.SYNC.at = 0; ok("  打开页面后第一次：下载中", st() === "load|下载中…", st()); u.cx.SYNC.at = 1; u.cx.SYNC.busy = false;
  u.cx.m = M("a", { syncedAt: 0 }); u.ev("upMark('a',m)"); ok("一写进本机就算待上传，不等下一轮去数", st() === "wait|1 条待上传", st());
  ok("  新多出来的一条马上排上传，不等填内容；同一条再存不重复排，传完的不排", u.sched.length === 1 && (u.ev("upMark('a',m)"), u.sched.length === 1) && (u.cx.m = M("z"), u.ev("upMark('z',m)"), u.sched.length === 1));
  u.cx.m = M("b", { photoPending: 3 }); u.ev("upMark('b',m)"); ok("  文字传了、照片没传完的也算", st() === "wait|2 条待上传", st());
  u.cx.navigator.onLine = false; ok("  没网：离线和条数", st() === "off|离线 · 2 条待上传", st()); u.cx.navigator.onLine = true;
  u.ev("UP_FAIL.set('a','srv')"); ok("  传不上去：变红、写几条失败", st() === "bad|1 条上传失败", st());
  ok("  服务器出错的隔一分钟再试；钟快、锁了照片的不反复试", u.ev("upRetry()") === true && u.ev("UP_DIRTY.delete('b'); UP_FAIL.set('a','clock'); upRetry()") === false);
  u.ev("UP_FAIL.set('a','role')"); ok("  要换账号才能传的：算待上传，不算失败", u.ev("SYNC.pending=UP_DIRTY.size; upFails()") === 0 && st() === "wait|1 条待上传", st());
  u.cx.rows = [M("a"), M("c", { updatedAt: 9, lockWait: 1 })]; u.ev("upCount(rows)"); ok("  每轮同步后按索引重算：传完的去掉，漏掉的补上", st() === "wait|1 条待上传" && u.ev("UP_DIRTY.has('c') && UP_HELD.has('c') && !UP_FAIL.size"), st());
  u.ev("upMark('c',null)"); ok("  删掉的不再算", st() === "ok|", st()); u.cx.SYNC.lost = "net"; ok("  没有待上传、但连接服务器失败：不打勾", st() === "bad|服务器连接失败", st());
  u.cx.CLOCK_BAD = true; ok("  服务器连不通时先说连接失败；连得上、时间不准：一直写着", st() === "bad|服务器连接失败" && (u.cx.SYNC.lost = "", st()) === "bad|本设备时间不准确", st());
  u.cx.m = M("d", { syncedAt: 0 }); u.ev("upMark('d',m)"); ok("  有待上传的先写待上传；更正后恢复打勾", st() === "wait|1 条待上传" && (u.ev("upMark('d',null)"), u.cx.CLOCK_BAD = false, st()) === "ok|", st());

  u = mkU(); u.cx.dels = [{ id: "g" }]; u.ev("upCount([])"); ok("只有等确认的删除：写待删除", st() === "wait|1 条待删除", st());
  u.cx.navigator.onLine = false; ok("  没网：离线和条数", st() === "off|离线 · 1 条待删除", st()); u.cx.navigator.onLine = true;
  u.cx.dels = [{ id: "g", bad: 1 }]; ok("  服务器没答应：变红", st() === "bad|1 条删除失败", st());
  u.cx.m = M("a", { syncedAt: 0 }); u.ev("upMark('a',m)"); ok("  又有待上传的：合起来写待处理，失败的只数失败的", st() === "bad|1 条删除失败" && (u.cx.dels = [{ id: "g" }], st()) === "wait|2 条待处理", st());
  u.ev("UP_FAIL.set('g','net'); upMark('g',null)"); ok("  本机删掉那一下，不把失败原因清掉；一分钟后照样重试", u.ev("UP_FAIL.get('g')") === "net" && u.ev("UP_DIRTY.clear(); upRetry()") === true);

  u = mkU(); const S = (o) => { u.cx.r = { id: "x", ...o }; return u.ev("recSent(r)"); };
  ok("没提交的、服务器上就是这一版的：不用等", S({ locked: 0, updatedAt: 9, syncedAt: 0 }) && S({ locked: 8, updatedAt: 9, syncedAt: 9 }));
  { const at = src.slice(src.indexOf("async function lockAsk("), src.indexOf("/* 记录表上点「查看」")), st = src.slice(src.indexOf("function recStamp(rec){"), src.indexOf("}\n", src.indexOf("function recStamp(rec){")) + 2), now = Date.now(), lx = vm.createContext({ Math, uiConfirm: async () => true, tr: (z) => z, isAdmin: () => false, Date: { now: () => now - 120000 } });
    vm.runInContext(st + at, lx); lx.r = { id: "x", locked: 0, updatedAt: now - 5000, syncedAt: now - 5000 }; await vm.runInContext("lockAsk(r,'',()=>r)", lx); lx.r.updatedAt = vm.runInContext("recStamp(r)", lx);
    ok("设备慢两分钟，别人刚存过这条：断网提交不算「已提交」", lx.r.locked > 0 && !S(lx.r) && S({ ...lx.r, syncedAt: lx.r.updatedAt }), JSON.stringify([lx.r, now])); }
  ok("提交了、服务器还是提交前那一版：没收到", !S({ locked: 8, updatedAt: 8, syncedAt: 5 }) && !S({ locked: 8, updatedAt: 8, syncedAt: 0 }));
  ok("  提交之后管理员又改、改动还没传：照样算提交了", S({ locked: 8, updatedAt: 20, syncedAt: 9 }));
  const wait = (x) => { u.ev("res=null; upSend('x',8" + (x || "") + ").then(v=>{res=v})"); return async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); return u.ev("res"); }; };
  let r = wait(); u.cx.r = { id: "x", locked: 0, updatedAt: 7 }; u.ev("upGot(r)"); const early = await r(); u.cx.r = { id: "x", locked: 8, updatedAt: 8 }; u.ev("upGot(r)");
  ok("等回复：提交前那一版传到了不算，收到锁定的那一版才算；照片还在传也算收到", early === null && (await r()) === "ok" && S({ locked: 8, updatedAt: 8, syncedAt: 5 }));
  r = wait(); await u.ev("upSettle([...UP_WAIT.values()])"); ok("  一轮跑完没传成：没收到", (await r()) === "fail");
  r = wait(); u.cx.navigator.onLine = false; await u.ev("upSettle([...UP_WAIT.values()])"); ok("  跑到一半断网：按没网说", (await r()) === "off" && (await u.ev("upSend('y',8)")) === "off"); u.cx.navigator.onLine = true;
  r = wait(",async()=>true"); await u.ev("upSettle([...UP_WAIT.values()])"); ok("  处理单：操作都发出去了就是收到", (await r()) === "ok");
  u = mkU(); u.cx.L3 = (z) => z; const ny = (h, w) => { u.ev("UP_FAIL.clear()"); if (w) u.ev("UP_FAIL.set('x','" + w + "')"); return u.ev("upNotYet('" + h + "','x')"); };
  ok("没传成的照实说原因：服务器异常、连接失败、没有联网分开", ny("fail", "srv") === "未上传。服务器异常，系统将自动重试。内容和照片已保存在本设备。" && ny("fail", "net") === "未上传。服务器连接失败，系统将自动重试。内容和照片已保存在本设备。" && ny("off", "net") === "未上传，联网后自动上传。内容和照片已保存在本设备。", ny("fail", "srv"));
  const sent = async (rec, on = true) => { u.cx.navigator.onLine = on; u.cx.dbGet = async () => rec; u.ev("res=null; upCfgSent('__notice').then(v=>{res=v})"); await u.ev("upSettle([...UP_WAIT.values()])"); for (let i = 0; i < 6; i++) await Promise.resolve(); u.cx.navigator.onLine = true; return u.ev("res"); };
  ok("公告、流程设置：服务器收到了才算发布 / 保存；断网、没传成都不算", (await sent({ updatedAt: 9, syncedAt: 9 })) === true && (await sent({ updatedAt: 9, syncedAt: 5 })) === false && (await sent({ updatedAt: 9, syncedAt: 9 }, false)) === false);
  const vis = ["英语", "印尼语"].flatMap((n) => readFileSync(new URL("./前端/脚本/语言词典-" + n + ".js", import.meta.url), "utf8").split("\n").filter((l) => /^\s*"/.test(l) && /同步|\bsync|sinkron/i.test(l)));
  ok("界面上统一说「上传」，词典里不再有「同步」", !vis.length, vis.slice(0, 3).join(" "));
}

console.log("\n— 点顶栏的上传状态：每种状态点了都有反应（2026-12-29）—");
{
  const a = src.indexOf("const UP_DIRTY="), b = src.indexOf("/* 配置记录没有板块名", a), c = src.indexOf("function upOpen(){"), d = src.indexOf("const upClose=", c), u0 = src.indexOf("const unsent = ");
  const code = src.slice(u0, src.indexOf("\n", u0)) + "\n" + src.slice(a, b) + src.slice(c, d) + ";let UP_SIG='';";
  /* end：这一轮查完是什么结果；网络什么时候回话由 done() 定 */
  const mkK = (o = {}) => {
    const k = { said: [], runs: 0, soon: 0, opened: 0, bar: [] }; let rel = null;
    const S = { enabled: true, at: 1, pending: 0, busy: false, err: null, ...(o.S || {}) }, dlg = { get open() { return false; }, showModal() { k.opened++; } };
    const cx = vm.createContext({ Date, Math, Map, Set, Promise, String, console, L3: (z) => z, tr: (z) => z, navigator: { onLine: !o.off }, SYNC: S, WHO_SWAP: false, delRows: () => [], delAll: () => ({}), delHas: () => false, delFails: () => 0, CLOCK_BAD: !!o.clock, clockMsg: () => "时间不准", clockToast: () => k.said.push("时间不准"),
      toast: (m) => k.said.push(m), scheduleSync() {}, syncSoon: () => { k.soon++; }, upRender: async () => {}, $: () => (o.nodlg ? {} : dlg), document: { querySelector: () => (o.modal ? {} : null) }, paintSync: () => k.bar.push(cx.ev("upState()[1]")) });
    let fly = null; cx.ev = (x) => vm.runInContext(x, cx);
    cx.syncNow = () => { if (fly) return fly; k.runs++; S.busy = true; return fly = new Promise((r) => { rel = r; }).then(() => { fly = null; S.busy = false; Object.assign(S, o.end || {}); if (o.then) o.then(cx, S); }); };
    vm.runInContext(code, cx); if (o.first) cx.syncNow();
    k.click = () => cx.ev("upClick()"); k.done = () => rel && rel(); k.S = S; k.cx = cx; k.st = () => cx.ev("upState()").slice(0, 2).join("|"); return k;
  };
  const one = async (o) => { const k = mkK(o), p = k.click(); k.mid = k.st(); k.midSaid = k.said.length; k.done(); await p; return k; }, NET = "服务器连接失败，系统将自动重试。", ALL = "全部已上传，没有待上传的记录", OFF = "当前网络不可用，本设备没有待上传的记录";
  let k = await one({ S: { lost: "net" }, end: { err: "net", lost: "net" } }); ok("服务器连接失败：点了马上写「正在连接服务器…」，还是连不上就弹提示", k.mid === "load|正在连接服务器…" && k.said.join() === NET && k.st() === "bad|服务器连接失败", [k.mid, k.said.join(), k.st()].join(" / "));
  { const q = mkK({ S: { lost: "net" }, end: {} }), p = q.click(); q.done(); await new Promise((r) => setTimeout(r, 5)); const two = q.runs; q.S.lost = ""; q.done(); await p; ok("  碰上只拉几条的那一趟：再正经查一次，不把顶栏还红着的说成全部已上传", two === 2 && q.runs === 2 && q.said.join() === ALL, [two, q.said.join()].join()); }
  k = await one({ S: { lost: "net" }, end: { err: "net", lost: "srv" } }); ok("  连得上、服务器报错：说服务器异常", k.said.join() === "服务器异常，系统将自动重试。" && k.st() === "bad|服务器异常", k.said.join() + k.st());
  k = await one({ S: { lost: "net" }, end: { lost: "" } }); ok("  重试成功：说全部已上传", k.said.join() === ALL && k.st() === "ok|", k.said.join());
  k = mkK({ S: { lost: "net" }, end: { err: "net", lost: "net" } }); const ps = [k.click(), k.click(), k.click()]; k.done(); await Promise.all(ps); ok("  连着点三下：只查一次、只提示一次", k.runs === 1 && k.said.length === 1, k.runs + "/" + k.said.length);
  k = mkK({ S: { lost: "net", err: null, busy: true } }); ok("  后台自动重试的那几十秒：顶栏照写连接失败，不打勾", k.st() === "bad|服务器连接失败", k.st());
  k = await one({}); ok("全部已上传：点了也先写正在连接，再说全部已上传", k.mid === "load|正在连接服务器…" && k.said.join() === ALL, k.mid + k.said.join());
  k = await one({ first: true }); ok("后台正在同步：马上有反应，不另外发请求", k.mid === "load|正在连接服务器…" && k.runs === 1 && k.said.join() === ALL, k.mid);
  k = await one({ first: true, S: { at: 0 }, then: (c, s) => { s.at = 1; } }); ok("打开页面后第一次下载中：说正在下载，下完再说结果", k.mid === "load|下载中…" && k.midSaid === 1 && k.said.join() === "正在下载数据，请稍候。," + ALL, k.mid + k.said.join());
  k = await one({ off: true }); ok("离线、没有待上传：马上说网络不可用，不等", k.midSaid === 1 && k.said.join() === OFF && !k.runs, k.said.join());
  k = await one({ then: (c) => { c.navigator.onLine = false; } }); ok("  等的时候断网：说网络不可用", k.said.join() === OFF, k.said.join());
  k = await one({ clock: true }); ok("设备时间不准确：再说一次怎么改", k.mid === "load|正在连接服务器…" && k.said.join() === "时间不准", k.said.join());
  for (const [n, o] of [["待上传", {}], ["离线、有待上传", { off: true }], ["上传失败", { fail: 1 }]]) { k = mkK({ ...o, S: { pending: 2 } }); if (o.fail) k.cx.ev("UP_DIRTY.add('a'); UP_FAIL.set('a','srv')"); await k.click(); ok(n + "：打开清单并马上上传", k.opened === 1 && k.soon === 1 && !k.said.length, k.opened + "/" + k.soon); }
  k = mkK({ modal: 1, S: { pending: 2 } }); await k.click(); ok("  已有别的弹窗开着、清单打不开：弹一句几条待上传，照样马上上传", !k.opened && k.said.join() === "2 条待上传" && k.soon === 1, k.said.join());
  k = await one({ then: (c, s) => { s.pending = 1; } }); ok("  等的时候新改了一条：说 1 条待上传", k.said.join() === "1 条待上传", k.said.join());
  k = await one({ end: { err: "auth" } }); ok("会话过期：那边已经提示，不再盖上别的话", !k.said.length, k.said.join());
}

console.log("\n— 设备时间：快了慢了都提示，网络慢不误报（2026-12-29）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("切不出 " + a); return src.slice(i, j); };
  const code = cut("const CLOCK_TOL=", "function reportLost(){") + cut("async function liveAsk(", "\n}\n") + "\n}\n";
  const MIN = 60e3, SRV = 1_800_000_000_000;
  /* off = 本机比服务器快多少；up / proc / down = 去程、服务器查库、下载内容各花多久 */
  const mkC = (off, up = 200, down = 300, proc = 100) => {
    const o = { off, up, down, proc, real: SRV, urls: [], said: [], tip: { textContent: "", on: false } };
    const cx = vm.createContext({ Math, String, Number, Promise, RULES: [], L3: (z) => z,
      Date: { now: () => o.real + o.off }, performance: { now: () => o.real - SRV + 5000 },
      $: () => ({ get textContent() { return o.tip.textContent; }, classList: { remove: () => { o.tip.on = false; } } }), toast: (m) => { o.said.push(m); o.tip = { textContent: m, on: true }; },
      api: async (p) => { o.urls.push(p); o.real += o.up; const now = o.real; o.real += o.proc; return { json: async () => { o.real += o.down; return { reports: [], now }; } }; } });
    vm.runInContext(code + ";globalThis.S=()=>CLOCK_BAD; globalThis.held=()=>{CLOCK_BAD=CLOCK_HELD=true;};", cx);
    o.round = async () => { await cx.liveAsk("/api/list"); cx.clockTell(); return cx.S(); }; o.cx = cx; return o;
  };
  const say = "本设备时间不准确，请将日期和时间设为自动。";
  let o = mkC(6 * MIN); ok("快 6 分钟：提示", (await o.round()) && o.said.join() === say, o.said.join());
  ok("  再同步几轮不重复弹，不另外发请求", (await o.round()) && (await o.round()) && o.said.length === 1 && o.urls.length === 3 && o.urls.every((p) => p.startsWith("/api/list")), o.urls.join());
  o.off = 0; ok("  更正后下一轮消失，开着的提示一起收起", !(await o.round()) && !o.tip.on && o.said.length === 1);
  o = mkC(-6 * MIN); ok("慢 6 分钟：同一句提示", (await o.round()) && o.said.join() === say, o.said.join());
  o = mkC(-6 * MIN, 200, 170e3); ok("  内容下载了将近 3 分钟：慢 6 分钟照样查得出", await o.round());
  o = mkC(4 * MIN); const f4 = await o.round(), n1 = o.said.length; o = mkC(-4 * MIN); ok("快 4 分钟、慢 4 分钟：不提示", !f4 && !n1 && !(await o.round()) && !o.said.length);
  const slow = []; for (const [a, b, c] of [[400e3, 100, 100], [100, 100, 400e3], [200e3, 400e3, 200e3], [100, 400e3, 100]]) { o = mkC(0, a, b, c); slow.push(await o.round(), o.said.length > 0); }
  ok("网络很慢（去程、查库、下载各卡 6 分多钟）、时间准确：不误报", !slow.some(Boolean), slow.join());
  o = mkC(4 * MIN, 25e3, 170e3, 5e3); ok("  快 4 分钟又碰上慢网络：也不误报", !(await o.round()));
  o = mkC(6 * MIN); o.cx.held(); await o.round(); ok("因此没传上去：加一句更正后将自动上传，只弹一次", o.said.join() === say + "更正后将自动上传。" && (o.cx.held(), await o.round()) && o.said.length === 1, o.said.join("|"));
  o = mkC(6 * MIN); await o.round(); o.cx.held(); await o.round(); ok("  先提示过时间不准、之后有记录没传上去：再说这一次", o.said.length === 2 && o.said[1].endsWith("更正后将自动上传。"), o.said.join("|"));
  const old = readFrontend().match(/"[^"\n]*(时间快了|时间偏快|时间不准[^确]|时间比服务器)[^"\n]*"/g); ok("界面上只说「本设备时间不准确」，不说快了、慢了", !old, String(old));
}

console.log("\n— 报告编号：先定下来，再跟锁定一起存、一起传（2026-12-29）—");
{
  const code = src.slice(src.indexOf("const LOCK_NUM=new Set()"), src.indexOf("/* 人填的编号跟别的记录重了"));
  const mk = (o = {}) => {
    const db = new Map(Object.entries(o.db || {})), ls = new Map(), k = { db, ls, said: [], sent: [], at: [] }, srv = new Set(o.srv || []);
    const cx = vm.createContext({ Date, Math, Map, Set, Promise, Object, JSON, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 40)), clearTimeout, console, L3: (z) => z, tr: (z) => z, toast: (m) => k.said.push(m), localStorage: { getItem: (x) => ls.get(x) ?? null, setItem: (x, v) => ls.set(x, v) },
      SYNC: { enabled: true }, WHO: null, REC_GONE: new Set(), isGhost: () => false, isViewer: () => false, lockRepaint() {}, openRecs: () => [], RULES: [], saveFlush: async () => {}, saveSoon() {}, scheduleSync() {}, unsent: (m) => m.updatedAt !== m.syncedAt, recStamp: (r) => Math.max(Date.now(), (r.updatedAt || 0) + 1),
      typeRule: () => ({ rpt: { of: (r) => (r.rpt = r.rpt || {}), base: (r) => r.day + "01", next: (n) => String(+n + 1) } }), lockSend: (r) => k.sent.push(structuredClone(r)),
      liveLoad: async () => { k.at.push(db.get("a") && db.get("a").locked); if (o.off) return { ok: false }; if (o.hang) return new Promise(() => {}); await new Promise((r) => setTimeout(r, 15)); srv.forEach((n) => db.set("s" + n, { id: "s" + n, type: "lab", rptNo: n })); return { ok: true }; },
      dbGet: async (id) => db.get(id), metaAll: async () => [...db.values()].map((r) => ({ ...r, rptNo: r.rptNo || (r.rpt || {}).no || "" })), patchRec: async (id, f) => { const r = db.get(id); if (r) f(r); return r || null; } });
    vm.runInContext(code, cx); k.cx = cx; k.ev = (x) => vm.runInContext(x, cx); cx.rec = db.get("a"); return k;
  };
  const A = (o) => ({ a: { id: "a", type: "lab", day: "261229", updatedAt: 5, syncedAt: 5, locked: 0, ...o } });
  let k = mk({ db: A(), srv: ["26122901"] }); await k.ev("rptNoLock(rec,()=>rec,()=>{ saved=JSON.stringify([rec.locked>0,rec.rpt.no]); })");
  ok("别人刚用掉默认编号、本机还不知道：先问完再锁，存的那一下锁定和编号都在", k.cx.saved === '[true,"26122902"]' && !k.at[0] && k.sent.length === 1 && k.sent[0].rpt.no === "26122902" && k.said.some((m) => /改为 26122902/.test(m)), JSON.stringify([k.cx.saved, k.said]));
  k = mk({ db: A(), srv: ["26122901"], hang: 1 }); await k.ev("rptNoLock(rec,()=>rec,()=>{ rec.updatedAt++; })"); ok("服务器一直没回应：按本机的编，照样提交，记着上传前再核对", k.sent[0].rpt.no === "26122901" && k.ev("rptChk().a.w") === 1);
  k.cx.liveLoad = async () => { k.db.set("s", { id: "s", type: "lab", rptNo: "26122901" }); return { ok: true }; }; await k.ev("metaAll().then(r=>rptNoRecheck(r))"); ok("  联网后上传之前发现重了：自动换下一个，并说明", k.db.get("a").rpt.no === "26122902" && k.said.some((m) => /改为 26122902/.test(m)) && k.ev("!rptChk().a.w"));
  k = mk({ db: A(), off: 1 }); await k.ev("rptNoLock(rec,()=>rec,()=>{ rec.updatedAt++; })"); k.ev("rptPrinted(rec)"); k.cx.liveLoad = async () => { k.db.set("s", { id: "s", type: "lab", rptNo: "26122901" }); return { ok: true }; }; await k.ev("metaAll().then(r=>rptNoRecheck(r))");
  ok("  断网时已经打印过的：不换号，也不要服务器拦", k.db.get("a").rpt.no === "26122901" && k.ev("rptNoAsk(rec)") === ""); k.db.get("a").syncedAt = k.db.get("a").updatedAt; k.db.set("s", { id: "s", type: "lab", rptNo: "26122901" }); await k.ev("rptNoAfter()"); ok("  传上去以后提示重复，只提示一次", k.said.filter((m) => /与其他报告重复/.test(m)).length === 1 && (await k.ev("rptNoAfter()"), k.said.filter((m) => /与其他报告重复/.test(m)).length === 1));
  k = mk({ db: A() }); await k.ev("rptNoLock(rec,()=>rec,()=>{ rec.updatedAt++; })"); ok("两台同时提交：传的时候带着编号请服务器核对", k.ev("rptNoAsk(rec)") === "26122901"); await k.ev("rptNoAgain(rec)"); ok("  服务器说用掉了（本机还看不到）：换下一个再传", k.db.get("a").rpt.no === "26122902" && k.ev("rptNoAsk(rec)") === "26122902");
  k = mk({ db: A({ rpt: { no: "手填号" } }) }); await k.ev("rptNoLock(rec,()=>rec,()=>{ rec.updatedAt++; })"); ok("人填的编号不动，也不请服务器拦", k.sent[0].rpt.no === "手填号" && k.ev("rptNoAsk(rec)") === "");
  k = mk({ db: A() }); { const p = k.ev("rptNoLock(rec,()=>null,()=>{})"); k.db.delete("a"); k.cx.REC_GONE.add("a"); await p; } ok("等的时候删掉了：不会又冒出来", !k.db.has("a") && !k.sent.length);
}

console.log("\n— 本机照片清理：动手前先跟服务器确认（2026-12-29）—");
{
  const code = src.slice(src.indexOf("const PHOTO_KEEP_MS"), src.indexOf("\n}\n", src.indexOf("async function cleanupOldPhotos(")) + 2), k1 = src.indexOf("const photosOf = rows"), k2 = src.indexOf("\n", src.indexOf("const photosGone = ")) + 1;
  const run = async (photos, fail) => {
    const db = new Map([["a", { id: "a", type: "fqc", locked: 1, updatedAt: 9, syncedAt: 9, photos: { x: { size: 3 } }, photoAt: { x: 5 }, serverPhotos: { x: { updatedAt: 5 } }, photoOps: {} }]]), ls = new Map([["qc-photo-clean-at", "1"]]); let sync = 0;
    const cx = vm.createContext({ Date, Math, Map, Object, JSON, String, NO_BACKEND: false, SYNC: { enabled: true }, STORE: "s", LIVE_BATCH: 300, typesWith: () => ["fqc"], openRecs: () => [], localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) }, scheduleSync: () => { sync++; },
      photoReput: (r, l) => l.filter((s) => r.photos[s] && !r.photoOps[s] && (r.photoOps[s] = "put")), liveRows: async () => { if (fail) throw new Error("net"); return { rows: [{ id: "a", deleted: false, photos }] }; },
      tx: async (_, __, f) => { const q = {}; f({ objectStore: () => ({ openCursor: () => q }) }); for (const [key, value] of db) q.onsuccess({ target: { result: { key, value, continue() {} } } }); q.onsuccess({ target: { result: null } }); }, recSwap: async (id, f) => { const v = f(structuredClone(db.get(id))); if (v) db.set(id, v); return v; } });
    vm.runInContext(src.slice(k1, k2) + code, cx); await vm.runInContext("cleanupOldPhotos()", cx); return { r: db.get("a"), sync, at: ls.get("qc-photo-clean-at") };
  };
  let t = await run([{ slot: "x", updated_at: 5, size: 3, deleted: 0 }]); ok("服务器上确实有：照常清掉本机那份", !t.r.photos.x);
  t = await run([{ slot: "x", updated_at: 6, size: -2, deleted: 1 }]); ok("记录删了又恢复、服务器上没有了：不清，改成补传", !!t.r.photos.x && t.r.photoOps.x === "put" && t.sync === 1);
  t = await run([]); ok("服务器上找不到这张：不清", !!t.r.photos.x);
  t = await run([], true); ok("没问到服务器：不清，下次打开页面再试", !!t.r.photos.x && t.at === "1");
}

console.log("\n— 直接读服务器：跟服务器逐条对齐（2026-12-29）—");
{
  /* 真的服务端接口 + 真的页面代码，中间的网络换成直接调用；本机库换成一个 Map */
  const { apiList, apiRows, SUM_MOD } = await import("./qc-worker/src/direct-read.js");
  const { schemaSQL } = await import("./qc-worker/load-schema.mjs"); const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(":memory:"); d.exec(schemaSQL());
  const env = { DB: { prepare(sql) { const m = (a) => ({ first() { return d.prepare(sql).all(...a)[0] || null; }, all() { return { results: d.prepare(sql).all(...a) }; } }); return { bind: (...a) => m(a), ...m([]) }; } } };
  const put = (id, type, at, fields, o = {}) => d.prepare("INSERT OR REPLACE INTO reports (id,type,updated_at,deleted,payload,srv_at) VALUES (?,?,?,?,?,?)").run(id, type, at, o.del ? 1 : 0, JSON.stringify({ fields, ...(o.lab ? { lab: o.lab } : {}) }), o.srv ?? at);
  const a = src.indexOf("const LIVE_ON="), b = src.indexOf("/* ── 哪一屏要读哪一段"), r0 = src.indexOf("function rangeSpan("), r1 = src.indexOf("\n}\n", r0) + 2, p0 = src.indexOf("function parseDMY("), p1 = src.indexOf("\n}\n", p0) + 2, l0 = src.indexOf("function labRangeOf("), l1 = src.indexOf("\n}\n", l0) + 2;
  const log = [], local = new Map(), DAY = { fqc: "inspDate", lab: "testDate", cfr1633: "testDate", comprec: "testDate", rollus: "testDate", rolleu: "testDate" };
  const cx = vm.createContext({ Date, Math, Map, Set, Number, String, Object, JSON, Promise, Error, console, setTimeout, performance, clockCheck() {}, RULES: [], localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: { onLine: true }, SYNC: { enabled: true }, whoSwapped: () => false,
    typeRule: (t) => ({ day: DAY[t] }), metaAll: async () => [...local.values()], refreshPending: async () => {}, sideNgRefresh: async () => {}, syncedAll() {}, $: (q) => cx.dom[q] || null, dom: {},
    today: () => "29/12/2026", fromDateInput: (v) => (v ? v.split("-").reverse().join("/") : ""),
    api: async (u, o = {}) => { log.push(u.replace(/since=\d+/, "since")); if (cx.dead) throw new Error("timeout"); const url = new URL("http://x" + u); return url.pathname === "/api/rows" ? apiRows(new Request(url, { method: "POST", body: o.body }), env) : apiList(env, url); },
    /* 照 pullAll 的规矩：本机有没传的不覆盖，删了的去掉，旧的换掉 */
    pullAll: async (rows) => { let n = 0; for (const r of rows) { const m = local.get(r.id); if (r.deleted) { if (m) { local.delete(r.id); n++; } continue; } if (m && (m.updatedAt !== m.syncedAt || r.updated_at <= m.updatedAt)) continue;
      const v = d.prepare("SELECT * FROM reports WHERE id=?").get(r.id), p = JSON.parse(v.payload); local.set(r.id, { id: r.id, type: v.type, updatedAt: v.updated_at, syncedAt: v.updated_at, ...p.fields, ...(p.lab ? { ymd: String(p.lab.ymd || "") } : {}) }); n++; } return { n }; } });
  vm.runInContext(src.slice(a, b) + src.slice(r0, r1) + src.slice(p0, p1) + src.slice(l0, l1), cx);
  const load = async (t, f, e) => { log.length = 0; return vm.runInContext(`liveLoad(${JSON.stringify(t)},${JSON.stringify(f || "")},${JSON.stringify(e || "")})`, cx); };
  const same = (t, f, e) => { const S = d.prepare(`SELECT id,updated_at FROM reports WHERE deleted=0 AND type='${t}' AND (day='' OR day BETWEEN ? AND ?) ORDER BY id`).all(f || "", e || "9999").map((x) => x.id + x.updated_at).join(); const L = [...local.values()].filter((m) => m.type === t && vm.runInContext("liveIn", cx)(m, f, e)).sort((x, y) => (x.id < y.id ? -1 : 1)).map((m) => m.id + m.updatedAt).join(); return S === L; };

  ok("页面和服务器用同一个取余数，开关覆盖每个有记录表的板块", vm.runInContext("LIVE_MOD", cx) === SUM_MOD && ["fqc", "iqc", "ipqc", "oqc", "lab", "cfr1633", "roll", "home", "find"].every((k) => vm.runInContext(`LIVE_ON[${JSON.stringify(k)}]`, cx) === true));
  const now = Date.now() - 1e6; let k = 0;
  for (const [t, f] of [["fqc", "inspDate"], ["iqc", "date"], ["cfr1633", "testDate"]]) for (const v of ["01/12/2026", "31/12/2026", "30/11/2026", "", "1/12/2026", "31/02/2026", "10/13/2026", "00/12/2026", " 05/12/2026 "]) put(t + (++k), t, now + k, { [f]: v });
  for (const [y, v] of [["261205", "07/12/2026"], ["261130", "02/12/2026"], ["", "09/12/2026"], ["ABC", "09/11/2026"], ["261305", "10/12/2026"], ["261101", ""]]) put("lab" + (++k), "lab", now + k, { testDate: v }, { lab: { ymd: y } });
  for (const t of ["fqc", "iqc", "cfr1633", "lab"]) await load([t]);
  const days = d.prepare("SELECT id,type,day,day2 FROM reports").all().filter((r) => { const c = vm.runInContext("liveDays", cx)(local.get(r.id)); return c[0] !== r.day || (r.type === "lab" && c[1] !== r.day2); });
  ok("每条记录算在哪一天：页面跟服务器一致（没日期、格式不对、二月三十一日也一样）", local.size === k && !days.length, JSON.stringify(days.slice(0, 3)));

  await load(["iqc"], "2026-12-01", "2026-12-31"); ok("没有变化：只问一次，不重新下载", log.length === 1 && /since/.test(log[0]), log.join(" "));
  put("iqcN", "iqc", now + 900, { date: "12/12/2026" }, { srv: Date.now() }); let r = await load(["iqc"], "2026-12-01", "2026-12-31"); ok("别人新建：取回来", r.ok && r.n === 1 && local.has("iqcN") && same("iqc", "2026-12-01", "2026-12-31"));
  put("iqcN", "iqc", now + 901, { date: "12/11/2026" }, { srv: 0 }); await load(["iqc"], "2026-12-01", "2026-12-31"); ok("日期改到上个月、而且增量漏掉了：校验和对不上，照样发现", local.get("iqcN").date === "12/11/2026" && same("iqc", "2026-12-01", "2026-12-31"));
  put("iqcN", "iqc", now + 902, {}, { del: 1, srv: 0 }); await load(["iqc"], "2026-11-01", "2026-11-30"); ok("别人删了、增量也漏了：本机跟着去掉", !local.has("iqcN") && same("iqc", "2026-11-01", "2026-11-30"));
  local.set("mine", { id: "mine", type: "iqc", updatedAt: 5, syncedAt: 0, date: "03/12/2026" }); await load(["iqc"], "2026-12-01", "2026-12-31"); ok("本机新建还没传的：留着，也不会每次都重新要一遍", local.has("mine") && log.length === 1, log.join(" "));
  const e = [...local.values()].find((m) => m.type === "iqc" && m.date === "01/12/2026"); Object.assign(e, { updatedAt: now + 5000, po: "本机改的" }); put(e.id, "iqc", now + 950, { date: "01/12/2026" }, { srv: Date.now() }); await load(["iqc"], "2026-12-01", "2026-12-31"); ok("本机改了没传的：服务器有新版也不覆盖", local.get(e.id).po === "本机改的");
  local.set("ghost", { id: "ghost", type: "iqc", updatedAt: 5, syncedAt: 5, date: "04/12/2026" }); await load(["iqc"], "2026-12-01", "2026-12-31"); ok("服务器上从来没有的编号（数据库恢复过）：本机可能是最后一份，不删", local.has("ghost")); local.delete("ghost");
  cx.dead = true; r = await load(["iqc"]); ok("服务器没响应、没网：说得出原因，本机的不动", !r.ok && r.why === "net" && local.size > 5); cx.navigator.onLine = false; r = await load(["iqc"]); ok("  没网时不发请求", r.why === "offline" && !log.length); cx.dead = false; cx.navigator.onLine = true;

  /* 第 6 步：网页不再拉整份索引 */
  { const rt = await import("./qc-worker/src/record-types.js"), want = [...rt.SYNC_TYPES].filter((t) => !rt.PRIVATE_TYPES.has(t)).sort().join();
    const mine = [...new Set(vm.runInNewContext(rulesSrc + ";RULES.flatMap(b=>Object.keys(b.types||{}))", {}))].sort().join(); ok("每一轮核对的类型 = 服务器认的全部类型（漏一类，那个板块别的设备改了就看不到）", mine === want, mine + "\n" + want);
    const idx = [...src.matchAll(/["'`]\/api\/index[^"'`]*/g)].map((m) => m[0]); ok("网页不再下载整份索引（只剩问答面板读自己的两类）", idx.length === 2 && idx.every((u) => /types=(kdoc|ask)&/.test(u)) && !/fetchIndex|SYNC_WM_KEY|SYNC_FULL_EVERY/.test(src), idx.join()); }
  /* 搜索：服务器粗挑的一定不能比页面自己的规则少 */
  { const { apiFind } = await import("./qc-worker/src/direct-read.js"), f0 = src.indexOf("async function liveFind("), f1 = src.indexOf("\n}\n", f0) + 2, h0 = src.indexOf("const ckNorm="), h1 = src.indexOf("function ckPages(", h0), q0 = src.indexOf("const ckParts="), q1 = src.indexOf("\n", q0);
    const oldApi = cx.api; Object.assign(cx, { CFG_TYPES: [], typeName: (t) => ({ iqc: "来料检验", fqc: "成品检验" })[t] || t, tr: (z) => z, delSkip: (id) => cx.gone === id, LIVE_HOME: () => ["fqc", "iqc"], adoptServer: (f) => ({ id: f.id, type: f.type, ...f.payload.fields }), metaOf: (r) => r, api: async (u) => apiFind(env, new URL("http://x" + u)) });
    vm.runInContext(src.slice(f0, f1) + src.slice(h0, h1) + src.slice(q0, q1), cx);
    put("s1", "iqc", now + 2000, { date: "03/12/2026", supplier: 'A"厂\\', po: "N-100" }); put("s2", "fqc", now + 2001, { inspDate: "03/12/2026", itemNo: "N-1001" }); put("s3", "iqc", now + 2002, { date: "04/12/2026", po: "n-100" }, { del: 1 });
    const F = async (q) => { cx.q = q; return ((await vm.runInContext("liveFind(ckParts(ckNorm(q)))", cx)).rows || []).map((x) => x.id).filter((x) => /^s\d/.test(x)).sort().join(); };
    ok("服务器搜索：大小写、日期写法、板块名、引号反斜杠都认，删掉的不出来", await F("n-100") === "s1,s2" && await F("N-100 来料") === "s1" && await F("2026-12-03 n-1001") === "s2" && await F('a"厂\\') === "s1", [await F("n-100"), await F("N-100 来料"), await F("2026-12-03 n-1001"), await F('a"厂\\')].join(" / "));
    cx.gone = "s1"; ok("  本机删了、等服务器确认的，搜索里不再出来", await F("n-100") === "s2"); cx.gone = "";
    cx.navigator.onLine = false; const off = await vm.runInContext("liveFind([['x','']])", cx); cx.navigator.onLine = true; ok("  没网：说得出原因，不发请求", off.why === "offline"); cx.api = oldApi; }

  /* 审查 37 第 1 处：一批取回来的也要知道有哪些照片，断网打开时照片格不能是空的 */
  { const k1 = src.indexOf("const photosOf = rows"), k2 = src.indexOf("/* 按编号把服务器上的几条取到本机"), w1 = src.indexOf("const PHOTO_LOADING=new Set()"), w2 = src.indexOf("function paintPhotoWait("), again = [];
    const px = vm.createContext({ Object, Map, Set, blank: () => ({ photos: {}, photoOps: {}, serverPhotos: {} }), payloadOf: (p) => p, defaultChecks: () => ({}), PAYLOAD_KEYS: [], typeRule: () => ({}), photoReput: (r, l) => (l.filter((s) => r.photos[s]).forEach((s) => { r.photoOps[s] = "put"; }), l), photoUnfill() {}, scheduleSync: () => again.push(1) });
    vm.runInContext(src.slice(k1, k2) + src.slice(w1, w2), px);
    d.prepare("INSERT INTO photos (report_id,slot,updated_at,size,deleted) VALUES ('iqc10','iq_p1',5,9,0),('iqc10','iq_x1_7',5,9,0),('iqc10','iq_p2',6,-1,1),('iqc11','iq_p1',5,-2,1)").run();
    const rows = (await (await apiRows(new Request("http://x/api/rows", { method: "POST", body: JSON.stringify({ ids: ["iqc10", "iqc11", "iqc12"] }) }), env)).json()).rows, of = (id) => rows.find((r) => r.id === id);
    const got = px.adopt = vm.runInContext("(f,b,id)=>adoptServer(f,b,id)", px)(of("iqc10"), {}, "iqc10"), W = (r, s) => vm.runInContext("(r,s)=>photoWait(r,s)", px)(r, s);
    ok("别人拍过照的：一批取回来就带着清单，照片格写「加载中」，不是空格", W(got, "iq_p1") === "loading" && W(got, "iq_x1_7") === "loading" && [...vm.runInContext("(r)=>photoKeysOf(r,'iq_')", px)(got)].sort().join() === "p1,x1_7");
    ok("  人删掉的、从来没拍过的才是空格", W(got, "iq_p2") === "" && W(vm.runInContext("(f)=>adoptServer(f,{},f.id)", px)(of("iqc12")), "iq_p1") === "");
    /* 第 3 处：记录删了又恢复，照片在服务器上没有了，本机还有 → 排补传，不用等人打开 */
    const back = vm.runInContext("(f,b)=>adoptServer(f,b,f.id)", px)(of("iqc11"), { photos: { iq_p1: "图" }, photoOps: {}, photoAt: { iq_p1: 5 }, serverPhotos: { iq_p1: {} } });
    ok("删了又恢复的记录：本机手上的照片留着、马上排补传", back.photos.iq_p1 === "图" && back.photoOps.iq_p1 === "put" && again.length > 0); }

  const span = (g, dt) => { cx.dom = { "#r": { value: g }, "#d": { value: dt } }; return vm.runInContext("rangeSpan('#r','#d')", cx).join("~"); };
  ok("范围下拉换成日期：当天、当月、近几个月、全部", span("day", "2026-12-05") === "2026-12-05~2026-12-05" && span("month", "2028-02-10") === "2028-02-01~2028-02-29" && span("1", "2026-12-05") === "2026-11-01~2026-11-30" && span("3", "2026-01-31") === "2025-10-01~2025-12-31" && span("all", "") === "~" && span("month", "") === "2026-12-01~2026-12-31",
    [span("1", "2026-12-05"), span("3", "2026-01-31")].join(" "));
}

console.log("\n— 读取中的提示、导出前先读完、服务器退回旧版（2026-12-29）—");
{
  const L = (z) => z, a = src.indexOf("const LIVE_AT="), b = src.indexOf("/* ── 搜索：本机的马上出"), o0 = src.indexOf("const liveOff="), o1 = src.indexOf("/* 把这一段跟服务器对齐", o0);
  const scr = () => {
    const note = { textContent: "", hidden: true, classList: { contains: (c) => c === "live-n" } }, title = { nextElementSibling: note }, rows = { n: 1 }, box = { hidden: false, querySelector: () => (rows.n ? {} : null), querySelectorAll: () => [] }, said = [], span = ["2026-11-01", "2026-11-30"], done = [];
    const cx = vm.createContext({ Promise, setTimeout, clearTimeout, console: { error() {} }, L3: L, P_SP: "　", LIVE_SEEDED: true, LIVE_ON: { x: true }, SYNC: { enabled: true }, liveReady: () => true, navigator: { onLine: true }, toast: (t) => said.push(t), $: (q) => (q === "#t" ? title : box),
      LIVE_VIEWS: { "#v": { view: "#v", box: "#v", on: "x", note: "#t", types: () => ["ipqc"], span: () => span, draw: async () => {} } }, liveLoad: () => new Promise((r) => done.push(r)) });
    vm.runInContext(src.slice(o0, o1) + src.slice(a, b), cx); return { cx, note, said, span, done, ev: (s) => vm.runInContext(s, cx) };
  };
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  let t = scr(); t.ev('liveOpen("#v");liveSee("#v")'); t.done.shift()({ ok: true, n: 0 }); await tick();
  ok("读完了：不写「正在读取」", !t.note.textContent); t.span[0] = "2026-10-01"; t.ev('liveSee("#v")');
  ok("换了日期范围、表里已有本机记录：还在读，也写「正在读取」", /正在读取/.test(t.note.textContent) && !t.note.hidden, t.note.textContent); t.done.shift()({ ok: true, n: 0 }); await tick(); ok("  读完收起", !t.note.textContent);
  t.ev('liveOf("#v").due=true;liveSee("#v")'); await tick(450); ok("  同一段隔一分钟的核对：不闪「正在读取」", !t.note.textContent); t.done.shift()({ ok: true, n: 0 }); await tick();
  t.span[0] = "2026-09-01"; t.ev('liveSee("#v");globalThis.out=[];liveExport("#v",async l=>{out.push(l)});liveExport("#v",async l=>{out.push(l)})'); await tick(120);
  ok("换了范围马上点导出：没读完不导，先说明正在读取", !t.cx.out.length && t.said.length === 1 && /正在读取/.test(t.said[0]), JSON.stringify([t.cx.out, t.said])); t.done.forEach((r) => r({ ok: true, n: 3 })); await tick(150);
  ok("  读完才导，点两下只导一份，不写「仅本机」", t.cx.out.length === 1 && t.cx.out[0] === null, JSON.stringify(t.cx.out));
  t.done.length = 0; t.ev('out=[];liveExport("#v",async l=>{out.push(l)})'); t.done.forEach((r) => r({ ok: false, n: 0, why: "offline" })); await tick(150); ok("读不到服务器：照样导出，提示和文件名写明仅包含本机记录", t.cx.out.length === 1 && /仅包含本机记录/.test(t.cx.out[0].say) && /仅本机记录/.test(t.cx.out[0].name), JSON.stringify(t.cx.out));
  const exp = [...src.matchAll(/\.download=[^\n]*\.csv"/g)].map((m) => src.lastIndexOf("function ", m.index)).map((i) => /function (\w+)\((\w*)/.exec(src.slice(i))); ok("三个板块的导出（制程、实验室、不合格处理）都等读完", exp.length === 3 && exp.every((m) => m[2] === "local") && (src.match(/liveExport\("#(iprec|lsheetv|ncr)"/g) || []).length === 3, exp.map((m) => m[0]).join());

  /* 一轮同步：服务器缺直接读的接口 */
  const r0 = src.indexOf("async function srvUp(){"), r1 = src.indexOf("\n}\n", src.indexOf("async function runSync(){", r0)) + 2;
  const sync = async (health, err, was) => {
    const pushed = [], cx = vm.createContext({ Object, String, Promise, Date, console: { error() {} }, navigator: { onLine: true }, SYNC: { enabled: true, probed: !!was, err: null, lost: "", old: false }, NO_BACKEND: false, UP_NEXT: new Map(), UP_FAIL: new Map(), SAFE_ID: /./, SYNC_CONCURRENCY: 1, REC_GONE: new Set(), CLOCK: 0, offer: 0,
      whoSwapped: () => false, paintSync() {}, delFlush: async () => {}, metaAll: async () => [{ id: "n", updatedAt: 2, syncedAt: 1 }], rptChk: () => ({}), maySend: () => true, unsent: () => true, withPool: async (l, _, f) => { for (const x of l) await f(x); return l.map(() => ({ ok: true })); }, dbGet: async (id) => ({ id }), upPush: async (r) => { pushed.push(r.id); },
      liveBase: async () => { throw Object.assign(new Error("http"), err); }, api: async () => { if (typeof health === "number") throw Object.assign(new Error("http"), { status: health || undefined }); return { json: async () => { if (health === "html") throw Object.assign(new Error("not_json"), { noBackend: true }); return { status: "ok" }; } }; },
      updOld: async () => { cx.offer++; }, updOldEnd() {}, reportLost() {}, clockTell() {}, refreshPending: async () => {}, $: () => null, refreshHomeIfVisible: async () => {}, syncedAll() {}, liveAgain() {}, toast() {}, tr: L, setTimeout });
    vm.runInContext(src.slice(r0, r1), cx); await vm.runInContext("runSync()", cx); return { ...cx.SYNC, pushed: pushed.length, offer: cx.offer };
  };
  const old = { status: 404, old: true };
  let s = await sync("ok", old); ok("刚打开就碰上退回旧版的服务器：照常上传，同步不关（云朵不消失），提示刷新", s.enabled && s.pushed === 1 && s.old && s.offer === 1, JSON.stringify(s));
  s = await sync("ok", old, true); ok("  开着的时候退回旧版：一样", s.enabled && s.pushed === 1 && s.old && s.offer === 1, JSON.stringify(s));
  s = await sync(404, old); ok("  根本没有后端的副本：照旧关掉同步", !s.enabled && !s.offer); s = await sync("html", { noBackend: true }); ok("  对什么都回网页的宿主：也关掉", !s.enabled);
  s = await sync(0, old); ok("  没问清楚（断线）：不关，下一轮再试", s.enabled && !s.old);
  const e4 = mk4(); ok("找不到的是直接读的接口才算旧版，别的 404 不算", (await e4("/api/list?types=lab")) === true && (await e4("/api/rows")) === true && !(await e4("/api/reports/x")));
  function mk4() { const x = mk(() => async () => res({ status: 404 })); return async (p) => { try { await x.api(p); } catch (e) { return !!e.old; } }; }
  ok("顶栏和点云朵的说明都写「请刷新页面」", /if\(SYNC\.old\)\{ const t=L3\("请刷新页面"/.test(src) && /upNetMsg=\(\)=>SYNC\.old \?/.test(src));
}

console.log("\n— 删除以服务器确认为准（2026-12-29）—");
{
  const code = src.slice(src.indexOf('const DEL_KEY="qc-del-wait";'), src.indexOf("window.addEventListener(\"storage\",e=>{ if(e.key===DEL_KEY)"));
  /* 假服务器照真的那份：updated_at 不晚于 x-updated-at 才删，否则 409 带上现在的版本 */
  const mkD = (o = {}) => {
    const ls = o.ls || new Map(), db = new Map(), srv = o.srv || new Map(), k = { ls, db, srv, said: [], calls: [], mode: "ok", role: "admin", sched: 0 };
    const err = (status, info) => Object.assign(new Error("x"), status ? { status, info } : {});
    const cx = vm.createContext({ Date, Math, Map, Set, Promise, String, Object, JSON, setTimeout, clearTimeout, encodeURIComponent, console, L3: (z) => z, tr: (z) => z, navigator: { onLine: true }, SYNC: { enabled: o.enabled !== false, err: null }, SYNC_CONCURRENCY: 4, LOST: [],
      localStorage: { getItem: (x) => ls.has(x) ? ls.get(x) : null, setItem: (x, v) => { if (o.full) throw new Error("quota"); ls.set(x, v); }, removeItem: (x) => ls.delete(x) },
      WHO: { username: o.who || "boss" }, UP_FAIL: new Map(), UP_NEXT: new Map(), UP_GOT: new Map(), saveDrop() {}, rowUnpick() {}, refreshPending() {}, refreshHomeIfVisible() {}, scheduleSync() { k.sched++; }, toast: (m) => k.said.push(m), upRow: (m) => ({ t: m.t || m.id, s: "" }), metaOf: (r) => r,
      dbGet: async (id) => db.get(id), dbDelete: async (id) => { db.delete(id); }, withPool: async (a, n, f) => Promise.all(a.map(f)), $: () => ({ hidden: true }), stJobOf: (r) => r.structjob || {}, recStamp: (r) => r.updatedAt + 1, patchRec: async (id, f) => { const c = db.get(id); if (c) f(c); return c || null; }, stRender() {},
      pushOne: async (r) => k.push(r),
      pullAll: async (rows) => { for (const r of rows) { if (k.noPull) return { failed: true }; const s = srv.get(r.id); if (!cx.ev("delSkip")(r.id, r.updated_at)) db.set(r.id, { id: r.id, updatedAt: s.at, syncedAt: s.at, back: 1 }); } return { failed: false }; },
      api: async (p, q) => { const id = decodeURIComponent(p.split("/").pop()), m = (q || {}).method || "GET", s = srv.get(id); k.calls.push(m + " " + id + (q && q.headers ? "@" + q.headers["x-updated-at"] : "")); await null;
        if (k.hook) k.hook(m, id); if (k.mode === "net") throw err(); if (k.mode === "500") throw err(500, {}); if (k.mode === "401") { cx.SYNC.err = "auth"; throw err(401, {}); }
        if (m === "GET") { if (!s) throw err(404, {}); return { json: async () => ({ id, type: "fqc", updatedAt: s.at, deleted: !!s.del, payload: { locked: s.locked } }) }; }
        if (k.role !== "admin") throw err(403, { need: "admin" }); const at = Number(q.headers["x-updated-at"]);
        if (s && !s.del && s.at > at) throw err(409, { status: "conflict", updatedAt: s.at }); if (s) { s.del = 1; s.at = 999; } return { json: async () => ({ status: "deleted", updatedAt: 999 }) }; } });
    cx.ev = (x) => vm.runInContext(x, cx); vm.runInContext(code, cx); k.cx = cx;
    k.add = (id, v = {}) => { const r = { id, type: "fqc", updatedAt: 100, syncedAt: 100, ...v }; db.set(id, r); if (r.syncedAt) srv.set(id, { at: r.syncedAt, ...(v.srv || {}) }); return r; };
    k.del = async (r, opt, okText) => { const d = await cx.ev("deleteEverywhere")({ ...r }, opt); k.mid = k.said.slice(); await cx.ev("delTell")(d, okText); return k.said[k.said.length - 1]; };
    k.wait = () => JSON.parse(ls.get("qc-del-wait") || "{}"); k.flush = () => { cx.LOST.length = 0; return cx.ev("delFlush()"); }; k.lost = () => cx.LOST.map((x) => x.why).join(); return k;
  };
  const DONE = "已删除";
  let k = mkD(), r = k.add("a"); ok("联网：服务器确认了才说已删除，本机不留记号", (await k.del(r)) === DONE && !k.mid.length && k.srv.get("a").del === 1 && !k.db.size && !Object.keys(k.wait()).length, k.said.join());
  const why = { off: "删除尚未完成：当前网络不可用，联网后将自动删除。", net: "删除尚未完成：服务器连接失败，连接恢复后将自动删除。", 500: "删除尚未完成：服务器异常，系统将自动重试。" };
  for (const m of ["off", "net", "500"]) {
    k = mkD(); r = k.add("a"); k.mode = m; if (m === "off") k.cx.navigator.onLine = false; const s = await k.del(r);
    ok({ off: "断网", net: "连接失败", 500: "服务器异常" }[m] + "：写明原因，不说已删除；本机先不显示，记号留着", s === why[m] && !k.said.includes(DONE) && !k.db.size && !k.srv.get("a").del && k.wait().a.v === 100, s);
    ok("  没确认之前，下载时跳过这条", k.cx.ev("delSkip('a',100)") && k.cx.ev("delSkip('a',500)") && !k.cx.ev("delSkip('b',100)"));
    const k2 = mkD({ ls: k.ls, srv: k.srv }); ok("  关掉页面重新打开：记号还在，列得出来", k2.cx.ev("delRows()").length === 1 && k2.cx.ev("delRows()[0].t") === "a");
    await k2.flush(); ok("  联网后自动补删，删成了说一声", k2.srv.get("a").del === 1 && !Object.keys(k2.wait()).length && k2.lost() === "deldone", k2.lost());
    ok("  补删之后，删之前读到的那一版也不会写回来；别人之后又改的照样收", k2.cx.ev("delSkip('a',100)") && !k2.cx.ev("delSkip('a',1000)"));
  }
  k = mkD(); r = k.add("a"); k.mode = "401"; ok("会话过期：不提示已删除，记号留着", !(await k.del(r)) && !!k.wait().a);
  k = mkD({ full: 1 }); r = k.add("a"); ok("本机记不下来：不删，照实说", /存储空间不足/.test(await k.del(r)) && k.db.has("a") && !k.srv.get("a").del);

  k = mkD(); r = k.add("a"); k.srv.get("a").at = 150; ok("别人已经改过：不删，恢复显示服务器那份，说明原因", (await k.del(r)) === "该记录已被其他人修改，未删除，已恢复显示。" && !k.srv.get("a").del && k.db.get("a").updatedAt === 150 && !k.wait().a, k.said.join());
  k = mkD(); r = k.add("a", { updatedAt: 200 }); k.srv.get("a").at = 150; await k.del(r); ok("  本机改过还没传、别人先改了：也不删别人的", !k.srv.get("a").del && k.db.get("a").updatedAt === 150);
  k = mkD(); r = k.add("a"); Object.assign(k.srv.get("a"), { at: 150, locked: 7 }); ok("别人已提交锁定：同样保留并说明", /已由其他人提交锁定，未删除/.test(await k.del(r)) && k.db.has("a"));
  k = mkD(); k.role = "qc"; r = k.add("a"); ok("没有删除权限：不删，恢复显示", /没有删除权限/.test(await k.del(r)) && k.db.has("a") && !k.wait().a);
  k = mkD(); r = k.add("a"); k.cx.navigator.onLine = false; await k.del(r); k.srv.get("a").at = 150; k.cx.navigator.onLine = true; await k.flush(); ok("断网删的，补删时别人已经改过：保留服务器那份，提示一次", k.lost() === "delrace" && k.db.get("a").updatedAt === 150 && !k.wait().a, k.lost());
  k = mkD(); r = k.add("a"); k.srv.get("a").at = 150; k.noPull = 1; await k.del(r); ok("  恢复时又断了：记着，不再当成要删的，下一轮接着恢复", k.wait().a.back === "race" && !k.cx.ev("delSkip('a',150)"));
  k.noPull = 0; k.calls.length = 0; await k.flush(); ok("    恢复好了，没有再发删除", k.db.has("a") && !k.wait().a && !k.calls.some((x) => /^DELETE/.test(x)), k.calls.join());

  k = mkD(); r = k.add("n", { syncedAt: 0 }); ok("刚新建、没传过的：只删本机，不发请求，不留记号", (await k.del(r)) === DONE && !k.calls.length && !k.db.size && !Object.keys(k.wait()).length);
  k = mkD(); r = k.add("n", { syncedAt: 0 }); k.cx.navigator.onLine = false; ok("  断网时也一样", (await k.del(r)) === DONE && !Object.keys(k.wait()).length);
  k = mkD(); r = k.add("n", { syncedAt: 0 }); k.cx.UP_FAIL.set("n", "net"); k.mode = "net"; ok("  试着传过、没传成的：说已删除，另外悄悄记一笔，不在界面上提", (await k.del(r)) === DONE && k.wait().n.quiet === 1 && !k.cx.ev("delRows()").length); k.srv.set("n", { at: 100 }); k.mode = "ok"; await k.flush();
  ok("    其实已经传到了：联网后补删，不另外提示", k.srv.get("n").del === 1 && !k.lost() && !k.wait().n);

  { /* 正在上传的时候删 */
    k = mkD(); r = k.add("f", { syncedAt: 0 }); let rel; k.push = (x) => new Promise((s) => { rel = () => { k.srv.set("f", { at: x.updatedAt }); s(); }; });
    k.cx.rec = { ...r }; const up = k.cx.ev("upPush(rec)"); const p = k.del(r); await new Promise((s) => setTimeout(s, 5)); const early = k.calls.length; rel(); await up;
    ok("正在上传时删掉：等它传完再让服务器删，不会留下来", (await p) === DONE && !early && k.srv.get("f").del === 1 && !k.wait().f && !k.cx.ev("UP_SENDING.size"), k.calls.join());
    k = mkD(); r = k.add("f", { updatedAt: 200 }); k.srv.get("f").at = 200; ok("  上一版其实传到了、回复丢了：认得是自己的，照样删", (await k.del(r)) === DONE && k.calls.join() === "DELETE f@100,DELETE f@200", k.calls.join());
    k = mkD(); r = k.add("q", { type: "iqc" }); k.srv.get("q").at = 101; ok("  来料编号由服务器填（版本加 1）：不当成别人改的", (await k.del(r)) === DONE);
    k = mkD(); r = k.add("q"); k.srv.get("q").at = 101; await k.del(r); ok("  别的板块加 1 的还是别人改的", !k.srv.get("q").del);
  }
  ok("  409 的回复会读出服务器现在的版本（上面两条靠它）", /if\(r\.status===403 \|\| r\.status===409\) err\.info = /.test(src));
  k = mkD(); r = k.add("a"); k.cx.navigator.onLine = false; await k.del(r); const k3 = mkD({ ls: k.ls, srv: k.srv, who: "other" }); await k3.flush(); ok("换了账号登录：不拿别人的名义删，写明要原来的账号", !k3.srv.get("a").del && !!k3.wait().a && k3.cx.UP_NEXT.get("a") === "who" && !k3.cx.ev("delFails()"));
  k = mkD(); r = k.add("m", { type: "struct" }); k.db.set("j", { id: "j", updatedAt: 5, structjob: { status: "published", publishedTo: "m" } }); k.cx.navigator.onLine = false; await k.del(r, { job: "j" }); const held = k.db.get("j").structjob.status; k.cx.navigator.onLine = true; await k.flush();
  ok("结构图型号：服务器确认删了，生成任务才退回待确认", held === "published" && k.db.get("j").structjob.status === "review", held);
  k = mkD({ enabled: false }); r = k.add("a"); ok("单机版没有服务器：直接删", (await k.del(r)) === DONE && !k.calls.length);
  const all = readFrontend(); ok("各板块点删除都走这一条，由它说结果", (all.match(/await deleteEverywhere\(/g) || []).length === 9 && (all.match(/\bdelTell\(del/g) || []).length === 9 && !/toast\(tr\("已删除"\)\)/.test(all.replace(/async function delTell[\s\S]*?\n}\n/, "")));
}

console.log("\n— 联网的事没办成，照实际原因说（2026-12-29）—");
{
  const code = src.slice(src.indexOf("function netWhy(e){"), src.indexOf("/* 不走 api() 的请求")), fr = src.indexOf("async function fetchFor("), fetchCode = src.slice(fr, src.indexOf("\n}\n", fr) + 3);
  const cx = vm.createContext({ L3: (z) => z, tr: (z) => z, LANG: "zh", navigator: { onLine: true }, AbortController, setTimeout, clearTimeout, API_TIMEOUT: 20, TypeError, Error, Promise });
  vm.runInContext(code.replace("const netFail", "var netFail") + fetchCode, cx); const why = (e, on = true) => { cx.navigator.onLine = on; cx.e = e; return vm.runInContext("netWhy(e)", cx); }, st = (n) => Object.assign(new Error("http " + n), { status: n });
  ok("服务器出错说服务器异常，不叫人检查网络", why(st(500)) === "服务器异常，请稍后重试。" && why({ status: 503 }) === "服务器异常，请稍后重试。" && why(new SyntaxError("x")) === "服务器异常，请稍后重试。");
  ok("  连不上、超时：服务器连接失败；没有网：当前网络不可用", [new TypeError("Failed to fetch"), new Error("timeout"), null].every((e) => why(e) === "服务器连接失败，请检查网络后重试。" && why(e, false) === "当前网络不可用，请联网后重试。"));
  ok("  登录过期、没有权限分开说", why(new Error("unauthorized")) === "登录已过期，请重新登录。" && why({ status: 401 }) === "登录已过期，请重新登录。" && why(st(403)) === "当前账号没有该操作的权限。");
  ok("  前面写没办成的是什么；中文不加空格", (cx.navigator.onLine = true, vm.runInContext("netFail('保存失败。',{status:500})", cx)) === "保存失败。服务器异常，请稍后重试。" && (cx.LANG = "en", vm.runInContext("netFail('A.',{status:500})", cx)).startsWith("A. "));
  cx.fetch = (p, o) => new Promise((r, j) => o.signal.addEventListener("abort", () => j(Object.assign(new Error("a"), { name: "AbortError" })))); let got = null; try { await vm.runInContext("fetchFor('/x',{})", cx); } catch (e) { got = e; }
  ok("账号、退出登录：一直没有回音也会到点结束，按连接失败说", got && got.name === "AbortError" && why(got) === "服务器连接失败，请检查网络后重试。");
  const all = src, dicts = ["英语", "印尼语"].map((n) => readFileSync(new URL("./前端/脚本/语言词典-" + n + ".js", import.meta.url), "utf8"));
  ok("界面上不再有「检查网络」一句话盖掉所有原因的提示", !/tr\("[^"]*请检查网络后重试/.test(all) && !dicts.some((d) => /请检查网络后重试/.test(d)));
  const said = [...all.matchAll(/\btr\("([^"\\]*[\u4e00-\u9fff][^"\\]*)"\)/g)].map((m) => m[1]), miss = [...new Set(said)].filter((s) => dicts.some((d) => !d.includes('"' + s + '"')));
  ok("界面上写死的中文，两本词典里都有", !miss.length, miss.slice(0, 8).join(" | "));
}

console.log("\n" + pass + " passed, " + fail + " failed\n");
process.exit(fail ? 1 : 0);
