/**
 * 客户端同步层的单元测试。
 *
 * api() 长在那份一万两千行的单文件应用里、周围全是 DOM，整份在 node 里跑不起来；
 * 但 api() 自己只用 AbortController / fetch / setTimeout / Date / SYNC 这几样。
 * 所以这里**从源文件里现切**出 API_TIMEOUT 到 api() 结尾那一段，放进 vm 上下文用
 * 桩跑 —— 跟 qc-worker/test.mjs 直接 import 真的 worker.js 是同一个路子：测的是要
 * 发布的那份代码，不是抄一份出来测。抄一份的话，源文件改了这里不会红。
 *
 * 用法: node test-client.mjs [源文件路径]
 *
 * 带路径参数是为了验证这套断言**真的会红** —— 把改动前那一版的源文件抠出来指过去，
 * 该红的必须红。测不出回归的测试比没有测试更坏。
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = process.argv[2]
  ? new URL("file://" + process.argv[2].replace(/\\/g, "/"))
  : new URL("./前端源文件-prestova-inspection-report.html", import.meta.url);
const src = readFileSync(SRC, "utf8");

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
    vm.runInContext(src.slice(cfgAt, cfgEnd) + "\n" + src.slice(fnAt2, end2 + 2), ctx);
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

/* ── pushOne：照片待办 ─────────────────────────────────────────────
   2026-11-24：删完照片马上「提交并锁定」，屏幕上开着的那份把旧待办写回库，锁定之后每轮重试、
   每轮 403。两条都要盯住：做完的待办从开着的那份里也清掉；锁定后删除被拒就放弃。 */
console.log("\n— pushOne 照片待办 —");
{
  const a = src.indexOf("async function pushOne(rec){"), b = src.indexOf("\n}\n", a);
  ok("能从源文件切出 pushOne", a > 0 && b > a);
  const mkRec = (ops, photos = {}) => ({ id: "r1", type: "oqc", updatedAt: 100, syncedAt: 100, fields: {}, locked: 0,
    photos, photoOps: { ...ops }, photoAt: {}, serverPhotos: {}, photosChecked: true });
  const clone = (r) => ({ ...r, photos: { ...r.photos }, photoOps: { ...r.photoOps }, photoAt: { ...r.photoAt }, fields: { ...r.fields } });
  const run = async (store, open, reply, during) => {
    const ctx = vm.createContext({ SYNC: { err: null }, LOST: [], CLOCK_SKEW: 0, R: null, LR: null, IR: null, PR: null, FT: null, RL: null, OR: open,
      payloadOf: () => ({}), Object, String, Number, Math, JSON, Date, Promise, encodeURIComponent,
      $: () => ({ hidden: true }), adoptServer: () => ({}),
      api: async (p, o) => { if (during) during(p, o); const r = reply(p, o); if (r.status) { const e = new Error("x"); e.status = r.status; throw e; } return { json: async () => r }; },
      patchRec: async (id, fn) => { fn(store.rec); return store.rec; } });
    vm.runInContext(src.slice(a, b + 2), ctx);
    await vm.runInContext("pushOne", ctx)(clone(store.rec));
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
  ok("上传期间重拍了一张：开着的那份待传标记留着（新图不能丢）", open.photoOps.s1 === "put" && open.photoAt.s1 === undefined);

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
}

/* 自动清空记录：服务器上有的只让管理员的设备清 */
console.log("\n— cleanupBlanks 权限 —");
{
  const a = src.indexOf("async function cleanupBlanks(){"), b = src.indexOf("\n}\n", a);
  const run = async (admin, o = {}) => {
    const sent = [], gone = [], hdrs = [];
    const rows = [{ id: "synced", type: "ipqc", updatedAt: 1 }, { id: "local", type: "ipqc", updatedAt: 1 }];
    const ctx = vm.createContext({ R: null, LR: null, IR: null, OR: null, PR: null, FT: null, RL: null, CFG_TYPES: [], BLANK_TTL: 1, Date, encodeURIComponent, String,
      SYNC: Object.assign({ enabled: true, err: null, stuck: 0, at: 1 }, o.sync || {}),
      navigator: { onLine: o.offline ? false : true }, isAdmin: () => admin, isBlankReport: () => true,
      metaAll: async () => rows, dbGet: async (id) => ({ id, updatedAt: 5, syncedAt: id === "synced" ? 5 : 0 }),
      dbDelete: async (id) => { gone.push(id); },
      api: async (p, opt) => { sent.push(p); hdrs.push((opt && opt.headers) || {});
        if (o.status) { const e = new Error("x"); e.status = o.status; throw e; } } });
    vm.runInContext(src.slice(a, b + 2), ctx);
    await vm.runInContext("cleanupBlanks", ctx)();
    return { sent, gone, hdrs };
  };
  let r = await run(false);
  ok("检验员：不发删除请求，本机独有的空记录照清", r.sent.length === 0 && r.gone.join() === "local", JSON.stringify(r));
  r = await run(true);
  ok("管理员：照旧连服务器一起清", r.sent.length === 1 && r.gone.join() === "synced,local", JSON.stringify(r));
  /* 2026-12-19：判空用的是本机副本，只有同步完全成功时它才可信 */
  ok("  删除请求带上判空时那一版（x-updated-at）", r.hdrs[0]["x-updated-at"] === "5", JSON.stringify(r.hdrs));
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
  const a = src.indexOf("async function tx(stores,mode,fn){"), b = src.indexOf("\n}\n", a);
  const qa = src.indexOf("let QUOTA_TOAST_AT=0;"), qb = src.indexOf("\n}\n", qa);
  ok("能切出 tx 和 quotaToast", a > 0 && b > a && qa > b && qb > qa);
  const toasts = [];
  const mkDb = (how) => ({ transaction: () => { const t = { objectStore: () => ({}) };
    setTimeout(() => { if (how === "abort") { t.error = { name: "QuotaExceededError" }; t.onabort && t.onabort(); }
                       else if (how === "ok") t.oncomplete(); }, 5); return t; } });
  const ctx = vm.createContext({ Date, setTimeout, Promise, toast: (m) => toasts.push(m), tr: (x) => x, db: null });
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
    const ctx = vm.createContext({ Date, Array, LAB_STD: [], LAB_STD_ID: "__labstd", LAB_SEED: [["M1", 25, 50, 40, 110, 7]],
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
    + "const ncIsIqc=t=>t.src==='iqc'; const NC_LANE_A=['a1','a2','a3','a4'], NC_LANE_B=['b1','b2','b3','b4']; const ncA4Rdy=t=>NCF.lotsFull(t);" + grab("const ncLaneDrivenStep=", "const ncCellJob=") + grab("const ncLate=", "function ncIsMineCell(") + grab("function ncStepCls(", "const ncTotal=")
    + grab("const ncDefKey=", "/* 面板：图标") + grab("const ncEndAt=", "\n") + "\n" + grab("function ncClosedAt(", "\n") + grab("function ncStepStats(", "let NC_MON=[]") + grab("function ncSupScores(all, now){", "function ncSupCard(all){") + grab("function ncTakeServer(", "async function ncLoadAll(){")
    + "globalThis.X={ncTLate,ncTEsc,ncKLate,ncKEsc,ncStepCls,ncSupScores,ncDefKey,ncStepStats,ncMonStats,ncLateB,ncClosedAt,ncEndAt,ncTakeServer,NCF,cfg:NCCFG,metas:m=>{NC_IQC_METAS=m}};", ctx);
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
    ok("自动开单默认打开、六个来源都收", X.NCF.cfgNorm().auto.on === true && X.NCF.cfgNorm().auto.srcs.length === 6 && X.NCF.cfgNorm({ auto: { on: false } }).auto.on === false);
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

console.log("\n— 同步途中又改了一处：等这一轮结束马上再跑一轮（2026-12-22）—");
{
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); return i < 0 || j < 0 ? "" : src.slice(i, j + b.length); };
  const code = cut("let syncTimer=null;", "\n") + cut("function scheduleSync(delay=1600){", "\n}\n") +
               cut("let syncInflight=null;", "\n") + cut("function syncNow(){", "\n}\n") +
               cut("let syncAgain=false;", "\n") + cut("function syncSoon(){", "\n}\n");
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const mkS = () => {
    const runs = [], timers = [];
    const ctx = vm.createContext({ Promise, SYNC: { enabled: true }, moveMaybe: async () => {},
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

console.log("\n" + pass + " passed, " + fail + " failed\n");
process.exit(fail ? 1 : 0);
