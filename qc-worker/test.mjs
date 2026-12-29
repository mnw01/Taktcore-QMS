/**
 * Exercises the real worker.js against real SQLite (node:sqlite) and an
 * in-memory R2 stand-in. workerd can't start on this machine, so this is how
 * routing / auth / last-write-wins get verified before deploying.
 *
 * 用法：node test.mjs [打包后的 worker.js]
 * 不给路径测源码；给路径测 wrangler 打包出来的那份（npm test 两份都测）。
 * 2026-10-06 源码全过、打包后却坏了：wrangler 给函数加 __name()，/sw.js 是
 * toString 出来的，到浏览器里 __name 未定义，线上每次打开都 ERR_FAILED。
 */
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
const { default: worker } = await import(
  process.argv[2] ? pathToFileURL(process.argv[2]).href : "./src/worker.js");
console.log("测试对象:", process.argv[2] || "src/worker.js（源码）");
import { schemaSQL } from "./load-schema.mjs";
import { readFileSync as readSrc, readdirSync } from "node:fs";
import { NCF } from "./src/ncr-flow.js";
import { readFrontend } from "../frontend-source.js";

const db = new DatabaseSync(":memory:");
db.exec(schemaSQL()); // exec takes the whole script, comments included

/* D1-shaped shim over node:sqlite */
const DB = {
  prepare(sql) {
    const mk = (args) => ({
      run() { const s = db.prepare(sql); const r = s.run(...args); return { meta: { changes: r.changes } }; },
      first() { const r = db.prepare(sql).all(...args); return r.length ? r[0] : null; },
      all() { return { results: db.prepare(sql).all(...args) }; },
    });
    return { bind: (...a) => mk(a), ...mk([]) };
  },
};

/* R2-shaped shim。put 跟真的 R2 一样：带 onlyIf.etagMatches 时 etag 对不上（或对象不存在）就不写、回 null；
   写成了回对象（带新 etag），customMetadata 跟着存，head 读得到。beforePut 是测试插一脚用的：
   模拟「查完到写之间别人写过这一格」。 */
const store = new Map();
let etagN = 0, beforePut = null;
const PHOTOS = {
  async put(key, buf, opts) {
    if (beforePut) { const f = beforePut; beforePut = null; await f(key); }
    const m = opts?.onlyIf?.etagMatches, cur = store.get(key);
    if (m !== undefined && (!cur || cur.etag !== m)) return null;
    const o = { buf: Buffer.from(buf), ct: opts?.httpMetadata?.contentType, meta: { ...(opts?.customMetadata || {}) }, etag: "e" + (++etagN) };
    store.set(key, o);
    return { key, etag: o.etag, size: o.buf.length };
  },
  async head(key) {
    const o = store.get(key);
    return o ? { key, etag: o.etag, size: o.buf.length, customMetadata: o.meta } : null;
  },
  async get(key) {
    const o = store.get(key);
    if (!o) return null;
    return { body: o.buf, httpEtag: '"x"', httpMetadata: { contentType: o.ct },
             arrayBuffer: async () => o.buf.buffer.slice(o.buf.byteOffset, o.buf.byteOffset + o.buf.byteLength) };
  },
  async delete(key) { store.delete(key); },
  async list({ prefix }) {
    return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) };
  },
};

const env = {
  DB, PHOTOS,
  QC_PASSCODE: "test1234",
  QC_COOKIE_SECRET: "unit-test-secret",
  ASSETS: { fetch: async () => new Response("ASSET_HTML", { headers: { "content-type": "text/html" } }) },
};

const hit = (path, opts = {}) =>
  worker.fetch(new Request("https://qc.example.com" + path, opts), env);

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, extra); }
};

/* 2026-11-23 起检验员 / 管理员没有共用口令了（只剩观察者口令）。测试里要 QC / 管理员会话，
   就建一个个人账号（用户名 acct… 开头，好在用户列表里认出来排除）、在库里改好角色再登录。 */
let acctN = 0;
async function acctCookie(envX, role) {
  const u = "acct" + (++acctN) + role;
  const e = { ...envX, QC_INVITE_CODE: "gj668" };
  const req = (path, body) => worker.fetch(new Request("https://qc.example.com" + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), e);
  const reg = await req("/api/register", { invite: "gj668", username: u, name: u, password: "pass-" + u });
  if (reg.status !== 200) throw new Error("acctCookie register " + reg.status);
  db.prepare("UPDATE users SET role=? WHERE username=?").run(role, u);
  const r = await req("/api/login", { username: u, password: "pass-" + u });
  const cs = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie")];
  const m = cs.map((c) => /qc_session=([^;]+)/.exec(c || "")).find(Boolean);
  if (!m) throw new Error("acctCookie login " + r.status);
  return "qc_session=" + m[1];
}
/* 按 worker 的格式自己签一张口令会话令牌（模拟以前 QC / 管理员口令登进来、还留在浏览器里的那张） */
async function oldPasscodeToken(secret, role) {
  const msg = String(Date.now() + 86400000) + "." + role;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = Buffer.from(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg))).toString("base64url");
  return "qc_session=" + msg + "." + sig;
}

console.log("\n— unauthenticated —");
{
  const r = await hit("/");
  const body = await r.text();
  ok("GET / serves the passcode gate, not the app", r.status === 200 && body.includes("Passcode") && !body.includes("ASSET_HTML"));
  /* 登录页标签页图标 = 公司标志，跟前端源文件里的 CO_MARK 是同一张（两边各存一份，这里防走样） */
  {
    const srcText = readFrontend();
    const m = /const CO_MARK="(data:image\/png;base64,[A-Za-z0-9+/=]+)"/.exec(srcText);
    const mi = /const CO_ICON="(data:image\/png;base64,[A-Za-z0-9+/=]+)"/.exec(srcText);
    const icon = /<link rel="icon" type="image\/png" href="([^"]+)">/.exec(body);
    ok("登录页带公司标志做标签页图标", !!icon && icon[1].startsWith("data:image/png;base64,"));
    ok("登录页的标签页图标跟前端 CO_ICON（圆角那张）一致", !!mi && !!icon && icon[1] === mi[1]);
    ok("登录卡片上的标志跟前端 CO_MARK 一致", body.includes('class="logo"') && !!m && body.includes(m[1]));
  }

  const a = await hit("/api/index");
  ok("GET /api/index → 401", a.status === 401);

  const w = await hit("/api/login", { method: "POST", body: JSON.stringify({ passcode: "wrong" }), headers: { "content-type": "application/json" } });
  ok("wrong passcode → 401", w.status === 401);
  ok("wrong passcode sets no cookie", !w.headers.get("set-cookie"));
}

console.log("\n— login —");
let cookie = "";
{
  /* QC 共用口令已取消（2026-11-23）：口令就算对，也是 401、不发会话 */
  const old = await hit("/api/login", { method: "POST", body: JSON.stringify({ passcode: "test1234" }), headers: { "content-type": "application/json" } });
  ok("旧的 QC 共用口令 → 401（已取消）", old.status === 401 && !(old.headers.get("set-cookie") || "").includes("qc_session="));
  /* 默认会话：一个管理员个人账号（原来这里用 QC 口令，基础 env 没配管理员口令时它兼管理员，
     后面删除记录等用例靠的就是这层权限） */
  const eI = { ...env, QC_INVITE_CODE: "gj668" };
  await worker.fetch(new Request("https://qc.example.com/api/register", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ invite: "gj668", username: "acct-base", name: "acct base", password: "pass-base" }) }), eI);
  db.prepare("UPDATE users SET role='admin' WHERE username='acct-base'").run();
  const r = await hit("/api/login", { method: "POST", body: JSON.stringify({ username: "acct-base", password: "pass-base" }), headers: { "content-type": "application/json" } });
  const sc = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""]).find((c) => c.startsWith("qc_session=")) || "";
  cookie = sc.split(";")[0];
  ok("account login → 200", r.status === 200);
  ok("sets HttpOnly cookie", /HttpOnly/i.test(sc));
  ok("sets SameSite=Lax", /SameSite=Lax/i.test(sc));
  ok("sets Secure on https", /Secure/i.test(sc));
}
const auth = (extra = {}) => ({ headers: { cookie, ...extra } });

console.log("\n— authenticated: app + tampering —");
{
  const r = await hit("/", auth());
  ok("GET / now serves the app", (await r.text()) === "ASSET_HTML");

  const bad = await worker.fetch(new Request("https://qc.example.com/api/index", {
    headers: { cookie: cookie.replace(/.$/, m => (m === "A" ? "B" : "A")) },
  }), env);
  ok("tampered cookie signature → 401", bad.status === 401);

  const expired = await worker.fetch(new Request("https://qc.example.com/api/index", {
    headers: { cookie: "qc_session=1000.deadbeef" },
  }), env);
  ok("expired/garbage cookie → 401", expired.status === 401);
}

console.log("\n— report round trip —");
{
  const put = await hit("/api/report/rep-A", {
    method: "PUT", ...auth({ "content-type": "application/json" }),
    body: JSON.stringify({ type: "fqc", updatedAt: 5000, payload: { fields: { itemNo: "PO-8988", po: "INV-1" }, checks: { pk1: "accept" } } }),
  });
  ok("PUT report → saved", put.status === 200 && (await put.json()).status === "saved");

  const get = await hit("/api/report/rep-A", auth());
  const g = await get.json();
  ok("GET report returns payload", g.payload.fields.itemNo === "PO-8988" && g.payload.checks.pk1 === "accept");
  ok("GET report returns updatedAt", g.updatedAt === 5000);

  const idx = await (await hit("/api/index", auth())).json();
  ok("index carries item_no/po for listing", idx.reports.length === 1 && idx.reports[0].item_no === "PO-8988" && idx.reports[0].po === "INV-1");
}

console.log("\n— last-write-wins —");
{
  const stale = await hit("/api/report/rep-A", {
    method: "PUT", ...auth({ "content-type": "application/json" }),
    body: JSON.stringify({ updatedAt: 4000, payload: { fields: { itemNo: "OLD-OVERWRITE" } } }),
  });
  ok("older push rejected as stale", (await stale.json()).status === "stale");
  const still = await (await hit("/api/report/rep-A", auth())).json();
  ok("stale push did not clobber data", still.payload.fields.itemNo === "PO-8988");

  await hit("/api/report/rep-A", {
    method: "PUT", ...auth({ "content-type": "application/json" }),
    body: JSON.stringify({ updatedAt: 6000, payload: { fields: { itemNo: "PO-NEWER" } } }),
  });
  const newer = await (await hit("/api/report/rep-A", auth())).json();
  ok("newer push wins", newer.payload.fields.itemNo === "PO-NEWER");
}

console.log("\n— photos —");
{
  const bytes = Buffer.from("\xff\xd8\xff" + "x".repeat(500), "binary");
  const up = await hit("/api/photo/rep-A/packing", {
    method: "PUT", ...auth({ "content-type": "image/jpeg", "x-updated-at": "7000" }), body: bytes,
  });
  ok("PUT photo → saved", up.status === 200 && (await up.json()).size === bytes.length);

  const dl = await hit("/api/photo/rep-A/packing", auth());
  ok("GET photo returns bytes", dl.status === 200 && Buffer.from(await dl.arrayBuffer()).length === bytes.length);
  ok("GET photo content-type is jpeg", dl.headers.get("content-type") === "image/jpeg");

  const idx = await (await hit("/api/index", auth())).json();
  ok("index lists the photo with size", idx.photos.length === 1 && idx.photos[0].size === bytes.length && idx.photos[0].slot === "packing");

  /* 上面那条是老客户端走的路（不带 v），下面是新客户端。两条一起跑，保证升级
     期间新旧并存都对。最后一条是这次改动成立的前提：/api/report/:id 本来就
     带着同一份照片行，所以 /api/index 里那份是可以不发的。 */
  const idxV2 = await (await hit("/api/index?v=2", auth())).json();
  ok("v=2 不返回照片索引", Array.isArray(idxV2.photos) && idxV2.photos.length === 0);
  ok("v=2 仍然返回 reports", (idxV2.reports || []).length > 0);
  const repA = await (await hit("/api/report/rep-A", auth())).json();
  ok("/api/report 自带该记录的照片行",
     (repA.photos || []).some((p) => p.slot === "packing" && p.size === bytes.length));

  const del = await hit("/api/photo/rep-A/packing", { method: "DELETE", ...auth() });
  ok("DELETE photo → ok", del.status === 200);
  const gone = await hit("/api/photo/rep-A/packing", auth());
  ok("deleted photo 404s", gone.status === 404);
  const idx2 = await (await hit("/api/index", auth())).json();
  ok("deletion left a tombstone so peers learn it", idx2.photos[0].deleted === 1);
}

console.log("\n— report delete purges photo bytes —");
{
  await hit("/api/photo/rep-A/shipmark", { method: "PUT", ...auth({ "content-type": "image/jpeg" }), body: Buffer.from("abc") });
  ok("photo stored before delete", store.size === 1);
  const d = await hit("/api/report/rep-A", { method: "DELETE", ...auth() });
  ok("DELETE report → ok", d.status === 200);
  ok("R2 objects purged", store.size === 0);
  const idx = await (await hit("/api/index", auth())).json();
  ok("report tombstoned, not removed", idx.reports[0].deleted === 1);
}

console.log("\n— 删除带版本：服务器那份更新就不删（2026-12-19）—");
{
  /* 管理员设备拿本机的旧副本判「空记录」去删，别人已经在另一台设备上填好了。
     x-updated-at 是客户端手里那一版：服务器的 updated_at 更大 → 409，记录和照片都不动。 */
  const putV = (id, at) => hit("/api/report/" + id, {
    method: "PUT", ...auth({ "content-type": "application/json" }),
    body: JSON.stringify({ type: "fqc", updatedAt: at, payload: { fields: { po: "X" } } }),
  });
  const delV = (id, at) => hit("/api/report/" + id, {
    method: "DELETE", ...auth(at == null ? {} : { "x-updated-at": String(at) }),
  });
  ok("建一条 v1", (await putV("del-v", 1786000000000)).status === 200);
  ok("另一台设备改成 v2", (await putV("del-v", 1786000005000)).status === 200);
  await hit("/api/photo/del-v/shot1", { method: "PUT", ...auth({ "content-type": "image/jpeg", "x-updated-at": "1786000005000" }), body: Buffer.from("xyz") });
  const before = store.size;
  const stale = await delV("del-v", 1786000000000);
  ok("拿着 v1 去删 → 409", stale.status === 409);
  ok("409 回的是服务器那一版", (await stale.json()).updatedAt === 1786000005000);
  const still = await (await hit("/api/report/del-v", auth())).json();
  ok("被拦下后记录没变成墓碑、内容还在", still.deleted === false && (still.payload.fields || {}).po === "X");
  ok("被拦下后 R2 照片还在", store.size === before && before > 0);
  ok("拿着 v2 去删 → 200", (await delV("del-v", 1786000005000)).status === 200);
  ok("删成了：墓碑", (await (await hit("/api/report/del-v", auth())).json()).deleted === true);
  ok("删成了：R2 照片清掉", store.size === before - 1);
  ok("已经是墓碑再删一次（带旧版本）→ 200，不报冲突", (await delV("del-v", 1786000000000)).status === 200);
  /* 老客户端不带头：照旧无条件删 */
  await putV("del-old", 1786000009000);
  ok("不带 x-updated-at 的老客户端照旧删得掉", (await delV("del-old")).status === 200);
}

console.log("\n— /api/index?types= 按板块过滤 —");
{
  /* QC 的手机只同步自己进过的板块。不带参数必须跟这个功能出现之前完全一致，
     因为管理员和任何老客户端走的都是那条路。 */
  const mk = (id, type) =>
    hit("/api/report/" + id, {
      method: "PUT", ...auth({ "content-type": "application/json" }),
      body: JSON.stringify({ type, updatedAt: 1786000000000, payload: { fields: {} } }),
    });
  await mk("t-lab-1", "lab");
  await mk("t-lab-2", "lab");
  await mk("t-ipqc-1", "ipqc");
  await mk("t-oqc-1", "oqc");
  await mk("t-ft-1", "cfr1633");

  const idx = async (q) => (await (await hit("/api/index" + q, auth())).json()).reports;
  const typesIn = (rows) => [...new Set(rows.map((r) => r.type))].sort().join(",");

  const all = await idx("");
  ok("不带 types → 全量（管理员路径不变）", all.length >= 4 && typesIn(all).includes("lab"));

  const one = await idx("?types=ipqc");
  ok("types=ipqc 只回 ipqc", one.length === 1 && typesIn(one) === "ipqc");
  ok("types 支持多个", typesIn(await idx("?types=ipqc,oqc")) === "ipqc,oqc");
  ok("types 里的空格被忽略", typesIn(await idx("?types=ipqc%20,%20oqc")) === "ipqc,oqc");
  ok("重复的 type 不影响结果", typesIn(await idx("?types=lab,lab,lab")) === "lab");

  /* 每个板块都必须在 SYNC_TYPES 里登记过，漏一个那个板块就永远拉不下来。
     2026-09-02 cfr1633 就是这么漏的：客户端总会附带 CFG_TYPES，过滤后永远
     非空，所以「全非法→回退全量」那条保险不会救场，QC 设备之间静默不同步。
     这里对每个板块单独断言一次，加新板块时照抄一行。 */
  /* 判据：没登记的类型会被 parseTypes 丢掉 → 回退全量 → 结果里混着别的类型；
     登记过的只会回该类型（可能 0 行）。上面的固定数据是混合的，所以这个判据
     不会假阳性。 */
  for(const t of ["fqc","lab","ipqc","oqc","cfr1633","rollus","rolleu","comprec","retain"]){
    const rows = await idx("?types=" + t);
    ok("SYNC_TYPES 认得 " + t + "（漏登记会让该板块永远同步不到）",
       rows.every((r) => r.type === t));
  }
  ok("types=cfr1633 只回 cfr1633", typesIn(await idx("?types=cfr1633")) === "cfr1633");
  ok("防火跟别的板块一起筛也在", typesIn(await idx("?types=oqc,cfr1633")) === "cfr1633,oqc");
  /* 客户端真实请求形状：板块 + 三个配置类型一起传 */
  ok("带上 CFG_TYPES 时防火仍然回得来",
     typesIn(await idx("?types=cfr1633,labstd,iqcmat,ipqcmat")).split(",").includes("cfr1633"));

  /* 非法值不能让人少看到数据：宁可退回全量 */
  ok("全是非法 type → 退回全量（宁可多读不能少给）", (await idx("?types=nonsense")).length === all.length);
  ok("合法值里混了非法值 → 只按合法的筛", typesIn(await idx("?types=ipqc,nonsense")) === "ipqc");
  ok("types= 空字符串 → 全量", (await idx("?types=")).length === all.length);

  /* 参数是 bind 进去的，注入拼不进 SQL */
  const inj = await idx("?types=" + encodeURIComponent("lab');DROP TABLE reports;--"));
  ok("注入串当非法值处理 → 全量", inj.length === all.length);
  ok("注入之后库还在", (await idx("")).length === all.length);
}

console.log("\n— 自动编的报告编号：提交时服务器再查一次（2026-12-29）—");
{
  const put = async (id, type, no, o = {}) => (await (await hit("/api/report/" + id, { method: "PUT", ...auth({ "content-type": "application/json" }),
    body: JSON.stringify({ type, updatedAt: Date.now(), payload: { fields: {}, locked: 1, [type]: { rpt: { no, noOf: no } } }, rptNo: no, ...o }) })).json()).status;
  for (const t of ["lab", "cfr1633"]) {
    ok(t + "：没人用过的收下", (await put(t + "-no1", t, "26122901")) === "saved");
    ok("  别的记录已经用了：不收，也没写进库", (await put(t + "-no2", t, "26122901")) === "rptno_used" && (await hit("/api/report/" + t + "-no2", auth())).status === 404);
    ok("  换下一个就收下；自己重传不算重复", (await put(t + "-no2", t, "26122902")) === "saved" && (await put(t + "-no2", t, "26122902")) === "saved");
    ok("  人填的、已经印出去的（不带 rptNo）照收", (await put(t + "-no3", t, "26122901", { rptNo: undefined })) === "saved");
  }
  ok("别的板块不查", (await put("iq-no1", "iqc", "26122901")) === "saved");
}

console.log("\n— 时钟不准的设备直接拒收（不替它纠正）—");
{
  /* 时间戳是客户端本地时钟给的。一台时钟快了的设备会把未来时间写进库，
     那条记录就谁也改不动了：正常设备推上来的值比它小、被判 stale 打回，
     而客户端 pullAll 只在「服务端更新」时才拉，本地那份也不修正 —— 两头卡死。
     2026-09-03 现场坏了 10 条（一台设备快了近两天）。
     拒收而不是悄悄钳：钳了症状就没了，毛病彻底静默；拒收是响的，而且不丢
     数据（记录留在本地重试）。只挡未来方向，偏旧的照收 —— 离线补传是正常的。 */
  const put = (id, updatedAt) =>
    hit("/api/report/" + id, {
      method: "PUT", ...auth({ "content-type": "application/json" }),
      body: JSON.stringify({ type: "oqc", updatedAt, payload: { fields: {} } }),
    });
  const readAt = async (id) =>
    (await (await hit("/api/report/" + id, auth())).json()).updatedAt;

  const future = Date.now() + 3 * 24 * 3600 * 1000;      /* 超前三天 */
  const rf = await (await put("t-skew-future", future)).json();
  ok("未来三天的时间戳被拒收", rf.status === "clock_skew", JSON.stringify(rf));
  ok("拒收时回报偏差 skewMs", typeof rf.skewMs === "number" && rf.skewMs > 2.9 * 24 * 3600 * 1000);
  ok("拒收 = 一个字都没写进库", (await (await hit("/api/report/t-skew-future", auth())).json()).error === "not_found");

  /* **必须回 200** —— 客户端 api() 遇到非 2xx 就 throw，pushOne 只容忍 403，
     回 4xx 会把整轮同步掀掉、连累其它记录 */
  ok("拒收走 200 + status（不能回 4xx，否则掀掉整轮同步）",
     (await put("t-skew-http", future)).status === 200);

  const past = Date.now() - 6 * 3600 * 1000;             /* 六小时前：离线补传 */
  await put("t-skew-past", past);
  ok("偏旧的时间戳照常收下（离线补传不是故障）", (await readAt("t-skew-past")) === past);

  const near = Date.now() + 60 * 1000;                   /* 快一分钟：容差内 */
  await put("t-skew-near", near);
  ok("容差内（快 1 分钟）照常收下", (await readAt("t-skew-near")) === near);

  /* 校完时之后，同一条记录推得上去 —— 这就是「数据没丢、会自动补传」 */
  const after = await (await put("t-skew-future", Date.now())).json();
  ok("校完时之后同一条记录推得上去", after.status === "saved");
  ok("补传之后库里就有了", (await readAt("t-skew-future")) > 0);

  /* 照片走同一道防线、同一个回法。这里早年是**有意不设**的，理由是「照片时间戳
     不参与任何判断」；photoAt 上线（2026-09-04）之后那条理由失效了 —— hydratePhotos
     现在拿服务端的 updated_at 跟手上那张比大小来决定要不要重下，一个未来戳会让这
     一格从此比谁都新，之后谁重拍都拉不下来，还不自愈。 */
  const putPhoto = (slot, updatedAt) =>
    hit("/api/photo/t-skew-future/" + slot, {
      method: "PUT",
      ...auth({ "content-type": "image/jpeg", "x-updated-at": String(updatedAt) }),
      body: Buffer.from("abc"),
    });
  const pf = await putPhoto("skewshot", future);
  const pfj = await pf.json();
  ok("照片：未来的时间戳一样被拒收", pfj.status === "clock_skew", JSON.stringify(pfj));
  ok("照片：拒收也走 200 + status（4xx 会被客户端当成「这张永远传不上去」丢掉）",
     pf.status === 200);
  ok("照片：拒收 = 图没进 R2",
     (await hit("/api/photo/t-skew-future/skewshot", auth())).status === 404);
  await putPhoto("okshot", Date.now());
  ok("照片：校完时之后传得上去",
     (await hit("/api/photo/t-skew-future/okshot", auth())).status === 200);
}

console.log("\n— 提交锁定：只有管理员能改已锁的记录 —");
{
  /* 单独一套 env，配上管理员口令 */
  const envL = { ...env, QC_ADMIN_PASSCODE: "boss9999" };
  const hitL = (path, opts = {}) =>
    worker.fetch(new Request("https://qc.example.com" + path, opts), envL);
  const qcC = await acctCookie(envL, "qc");
  const adC = await acctCookie(envL, "admin");
  const as = (c, extra = {}) => ({ headers: { cookie: c, ...extra } });
  const put = (c, id, locked, at) =>
    hitL("/api/report/" + id, {
      method: "PUT", ...as(c, { "content-type": "application/json" }),
      body: JSON.stringify({ type: "fqc", updatedAt: at,
        payload: { fields: { itemNo: "L-" + id }, locked } }),
    });
  const idxOf = async (c, id) =>
    ((await (await hitL("/api/index", as(c))).json()).reports || []).find((r) => r.id === id);

  /* QC 建一条草稿 → 能改 */
  ok("QC 建草稿 → saved", (await (await put(qcC, "lk-1", 0, 1000)).json()).status === "saved");
  ok("草稿在索引里 locked=0", !(await idxOf(qcC, "lk-1")).locked);
  ok("QC 改草稿 → saved", (await (await put(qcC, "lk-1", 0, 2000)).json()).status === "saved");

  /* QC 提交（自己锁自己的，允许） */
  ok("QC 提交锁定 → saved", (await (await put(qcC, "lk-1", 1, 3000)).json()).status === "saved");
  ok("索引里 locked=1", !!(await idxOf(qcC, "lk-1")).locked);

  /* 锁了之后 QC 不能再写 */
  const blocked = await put(qcC, "lk-1", 1, 4000);
  ok("QC 改已锁记录 → 403", blocked.status === 403);
  ok("403 带上 error=locked", (await blocked.json()).error === "locked");
  ok("被拦下后服务端数据没变",
     (await (await hitL("/api/report/lk-1", as(qcC))).json()).updatedAt === 3000);

  /* QC 也不能自己解锁（解锁就是一次写，同一条规则拦掉） */
  ok("QC 自己解锁 → 403", (await put(qcC, "lk-1", 0, 5000)).status === 403);
  ok("还是锁着的", !!(await idxOf(qcC, "lk-1")).locked);

  /* 管理员能改、能解锁 */
  ok("管理员改已锁记录 → saved", (await (await put(adC, "lk-1", 1, 6000)).json()).status === "saved");
  ok("管理员解锁 → saved", (await (await put(adC, "lk-1", 0, 7000)).json()).status === "saved");
  ok("解锁后索引 locked=0", !(await idxOf(adC, "lk-1")).locked);
  ok("解锁后 QC 又能改", (await (await put(qcC, "lk-1", 0, 8000)).json()).status === "saved");

  /* 删除仍然只有管理员能做，跟锁无关 */
  ok("QC 删记录仍然 403",
     (await hitL("/api/report/lk-1", { method: "DELETE", ...as(qcC) })).status === 403);

  /* 照片接口原来完全不看 locked。一台还没 pullAll 到锁状态的设备，前端那句
     if(!FT||FT.locked) return 拦不住它 —— 它手上那份 locked 还是 0，界面照常给
     按钮，于是能把一张已提交报告的证据照删掉，而 R2 对象是真删的、记录本身还看
     不出改过。跟记录那头同一条理由：不是安全加固，是功能必需。 */
  await put(adC, "lk-ph", 1, 1000);                  /* 管理员建一条已锁的 */
  const photo = (c, m, id, slot) =>
    hitL("/api/photo/" + id + "/" + slot, m === "PUT"
      ? { method: "PUT", ...as(c, { "content-type": "image/jpeg" }), body: Buffer.from("x") }
      : { method: m, ...as(c) });
  const pl = await photo(qcC, "PUT", "lk-ph", "shot1");
  ok("QC 往已锁记录传照片 → 403", pl.status === 403);
  ok("照片 403 带上 error=locked", (await pl.json()).error === "locked");
  ok("管理员往已锁记录传照片 → 放行",
     (await photo(adC, "PUT", "lk-ph", "shot1")).status === 200);
  ok("QC 删已锁记录的照片 → 403",
     (await photo(qcC, "DELETE", "lk-ph", "shot1")).status === 403);
  ok("看照片不受锁影响（只读动作，锁定后仍要能查看）",
     (await photo(qcC, "GET", "lk-ph", "shot1")).status === 200);

  /* 补传（用户 2026-11-18）：网慢时「提交并锁定」先到、照片后到，原来一律 403、客户端
     永远重传。现在：提交之前拍的（时间戳 ≤ 记录版本）补进空格；已有的格不覆盖、回 kept 让
     客户端停；提交之后拍的照旧 403。lk-ph 是管理员在 updatedAt=1000 时锁的。 */
  const photoAt = (c, slot, at, body = "yy") => hitL("/api/photo/lk-ph/" + slot, {
    method: "PUT", ...as(c, { "content-type": "image/jpeg", "x-updated-at": String(at) }), body: Buffer.from(body) });
  const fill = await photoAt(qcC, "shot2", 1000);
  ok("QC 补传提交前拍的、空着的格 → 200 saved", fill.status === 200 && (await fill.json()).status === "saved");
  ok("补传的照片真的写进去了",
     !!db.prepare("SELECT 1 FROM photos WHERE report_id='lk-ph' AND slot='shot2' AND deleted=0").get());
  const kept = await photoAt(qcC, "shot1", 900, "zzzz");
  const kj = await kept.json();
  ok("QC 往已有照片的格补传 → 200 kept（让客户端停止重传）", kept.status === 200 && kj.status === "kept", JSON.stringify(kj));
  ok("已有的照片没被覆盖",
     db.prepare("SELECT size FROM photos WHERE report_id='lk-ph' AND slot='shot1'").get().size === 1 &&
     store.get("lk-ph/shot1.jpg").buf.length === 1);
  const late = await photoAt(qcC, "shot3", 1001);
  ok("提交之后才拍的（时间戳更晚）→ 403", late.status === 403 && (await late.json()).error === "locked");
  ok("QC 删补传上去的照片 → 仍然 403", (await photo(qcC, "DELETE", "lk-ph", "shot2")).status === 403);
  ok("  那张照片还在（库里、R2 都没动）",
     !!db.prepare("SELECT 1 FROM photos WHERE report_id='lk-ph' AND slot='shot2' AND deleted=0").get() &&
     store.has("lk-ph/shot2.jpg"));
  /* 本来就没照片的格子：回 200 让客户端别再重试，不写任何东西（2026-11-24） */
  const rowsBefore = db.prepare("SELECT COUNT(*) n FROM photos WHERE report_id='lk-ph'").get().n;
  const gone = await photo(qcC, "DELETE", "lk-ph", "never");
  ok("QC 删已锁记录上从没有过照片的格 → 200 gone", gone.status === 200 && (await gone.json()).status === "gone");
  ok("  一行都没写", db.prepare("SELECT COUNT(*) n FROM photos WHERE report_id='lk-ph'").get().n === rowsBefore);
  await photo(adC, "PUT", "lk-ph", "shot9"); await photo(adC, "DELETE", "lk-ph", "shot9");
  const tombAt = db.prepare("SELECT updated_at t FROM photos WHERE report_id='lk-ph' AND slot='shot9'").get().t;
  const gone2 = await photo(qcC, "DELETE", "lk-ph", "shot9");
  ok("QC 删已锁记录上早就删掉的格 → 200 gone，墓碑不动", gone2.status === 200 && (await gone2.json()).status === "gone" &&
     db.prepare("SELECT updated_at t FROM photos WHERE report_id='lk-ph' AND slot='shot9'").get().t === tombAt);
  /* 配置记录光看 id（__ 打头）就判得出来，库里还没这一行也拦得住 */
  ok("QC 往配置记录传照片 → 403",
     (await photo(qcC, "PUT", "__labstd", "shot1")).status === 403);
}

console.log("\n— 批量拉取 /api/reports?ids= —");
{
  const put = (id, body) => hit("/api/report/" + id, {
    method: "PUT", ...auth({ "content-type": "application/json" }), body: JSON.stringify(body) });
  await put("bat-1", { type: "lab", updatedAt: 9100, payload: { fields: { itemNo: "M1", po: "L1" }, lab: { v: { den: ["30"] } } } });
  await put("bat-2", { type: "iqc", updatedAt: 9200, payload: { fields: { itemNo: "C2", po: "S2" } } });
  await hit("/api/photo/bat-1/front", { method: "PUT", ...auth({ "content-type": "image/jpeg", "x-updated-at": "9150" }), body: Buffer.from("img") });

  const r = await hit("/api/reports?ids=bat-1,bat-2,nope-9", auth());
  const b = await r.json();
  ok("200 + 两条都回来", r.status === 200 && b.reports.length === 2);
  ok("不存在的 id 进 missing，不拖垮整批", JSON.stringify(b.missing) === JSON.stringify(["nope-9"]));

  /* 跟单条接口逐字段一致 —— 客户端两种都走同一个 adoptServer() */
  for (const id of ["bat-1", "bat-2"]) {
    const single = await (await hit("/api/report/" + id, auth())).json();
    const inBatch = b.reports.find((x) => x.id === id);
    ok(`${id}：批量和单条返回完全一致`, JSON.stringify(inBatch) === JSON.stringify(single),
       JSON.stringify(inBatch) + " vs " + JSON.stringify(single));
  }
  ok("照片行跟着自己那条，没串到别的记录",
     b.reports.find((x) => x.id === "bat-1").photos.length === 1 &&
     b.reports.find((x) => x.id === "bat-2").photos.length === 0);

  const dup = await (await hit("/api/reports?ids=bat-1,bat-1", auth())).json();
  ok("重复 id 只回一条", dup.reports.length === 1);

  const many = Array.from({ length: 51 }, (_, i) => "x" + i).join(",");
  ok("超过 50 条 → 400", (await hit("/api/reports?ids=" + many, auth())).status === 400);
  ok("正好 50 条 → 200", (await hit("/api/reports?ids=" + Array.from({ length: 50 }, (_, i) => "x" + i).join(","), auth())).status === 200);
  ok("没给 ids → 400", (await hit("/api/reports", auth())).status === 400);
  ok("坏 id → 400", (await hit("/api/reports?ids=bat-1,a%20b", auth())).status === 400);
  ok("没登录 → 401", (await hit("/api/reports?ids=bat-1")).status === 401);
  ok("POST → 405", (await hit("/api/reports?ids=bat-1", { method: "POST", ...auth() })).status === 405);

  /* 观察者只读，批量拉取也是 GET，得能用 */
  const envV = { ...env, QC_VIEWER_PASSCODE: "look1111" };
  const lv = await worker.fetch(new Request("https://qc.example.com/api/login", { method: "POST",
    body: JSON.stringify({ passcode: "look1111", role: "viewer" }), headers: { "content-type": "application/json" } }), envV);
  const vck = (lv.headers.getSetCookie ? lv.headers.getSetCookie() : [lv.headers.get("set-cookie")])
    .map((c) => c.split(";")[0]).join("; ");
  const vr = await worker.fetch(new Request("https://qc.example.com/api/reports?ids=bat-1", { headers: { cookie: vck } }), envV);
  ok("观察者能批量拉", vr.status === 200 && (await vr.json()).reports.length === 1);

  /* 管理员同样能拉（上面默认 cookie 是 QC） */
  const envA = { ...env };
  const ack = await acctCookie(envA, "admin");
  const ar = await worker.fetch(new Request("https://qc.example.com/api/reports?ids=bat-1,bat-2", { headers: { cookie: ack } }), envA);
  ok("管理员能批量拉", ar.status === 200 && (await ar.json()).reports.length === 2);
}

console.log("\n— 页面直接读服务器：/api/list、/api/rows、/api/find —");
{
  const J = auth({ "content-type": "application/json" });
  const { DAY_SQL, DAY2_SQL } = await import("./src/direct-read.js");
  /* 单独一个库，免得别的用例的数据混进来；old = 没跑迁移 0008 的库 */
  const mk = (skip) => {
    const d = new DatabaseSync(":memory:"), dir = new URL("./migrations/", import.meta.url);
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && !(skip && x.startsWith("0008"))).sort()) d.exec(readSrc(new URL(f, dir), "utf8"));
    const D1 = { prepare(sql) { const m = (a) => ({ run() { return { meta: { changes: d.prepare(sql).run(...a).changes } }; }, first() { return d.prepare(sql).all(...a)[0] || null; }, all() { return { results: d.prepare(sql).all(...a) }; } }); return { bind: (...a) => m(a), ...m([]) }; } };
    return { d, env: { ...env, DB: D1 } };
  };
  const A = mk(false), B = mk(true);
  let k = 0;
  const add = (type, payload, at = 1000 + ++k, del = 0, srv = at) => { const id = type + "-" + (++k); for (const x of [A, B]) x.d.prepare("INSERT INTO reports (id,type,updated_at,deleted,payload,srv_at) VALUES (?,?,?,?,?,?)").run(id, type, at, del, JSON.stringify(payload), srv); return id; };
  const dates = ["01/12/2026", "31/12/2026", "30/11/2026", " 05/12/2026 ", "", "1/12/2026", "31/02/2026", "10/13/2026", "00/12/2026", "2026-12-05", 20261205, null, "05/12/26", "29/02/2028", "29/02/2027"];
  for (const t of ["fqc", "iqc", "ipqc", "oqc", "cfr1633", "comprec"]) for (const d of dates) add(t, { fields: { [t === "fqc" ? "inspDate" : /cfr|comprec/.test(t) ? "testDate" : "date"]: d } });
  for (const [y, d] of [["261205", "07/12/2026"], ["261130", "02/12/2026"], ["261231", "02/01/2027"], ["", "09/12/2026"], ["ABC", "09/11/2026"], ["261305", "10/12/2026"], [undefined, ""], ["261101", ""], [261206, "06/12/2026"]]) add("lab", { lab: { ymd: y }, fields: { testDate: d } });
  add("ncr", { ncr: { no: "NCR1" } }); add("iqc", { fields: { date: "06/12/2026" } }, 5, 1);

  /* 页面上怎么认日期（parseDMY、labBatchDate），照抄一份当标准答案 */
  const dmy = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || "").trim()); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };
  const inDec = (d) => !d || (d.getFullYear() === 2026 && d.getMonth() === 11);
  const need = (r) => { const p = JSON.parse(r.payload), f = p.fields || {};
    if (r.type === "lab") { const m = /^(\d{2})(\d{2})(\d{2})$/.exec(String((p.lab || {}).ymd || "")), t = dmy(f.testDate); return inDec(m ? new Date(2000 + +m[1], m[2] - 1, +m[3]) : t) || inDec(t); }
    return inDec(dmy(f.inspDate || f.testDate || f.date)); };
  const all = A.d.prepare("SELECT * FROM reports WHERE deleted=0").all();
  const get = async (x, path, opt) => { const r = await worker.fetch(new Request("https://qc.example.com" + path, opt || auth()), x.env); return { st: r.status, b: await r.json().catch(() => null) }; };
  const TY = "fqc,iqc,ipqc,oqc,cfr1633,comprec,lab", U = "/api/list?types=" + TY + "&from=2026-12-01&to=2026-12-31";
  const la = (await get(A, U)).b;
  const got = new Set(la.rows.map((r) => r[0])), miss = all.filter((r) => r.type !== "ncr" && need(r) && !got.has(r.id));
  ok("取 12 月：页面上会显示在 12 月的一条都不少（没日期、格式不对的也在）", la.all === 1 && !miss.length, JSON.stringify(miss.map((r) => [r.type, r.payload])));
  const extra = all.filter((r) => got.has(r.id) && !need(r)).map((r) => r.payload);
  ok("  多给的只有认不出日期的那几种写法，删掉的、别的类型不给", extra.every((p) => /1\/12|10\/13|00\/12|2026-12|12\/26|261305|261101/.test(p)) && !la.rows.some((r) => /^ncr/.test(r[0])), JSON.stringify(extra));
  const day = (d, sql) => JSON.stringify(d.prepare(`SELECT id, ${sql} AS v FROM reports ORDER BY id`).all());
  ok("迁移里的两列跟代码里的式子算出来一样", day(A.d, "day") === day(A.d, DAY_SQL) && day(A.d, "day2") === day(A.d, DAY2_SQL));
  ok("按板块和日期取，用得上索引", /idx_reports_type_day/.test(JSON.stringify(A.d.prepare("EXPLAIN QUERY PLAN SELECT id FROM reports WHERE deleted=0 AND type IN ('fqc') AND day BETWEEN '2026-12-01' AND '2026-12-31'").all())));
  ok("查变化过的，只读变过的几条（走 srv_at 索引，不把整个板块翻一遍）", /idx_reports_srv_at/.test(JSON.stringify(A.d.prepare("EXPLAIN QUERY PLAN SELECT id FROM reports WHERE srv_at > 5 AND +type IN ('fqc','iqc')").all())) && /srv_at > \? AND \+type IN/.test(readSrc(new URL("./src/direct-read.js", import.meta.url), "utf8")));

  const MOD = 16777213, sum = (rs) => rs.reduce((a, r) => a + (r[2] % MOD), 0);
  ok("条数和校验和对得上", la.n === la.rows.length && la.sum === sum(la.rows));
  const s1 = (await get(A, U + "&since=1050")).b;
  ok("带 since：总数、校验和仍是整段的，明细只有之后收到的，删掉的也在", s1.n === la.n && s1.sum === la.sum && !s1.all &&
     s1.rows.length === A.d.prepare(`SELECT COUNT(*) n FROM reports WHERE srv_at>1050 AND type IN (${TY.split(",").map((x) => "'" + x + "'")})`).get().n);
  const full = (await get(A, "/api/list?types=ncr")).b;
  ok("不给日期 = 这个类型的全部", full.n === 1);
  ok("乱写的类型、问答、日期格式不对 → 400", (await get(A, "/api/list?types=ask,kdoc,xx")).st === 400 && (await get(A, "/api/list")).st === 400 && (await get(A, "/api/list?types=fqc&from=1/12/2026")).st === 400);
  ok("没登录 → 401", (await get(A, "/api/list?types=fqc", {})).st === 401 && (await get(A, "/api/rows", { method: "POST", body: "{}" })).st === 401);

  const ids = all.slice(0, 80).map((r) => r.id);
  A.d.prepare("INSERT INTO photos (report_id,slot,updated_at,size,deleted) VALUES (?,?,1,1,0),(?,?,1,1,1)").run(ids[0], "a", ids[0], "b");
  const rows = (x, list) => get(x, "/api/rows", { method: "POST", ...J, body: JSON.stringify({ ids: list }) });
  const ra = (await rows(A, [...ids, "没有-1".replace(/[^\w-]/g, "x"), all.at(-1).id])).b;
  const one = (await get(A, "/api/report/" + ids[3])).b, inn = ra.rows.find((r) => r.id === ids[3]);
  ok("按编号取多条：内容跟单条接口一样，照片清单一起带，没有的列出来", ra.rows.length === 81 && ra.missing.length === 1 && JSON.stringify([inn.payload, inn.updatedAt, inn.type, inn.deleted]) === JSON.stringify([one.payload, one.updatedAt, one.type, one.deleted]) &&
     JSON.stringify(ra.rows.find((r) => r.id === ids[0]).photos) === JSON.stringify((await get(A, "/api/report/" + ids[0])).b.photos) && ra.rows.find((r) => r.id === ids[0]).photos.length === 2 && inn.photos.length === 0);
  ok("  删掉的说明已删；空的、超过 500 条、编号不对 → 400", (await rows(A, [A.d.prepare("SELECT id FROM reports WHERE deleted=1").get().id])).b.rows[0].deleted === true &&
     (await rows(A, [])).st === 400 && (await rows(A, Array.from({ length: 501 }, (_, i) => "x" + i))).st === 400 && (await rows(A, ["a b"])).st === 400);
  const envV = { ...A.env, QC_VIEWER_PASSCODE: "look1111" };
  const lv = await worker.fetch(new Request("https://qc.example.com/api/login", { method: "POST", body: JSON.stringify({ passcode: "look1111", role: "viewer" }), headers: { "content-type": "application/json" } }), envV);
  const vh = { cookie: lv.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), "content-type": "application/json" };
  ok("观察者也能取（只读）", (await get({ env: envV }, "/api/rows", { method: "POST", headers: vh, body: JSON.stringify({ ids: [ids[0]] }) })).st === 200 && (await get({ env: envV }, "/api/list?types=fqc", { headers: vh })).st === 200);
  add("ask", { ask: { turns: ["秘密"] } });
  const askId = A.d.prepare("SELECT id FROM reports WHERE type='ask'").get().id;
  ok("问答记录从这里拿不到", (await rows(A, [askId])).b.missing.length === 1);

  add("iqc", { fields: { itemNo: "N-100", po: "示例供应商甲", date: "03/12/2026", rem: '引号"和\\斜杠' } }, 9000); add("iqc", { fields: { itemNo: "N-1001", po: "示例供应商乙" } }, 9900); add("fqc", { fields: { itemNo: "ABC", po: "n-100 x" } }, 9950);
  add("cfr1633", { fields: { sku: "ZZ" } }, 9999);
  const find = async (x, q, ty = "iqc,fqc,cfr1633") => (await get(x, "/api/find?types=" + ty + "&q=" + encodeURIComponent(JSON.stringify(q)))).b;
  const f1 = await find(A, [{ w: "n-100" }]);
  ok("搜索：不分大小写，整个字段正好相等的排最前", f1.rows.length === 3 && f1.rows[0].payload.fields.itemNo === "N-100" && !f1.more, JSON.stringify(f1.rows.map((r) => r.payload.fields)));
  ok("  几段都要对上；日期、判定名称能替代", (await find(A, [{ w: "n-100" }, { w: "供应商甲" }])).rows.length === 1 && (await find(A, [{ w: "2026-12-03", d: "03/12/2026" }, { w: "n-100" }])).rows.length === 1 &&
     (await find(A, [{ w: "不合格", t: ["cfr1633"] }])).rows.every((r) => r.type === "cfr1633") && (await find(A, [{ w: '引号"和\\斜杠' }])).rows.length === 1);
  ok("  问答类型不能搜，空的、不是清单的 → 400", (await get(A, "/api/find?types=ask&q=" + encodeURIComponent('[{"w":"秘"}]'))).st === 400 && (await get(A, "/api/find?types=iqc&q=[]")).st === 400 && (await get(A, "/api/find?types=iqc&q=x")).st === 400);
  ok("  超过 120 条只给 120 条，并说明还有", await (async () => { for (let i = 0; i < 130; i++) add("oqc", { fields: { container: "MANY" + i } }); const r = await find(A, [{ w: "many" }], "oqc"); return r.rows.length === 120 && r.more; })());

  /* 没跑迁移 0008 的库：结果一模一样，只是没有索引（放最后：接口发现没有那两列以后，五分钟内都走式子） */
  const lb = (await get(B, U)).b;
  const la2 = (await get(A, U)).b;
  ok("线上还没跑迁移时接口照样能用，结果一样", JSON.stringify(lb.rows.slice().sort()) === JSON.stringify(la2.rows.slice().sort()) && lb.n === la2.n && lb.sum === la2.sum);
  const sb = (await get(B, U + "&since=1050")).b;
  ok("  带 since 也一样", sb.n === la2.n && sb.sum === la2.sum);
}

console.log("\n— input validation —");
{
  ok("bad report id rejected", (await hit("/api/report/..%2Fetc", auth())).status === 400);
  ok("bad slot rejected", (await hit("/api/photo/rep-A/..%2Fx", auth())).status === 400);
  ok("unknown api route → 404", (await hit("/api/nope", auth())).status === 404);
  ok("wrong method → 405", (await hit("/api/report/rep-A", { method: "POST", ...auth() })).status === 405);
}

console.log("\n— 角色：QC / 管理员 —");
{
  /* 单独一套 env：配上管理员口令，才是他们线上的最终形态 */
  const env2 = { ...env, QC_ADMIN_PASSCODE: "boss9999", QC_VIEWER_PASSCODE: "look0000" };
  const hit2 = (path, opts = {}) =>
    worker.fetch(new Request("https://qc.example.com" + path, opts), env2);
  const login = async (pc) => {
    const r = await hit2("/api/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ passcode: pc }),
    });
    const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie")];
    const sess = cookies.map(c => /qc_session=([^;]+)/.exec(c || "")).find(Boolean);
    const rolec = cookies.map(c => /qc_role=([^;]+)/.exec(c || "")).find(Boolean);
    return { status: r.status, body: await r.json(),
             token: sess && sess[1], roleCookie: rolec && rolec[1],
             hdr: sess ? { headers: { cookie: "qc_session=" + sess[1] } } : {} };
  };

  const qc = { hdr: { headers: { cookie: await acctCookie(env2, "qc") } } };
  const ad = { hdr: { headers: { cookie: await acctCookie(env2, "admin") } } };
  /* 2026-11-23 起 QC / 管理员共用口令登录取消：口令再对也是 401，不发会话 */
  const qcPc = await login("test1234"), adPc = await login("boss9999");
  ok("QC 共用口令 → 401（已取消）", qcPc.status === 401 && !qcPc.token, JSON.stringify(qcPc.body));
  ok("管理员共用口令 → 401（已取消）", adPc.status === 401 && !adPc.token, JSON.stringify(adPc.body));
  ok("错口令仍然 401", (await login("nope")).status === 401);


  const put = (h, id, type) => hit2("/api/report/" + id, {
    method: "PUT", headers: { "content-type": "application/json", ...h.headers },
    body: JSON.stringify({ type, updatedAt: Date.now(), payload: { fields: {} } }),
  });

  /* 普通记录：两个角色都能写 */
  ok("QC 能写普通记录", (await put(qc.hdr, "role-r1", "ipqc")).status === 200);
  ok("管理员能写普通记录", (await put(ad.hdr, "role-r2", "ipqc")).status === 200);

  /* ── 观察者：自己的口令、进来只能读 ────────────────────────────────
     两条都要钉住：
       · 口令 —— 观察者有独立口令，**不接受 QC 口令**。回退的话「只读」就成了
         自愿降级，防不住人。
       · 只读 —— 路由最前面那句 `viewer 且非 GET → 403` 一旦被改坏，下面全红。
     另外还钉住一条实现细节：tokenRole() 的角色白名单要认得 viewer。写这批
     测试时就是它漏了 —— 令牌发得出去、下一个请求验签被打回，表现成「登进去
     又被踢回登录页」，很不好查。 */
  const loginRole = async (role, pc) => {
    const r = await hit2("/api/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ passcode: pc ?? "", role }),
    });
    const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie")];
    const sess = cookies.map(c => /qc_session=([^;]+)/.exec(c || "")).find(Boolean);
    const rolec = cookies.map(c => /qc_role=([^;]+)/.exec(c || "")).find(Boolean);
    return { status: r.status, body: await r.json(), roleCookie: rolec && rolec[1],
             hdr: sess ? { headers: { cookie: "qc_session=" + sess[1] } } : {} };
  };
  const vw = await loginRole("viewer", "look0000");
  ok("观察者口令 → role viewer", vw.status === 200 && vw.body.role === "viewer", JSON.stringify(vw.body));
  ok("观察者角色副本 cookie 是 viewer", vw.roleCookie === "viewer");
  ok("观察者不带口令 → 401", (await loginRole("viewer")).status === 401);
  ok("观察者错口令 → 401", (await loginRole("viewer", "nope")).status === 401);
  /* 这条钉的是那个设计决定：**不接受用 QC 口令登观察者**。允许的话「只读」
     就成了自愿降级 —— 想写的人不选这个角色就是了，等于没有这道限制。 */
  ok("拿 QC 口令选观察者 → 401（不接受降级）",
     (await loginRole("viewer", "test1234")).status === 401);

  ok("观察者能读索引", (await hit2("/api/index", vw.hdr)).status === 200);
  ok("观察者能读记录", (await hit2("/api/report/role-r2", vw.hdr)).status === 200);
  ok("观察者写记录 → 403", (await put(vw.hdr, "role-vw", "ipqc")).status === 403);
  ok("被拦下的那条根本没进库",
     (await (await hit2("/api/report/role-vw", vw.hdr)).json()).error === "not_found");
  ok("观察者删记录 → 403",
     (await hit2("/api/report/role-r2", { method: "DELETE", ...vw.hdr })).status === 403);
  ok("观察者传照片 → 403",
     (await hit2("/api/photo/role-r2/vw1", { method: "PUT", body: new Uint8Array([1]), ...vw.hdr })).status === 403);
  ok("观察者删照片 → 403",
     (await hit2("/api/photo/role-r2/p1", { method: "DELETE", ...vw.hdr })).status === 403);
  ok("观察者写公告 → 403", (await put(vw.hdr, "__notice", "notice")).status === 403);
  ok("QC 写公告也 → 403（公告是管理层发的）",
     (await put(qc.hdr, "__notice", "notice")).status === 403);
  ok("管理员写公告 → 200", (await put(ad.hdr, "__notice", "notice")).status === 200);

  /* ── 配置记录不许删，管理员也不行 ────────────────────────────────
     2026-09-09 线上事故的第二轮：公告被 cleanupBlanks 当空壳删掉，客户端补了
     类型清单之后**又没了** —— 因为修的是客户端，而 DELETE 是发给服务端的。
     一台还没刷新、跑着旧 JS 的管理员设备，启动时照样删，墓碑经 pullAll 扩散
     到所有设备。客户端补丁永远挡不住旧客户端，这道闸只能长在服务端。
     配置记录本来也没有「删除」操作：公告删单条走 PUT（改数组），基础资料
     和标准表是覆盖式导入。 */
  for (const id of ["__notice", "__labstd", "__iqcmat", "__ipqcmat"]) {
    ok("管理员删 " + id + " → 403（配置记录谁都不许删）",
       (await hit2("/api/report/" + id, { method: "DELETE", ...ad.hdr })).status === 403);
  }
  ok("被拦下之后公告还在、没变成墓碑",
     (await (await hit2("/api/report/__notice", ad.hdr)).json()).deleted === false);
  /* 反面：普通记录该删还得删得掉，别把这道闸开太大 */
  await put(ad.hdr, "role-del-ok", "ipqc");
  ok("普通记录管理员照样删得掉",
     (await hit2("/api/report/role-del-ok", { method: "DELETE", ...ad.hdr })).status === 200);

  /* 基础资料 / 标准表：只有管理员 */
  ok("QC 写产品基础资料 → 403",
     (await put(qc.hdr, "__ipqcmat", "ipqcmat")).status === 403);
  ok("QC 写物料基础资料 → 403",
     (await put(qc.hdr, "__iqcmat", "iqcmat")).status === 403);
  ok("QC 写实验室标准表 → 403",
     (await put(qc.hdr, "__labstd", "labstd")).status === 403);
  ok("QC 写留样清单 → 403",
     (await put(qc.hdr, "__retain", "retain")).status === 403);
  ok("管理员写基础资料 → 200",
     (await put(ad.hdr, "__ipqcmat", "ipqcmat")).status === 200);
  /* 换个 id 也拦得住：判据是 type 和 __ 前缀两条 */
  ok("QC 换个 id 冒充也拦住（按 type）",
     (await put(qc.hdr, "sneaky-id", "labstd")).status === 403);
  ok("QC 用 __ 开头的 id 也拦住（按 id）",
     (await put(qc.hdr, "__whatever", "ipqc")).status === 403);

  /* 删除：只有管理员，而且删了救不回来，所以这条最重要 */
  ok("QC 删记录 → 403",
     (await hit2("/api/report/role-r1", { method: "DELETE", ...qc.hdr })).status === 403);
  ok("删除被拦下后记录还在",
     (await (await hit2("/api/report/role-r1", qc.hdr)).json()).deleted === false);
  ok("管理员删记录 → 200",
     (await hit2("/api/report/role-r1", { method: "DELETE", ...ad.hdr })).status === 200);

  /* 照片：QC 现场要重拍，不能拦 */
  const jpg = new Uint8Array([1, 2, 3]);
  ok("QC 能传照片",
     (await hit2("/api/photo/role-r2/p1", { method: "PUT", body: jpg,
        headers: { "content-type": "image/jpeg", ...qc.hdr.headers } })).status === 200);
  ok("QC 能删自己刚传的照片",
     (await hit2("/api/photo/role-r2/p1", { method: "DELETE", ...qc.hdr })).status === 200);

  /* 登录页的身份下拉：口令仍然是决定性的，下拉只决定拿哪个口令来比 */
  const loginAs = async (pc, want) => {
    const r = await hit2("/api/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ passcode: pc, role: want }),
    });
    return { status: r.status, body: r.status === 200 ? await r.json() : null };
  };
  /* 口令登录只能当观察者：带别的角色一律 401，哪怕口令是观察者口令 */
  ok("选管理员 + 旧管理员口令 → 401", (await loginAs("boss9999", "admin")).status === 401);
  ok("选检验员 + 旧 QC 口令 → 401", (await loginAs("test1234", "qc")).status === 401);
  ok("选管理员 + 观察者口令 → 401（口令登录只能当观察者）", (await loginAs("look0000", "admin")).status === 401);
  ok("传了乱七八糟的角色 → 401", (await loginAs("look0000", "superuser")).status === 401);
  ok("不带角色 + 观察者口令 → viewer", (await loginAs("look0000")).body?.role === "viewer");

  ok("whoami 带出角色",
     (await (await hit2("/api/whoami", qc.hdr)).json()).role === "qc");

  /* 老版本的两段式 cookie 认不了 —— 换版之后必须重登 */
  ok("旧格式 cookie 失效（回口令页）",
     (await hit2("/", { headers: { cookie: "qc_session=9999999999999.abcdef" } })).status === 200 &&
     (await (await hit2("/", { headers: { cookie: "qc_session=9999999999999.abcdef" } })).text()).includes("Passcode"));

  /* 以前 QC / 管理员口令登进来、还留在浏览器里的会话：一律不认（2026-11-23 全部踢出去） */
  ok("旧的 QC 口令会话 → 401", (await hit2("/api/index", { headers: { cookie: await oldPasscodeToken(env.QC_COOKIE_SECRET, "qc") } })).status === 401);
  ok("旧的管理员口令会话 → 401", (await hit2("/api/index", { headers: { cookie: await oldPasscodeToken(env.QC_COOKIE_SECRET, "admin") } })).status === 401);
  ok("只用 Cookie 密钥签的观察者会话（上线前的老令牌）→ 401", (await hit2("/api/index", { headers: { cookie: await oldPasscodeToken(env.QC_COOKIE_SECRET, "viewer") } })).status === 401);
  /* 改观察者口令：旧的观察者会话自动失效，不用另外踢人 */
  ok("观察者会话在口令没改时好好的", (await hit2("/api/index", vw.hdr)).status === 200);
  const env4 = { ...env2, QC_VIEWER_PASSCODE: "look-new" };
  ok("改了观察者口令 → 旧观察者会话 401", (await worker.fetch(new Request("https://qc.example.com/api/index", vw.hdr), env4)).status === 401);
  ok("没配观察者口令 → 观察者会话 401", (await worker.fetch(new Request("https://qc.example.com/api/index", vw.hdr), { ...env2, QC_VIEWER_PASSCODE: "" })).status === 401);
}

console.log("\n— 结构图生成任务（structjob）/ 画图服务（agent）—");
{
  /* QC 只能建任务、改还在排队的任务；画图服务只能动任务和心跳；观察者照旧只读。
     任何一条放宽了，要么 QC 能把别人画好的图改掉，要么那把密钥能写全库。 */
  const envJ = { ...env, QC_ADMIN_PASSCODE: "boss9999", QC_VIEWER_PASSCODE: "look0000", QC_AGENT_TOKEN: "agent-secret-123" };
  const hitJ = (path, opts = {}) => worker.fetch(new Request("https://qc.example.com" + path, opts), envJ);
  const loginJ = async (pc, role) => {
    const r = await hitJ("/api/login", { method: "POST", headers: { "content-type": "application/json" },
                                         body: JSON.stringify({ passcode: pc, role }) });
    const sess = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map(c => /qc_session=([^;]+)/.exec(c)).find(Boolean);
    return { cookie: "qc_session=" + sess[1] };
  };
  const QC = { cookie: await acctCookie(envJ, "qc") }, AD = { cookie: await acctCookie(envJ, "admin") }, VW = await loginJ("look0000", "viewer");
  const AG = { authorization: "Bearer agent-secret-123" };
  const job = (status) => ({ fields: { itemNo: "a.xlsx" }, structjob: { status } });
  let t = Date.now();
  const putJ = (h, id, type, payload) => hitJ("/api/report/" + id, {
    method: "PUT", headers: { "content-type": "application/json", ...h },
    body: JSON.stringify({ type, updatedAt: ++t, payload }) });
  const photoJ = (h, id, slot, method = "PUT") => hitJ("/api/photo/" + id + "/" + slot, {
    method, headers: { "content-type": "application/octet-stream", "x-updated-at": String(++t), ...h },
    body: method === "PUT" ? new Uint8Array([1, 2]) : undefined });

  /* QC 交的先待批准（pending），管理员批准才排队（用户 2026-10-27：不能一提交就自动去生成） */
  ok("QC 提交任务（pending）→ 200", (await putJ(QC, "job-1", "structjob", job("pending"))).status === 200);
  ok("QC 提交时直接写成 queued（跳过批准）→ 403", (await putJ(QC, "job-2", "structjob", job("queued"))).status === 403);
  ok("QC 传工艺单（src）→ 200", (await photoJ(QC, "job-1", "src")).status === 200);
  ok("QC 往任务上传别的槽位 → 403", (await photoJ(QC, "job-1", "st_zh_img")).status === 403);
  ok("QC 提交时就写成 review → 403", (await putJ(QC, "job-2", "structjob", job("review"))).status === 403);
  ok("QC 自己把待批准改成排队 → 403", (await putJ(QC, "job-1", "structjob", job("queued"))).status === 403);
  ok("观察者提交任务 → 403（口子不开）", (await putJ(VW, "job-3", "structjob", job("pending"))).status === 403);
  ok("管理员批准（pending → queued）→ 200", (await putJ(AD, "job-1", "structjob", job("queued"))).status === 200);
  ok("批准后工艺单还没传完，QC 照样能补传 src → 200", (await photoJ(QC, "job-1", "src")).status === 200);
  ok("批准后 QC 改任务 → 403", (await putJ(QC, "job-1", "structjob", job("pending"))).status === 403);
  ok("观察者能读任务", (await hitJ("/api/report/job-1", { headers: VW })).status === 200);

  ok("没带密钥 → 401", (await hitJ("/api/index?types=structjob&v=2")).status === 401);
  ok("密钥错 → 401", (await hitJ("/api/index?types=structjob&v=2", { headers: { authorization: "Bearer nope" } })).status === 401);
  ok("画图服务能读任务索引", (await hitJ("/api/index?types=structjob&v=2", { headers: AG })).status === 200);
  ok("画图服务拿不到页面（只给 /api）", (await hitJ("/", { headers: AG })).status === 404);
  ok("画图服务领任务（running）→ 200", (await putJ(AG, "job-1", "structjob", job("running"))).status === 200);
  ok("画图服务传出图 → 200", (await photoJ(AG, "job-1", "st_zh_img")).status === 200);
  ok("画图服务删旧图 → 200", (await photoJ(AG, "job-1", "st_zh_img", "DELETE")).status === 200);
  ok("画图服务写心跳 → 200", (await putJ(AG, "struct-agent", "structagent", { structagent: { at: Date.now() } })).status === 200);
  ok("画图服务写普通记录 → 403", (await putJ(AG, "ag-x", "ipqc", { fields: {} })).status === 403);
  ok("画图服务写结构图（发布是管理员的事）→ 403", (await putJ(AG, "ag-y", "struct", { fields: {} })).status === 403);
  await putJ(AD, "plain-1", "ipqc", { fields: {} });
  ok("画图服务往普通记录传照片 → 403", (await photoJ(AG, "plain-1", "p1")).status === 403);
  ok("画图服务删记录 → 403", (await hitJ("/api/report/job-1", { method: "DELETE", headers: AG })).status === 403);
  ok("画图服务把普通记录改成任务类型 → 403", (await putJ(AG, "plain-1", "structjob", job("running"))).status === 403);

  ok("任务被领走后 QC 改不了 → 403", (await putJ(QC, "job-1", "structjob", job("queued"))).status === 403);
  ok("任务被领走后 QC 传 src 也不行 → 403", (await photoJ(QC, "job-1", "src")).status === 403);
  ok("QC 写心跳 → 403", (await putJ(QC, "struct-agent", "structagent", { structagent: { at: 1 } })).status === 403);
  ok("QC 把任务改成别的类型 → 403", (await putJ(QC, "job-1", "ipqc", { fields: {} })).status === 403);
  ok("QC 写普通记录照旧 → 200", (await putJ(QC, "plain-2", "ipqc", { fields: {} })).status === 200);
  /* 文件类型白名单（2026-11-27 修存储型 XSS）：网页 / SVG 一律存成 octet-stream，下载带 nosniff + 沙箱 */
  {
    const up = (slot, ct) => hitJ("/api/photo/plain-2/" + slot, { method: "PUT", headers: { ...QC, "content-type": ct, "x-updated-at": String(Date.now()) },
                                                                 body: new TextEncoder().encode("<script>alert(1)</script>") });
    const ctOf = async (slot) => (await hitJ("/api/photo/plain-2/" + slot, { headers: AD })).headers;
    await up("x1", "text/html"); await up("x2", "image/svg+xml"); await up("x3", "image/jpeg"); await up("x4", "application/pdf");
    await up("x5", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); await up("x6", "TEXT/HTML; charset=utf-8");
    ok("传 text/html → 存成 octet-stream", (await ctOf("x1")).get("content-type") === "application/octet-stream");
    ok("传 SVG → 存成 octet-stream", (await ctOf("x2")).get("content-type") === "application/octet-stream");
    ok("大写 + 参数的 text/html 也挡", (await ctOf("x6")).get("content-type") === "application/octet-stream");
    ok("jpeg / pdf / xlsx 原样", (await ctOf("x3")).get("content-type") === "image/jpeg" && (await ctOf("x4")).get("content-type") === "application/pdf" &&
       /spreadsheetml/.test((await ctOf("x5")).get("content-type")));
    const h = await ctOf("x3");
    ok("下载带 nosniff 和沙箱 CSP", h.get("x-content-type-options") === "nosniff" && /sandbox/.test(h.get("content-security-policy") || ""));
    await envJ.PHOTOS.put("plain-2/old.jpg", new TextEncoder().encode("<b>x</b>"), { httpMetadata: { contentType: "text/html" } });
    ok("早先存进去的 text/html 下载时也改成 octet-stream", (await ctOf("old")).get("content-type") === "application/octet-stream");
  }
  /* 发布：服务端把任务上的出图复制到结构图记录（用户 2026-11-16：原来下载再上传，厂里网慢要几分钟） */
  {
    await photoJ(AG, "job-1", "st_zh_pdf");
    const cp = (h, to, slot, body, stamp = ++t) => hitJ("/api/photo/" + to + "/" + slot, {
      method: "POST", headers: { "content-type": "application/json", "x-updated-at": String(stamp), ...h },
      body: JSON.stringify(body) });
    const r1 = await cp(AD, "st-rec-1", "st_zh_pdf", { fromId: "job-1", fromSlot: "st_zh_pdf", type: "application/pdf" });
    const j1 = await r1.json();
    ok("管理员服务端复制 → copied", r1.status === 200 && j1.status === "copied" && j1.size === 2, JSON.stringify(j1));
    const g = await hitJ("/api/photo/st-rec-1/st_zh_pdf", { headers: AD });
    ok("复制出来的文件能读、类型按传的", g.status === 200 && g.headers.get("content-type") === "application/pdf");
    const row = db.prepare("SELECT updated_at,size,deleted FROM photos WHERE report_id='st-rec-1' AND slot='st_zh_pdf'").get();
    ok("photos 行用客户端时间戳", row && row.updated_at === j1.updatedAt && row.size === 2 && row.deleted === 0);
    ok("QC 复制 → 403", (await cp(QC, "st-rec-1", "st_zh_pdf", { fromId: "job-1", fromSlot: "st_zh_pdf" })).status === 403);
    ok("画图服务复制 → 403", (await cp(AG, "st-rec-1", "st_zh_pdf", { fromId: "job-1", fromSlot: "st_zh_pdf" })).status === 403);
    ok("观察者复制 → 403", (await cp(VW, "st-rec-1", "st_zh_pdf", { fromId: "job-1", fromSlot: "st_zh_pdf" })).status === 403);
    ok("源不存在 → 404", (await cp(AD, "st-rec-1", "st_id_pdf", { fromId: "job-1", fromSlot: "nope" })).status === 404);
    ok("源键不合法 → 400", (await cp(AD, "st-rec-1", "st_id_pdf", { fromId: "../x", fromSlot: "a" })).status === 400);
    const sk = await (await cp(AD, "st-rec-1", "st_zh_img", { fromId: "job-1", fromSlot: "st_zh_pdf" }, Date.now() + 3600e3)).json();
    ok("时间戳超前 → clock_skew，不写", sk.status === "clock_skew" &&
       !db.prepare("SELECT 1 FROM photos WHERE report_id='st-rec-1' AND slot='st_zh_img'").get());
  }
  /* 2026-11-27 检查发现：「只有管理员能写」只看请求里自报的类型，QC 把结构图报成 fqc 就能覆盖 */
  ok("管理员建结构图 → 200", (await putJ(AD, "st-x1", "struct", { fields: { itemNo: "M1" } })).status === 200);
  ok("QC 把结构图报成 fqc 覆盖 → 403", (await putJ(QC, "st-x1", "fqc", { fields: {} })).status === 403);
  ok("结构图没被改掉", db.prepare("SELECT type FROM reports WHERE id='st-x1'").get().type === "struct");
  ok("QC 把自己的记录改成别的类型 → 403", (await putJ(QC, "plain-2", "fqc", { fields: {} })).status === 403);
  ok("管理员改类型照旧可以", (await putJ(AD, "plain-1", "fqc", { fields: {} })).status === 200);
  ok("管理员发布（改任务）→ 200", (await putJ(AD, "job-1", "structjob", job("published"))).status === 200);
  ok("管理员删任务 → 200", (await hitJ("/api/report/job-1", { method: "DELETE", headers: AD })).status === 200);

  /* 数据问答（ask）：2026-11-26 只给管理员；2026-11-27 起所有角色可用，问答记录各看各的（管理员 / 问答服务看全部）。
     全量索引不含 ask —— 各设备的同步因此不碰问答记录，只有问答面板直接读写。 */
  {
    const ask = (st) => ({ fields: { itemNo: "问" }, ask: { turns: [{ q: "问", st }] } });
    const idsOf = async (path, h) => ((await (await hitJ(path, { headers: h })).json()).reports || []).map((r) => r.id);
    ok("管理员提问（新建 ask）→ 200", (await putJ(AD, "ask-1", "ask", ask("queued"))).status === 200);
    ok("QC 提问（新建自己的）→ 200", (await putJ(QC, "ask-q", "ask", ask("queued"))).status === 200);
    ok("QC 接着问自己的 → 200", (await putJ(QC, "ask-q", "ask", ask("queued"))).status === 200);
    ok("观察者提问（只读闸给问答开的口子）→ 200", (await putJ(VW, "ask-v", "ask", ask("queued"))).status === 200);
    ok("观察者别的写照旧 403", (await putJ(VW, "vw-x", "ipqc", { fields: {} })).status === 403);
    ok("观察者改别人的问答 → 403", (await putJ(VW, "ask-q", "ask", ask("done"))).status === 403);
    ok("QC 改管理员的问答 → 403", (await putJ(QC, "ask-1", "ask", ask("done"))).status === 403);
    ok("QC 改观察者的问答 → 403", (await putJ(QC, "ask-v", "ask", ask("done"))).status === 403);
    ok("QC 读自己的问答 → 200", (await hitJ("/api/report/ask-q", { headers: QC })).status === 200);
    ok("观察者读自己的问答 → 200", (await hitJ("/api/report/ask-v", { headers: VW })).status === 200);
    ok("QC 读观察者的问答 → 404", (await hitJ("/api/report/ask-v", { headers: QC })).status === 404);
    ok("QC 的问答历史只有自己的", JSON.stringify(await idsOf("/api/index?types=ask&v=2", QC)) === '["ask-q"]');
    ok("观察者的问答历史只有自己的", JSON.stringify(await idsOf("/api/index?types=ask&v=2", VW)) === '["ask-v"]');
    ok("管理员问答历史有所有人的、带谁问的", await (async () => {
      const rs = (await (await hitJ("/api/index?types=ask&v=2", { headers: AD })).json()).reports || [];
      return ["ask-1", "ask-q", "ask-v"].every((id) => rs.some((r) => r.id === id)) && rs.every((r) => r.created_by); })());
    ok("管理员混着要别的类型时不带谁问的", ((await (await hitJ("/api/index?types=ask,ipqc&v=2", { headers: AD })).json()).reports || []).every((r) => !("created_by" in r)));
    ok("问答服务写 QC 那条的回答 → 200", (await putJ(AG, "ask-q", "ask", ask("done"))).status === 200);
    ok("问答服务写回答后 QC 还能接着问", (await putJ(QC, "ask-q", "ask", ask("queued"))).status === 200);
    /* 问答附图（2026-12-03）：提问人往自己的问答记录传 / 删图片，图片也各看各的 */
    ok("QC 往自己的问答传图片 → 200", (await photoJ(QC, "ask-q", "q1-0")).status === 200);
    ok("观察者往自己的问答传图片 → 200", (await photoJ(VW, "ask-v", "q1-0")).status === 200);
    ok("观察者往 QC 的问答传图片 → 403", (await photoJ(VW, "ask-q", "q1-1")).status === 403);
    ok("QC 往观察者的问答传图片 → 403", (await photoJ(QC, "ask-v", "q1-1")).status === 403);
    ok("观察者往普通记录传照片照旧 → 403", (await photoJ(VW, "plain-2", "zz")).status === 403);
    ok("QC 看自己问答的图片 → 200", (await hitJ("/api/photo/ask-q/q1-0", { headers: QC })).status === 200);
    ok("观察者看 QC 问答的图片 → 404", (await hitJ("/api/photo/ask-q/q1-0", { headers: VW })).status === 404);
    ok("管理员看 QC 问答的图片 → 200", (await hitJ("/api/photo/ask-q/q1-0", { headers: AD })).status === 200);
    ok("问答服务看 QC 问答的图片 → 200", (await hitJ("/api/photo/ask-q/q1-0", { headers: AG })).status === 200);
    ok("观察者删 QC 问答的图片 → 403", (await photoJ(VW, "ask-q", "q1-0", "DELETE")).status === 403);
    ok("观察者删自己问答的图片 → 200", (await photoJ(VW, "ask-v", "q1-0", "DELETE")).status === 200);
    ok("QC 删观察者的问答 → 403", (await hitJ("/api/report/ask-v", { method: "DELETE", headers: QC })).status === 403);
    ok("观察者删自己的问答 → 200", (await hitJ("/api/report/ask-v", { method: "DELETE", headers: VW })).status === 200);
    ok("QC 删自己的问答 → 200", (await hitJ("/api/report/ask-q", { method: "DELETE", headers: QC })).status === 200);
    ok("QC 删普通记录照旧 403", (await hitJ("/api/report/plain-2", { method: "DELETE", headers: QC })).status === 403);
    ok("QC 把问答改成普通记录 → 403", (await putJ(QC, "ask-1", "ipqc", { fields: {} })).status === 403);
    ok("QC 往问答传照片 → 403", (await photoJ(QC, "ask-1", "p1")).status === 403);
    ok("问答服务写回答 → 200", (await putJ(AG, "ask-1", "ask", ask("done"))).status === 200);
    ok("问答服务新建问答 → 403", (await putJ(AG, "ask-3", "ask", ask("done"))).status === 403);
    ok("问答服务往问答传照片 → 403", (await photoJ(AG, "ask-1", "p1")).status === 403);
    ok("管理员读得到问答", (await hitJ("/api/report/ask-1", { headers: AD })).status === 200);
    ok("问答服务读得到问答", (await hitJ("/api/report/ask-1", { headers: AG })).status === 200);
    ok("QC 读问答 → 404", (await hitJ("/api/report/ask-1", { headers: QC })).status === 404);
    ok("观察者读问答 → 404", (await hitJ("/api/report/ask-1", { headers: VW })).status === 404);
    ok("QC 批量读拿不到问答", !(await idsOf("/api/reports?ids=ask-1,plain-2", QC)).includes("ask-1"));
    ok("管理员批量读拿得到问答", (await idsOf("/api/reports?ids=ask-1,plain-2", AD)).includes("ask-1"));
    ok("QC 只要 ask 的索引 → 只有自己删掉的那条墓碑（不回退成全量）", await (async () => {
      const rs = (await (await hitJ("/api/index?types=ask&v=2", { headers: QC })).json()).reports || [];
      return rs.length === 1 && rs[0].id === "ask-q" && rs[0].deleted === 1; })());
    ok("QC 混着要 ask 的索引 → 只有别的", !(await idsOf("/api/index?types=ask,ipqc&v=2", QC)).includes("ask-1"));
    ok("管理员 types=ask 拿得到", (await idsOf("/api/index?types=ask&v=2", AD)).includes("ask-1"));
    ok("问答服务 types=ask 拿得到", (await idsOf("/api/index?types=ask&v=2", AG)).includes("ask-1"));
    const full = await idsOf("/api/index?v=2", AD);
    ok("管理员全量索引不含问答（同步不碰它）", !full.includes("ask-1") && full.includes("plain-2"));
    ok("管理员删问答 → 200", (await hitJ("/api/report/ask-1", { method: "DELETE", headers: AD })).status === 200);

    /* 知识库（kdoc）：同一套规矩；文件在 src 槽位，放宽到 30MB */
    const kd = (st) => ({ fields: { itemNo: "标准.pdf" }, kdoc: { name: "标准.pdf", st } });
    ok("管理员建资料 → 200", (await putJ(AD, "kd-1", "kdoc", kd("pending"))).status === 200);
    ok("管理员传资料文件（src）→ 200", (await photoJ(AD, "kd-1", "src")).status === 200);
    const big = await hitJ("/api/photo/kd-1/src", { method: "PUT", headers: { ...AD, "content-type": "application/pdf", "x-updated-at": String(++t) },
                                                    body: new Uint8Array(12 * 1024 * 1024) });
    ok("资料文件 12MB 也收（src 槽位 30MB 上限）", big.status === 200);
    ok("QC 建资料 → 403", (await putJ(QC, "kd-2", "kdoc", kd("pending"))).status === 403);
    ok("QC 改资料 → 403", (await putJ(QC, "kd-1", "kdoc", kd("ok"))).status === 403);
    ok("QC 往资料传文件 → 403", (await photoJ(QC, "kd-1", "src")).status === 403);
    ok("QC 读资料记录 → 200（2026-11-27 起所有人能看原文）", (await hitJ("/api/report/kd-1", { headers: QC })).status === 200);
    ok("QC types=kdoc 的索引有资料", (await idsOf("/api/index?types=kdoc&v=2", QC)).includes("kd-1"));
    ok("观察者能下载资料原文件", (await hitJ("/api/photo/kd-1/src", { headers: VW })).status === 200);
    ok("观察者删资料 → 403", (await hitJ("/api/report/kd-1", { method: "DELETE", headers: VW })).status === 403);
    ok("QC 删资料 → 403", (await hitJ("/api/report/kd-1", { method: "DELETE", headers: QC })).status === 403);
    ok("问答服务写抽字结果 → 200", (await putJ(AG, "kd-1", "kdoc", kd("ok"))).status === 200);
    ok("问答服务新建资料 → 403", (await putJ(AG, "kd-3", "kdoc", kd("ok"))).status === 403);
    ok("问答服务往资料传文件 → 403", (await photoJ(AG, "kd-1", "src")).status === 403);
    ok("问答服务能下载资料文件", (await hitJ("/api/photo/kd-1/src", { headers: AG })).status === 200);
    ok("管理员 types=ask,kdoc 两种都拿得到", (await idsOf("/api/index?types=ask,kdoc&v=2", AD)).includes("kd-1"));
    ok("全量索引不含资料", !(await idsOf("/api/index?v=2", AD)).includes("kd-1"));
    ok("管理员删资料 → 200", (await hitJ("/api/report/kd-1", { method: "DELETE", headers: AD })).status === 200);

    /* 谁建的 / 谁改的 / 谁删的：只给问答服务（用户 2026-11-26），别的设备照旧拿不到 */
    await putJ(QC, "who-1", "ipqc", { fields: { itemNo: "车间A" } });
    await hitJ("/api/report/who-1", { method: "DELETE", headers: AD });
    const agIdx = await (await hitJ("/api/index?v=2", { headers: AG })).json();
    const w = (agIdx.reports || []).find((r) => r.id === "who-1") || {};
    ok("问答服务的全量索引带谁建 / 谁删（删除的仍在索引里）", w.deleted === 1 && !!w.created_by && !!w.updated_by && w.created_by !== w.updated_by && w.created_at > 0,
       JSON.stringify(w));
    ok("问答服务的全量索引带账号名单", Array.isArray(agIdx.users) && agIdx.users.length > 0 && agIdx.users.every((u) => u.username && !("pw" in u)));
    const adIdx = await (await hitJ("/api/index?v=2", { headers: AD })).json();
    const a2 = (adIdx.reports || []).find((r) => r.id === "who-1") || {};
    ok("管理员设备的索引不带这几列、不带名单", !("created_by" in a2) && !("updated_by" in a2) && !adIdx.users);
    const qcIdx = await (await hitJ("/api/index?types=ipqc&v=2", { headers: QC })).json();
    ok("QC 设备的索引不带这几列", (qcIdx.reports || []).every((r) => !("created_by" in r)) && !qcIdx.users);
    ok("问答服务按类型取索引时不带名单", !(await (await hitJ("/api/index?types=ask&v=2", { headers: AG })).json()).users);
  }
  /* 没配密钥时根本没有 agent 这个角色 */
  const r0 = await worker.fetch(new Request("https://qc.example.com/api/index", { headers: AG }), env);
  ok("没配 QC_AGENT_TOKEN 时带什么都 401", r0.status === 401);
}

console.log("\n— 不合格处理单（ncr / ncrcfg，2026-12-21）—");
{
  /* 来料的 8D、退货扣款归采购 / 仓库 / 财务，这几个人是观察者账号。口子只开给**个人账号**改**已有、没锁**的
     处理单（和它的照片 / 附件）；共用观察者口令、新建、改别的类型、锁了的，全挡。流程设置只有管理员能写。 */
  const envN = { ...env, QC_VIEWER_PASSCODE: "look5555" };
  const hitN = (path, opts = {}) => worker.fetch(new Request("https://qc.example.com" + path, opts), envN);
  const lastU = () => db.prepare("SELECT username FROM users ORDER BY rowid DESC LIMIT 1").get().username;
  const QC = { cookie: await acctCookie(envN, "qc") }, uQC = lastU();
  const QC2 = { cookie: await acctCookie(envN, "qc") }, uQC2 = lastU();     /* 另一个 QC */
  const AD = { cookie: await acctCookie(envN, "admin") }, uAD = lastU();
  const VP = { cookie: await acctCookie(envN, "viewer") }, uVP = lastU();     /* 个人观察者账号（采购） */
  const VF = { cookie: await acctCookie(envN, "viewer") }, uVF = lastU();     /* 另一个个人观察者账号（财务） */
  const VM = { cookie: await acctCookie(envN, "viewer") }, uVM = lastU();     /* 品质负责人（流程设置里的 mgr） */
  const lr = await hitN("/api/login", { method: "POST", headers: { "content-type": "application/json" },
                                        body: JSON.stringify({ passcode: "look5555", role: "viewer" }) });
  const VS = { cookie: "qc_session=" + (lr.headers.getSetCookie ? lr.headers.getSetCookie() : []).map(c => /qc_session=([^;]+)/.exec(c)).find(Boolean)[1] };
  let t = Date.now();
  const put = (h, id, type, payload) => hitN("/api/report/" + id, { method: "PUT",
    headers: { "content-type": "application/json", ...h }, body: JSON.stringify({ type, updatedAt: ++t, payload }) });
  const ph = (h, id, slot, method = "PUT", bytes = 2) => hitN("/api/photo/" + id + "/" + slot, {
    method, headers: { "content-type": "application/pdf", "x-updated-at": String(++t), ...h },
    body: method === "PUT" ? new Uint8Array(bytes) : undefined });
  /* ── 处理单按操作执行（2026-12-22）── 页面发 ops，服务端在最新的单上执行、核权限 */
  let oi = 0;
  const birth = (o = {}) => ({ fields: {}, ncr: { src: "iqc", srcId: "", where: "供应商甲", def: "幅宽不足", qty: 100, sev: "minor", by: { u: uQC, n: "QC" }, at: t, auto: 0, ...o } });
  const send = async (h, id, ops, payload = {}) => {
    const r = await hitN("/api/report/" + id, { method: "PUT", headers: { "content-type": "application/json", ...h },
      body: JSON.stringify({ type: "ncr", updatedAt: ++t, payload, ops: ops.map((o) => ({ id: "op" + (++oi), at: t, r: 1, ...o })) }) });
    const j = await r.json().catch(() => ({}));
    return { st: r.status, why: (j.rejected || []).map((x) => x.why).join(), ...j };
  };
  const S = (step, d, x = {}) => ({ k: "step", step, d: step === 3 ? { sev: "minor", ...d } : d, ...x });      /* 评审必须定严重程度 */
  const L = (key, d, act = "ok", x = {}) => ({ k: "lane", key, act, d: d || {}, ...x });
  const Fi = (slot) => ({ k: "file", slot, f: { n: slot + ".pdf", sz: 3 } });
  const saved = (id) => JSON.parse(db.prepare("SELECT payload FROM reports WHERE id=?").get(id).payload);
  /* 负责人：评审 = uQC，8D / 确认金额 = uVP（采购），开扣款单 = uVF（财务），退货出库 = uVW（仓库），品质负责人 = uVM */
  const VW = { cookie: await acctCookie(envN, "viewer") }, uVW = lastU();
  const VX = { cookie: await acctCookie(envN, "viewer") };          /* 跟这些单无关的观察者 */
  await put(AD, "__ncrcfg", "ncrcfg", { ncrcfg: { mgr: uVM, rules: [{ src: "*", where: "*", s3: [uQC, ""], s4: [uVP, ""] }],
    sup: { a1: [uVP, ""], a2: [uVP, ""], a3: [uQC, ""], b1: [uVW, ""], b2: [uVP, ""], b3: [uVF, ""], b4: [uVF, ""] } } });

  ok("观察者新建处理单 → 403", (await send(VP, "nc_t1", [], birth())).st === 403);
  let r = await send(QC, "nc_t1", [], { ...birth(), locked: 5, ncr: { ...birth().ncr, status: "closed", cur: 5, claim: 9 } });
  ok("QC 开单 → 200", r.st === 200 && r.status === "saved");
  ok("  开单时自报的状态 / 步骤 / 锁定不算数", r.ncr.status === "open" && r.ncr.cur === 2 && !r.locked && !r.ncr.claim && !db.prepare("SELECT locked FROM reports WHERE id='nc_t1'").get().locked);
  ok("第二台设备开同一张单 → 200，不覆盖", (await send(QC2, "nc_t1", [], birth({ def: "别的" }))).ncr.def === "幅宽不足");
  ok("不带操作、整张覆盖（QC / 观察者）→ 403", (await put(QC, "nc_t1", "ncr", { ncr: { status: "closed" } })).status === 403 && (await put(VP, "nc_t1", "ncr", { ncr: { status: "closed" } })).status === 403);
  ok("观察者做 QC 的步骤（隔离）→ 没执行（no）", (await send(VP, "nc_t1", [S(2, { tag: true, qty: 100 })])).why === "no");
  ok("另一个 QC 做隔离 → 执行", (await send(QC2, "nc_t1", [S(2, { tag: true, qty: 100, loc: "loc1" })])).ncr.cur === 3);
  ok("不是评审负责人的 QC 做评审 → no", (await send(QC2, "nc_t1", [S(3, { ret: 100 })])).why === "no");
  ok("处置数量合计不对 → bad", (await send(QC, "nc_t1", [S(3, { ret: 90 })])).why === "bad");
  ok("评审没定严重程度 / 乱填 → bad", (await send(QC, "nc_t1", [S(3, { ret: 100, sev: "" })])).why === "bad" && (await send(QC, "nc_t1", [S(3, { ret: 100, sev: "x" })])).why === "bad" && saved("nc_t1").ncr.cur === 3);
  r = await send(QC, "nc_t1", [S(3, { ret: 100, claimOn: true, claim: 5000, sev: "major" })]);
  ok("评审负责人把初判「一般」定为「严重」→ 单上改掉，操作记录留下改动", r.ncr.sev === "major" && r.ncr.log.find((l) => l.k === "rev").x.sev === "major" && r.ncr.log.find((l) => l.k === "rev").x.sev0 === "minor");
  ok("评审负责人判退货 + 扣款 → 两条线都开", r.ncr.cur === 4 && r.ncr.lanes.a1.who === uVP && r.ncr.lanes.b1.who === uVW && r.ncr.claim === 5000);

  /* 并行：采购和仓库都拿着评审刚完那一版，前后脚推上来 */
  r = await send(VP, "nc_t1", [L("a1")]);
  ok("采购完成「发通知」", r.st === 200 && !r.why && !!r.ncr.lanes.a2);
  r = await send(VW, "nc_t1", [L("b1", { q: 100 })]);
  ok("仓库拿着旧单完成「退货出库」→ 采购那一步还在", !r.why && !!r.ncr.lanes.a1.e && !!r.ncr.lanes.a2.s && !!r.ncr.lanes.b1.e && !!r.ncr.lanes.b2.s);
  ok("  记下是谁做的", r.ncr.lanes.a1.by === uVP && r.ncr.lanes.b1.by === uVW && db.prepare("SELECT updated_by FROM reports WHERE id='nc_t1'").get().updated_by === uVW);

  /* 越权：操作里夹带别的内容、直接发别人的格子 */
  r = await send(VP, "nc_t1", [L("b2", { q: 100, a: 4000 }, "ok", { status: "closed", ncr: { status: "closed" }, claim: 0 })],
                 { locked: 9, ncr: { ...saved("nc_t1").ncr, status: "closed", claim: 0, disp: { conc: 100 } } });
  ok("采购做自己那一步时夹带「结案、扣款清零、改让步」→ 只有那一步生效", !r.why && r.ncr.status === "open" && !r.locked && r.ncr.claim === 5000 && r.ncr.disp.ret === 100 && r.ncr.lanes.b2.d.a === 4000);
  ok("采购重做评审 → 没执行", (await send(VP, "nc_t1", [S(3, { conc: 100 })])).why === "taken");
  ok("采购做财务那一步 → no", (await send(VP, "nc_t1", [L("b3", { n: "x", a: 1 })])).why === "no");
  ok("采购自己审 8D（还没开始）→ 没执行", (await send(VP, "nc_t1", [L("a3")])).why === "taken");
  ok("采购作废 → no（作废只有管理员）", (await send(VP, "nc_t1", [{ k: "void", w: "x" }])).why === "no");
  ok("QC 作废 → no", (await send(QC, "nc_t1", [{ k: "void", w: "x" }])).why === "no");
  ok("无关的观察者改派给自己 → no", (await send(VX, "nc_t1", [{ k: "re", key: "a2", to: "x", w: "y" }])).why === "no");
  ok("共用观察者口令 → 403（不记名）", (await send(VS, "nc_t1", [L("a2")])).st === 403);
  ok("个人观察者账号把处理单改成别的类型 → 403", (await put(VP, "nc_t1", "ipqc", { fields: {} })).status === 403);
  ok("QC 把处理单改成别的类型 → 403", (await put(QC, "nc_t1", "ipqc", { fields: {} })).status === 403);
  await put(QC, "nc_p1", "ipqc", { fields: {} });
  ok("把检验记录报成处理单 → 403", (await send(QC, "nc_p1", [])).st === 403 && db.prepare("SELECT type FROM reports WHERE id='nc_p1'").get().type === "ipqc");
  ok("个人观察者账号改检验记录 → 403（口子只开给处理单）", (await put(VP, "nc_p1", "ipqc", { fields: {} })).status === 403);
  ok("个人观察者账号删处理单 → 403", (await hitN("/api/report/nc_t1", { method: "DELETE", headers: VP })).status === 403);

  /* 评论：处理人员都能写，不用等轮到自己 */
  r = await send(VF, "nc_t1", [{ k: "cmt", w: " 发票已收到 " }]);
  ok("财务还没轮到，也能评论 → 进操作记录，记名", !r.why && r.ncr.log.at(-1).k === "cmt" && r.ncr.log.at(-1).x.t === "发票已收到" && !!r.ncr.log.at(-1).by);
  ok("无关的观察者评论 → no", (await send(VX, "nc_t1", [{ k: "cmt", w: "x" }])).why === "no");
  ok("共用观察者口令评论 → 403", (await send(VS, "nc_t1", [{ k: "cmt", w: "x" }])).st === 403);
  ok("空评论 → bad", (await send(QC2, "nc_t1", [{ k: "cmt", w: "  " }])).why === "bad");
  const cm = await Promise.all([send(VP, "nc_t1", [{ k: "cmt", w: "甲" }]), send(VW, "nc_t1", [{ k: "cmt", w: "乙" }])]);
  ok("两个人同时评论 → 都在", cm.every((x) => !x.why) && saved("nc_t1").ncr.log.filter((l) => l.k === "cmt").length === 3);

  /* 改派 */
  r = await send(VM, "nc_t1", [{ k: "re", key: "a2", to: uVF, w: "休假" }]);
  ok("品质负责人改派 8D → 执行，原负责人变代理人", !r.why && r.ncr.lanes.a2.who === uVF && r.ncr.lanes.a2.dep === uVP);

  /* 附件：照片通道和处理单里的清单都按格子核 */
  ok("无关的观察者传附件（a2）→ 403", (await ph(VX, "nc_t1", "nfa2_9")).status === 403);
  ok("QC 往采购那一步（a2）传附件 → 403", (await ph(QC2, "nc_t1", "nfa2_5")).status === 403);
  ok("QC 往 QC 的步骤（s2 隔离）传照片 → 200（任何 QC 都行）", (await ph(QC2, "nc_t1", "ps2_5")).status === 200);
  ok("采购往 QC 的步骤（s2）传附件 → 403", (await ph(VP, "nc_t1", "nfs2_6")).status === 403);
  ok("采购给已完成的自己那一步（a1）补附件 → 200", (await ph(VP, "nc_t1", "nfa1_7")).status === 200);
  ok("  清单里也加上 → 执行", !(await send(VP, "nc_t1", [Fi("nfa1_7")])).why);
  ok("  QC 往清单里加 a2 的 → no", (await send(QC2, "nc_t1", [Fi("nfa2_8")])).why === "no");
  ok("  删别人那一步的附件 → no", (await send(VW, "nc_t1", [{ k: "delf", slot: "nfa1_7" }])).why === "no");
  ok("共用观察者口令往处理单传附件 → 403", (await ph(VS, "nc_t1", "nfa2_2")).status === 403);
  ok("个人观察者账号往检验记录传照片 → 403", (await ph(VP, "nc_p1", "p1")).status === 403);
  ok("没传 8D 报告就说收到了 → bad", (await send(VP, "nc_t1", [L("a2")])).why === "bad");
  ok("个人观察者账号往自己那一步传附件 → 200", (await ph(VP, "nc_t1", "nfa2_1")).status === 200);
  ok("  删自己那一步的附件 → 200", (await ph(VP, "nc_t1", "nfa2_1", "DELETE")).status === 200);

  /* 重发、两个人做同一步、退回重做 */
  const one = { id: "same-op", ...Fi("nfa2_3") };
  await send(VP, "nc_t1", [one]); const v1 = db.prepare("SELECT updated_at u FROM reports WHERE id='nc_t1'").get().u;
  r = await send(VP, "nc_t1", [one]);
  ok("同一个操作重发 → 不再执行，版本号不变", !r.why && r.updatedAt === v1 && r.ncr.log.filter((l) => l.o === "same-op").length === 1);
  ok("8D 收到 → 进入品质审核", !!(await send(VP, "nc_t1", [L("a2")])).ncr.lanes.a3.s);
  ok("代理人晚一步也点「8D 已收到」→ taken", (await send(VF, "nc_t1", [L("a2")])).why === "taken");
  r = await send(QC, "nc_t1", [L("a3", {}, "no")]);
  ok("品质退回 8D → a2 重开（第 2 轮）", !!r.ncr.lanes.a2.s && !r.ncr.lanes.a2.e && r.ncr.lanes.a2.r === 2 && !r.ncr.lanes.a3.s);
  ok("上一轮的「8D 已收到」晚到 → 不算到这一轮（taken）", (await send(VP, "nc_t1", [L("a2", {}, "ok", { r: 1 })])).why === "taken");
  ok("退回重写后没传新报告就说收到了 → bad（上一轮的不算）", (await send(VP, "nc_t1", [L("a2", {}, "ok", { r: 2 })])).why === "bad");
  ok("  上一轮的报告不能再删（no），管理员可以", (await send(VP, "nc_t1", [{ k: "delf", slot: "nfa2_3" }])).why === "no");
  ok("  上一轮传的附件晚到 → 记成上一轮的，不顶这一轮", (await send(VP, "nc_t1", [Fi("nfa2_31")])).ncr.files.nfa2_31.r === 1 && (await send(VP, "nc_t1", [L("a2", {}, "ok", { r: 2 })])).why === "bad");
  r = await send(VP, "nc_t1", [{ ...Fi("nfa2_4"), r: 2 }, L("a2", {}, "ok", { r: 2 })]);
  ok("  传了新报告 → 收下", !r.why && r.ncr.files.nfa2_4.r === 2 && !!r.ncr.lanes.a2.e, r.why);
  r = await send(QC, "nc_t1", [L("a3", {}, "ok", { r: 2 })]);
  ok("8D 审核通过 → 效果验证", r.ncr.cur === 5 && !!r.ncr.lanes.a4.s);
  ok("观察者自报数批 → no", (await send(VP, "nc_t1", [{ k: "lots", lots: ["a", "b", "c"], l: [] }])).why === "no");

  /* 真的同时到：财务开扣款单和系统数满 3 批一起跑，都得留下 */
  const [r1, r2] = await Promise.all([send(VF, "nc_t1", [L("b3", { n: "K-1", a: 4000 })]), send(QC, "nc_t1", [{ k: "lots", lots: ["a", "b", "c"], l: ["1", "2", "3"] }])]);
  const now = saved("nc_t1").ncr;
  ok("两个请求同时到 → 都执行了", r1.st === 200 && r2.st === 200 && !!now.lanes.b3.e && now.lanes.a4.d.lots.length === 3 && now.lanes.b3.d.n === "K-1", JSON.stringify([r1.st, r2.st, r1.why, r2.why]));
  /* 满 3 批不自动关（用户 2026-12-22）：待确认，检验员点「验证通过」才关，记下是谁、什么时候 */
  ok("  满 3 批 → 待确认，不自动关单", now.status === "open" && now.cur === 5 && !now.lanes.a4.e && !now.steps[4].e && now.log.some((l) => l.k === "a4w" && !l.by));
  ok("  观察者（SQE）确认 → no", (await send(VP, "nc_t1", [L("a4", {}, "man")])).why === "no");
  r = await send(QC2, "nc_t1", [L("a4", { note: "包装完好" }, "man")]);
  { const lg = r.ncr.log.filter((l) => l.k === "a4").pop() || {};
    ok("  检验员点「验证通过」→ 品质已关单、没锁，记下确认人和时间", !r.why && r.ncr.status === "qclosed" && !r.locked && !!lg.by && lg.t > 0 && r.ncr.lanes.a4.e > 0 && !!r.ncr.lanes.a4.by && r.ncr.log.some((l) => l.k === "note" && l.step === "a4" && l.x.t === "包装完好"), JSON.stringify(lg)); }
  r = await send(VF, "nc_t1", [L("b4", { p: "12 月" })]);
  ok("财务完成最后一步 → 全部结案并锁定", r.ncr.status === "closed" && r.locked > 0 && db.prepare("SELECT locked FROM reports WHERE id='nc_t1'").get().locked === 1);
  ok("锁定后个人观察者账号改 → 403", (await send(VP, "nc_t1", [Fi("nfa1_9")])).st === 403);
  ok("锁定后个人观察者账号传附件 → 403", (await ph(VP, "nc_t1", "nfa2_3")).status === 403);
  ok("锁定后 QC 改 → 没执行（locked）", (await send(QC, "nc_t1", [Fi("nfs2_9")])).why === "locked");
  ok("锁定后评论 → 没执行（locked）", (await send(QC, "nc_t1", [{ k: "cmt", w: "x" }])).why === "locked");
  ok("QC 解除锁定 → no", (await send(QC, "nc_t1", [{ k: "unlock" }])).why === "no");
  ok("管理员解除锁定 → 执行", !(await send(AD, "nc_t1", [{ k: "unlock" }])).locked);
  r = await send(AD, "nc_t1", [{ k: "void", w: "测试" }]);
  ok("管理员作废 → 执行并锁定", r.ncr.status === "void" && r.locked > 0 && r.ncr.voidWhy === "测试");
  /* 作废后重新开单：新单从第 2 步开始、记着原单；原单不动 */
  { const b = birth(), r2 = await send(AD, "nc_t1_re2", [], { ...b, ncr: { ...b.ncr, srcId: "t1", prev: "nc_t1", prevNo: r.ncr.no, prevBy: "重开的人" } });
    ok("作废后重新开单 → 新单号、从第 2 步开始、记着原单和检验记录", r2.ncr.no !== r.ncr.no && r2.ncr.cur === 2 && r2.ncr.status === "open" && !r2.locked && r2.ncr.prev === "nc_t1" && r2.ncr.prevNo === r.ncr.no && r2.ncr.srcId === "t1" && !r2.ncr.disp, JSON.stringify(r2).slice(0, 300));
    ok("  发现人照旧，操作记录写重开的人", r2.ncr.by.n === r.ncr.by.n && r2.ncr.by.u === uQC && r2.ncr.log[0].by === db.prepare("SELECT name FROM users WHERE username=?").get(uAD).name && r2.ncr.log[0].x.p === r.ncr.no, JSON.stringify([r2.ncr.by, r2.ncr.log[0]]));
    ok("  原单还是已作废；没重开过的单不带原单字段", saved("nc_t1").ncr.status === "void" && !("prev" in saved("nc_t1").ncr)); }

  /* 来料效果验证：没满 3 批不能判无效；待确认时来了一批不合格从头数；验证无效退回供应商重做 8D */
  {
    const lots = (a) => ({ k: "lots", lots: a, l: a });
    await send(QC, "nc_v1", [], birth({ qty: 10 }));
    await send(AD, "nc_v1", [S(2, { tag: true, qty: 10 }), S(3, { conc: 10 }), L("a1"), Fi("nfa2_1"), L("a2"), L("a3")]);
    r = await send(QC, "nc_v1", [lots(["a", "b"])]);
    ok("才 2 批 → 不能判验证无效（bad）", !r.why && (await send(QC, "nc_v1", [L("a4", {}, "no")])).why === "bad");
    r = await send(QC, "nc_v1", [lots(["a", "b", "c"])]);
    ok("  满 3 批、待确认，单还开着", r.ncr.status === "open" && !r.ncr.lanes.a4.e);
    r = await send(QC, "nc_v1", [lots([])]);
    ok("  已计数的批次后来有变动 → 从头数，不写成「来了不合格批」，不能再点验证无效", r.ncr.lanes.a4.d.lots.length === 0 && r.ncr.log.some((l) => l.k === "lotre") && !r.ncr.log.some((l) => l.k === "lotng") && (await send(QC, "nc_v1", [L("a4", {}, "no")])).why === "bad");
    await send(QC, "nc_v1", [lots(["d", "e", "f"])]);
    /* 几台设备进度不一样：拿旧的数提交的不收，不然 2/3、3/3 来回改、记录刷屏 */
    { const n0 = saved("nc_v1").ncr.log.length;
      r = await send(QC2, "nc_v1", [{ ...lots(["d", "e"]), from: JSON.stringify([["d"], ""]) }]);
      ok("  别的设备拿旧的数提交 → 不收，记录不增加", r.st === 200 && r.ncr.lanes.a4.d.lots.length === 3 && r.ncr.log.length === n0, JSON.stringify([r.st, r.why, r.ncr.lanes.a4.d]));
      r = await send(QC, "nc_v1", [{ ...lots(["h", "i", "j"]), ng: "g", nl: "20/12/2026", from: JSON.stringify([["d", "e", "f"], ""]) }]);
      ok("  中间夹一批不合格、又满 3 批 → 先记不合格再重新数", !r.why && r.ncr.lanes.a4.d.ng === "g" && r.ncr.log.slice(n0).map((l) => l.k).join() === "lotng,lot,lot,lot,a4w" && r.ncr.log[n0].x.l === "20/12/2026", JSON.stringify(r.ncr.log.slice(n0))); }
    ok("  观察者判无效 → no", (await send(VP, "nc_v1", [L("a4", {}, "no")])).why === "no");
    r = await send(QC, "nc_v1", [L("a4", { note: "包装仍破损" }, "no")]);
    const n1 = r.ncr;
    ok("验证无效 → 退回第 4 步、供应商重新回复 8D", !r.why && n1.cur === 4 && n1.status === "open" && !n1.steps[3].e && n1.steps[3].r === 2 && !n1.steps[4].s && n1.lanes.a2.s > 0 && !n1.lanes.a2.e && n1.lanes.a2.r === 2 && !n1.lanes.a3.s && !n1.lanes.a4.s && n1.log.some((l) => l.k === "a4n" && l.by), JSON.stringify([r.why, n1.cur, n1.lanes]));
    ok("  上一轮的「验证通过」晚到 → taken", (await send(QC2, "nc_v1", [L("a4", {}, "man", { r: 1 })])).why === "taken");
    r = await send(AD, "nc_v1", [{ ...Fi("nfa2_2"), r: 2 }, L("a2", {}, "ok", { r: 2 }), L("a3", {}, "ok", { r: 2 })]);
    ok("  重新审核通过 → 第 2 轮从 0 批数起", r.ncr.cur === 5 && r.ncr.lanes.a4.r === 2 && r.ncr.lanes.a4.d.lots.length === 0, r.why);
    await send(QC, "nc_v1", [{ ...lots(["g", "h", "i"]), r: 2 }]);
    r = await send(QC, "nc_v1", [L("a4", {}, "man", { r: 2 })]);
    ok("  第 2 轮验证通过（没有扣款）→ 全部结案并锁定", !r.why && r.ncr.status === "closed" && r.locked > 0, r.why);
  }

  /* 制程单：离线连做几步一次推上来；验证无效退回第 4 步 */
  r = await send(QC, "nc_ip1", [S(2, { tag: true, qty: 5 }), S(3, { rework: 5, ret: 5 })], birth({ src: "ipqc", where: "车间", qty: 5 }));
  ok("离线开单 + 连做两步，一次推上来 → 到第 4 步，制程单不能退货", r.ncr.cur === 4 && r.ncr.disp.ret === 0 && !r.ncr.lanes);
  await send(VP, "nc_ip1", [S(4, { cat: "man", cause: "a", fix: "b" })]);
  ok("原因分类只填一个（旧格式）→ 存成数组", JSON.stringify(saved("nc_ip1").ncr.steps[3].d.cat) === '["man"]');
  r = await send(QC2, "nc_ip1", [S(5, { ver: "no" })]);
  ok("验证无效 → 退回第 4 步", r.ncr.cur === 4 && r.ncr.steps[3].r === 2 && !r.ncr.steps[4].s);
  ok("原因分类一个都没选 / 乱填 → bad", (await send(VP, "nc_ip1", [S(4, { cat: ["x"], cause: "a2", fix: "b2" }, { r: 2 })])).why === "bad");
  r = await send(VP, "nc_ip1", [S(4, { cat: ["met", "mac", "x", "mac"], cause: "a2", fix: "b2", due: "2026-12-30" }, { r: 2 })]);
  ok("完成期限跟纠正措施一起记进操作记录", r.ncr.log.filter((l) => l.k === "fix").pop().x.due === "2026-12-30" && r.ncr.steps[3].d.due === "2026-12-30");
  ok("原因分类多选 → 都存下，去掉重复和不认识的", JSON.stringify(r.ncr.steps[3].d.cat) === '["mac","met"]' && r.ncr.cur === 5);
  ok("再验证有效 → 结案", (await send(QC2, "nc_ip1", [S(5, { ver: "ok" }, { r: 2 })])).ncr.status === "closed");
  ok("时钟快一小时的设备 → 拒收", (await send(QC, "nc_t4", [], birth({ at: Date.now() + 3600e3 }))).status === "clock_skew");
  ok("操作不是数组元素该有的样子 → 不崩", (await send(QC, "nc_ip1", [{ id: 5 }, { k: "step" }, { k: "lane", key: "__proto__" }])).st === 200);

  /* 添加工艺处理（e1）：跟主流程并行，没处理完不能关单 */
  {
    const VE = { cookie: await acctCookie(envN, "viewer") }, uVE = lastU();
    const sup = { a1: [uVP, ""], a2: [uVP, ""], a3: [uQC, ""], b1: [uVW, ""], b2: [uVP, ""], b3: [uVF, ""], b4: [uVF, ""] };
    await put(AD, "__ncrcfg", "ncrcfg", { ncrcfg: { mgr: uVM, rules: [{ src: "*", where: "*", s3: [uQC, ""], s4: [uVP, ""], eng: [uVE, ""] }], sup } });
    const E = (w, x = {}) => ({ k: "eng", key: "e1", w, r: 0, ...x }), D = (w, x = {}) => L("e1", { t: w }, "ok", x);
    ok("「工艺」不是来源 → 归到其他", (await send(QC, "nc_e0", [], birth({ src: "eng" }))).ncr.src === "other");
    r = await send(QC, "nc_lab1", [], birth({ src: "lab", where: "海绵床垫车间" }));
    ok("实验室来源的单：来源保留，不会变成其他", JSON.stringify(r).includes('"src":"lab"'), JSON.stringify(r).slice(0, 200));
    for (const src of ["oqc", "cfr1633"]) { r = await send(QC, "nc_s_" + src, [], birth({ src, where: "海绵床垫车间" })); ok("  " + src + " 来源的单也保留来源", !!r.ncr && r.ncr.src === src, JSON.stringify(r).slice(0, 200)); }
    await send(QC, "nc_e1", [], birth({ src: "ipqc", qty: 10 }));
    ok("无关的观察者转工艺 → no", (await send(VX, "nc_e1", [E("看一下")])).why === "no");
    ok("不写内容 → bad", (await send(QC, "nc_e1", [E("")])).why === "bad");
    r = await send(QC, "nc_e1", [E("确认裁切公差")]);
    ok("QC 转工艺 → 给流程设置里的工艺负责人，主流程不动", !r.why && r.ncr.lanes.e1.who === uVE && r.ncr.lanes.e1.lim === 24 && r.ncr.lanes.e1.d.n === 2 && r.ncr.cur === 2);
    ok("还没处理完又转一次 → taken", (await send(QC2, "nc_e1", [E("再转")])).why === "taken");
    ok("工艺传附件：本人可以，别人不行", (await ph(VE, "nc_e1", "nfe1_1")).status === 200 && (await ph(VP, "nc_e1", "nfe1_2")).status === 403);
    ok("别人不能替工艺完成", (await send(VP, "nc_e1", [D("好了")])).why === "no" && (await send(QC, "nc_e1", [D("好了")])).why === "no");
    r = await send(QC, "nc_e1", [S(2, { tag: true, qty: 10 }), S(3, { rework: 10 })]);
    ok("主流程照常往下走", r.ncr.cur === 4 && !r.why);
    r = await send(VP, "nc_e1", [S(4, { cat: ["met"], cause: "x", fix: "y" })]);
    ok("工艺没处理完 → 验证关闭不了（eng）", (await send(QC, "nc_e1", [S(5, { ver: "ok" })])).why === "eng" && saved("nc_e1").ncr.status === "open");
    ok("不写处理结果 → bad", (await send(VE, "nc_e1", [D("")])).why === "bad");
    r = await send(VE, "nc_e1", [D("公差改为 ±3")]);
    ok("工艺处理完 → 记下结果", !r.why && !!r.ncr.lanes.e1.e && r.ncr.log.at(-1).x.t === "公差改为 ±3");
    r = await send(QC, "nc_e1", [E("还有一处", { r: 1, to: uVF })]);
    ok("处理完可以再转一次，也可以换人", !r.why && r.ncr.lanes.e1.who === uVF && r.ncr.lanes.e1.dep === uVE && r.ncr.lanes.e1.r === 2 && !r.ncr.lanes.e1.e);
    r = await send(VF, "nc_e1", [D("好了", { r: 2 })]);
    ok("处理完 → 可以关闭", (await send(QC, "nc_e1", [S(5, { ver: "ok" })])).ncr.status === "closed");
    /* 来料：效果验证走完了，工艺还没处理完 → 先不关，工艺一处理完就结案 */
    await send(QC, "nc_e2", [], birth({ qty: 10 }));
    await send(QC, "nc_e2", [S(2, { tag: true, qty: 10 }), S(3, { conc: 10 })]);
    r = await send(VP, "nc_e2", [L("a1"), E("改工艺单"), Fi("nfa2_1"), L("a2")]);
    ok("SQE 也能转工艺（轮到 SQE 的时候）", !r.why && !!r.ncr.lanes.e1.s, r.why);
    r = await send(QC, "nc_e2", [L("a3"), L("a4", {}, "man")]);
    ok("来料主流程走完、工艺没完 → 单还开着", r.ncr.status === "open" && !!r.ncr.steps[4].e && !r.locked, r.why);
    r = await send(VE, "nc_e2", [D("已改")]);
    ok("  工艺处理完 → 自动结案", r.ncr.status === "closed" && r.locked > 0);
    /* 有退货扣款的：扣款先走完、工艺后完，也能结案 */
    await send(QC, "nc_e3", [], birth({ qty: 10 }));
    await send(QC, "nc_e3", [S(2, { tag: true, qty: 10 }), S(3, { ret: 10 }), E("看一下")]);
    await send(AD, "nc_e3", [L("a1"), Fi("nfa2_1"), L("a2"), L("a3"), L("a4", {}, "man"), L("b1", { q: 10 }), L("b2", { q: 10, a: 1 }), L("b3", { n: "1", a: 1 }), L("b4", { p: "1" })]);
    ok("扣款先走完、工艺没完 → 单还开着", saved("nc_e3").ncr.status === "open" && !!saved("nc_e3").ncr.lanes.b4.e);
    ok("  工艺处理完 → 自动结案", (await send(VE, "nc_e3", [D("已改")])).ncr.status === "closed");
    /* 返工 / 让步接收也能扣款：没有货要出，不走出库；报废要「报废出库」（用户 2026-12-22） */
    for (const [w, d] of [["返工", { rework: 10 }], ["让步接收", { conc: 10 }]]) {
      const id = "nc_c_" + Object.keys(d)[0];
      await send(QC, id, [], birth({ qty: 10 }));
      r = await send(QC, id, [S(2, { tag: true, qty: 10 }), S(3, { ...d, claimOn: true, claim: 700 })]);
      ok(w + " + 扣款 → 直接从「确认数量金额」开始，没有退货出库", !r.why && !((r.ncr.lanes.b1 || {}).s) && r.ncr.lanes.b2.s > 0 && r.ncr.lanes.b2.who === uVP && r.ncr.claim === 700, JSON.stringify(r.ncr.lanes));
      ok("  硬做「退货出库」不收", !!(await send(AD, id, [L("b1", { q: 10 })])).why && !((saved(id).ncr.lanes.b1 || {}).s));
      r = await send(AD, id, [L("a1"), Fi("nfa2_1"), L("a2"), L("a3"), L("a4", {}, "man")]);
      ok("  品质这边先完、扣款没完 → 扣款跟踪中，没结案", r.ncr.status === "qclosed" && !r.locked, r.ncr.status);
      r = await send(AD, id, [L("b2", { q: 10, a: 600 }), L("b3", { n: "1", a: 600 }), L("b4", { p: "1" })]);
      ok("  扣款走完 → 自动结案；解除锁定后仍是未关闭", r.ncr.status === "closed" && r.locked > 0 && (await send(AD, id, [{ k: "unlock" }])).ncr.status === "open");
    }
    const Q8 = [L("a1"), Fi("nfa2_1"), L("a2"), L("a3"), L("a4", {}, "man")];
    await send(QC, "nc_c_sc", [], birth({ qty: 10 }));
    r = await send(QC, "nc_c_sc", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 10, claimOn: true, claim: 700 })]);
    ok("报废 + 扣款 → 先「报废出库」（仓库）", r.ncr.lanes.b1.s > 0 && r.ncr.lanes.b1.who === uVW && !((r.ncr.lanes.b2 || {}).s));
    r = await send(VW, "nc_c_sc", [L("b1", { q: 10 })]);
    ok("  出库后接着确认数量金额", !r.why && r.ncr.lanes.b2.s > 0);
    r = await send(AD, "nc_c_sc", [...Q8, L("b2", { q: 10, a: 1 }), L("b3", { n: "1", a: 1 }), L("b4", { p: "1" })]);
    ok("  走完 → 结案", r.ncr.status === "closed");
    await send(QC, "nc_c_s0", [], birth({ qty: 10 }));
    r = await send(QC, "nc_c_s0", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 4, rework: 6 })]);
    ok("报废没勾扣款 → 也要「报废出库」", r.ncr.lanes.b1.s > 0);
    r = await send(AD, "nc_c_s0", Q8);
    ok("  品质先完、货没出库 → 不结案", r.ncr.status === "qclosed" && !r.locked);
    r = await send(VW, "nc_c_s0", [L("b1", { q: 4 })]);
    ok("  出库完就结案，不走扣款；解除锁定后是未关闭", !r.why && r.ncr.status === "closed" && r.locked > 0 && !((r.ncr.lanes.b2 || {}).s) && (await send(AD, "nc_c_s0", [{ k: "unlock" }])).ncr.status === "open");
    await send(QC, "nc_c_s1", [], birth({ qty: 10 }));
    await send(QC, "nc_c_s1", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 10 })]);
    r = await send(AD, "nc_c_s1", [L("b1", { q: 10 })]);
    ok("  先出库、品质没完 → 单还开着；品质完 → 结案", r.ncr.status === "open" && (await send(AD, "nc_c_s1", Q8)).ncr.status === "closed");
    /* 来料退货必须扣款；别的来源是工厂内部的，不涉及扣款，报废只走出库（用户 2026-12-22） */
    await send(QC, "nc_c_rt", [], birth({ qty: 10 }));
    r = await send(QC, "nc_c_rt", [S(2, { tag: true, qty: 10 }), S(3, { ret: 10, claimOn: false, claim: 500 })]);
    ok("来料退货、传来「不扣款」→ 照样记成扣款，金额也留着", !r.why && r.ncr.steps[2].d.claimOn === true && r.ncr.claim === 500 && r.ncr.lanes.b1.s > 0);
    r = await send(AD, "nc_c_rt", [L("b1", { q: 10 }), ...Q8]);
    ok("  退货出库后接着走扣款，品质先完也不结案", r.ncr.lanes.b2.s > 0 && r.ncr.status === "qclosed");
    const S4 = S(4, { cat: ["man"], cause: "a", fix: "b" });
    for (const src of ["ipqc", "fqc", "lab", "oqc", "cfr1633", "other"]) {
      const id = "nc_in_" + src;
      await send(QC, id, [], birth({ src, qty: 10 }));
      r = await send(AD, id, [S(2, { tag: true, qty: 10 }), S(3, { scrap: 4, rework: 6, claimOn: true, claim: 99 })]);
      ok(src + " 报废 → 只开「报废出库」（仓库），不扣款、没有 8D", !r.why && r.ncr.lanes.b1.s > 0 && r.ncr.lanes.b1.who === uVW && !((r.ncr.lanes.a1 || {}).s) && !((r.ncr.lanes.b2 || {}).s) && r.ncr.claim === 0 && !r.ncr.steps[2].d.claimOn, JSON.stringify(r.ncr.lanes));
      r = await send(AD, id, [S4, S(5, { ver: "ok" })]);
      ok("  验证完、货没出库 → 不结案", !r.why && r.ncr.status === "qclosed" && !r.locked, r.why + r.ncr.status);
      r = await send(VW, id, [L("b1", { q: 4 })]);
      ok("  仓库出库 → 结案并锁定，不走扣款", !r.why && r.ncr.status === "closed" && r.locked > 0 && !((r.ncr.lanes.b2 || {}).s), r.why + r.ncr.status);
      r = await send(AD, id, [{ k: "unlock" }]);
      ok("  解除锁定 → 回到验证关闭，再验证一次就结案", r.ncr.status === "open" && r.ncr.cur === 5 && !r.ncr.steps[4].e && (await send(QC, id, [S(5, { ver: "ok" }, { r: 2 })])).ncr.status === "closed");
    }
    await send(QC, "nc_in_a", [], birth({ src: "ipqc", qty: 10 }));
    await send(AD, "nc_in_a", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 10 })]);
    ok("制程报废：QC、别的部门不能代仓库出库", (await send(QC, "nc_in_a", [L("b1", { q: 10 })])).why === "no" && (await send(VF, "nc_in_a", [L("b1", { q: 10 })])).why === "no");
    r = await send(VW, "nc_in_a", [L("b1", { q: 10 })]);
    ok("  仓库先出库、后面没做完 → 单还开着", !r.why && r.ncr.status === "open" && r.ncr.cur === 4);
    r = await send(AD, "nc_in_a", [S4, S(5, { ver: "no" })]);
    ok("  验证不通过退回第 4 步 → 不会重开出库", r.ncr.cur === 4 && r.ncr.lanes.b1.e > 0 && r.ncr.lanes.b1.r === 1);
    r = await send(AD, "nc_in_a", [S(4, { cat: ["man"], cause: "a", fix: "b" }, { r: 2 }), S(5, { ver: "ok" }, { r: 2 })]);
    ok("  再做一遍、验证通过 → 直接结案", !r.why && r.ncr.status === "closed" && r.locked > 0, r.why + r.ncr.status);
    await send(QC, "nc_in_v", [], birth({ src: "ipqc", qty: 10 }));
    await send(AD, "nc_in_v", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 10 }), S4, S(5, { ver: "ok" })]);
    r = await send(AD, "nc_in_v", [{ k: "void", w: "x" }, { k: "unlock" }]);
    ok("  等出库时作废再解除锁定 → 回到验证关闭，出库还在等", r.ncr.status === "open" && r.ncr.cur === 5 && !r.ncr.steps[4].e && !r.ncr.lanes.b1.e, JSON.stringify([r.why, r.ncr.status, r.ncr.cur]));
    /* 仓库是最后一步：照片和「已报废出库」同一批发出，单子先锁、照片内容后到 */
    await send(QC, "nc_in_p", [], birth({ src: "ipqc", qty: 10 }));
    await send(AD, "nc_in_p", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 10 }), S4, S(5, { ver: "ok" })]);
    r = await send(VW, "nc_in_p", [Fi("pb1_1"), L("b1", { q: 10 })]);
    const at1 = { "x-updated-at": String(r.updatedAt) };      /* 页面发的是这条记录提交那一刻的时间 */
    ok("  锁定以后才拍的不收", (await ph(VW, "nc_in_p", "pb1_1")).status === 403);
    ok("出库照片和出库同一批 → 结案锁定后照片内容还能补传", r.ncr.status === "closed" && r.locked > 0 && (await ph({ ...VF, ...at1 }, "nc_in_p", "pb1_1")).status === 403 && (await ph({ ...VW, ...at1 }, "nc_in_p", "pb1_1")).status === 200
      && db.prepare("SELECT COUNT(*) c FROM photos WHERE report_id='nc_in_p' AND slot='pb1_1' AND deleted=0").get().c === 1);
    ok("  锁定后不能加新的、不能删、不能改单；共用口令不行", (await ph({ ...VW, ...at1 }, "nc_in_p", "pb1_2")).status === 403 && (await ph(VW, "nc_in_p", "pb1_1", "DELETE")).status === 403 && (await send(VW, "nc_in_p", [Fi("pb1_3")])).st === 403 && (await ph(VS, "nc_in_p", "pb1_1")).status === 403);
    /* 仓库离线先出的库、晚同步到：结案时间不能早于验证 */
    await send(QC, "nc_in_t", [], birth({ src: "ipqc", qty: 10 }));
    await send(AD, "nc_in_t", [S(2, { tag: true, qty: 10 }), S(3, { scrap: 10 }), S4]);
    const off = t + 1; t += 5000;
    r = await send(AD, "nc_in_t", [S(5, { ver: "ok" })]); const vt = r.ncr.steps[4].e;
    r = await send(VW, "nc_in_t", [L("b1", { q: 10 }, "ok", { at: off })]);
    ok("离线做的出库晚到 → 结案时间不早于验证", r.ncr.status === "closed" && r.ncr.lanes.b1.e < vt && r.ncr.log.filter((l) => l.k === "closed").pop().t === vt && r.locked === vt, JSON.stringify([vt, r.locked, r.ncr.lanes.b1.e, r.ncr.log.filter((l) => l.k === "closed")]));
    await send(QC, "nc_in_n", [], birth({ src: "ipqc", qty: 10 }));
    r = await send(AD, "nc_in_n", [S(2, { tag: true, qty: 10 }), S(3, { rework: 10 }), S4, S(5, { ver: "ok" })]);
    ok("制程只返工 → 没有出库这一步，验证完直接结案", !r.why && !((r.ncr.lanes || {}).b1 || {}).s && r.ncr.status === "closed");
    await send(QC, "nc_c_no", [], birth({ qty: 10 }));
    r = await send(QC, "nc_c_no", [S(2, { tag: true, qty: 10 }), S(3, { rework: 10 })]);
    ok("返工、没勾扣款 → 不开扣款那条线", !((r.ncr.lanes.b1 || {}).s) && !((r.ncr.lanes.b2 || {}).s));
    await send(QC, "nc_c_mix", [], birth({ qty: 10 }));
    r = await send(QC, "nc_c_mix", [S(2, { tag: true, qty: 10 }), S(3, { rework: 4, ret: 6, claimOn: true, claim: 1 })]);
    ok("一部分退货、一部分返工 + 扣款 → 仍先退货出库", r.ncr.lanes.b1.s > 0 && !((r.ncr.lanes.b2 || {}).s));
  }

  /* 审查后补的规则（2026-12-22 用户「全修」） */
  {
    /* 旧页面推上来的空单（不带操作）：管理员也不收 */
    await send(QC, "nc_x1", [], birth({ qty: 10 }));
    ok("管理员不带操作、整张覆盖 → 403，单子不变", (await put(AD, "nc_x1", "ncr", { fields: {} })).status === 403 && saved("nc_x1").ncr.cur === 2);
    /* 已经被冲成空壳的：手上有内容的设备能补回来 */
    db.prepare("UPDATE reports SET payload='{\"fields\":{}}' WHERE id='nc_x1'").run();
    ok("库里是空壳：没带内容 → 400，不崩", (await send(QC, "nc_x1", [])).st === 400);
    r = await send(QC, "nc_x1", [S(2, { tag: true, qty: 10 })], birth({ qty: 10 }));
    ok("  带着内容 → 补回来，操作照常执行", r.st === 200 && !r.why && saved("nc_x1").ncr.cur === 3 && saved("nc_x1").ncr.qty === 10);
    ok("  观察者不能借空壳开单", (db.prepare("UPDATE reports SET payload='{}' WHERE id='nc_x1'").run(), (await send(VP, "nc_x1", [], birth())).st) === 403);
    /* 发现人以登录的人为准 */
    r = await send(QC2, "nc_x2", [], birth({ by: { u: uQC, n: "别人" }, src: "ipqc", qty: 5 }));
    ok("手动开单冒充别人 → 发现人记登录的人", r.ncr.by.u === uQC2 && r.ncr.by.n !== "别人" && r.ncr.log[0].by === r.ncr.by.n, JSON.stringify(r.ncr.by));
    r = await send(QC2, "nc_srcA", [], birth({ by: { u: uQC, n: "检验员丙" }, srcId: "srcA", auto: 1 }));
    ok("检验判 NG 自动开单 → 记检验员姓名，不带账号", r.ncr.auto === 1 && r.ncr.by.u === "" && r.ncr.by.n === "检验员丙");
    r = await send(QC2, "nc_x3", [], birth({ srcId: "srcB", auto: 1, by: { u: uQC, n: "别人" } }));
    ok("  编号对不上来源却说是自动开的 → 当手动的记", r.ncr.auto === 0 && r.ncr.by.u === uQC2);
    /* 操作编号、操作时间 */
    ok("操作编号乱写 → bad", (await send(QC2, "nc_x2", [{ id: "a b", k: "cmt", w: "x" }, { id: "x".repeat(65), k: "cmt", w: "x" }])).why === "bad,bad");
    r = await send(QC2, "nc_x2", [{ k: "cmt", w: "两小时前写的", at: Date.now() - 2 * 3600e3 }, { k: "cmt", w: "刚写的" }]);
    { const [a, b] = r.ncr.log.slice(-2); ok("离线很久才送到的操作 → 记下收到的时间；及时的不记", a.rt > a.t + 3600e3 && !("rt" in b), JSON.stringify([a, b])); }
    /* 快写满 2 MB：不再收评论、催办，流程还能走 */
    { const p = saved("nc_x2"), keep = JSON.stringify(p); p.pad = "汉".repeat(5.1e5);      /* 按字节算：51 万个汉字是 1.53 MB */
      db.prepare("UPDATE reports SET payload=? WHERE id='nc_x2'").run(JSON.stringify(p));
      r = await send(QC2, "nc_x2", [{ k: "cmt", w: "再写一条" }, Fi("ps1_9"), S(2, { tag: true, qty: 5 })]);
      ok("单子快写满 → 评论、附件不收（full），步骤照常", r.why === "full,full" && r.ncr.cur === 3, r.why + r.ncr.cur);
      db.prepare("UPDATE reports SET payload=? WHERE id='nc_x2'").run(keep); }
    /* 数量、金额、扣款单号 */
    await send(QC, "nc_x4", [], birth({ qty: 10 }));
    await send(AD, "nc_x4", [S(2, { tag: true, qty: 10 }), S(3, { ret: 10 })]);
    ok("出库数量 0 → bad", (await send(VW, "nc_x4", [L("b1", { q: 0 })])).why === "bad");
    await send(VW, "nc_x4", [L("b1", { q: 10 })]);
    ok("扣款金额 0 / 不填、数量 0 → bad", (await send(VP, "nc_x4", [L("b2", { q: 10, a: 0 }), L("b2", { q: 10 }), L("b2", { q: 0, a: 5 })])).why === "bad,bad,bad" && !saved("nc_x4").ncr.lanes.b2.e);
    await send(VP, "nc_x4", [L("b2", { q: 10, a: 900 })]);
    ok("扣款单号不填 / 金额 0 → bad；都填了 → 执行", (await send(VF, "nc_x4", [L("b3", { n: "  ", a: 900 }), L("b3", { n: "K-9", a: 0 })])).why === "bad,bad" && !(await send(VF, "nc_x4", [L("b3", { n: "K-9", a: 900 })])).why);
    /* 附件：提交以后只有管理员能删；内容不能绕开操作删、不能换 */
    await send(VP, "nc_x4", [L("a1"), Fi("nfa2_1")]); await ph(VP, "nc_x4", "nfa2_1");
    ok("单上登记着的文件：直接删内容 → 403", (await ph(VP, "nc_x4", "nfa2_1", "DELETE")).status === 403);
    { const q = await ph(VP, "nc_x4", "nfa2_1", "PUT", 9), j = await q.json();
      ok("  再传一份顶掉 → 不换，留原来那份（kept）", q.status === 200 && j.status === "kept" && db.prepare("SELECT size FROM photos WHERE report_id='nc_x4' AND slot='nfa2_1'").get().size === 2); }
    await send(VP, "nc_x4", [L("a2")]);
    ok("提交以后本人删附件 → no", (await send(VP, "nc_x4", [{ k: "delf", slot: "nfa2_1" }])).why === "no" && !!saved("nc_x4").ncr.files.nfa2_1);
    r = await send(AD, "nc_x4", [{ k: "delf", slot: "nfa2_1" }]);
    ok("  管理员删 → 可以", !r.why && !r.ncr.files.nfa2_1 && (await ph(AD, "nc_x4", "nfa2_1", "DELETE")).status === 200);
    /* 来料单解锁：原来确认按钮出不来，单子永远关不上 */
    r = await send(AD, "nc_x4", [L("a3"), { k: "lots", lots: ["a", "b", "c"], l: [] }, Fi("ps5_7"), L("a4", {}, "man"), L("b4", { p: "1" })]);
    ok("（来料单走完结案）", r.ncr.status === "closed" && r.locked > 0, r.why);
    const d0 = r.ncr.steps[4].e; t += 9000;
    r = await send(AD, "nc_x4", [{ k: "unlock" }]);
    ok("来料单解锁 → 效果验证重新打开，已数的 3 批还在", r.ncr.status === "open" && r.ncr.cur === 5 && !r.ncr.lanes.a4.e && r.ncr.lanes.a4.d.lots.length === 3 && !r.ncr.steps[4].e && r.ncr.lanes.a4.r === 2);
    ok("  结案前交的验证照片，解锁后 QC 也删不了", (await send(QC2, "nc_x4", [{ k: "delf", slot: "ps5_7" }])).why === "no" && !!saved("nc_x4").ncr.files.ps5_7);
    ok("  满 3 批时任何 QC 能往「效果验证」加照片", (await ph(QC2, "nc_x4", "ps5_1")).status === 200);
    ok("  解锁前没送到的确认 → taken", (await send(QC2, "nc_x4", [L("a4", {}, "man")])).why === "taken");
    r = await send(QC2, "nc_x4", [L("a4", {}, "man", { r: 2 })]);
    ok("  QC 再确认一次 → 结案；关单日期还算原来那天", !r.why && r.ncr.status === "closed" && r.locked > 0 && r.ncr.end0 === d0 && r.ncr.steps[4].e > d0, JSON.stringify([r.why, r.ncr.status, r.ncr.end0, d0]));
    await send(AD, "nc_x4", [{ k: "unlock" }]);
    r = await send(QC2, "nc_x4", [L("a4", { note: "又出现" }, "no", { r: 3 })]);
    ok("  再解锁、判无效 → 退回供应商，原来的关单日期作废", !r.why && r.ncr.cur === 4 && !("end0" in r.ncr), r.why);
  }
  /* 真的交错：第一个写之前，另一个先写进去 —— 第一个必须读新的重来，两边都留下 */
  {
    await send(QC, "nc_race", [], birth({ src: "ipqc", qty: 5 }));
    let hits = 0, inside = null;
    const DB0 = envN.DB, slow = { ...envN, DB: { ...DB0, prepare: (q) => {
      const p = DB0.prepare(q); if (!/^\s*UPDATE reports SET item_no/.test(q)) return p;
      return { bind: (...a) => { const b = p.bind(...a); return { run: async () => { if (!hits++) inside = await send(QC2, "nc_race", [{ k: "cmt", w: "先到" }]); return b.run(); } }; } }; } } };
    const res = await worker.fetch(new Request("https://qc.example.com/api/report/nc_race", { method: "PUT", headers: { "content-type": "application/json", ...QC },
      body: JSON.stringify({ type: "ncr", updatedAt: ++t, payload: {}, ops: [{ id: "race-1", at: t, r: 1, k: "cmt", w: "后到" }] }) }), slow);
    const j = await res.json(), w = saved("nc_race").ncr.log.filter((l) => l.k === "cmt").map((l) => l.x.t).join();
    ok("写之前被别人抢先 → 重读再执行，两边都在", res.status === 200 && inside.st === 200 && hits === 2 && w === "先到,后到" && j.ncr.log.length === 3, JSON.stringify([hits, w]));
  }

  /* 单号由服务器排流水号（用户 2026-12-23） */
  {
    const at = Date.UTC(2026, 10, 5, 3), mk = (id, a = at, h = QC) => send(h, id, [], birth({ at: a, no: "NCR-自报-99" })), no = (x) => x.ncr.no;
    const a = no(await mk("nc_n1")), b = no(await mk("nc_n2", at + 60e3)), nx = no(await mk("nc_n3", at + 864e5));
    ok("单号：当天从 01 起往后排，第二天重新从 01 起；自报的单号不算数", a === "NCR-261105-01" && b === "NCR-261105-02" && nx === "NCR-261106-01", [a, b, nx].join());
    const row = db.prepare("SELECT item_no n, json_extract(payload,'$.ncr.no') p, json_extract(payload,'$.fields.itemNo') f FROM reports WHERE id='nc_n2'").get();
    ok("  索引、内容、检索字段三处一致", row.n === b && row.p === b && row.f === b, JSON.stringify(row));
    ok("  别的设备再传同一张 → 还是原来的号，不占新号", no(await mk("nc_n1", at, QC2)) === a);
    ok("  印尼时间零点前后分在两天", no(await mk("nc_n4", Date.UTC(2026, 10, 6, 16, 59))) === "NCR-261106-02" && no(await mk("nc_n5", Date.UTC(2026, 10, 6, 17, 0))) === "NCR-261107-01");
    const many = (await Promise.all([1, 2, 3, 4, 5, 6].map((i) => mk("nc_m" + i, at)))).map((x) => x.st === 200 && no(x)).sort().join();
    ok("  六台设备同时开单 → 不重号、不跳号", many === [3, 4, 5, 6, 7, 8].map((n) => "NCR-261105-0" + n).join(), many);
    ok("  没有重复的单号", !db.prepare("SELECT item_no FROM reports WHERE type='ncr' GROUP BY item_no HAVING COUNT(*)>1").all().length);
    db.prepare("UPDATE reports SET item_no='NCR-261108-9XX' WHERE id='nc_m1'").run(); db.prepare("UPDATE reports SET item_no='NCR-261108-99' WHERE id='nc_m2'").run();
    ok("  旧式单号不参加排号；过了 99 接着 100、101", no(await mk("nc_n6", Date.UTC(2026, 10, 8, 3))) === "NCR-261108-100" && no(await mk("nc_n7", Date.UTC(2026, 10, 8, 3))) === "NCR-261108-101");
    /* 删掉的号不再发给别的单；同一张单回来还是它自己的号 */
    const del = (await hitN("/api/report/nc_n5", { method: "DELETE", headers: AD })).status, n8 = no(await mk("nc_n8", Date.UTC(2026, 10, 7, 3))), back = no(await mk("nc_n5", Date.UTC(2026, 10, 6, 17, 0)));
    ok("  删掉的单号不再发给别的单，同一张单回来还是原号", del === 200 && n8 === "NCR-261107-02" && back === "NCR-261107-01", [del, n8, back].join());
    /* 查完号到写进去之间被别人抢先用了 → 重新排 */
    let hit = 0, other = null; const D0 = envN.DB, slow = { ...envN, DB: { ...D0, prepare: (q) => { const p = D0.prepare(q); if (!/^\s*INSERT INTO reports/.test(q)) return p;
      return { bind: (...x) => { const s = p.bind(...x); return { run: async () => { if (!hit++) other = await mk("nc_r2", Date.UTC(2026, 10, 9, 3)); return s.run(); } }; } }; } } };
    const rr = await (await worker.fetch(new Request("https://qc.example.com/api/report/nc_r1", { method: "PUT", headers: { "content-type": "application/json", ...QC2 }, body: JSON.stringify({ type: "ncr", updatedAt: ++t, payload: birth({ at: Date.UTC(2026, 10, 9, 3) }), ops: [] }) }), slow)).json();
    ok("  写之前号被别人用了 → 往后排一号", hit === 2 && no(other) === "NCR-261109-01" && no(rr) === "NCR-261109-02", JSON.stringify([hit, no(other), rr.ncr && no(rr)]));
    /* 重开单：原单的号以服务器上的为准 */
    const re = await send(AD, "nc_n1_re2", [], { ...birth(), ncr: { ...birth().ncr, at, prev: "nc_n1", prevNo: "" } });
    ok("  重新开单时原单还显示待编号 → 单上记的是服务器上的号", re.ncr.prevNo === a && re.ncr.log[0].x.p === a && re.ncr.no !== a, JSON.stringify([re.ncr.prevNo, re.ncr.no]));
  }

  /* 隔离标识（s2）的负责人 / 代理人（用户 2026-12-22） */
  {
    const VI = { cookie: await acctCookie(envN, "viewer") }, uVI = lastU();
    const cfg2 = (s2) => put(AD, "__ncrcfg", "ncrcfg", { ncrcfg: { mgr: uVM, rules: [{ src: "ipqc", where: "*", s2, s3: [uQC, ""], s4: [uVP, ""] }] } });
    const s2 = (d = {}) => S(2, { tag: true, qty: 5, ...d });
    await cfg2([uVI, uQC2]);
    r = await send(QC, "nc_g1", [], birth({ src: "ipqc", qty: 5 }));
    ok("隔离标识设了负责人 → 开单就派给他，带代理人", r.ncr.steps[1].who === uVI && r.ncr.steps[1].dep === uQC2 && r.ncr.steps[1].lim === 4);
    ok("  发现人自己（不是负责人的 QC）做隔离 → no", (await send(QC, "nc_g1", [s2()])).why === "no");
    ok("  不是负责人的 QC 传隔离照片 → 403，负责人 → 200", (await ph(QC, "nc_g1", "ps2_1")).status === 403 && (await ph(VI, "nc_g1", "ps2_2")).status === 200);
    ok("  负责人还没轮到也能评论", !(await send(VI, "nc_g1", [{ k: "cmt", w: "已看" }])).why);
    r = await send(VI, "nc_g1", [s2()]);
    ok("  负责人（观察者账号）做隔离 → 执行，进评审", !r.why && r.ncr.cur === 3 && r.ncr.steps[1].by === uVI);
    await send(QC, "nc_g2", [], birth({ src: "ipqc", qty: 5 }));
    ok("  代理人做隔离 → 执行", (await send(QC2, "nc_g2", [s2()])).ncr.cur === 3);
    await send(QC, "nc_g3", [], birth({ src: "ipqc", qty: 5 }));
    r = await send(VI, "nc_g3", [Fi("ps2_7"), { k: "re", key: "s2", to: uQC, w: "休假" }]);
    ok("  负责人改派 → 执行，代理人不变", !r.why && r.ncr.steps[1].who === uQC && r.ncr.steps[1].dep === uQC2, r.why);
    ok("  改派前加的照片，内容晚到 → 200；再加新的 → 403", (await ph(VI, "nc_g3", "ps2_7")).status === 200 && (await ph(VI, "nc_g3", "ps2_8")).status === 403);
    ok("  别人不能借这个口子传、也不能删", (await ph(VX, "nc_g3", "ps2_7")).status === 403 && (await ph(VI, "nc_g3", "ps2_7", "DELETE")).status === 403);
    ok("  改派后新负责人能做", (await send(QC, "nc_g3", [s2()])).ncr.cur === 3);
    await cfg2(["", ""]);
    r = await send(QC, "nc_g4", [], birth({ src: "ipqc", qty: 5 }));
    ok("没设负责人 → 任何 QC 都能做，观察者不行", !r.ncr.steps[1].who && (await send(VI, "nc_g4", [s2()])).why === "no" && (await send(QC2, "nc_g4", [s2()])).ncr.cur === 3);
    /* 隔离以外的步骤没设负责人：只有管理员（用户 2026-12-22；原来是 QC 先顶上） */
    await put(AD, "__ncrcfg", "ncrcfg", { ncrcfg: { mgr: uVM, rules: [{ src: "*", where: "*" }] } });
    r = await send(QC, "nc_g5", [s2()], birth({ qty: 5 }));
    ok("没设评审负责人 → QC、观察者做评审都不行，QC 传评审附件 403", r.ncr.cur === 3 && !r.ncr.steps[2].who && (await send(QC, "nc_g5", [S(3, { ret: 5 })])).why === "no"
      && (await send(VI, "nc_g5", [S(3, { ret: 5 })])).why === "no" && (await ph(QC, "nc_g5", "nfs3_1")).status === 403);
    ok("  品质负责人也不能直接做、不能传附件", (await send(VM, "nc_g5", [S(3, { ret: 5 })])).why === "no" && (await ph(VM, "nc_g5", "nfs3_2")).status === 403);
    r = await send(AD, "nc_g5", [S(3, { ret: 5, claimOn: true, claim: 9 })]);
    ok("  管理员做评审 → 执行，8D 和退货两条线都开", !r.why && r.ncr.cur === 4 && !!r.ncr.lanes.a1.s && !!r.ncr.lanes.b1.s);
    ok("  8D、退货没设负责人 → QC 不行，管理员行", (await send(QC, "nc_g5", [L("a1")])).why === "no" && (await send(QC, "nc_g5", [L("b1", { q: 5 })])).why === "no"
      && !(await send(AD, "nc_g5", [L("a1"), L("b1", { q: 5 })])).why);
    await send(QC, "nc_g6", [s2()], birth({ src: "ipqc", qty: 5 }));
    ok("  QC 不能把没人负责的步骤改派给自己；品质负责人改派给人以后，那个人能做", (await send(QC, "nc_g6", [{ k: "re", key: "s3", to: uQC, w: "x" }])).why === "no"
      && !(await send(VM, "nc_g6", [{ k: "re", key: "s3", to: uQC2, w: "指定评审人" }])).why && (await send(QC2, "nc_g6", [S(3, { rework: 5 })])).ncr.cur === 4);
    ok("  原因与纠正没设负责人 → QC 不行，管理员行；验证关闭仍是任何 QC", (await send(QC, "nc_g6", [S(4, { cat: ["man"], cause: "a", fix: "b" })])).why === "no"
      && (await send(AD, "nc_g6", [S(4, { cat: ["man"], cause: "a", fix: "b" })])).ncr.cur === 5 && (await send(QC2, "nc_g6", [S(5, { ver: "ok" })])).ncr.status === "closed");
  }

  /* 两份规则一字不差 */
  {
    const cut = (x) => x.replace(/\r\n/g, "\n").split("/*==ncr-flow:start==*/")[1].split("/*==ncr-flow:end==*/")[0];
    const root = new URL("../", import.meta.url), here = (f) => readSrc(new URL(f, root), "utf8");
    ok("页面和服务端的处理单规则一字不差", cut(here("qc-worker/src/ncr-flow.js")) === cut(readFrontend()));
    ok("单号按印尼时间的日期算", NCF.noDay(Date.UTC(2026, 11, 21, 18)) === "NCR-261222-" && NCF.make("x", { at: 1 }, NCF.cfgNorm()).no === "");
  }
  /* 附件放宽到 30MB（nf 开头的槽位），照片仍是 8MB */
  await send(QC, "nc_t3", [], birth());
  ok("附件 12MB → 200", (await ph(QC, "nc_t3", "nfs2_1", "PUT", 12 * 1024 * 1024)).status === 200);
  ok("照片 12MB → 413", (await ph(QC, "nc_t3", "ps2_1", "PUT", 12 * 1024 * 1024)).status === 413);
  ok("附件 31MB → 413", (await ph(QC, "nc_t3", "nfs2_2", "PUT", 31 * 1024 * 1024)).status === 413);
  /* 流程设置（负责人、时限）：所有人都同步下来，只有管理员能写 */
  ok("QC 写流程设置 → 403", (await put(QC, "__ncrcfg", "ncrcfg", { ncrcfg: {} })).status === 403);
  ok("个人观察者账号写流程设置 → 403", (await put(VP, "__ncrcfg", "ncrcfg", { ncrcfg: {} })).status === 403);
  ok("管理员写流程设置 → 200", (await put(AD, "__ncrcfg", "ncrcfg", { ncrcfg: { lim: [1, 4, 24, 72, 24] } })).status === 200);
  ok("旧页面推上来的空设置 → 403，原来的不变", (await put(AD, "__ncrcfg", "ncrcfg", {})).status === 403 && saved("__ncrcfg").ncrcfg.lim[1] === 4);
  ok("流程设置谁都不许删", (await hitN("/api/report/__ncrcfg", { method: "DELETE", headers: AD })).status === 403);
  /* 选人用的账号名单：所有登录的人都能读，只有用户名 + 姓名 */
  {
    const pr = await hitN("/api/people", { headers: VP });
    const pj = await pr.json();
    ok("观察者读账号名单 → 200", pr.status === 200 && Array.isArray(pj.people) && pj.people.length > 0);
    ok("  只有 u / n 两个字段（不给角色、密码、登录信息）", pj.people.every((p) => Object.keys(p).sort().join() === "n,u"));
    db.prepare("UPDATE users SET disabled=1 WHERE username=?").run(uQC2);
    ok("  停用的账号不在名单里", pj.people.some((p) => p.u === uQC2) && !(await (await hitN("/api/people", { headers: VP })).json()).people.some((p) => p.u === uQC2));
    db.prepare("UPDATE users SET disabled=0 WHERE username=?").run(uQC2);
    ok("QC 读账号名单 → 200", (await hitN("/api/people", { headers: QC })).status === 200);
    ok("没登录读账号名单 → 401", (await hitN("/api/people")).status === 401);
    ok("共用观察者口令读账号名单 → 200", (await hitN("/api/people", { headers: VS })).status === 200);
  }
  const idxN = async (q) => ((await (await hitN("/api/index?v=2" + q, { headers: VP })).json()).reports || []);
  for (const ty of ["ncr", "ncrcfg"]) {
    const rows = await idxN("&types=" + ty);
    ok("SYNC_TYPES 认得 " + ty, rows.length > 0 && rows.every((r) => r.type === ty), JSON.stringify(rows.map((r) => r.type)));
  }
}

console.log("\n— 增量同步（since / srv_at）—");
{
  /* 按服务器收到的时间（srv_at）筛，不按设备的 updated_at —— 离线补传带着旧时间到，按 updated_at 会被永远漏掉 */
  const AD = { cookie: await acctCookie(env, "admin") };
  const put = (id, type, updatedAt) => hit("/api/report/" + id, { method: "PUT",
    headers: { "content-type": "application/json", ...AD }, body: JSON.stringify({ type, updatedAt, payload: { fields: {} } }) });
  const idx = async (q) => (await (await hit("/api/index?v=2" + q, { headers: AD })).json());
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const a = await idx("");
  ok("全量索引回包带 now（服务器时间）", typeof a.now === "number" && Math.abs(a.now - Date.now()) < 5000);
  await tick();
  await put("inc-1", "ipqc", Date.now());
  await put("inc-late", "ipqc", Date.now() - 3 * 3600e3);   /* 3 小时前离线录的，现在才推上来 */
  const b = await idx("&since=" + a.now);
  const ids = b.reports.map((r) => r.id);
  ok("since 之后存的在里面", ids.includes("inc-1"));
  ok("离线补传（updatedAt 是 3 小时前）也在里面", ids.includes("inc-late"));
  ok("since 之前就有的记录不在里面", b.reports.length === 2, JSON.stringify(ids));
  await tick();
  ok("之后没有变化 → 空", (await idx("&since=" + b.now)).reports.length === 0);
  await tick();
  const stale = await (await put("inc-1", "ipqc", 1000)).json();   /* 比服务端旧：被拒，不算一次写入 */
  ok("被判旧的写入不算变化", stale.status === "stale" && (await idx("&since=" + b.now)).reports.length === 0);
  await hit("/api/report/inc-1", { method: "DELETE", headers: AD });
  const d = await idx("&since=" + b.now);
  ok("删除（墓碑）也在增量里", d.reports.length === 1 && d.reports[0].id === "inc-1" && d.reports[0].deleted === 1);
  const e = await idx("&types=ipqc&since=" + a.now);
  ok("types + since 一起用", e.reports.length === 2 && e.reports.every((r) => r.type === "ipqc"));
  ok("types 过滤照旧", (await idx("&types=fqc&since=" + a.now)).reports.length === 0);
  ok("since 不是数字 → 当全量", (await idx("&since=abc")).reports.length >= a.reports.length);
}

console.log("\n— 通知通道（Durable Object Hub）—");
{
  /* 路由：认证照常，按角色打标签转给 Hub；客户端自己带的 x-hub-role 不算数。
     通知：问答 / 资料 / 结构图任务 / 结构图存了、删了、src 文件传了，才发；普通记录不发。 */
  const hubReqs = [];
  const HUB = { idFromName: (n) => n, get: () => ({ fetch: async (u, init) => {
    const r = u instanceof Request ? u : new Request(u, init);
    hubReqs.push({ url: r.url, role: r.headers.get("x-hub-role"), who: r.headers.get("x-hub-who"), body: r.method === "POST" ? await r.text() : "" });
    return new Response("ok"); } }) };
  const envH = { ...env, QC_ADMIN_PASSCODE: "boss9999", QC_AGENT_TOKEN: "agent-secret-123", HUB };
  const hitH = (path, opts = {}) => worker.fetch(new Request("https://qc.example.com" + path, opts), envH);
  const AD = { cookie: await acctCookie(envH, "admin") }, QC = { cookie: await acctCookie(envH, "qc") };
  const AG = { authorization: "Bearer agent-secret-123" }, UP = { upgrade: "websocket" };
  ok("没配 HUB → /api/hub 404", (await hit("/api/hub", { headers: { ...UP, cookie: AD.cookie } })).status === 404 ||
     (await hit("/api/hub", { headers: UP })).status === 401);
  ok("不是 WebSocket 升级 → 426", (await hitH("/api/hub", { headers: AD })).status === 426);
  ok("没登录 → 401", (await hitH("/api/hub", { headers: UP })).status === 401);
  hubReqs.length = 0; await hitH("/api/hub", { headers: { ...UP, ...AD } });
  ok("管理员连上打 admin 标签", hubReqs[0] && hubReqs[0].role === "admin");
  hubReqs.length = 0; await hitH("/api/hub", { headers: { ...UP, ...QC, "x-hub-role": "agent" } });
  ok("QC 连上打 other 标签（自己带的 x-hub-role 被盖掉）", hubReqs[0] && hubReqs[0].role === "other");
  ok("连上时带本人用户名（x-hub-who，问答只推给提问人）", hubReqs[0] && /^acct\d+qc$/.test(hubReqs[0].who || ""));
  hubReqs.length = 0; await hitH("/api/hub", { headers: { ...UP, ...QC, "x-hub-who": "boss" } });
  ok("自己带的 x-hub-who 被盖掉", hubReqs[0] && hubReqs[0].who !== "boss");
  hubReqs.length = 0; await hitH("/api/hub", { headers: { ...UP, ...AG } });
  ok("问答 / 画图服务连上打 agent 标签", hubReqs[0] && hubReqs[0].role === "agent");
  let t = Date.now() + 1000;
  const putH = (h, id, type, payload) => hitH("/api/report/" + id, { method: "PUT", headers: { "content-type": "application/json", ...h },
    body: JSON.stringify({ type, updatedAt: ++t, payload }) });
  const notes = () => hubReqs.filter((r) => r.url.endsWith("/notify")).map((r) => JSON.parse(r.body));
  await new Promise((r) => setTimeout(r, 10));
  hubReqs.length = 0; await putH(AD, "hub-ask-1", "ask", { ask: { turns: [{ id: "t", q: "?", st: "queued" }] } });
  await new Promise((r) => setTimeout(r, 10));
  ok("提问存上 → 通知 ask", notes().some((n) => n.type === "ask" && n.id === "hub-ask-1" && n.from === "admin"));
  hubReqs.length = 0; await putH(QC, "hub-ask-2", "ask", { ask: { turns: [{ id: "t", q: "?", st: "queued" }] } });
  await new Promise((r) => setTimeout(r, 10));
  const qcName = (db.prepare("SELECT created_by FROM reports WHERE id='hub-ask-2'").get() || {}).created_by;
  ok("QC 提问 → 通知带 owner（提问人）", notes().some((n) => n.type === "ask" && n.id === "hub-ask-2" && n.owner === qcName && !!qcName));
  hubReqs.length = 0; await putH(AG, "hub-ask-2", "ask", { ask: { turns: [{ id: "t", q: "?", st: "done", a: "答" }] } });
  await new Promise((r) => setTimeout(r, 10));
  ok("问答服务写回答 → owner 仍是提问人", notes().some((n) => n.id === "hub-ask-2" && n.from === "agent" && n.owner === qcName));
  hubReqs.length = 0; await hitH("/api/report/hub-ask-2", { method: "DELETE", headers: QC });
  await new Promise((r) => setTimeout(r, 10));
  ok("QC 删自己的问答 → 通知带 owner", notes().some((n) => n.id === "hub-ask-2" && n.deleted && n.owner === qcName));
  hubReqs.length = 0; await putH(QC, "hub-plain", "ipqc", { fields: {} });
  await new Promise((r) => setTimeout(r, 10));
  ok("普通记录存上 → 也通知（各板块同步靠它）", notes().some((n) => n.type === "ipqc" && n.id === "hub-plain"));
  ok("通知带这一版的 updatedAt（设备按它判断要不要拉）", notes().some((n) => n.id === "hub-plain" && n.at === t));
  hubReqs.length = 0;
  await hitH("/api/photo/hub-plain/p1", { method: "PUT", headers: { ...QC, "content-type": "image/jpeg", "x-updated-at": String(++t) }, body: new Uint8Array([1]) });
  await new Promise((r) => setTimeout(r, 10));
  ok("补传照片 → 通知 photo（正开着这条的页面重拿照片清单）", notes().some((n) => n.kind === "photo" && n.id === "hub-plain"));
  hubReqs.length = 0;
  await hitH("/api/photo/hub-plain/p1", { method: "DELETE", headers: { ...QC, "x-updated-at": String(++t) } });
  await new Promise((r) => setTimeout(r, 10));
  ok("删照片 → 也通知 photo", notes().some((n) => n.kind === "photo" && n.id === "hub-plain"));
  hubReqs.length = 0; await putH(AG, "struct-agent", "structagent", { structagent: { at: Date.now() } });
  await new Promise((r) => setTimeout(r, 10));
  ok("画图服务心跳 → 不通知", notes().length === 0);
  await putH(AD, "hub-kd-1", "kdoc", { kdoc: { name: "a.pdf" } });
  hubReqs.length = 0;
  await hitH("/api/photo/hub-kd-1/src", { method: "PUT", headers: { ...AD, "content-type": "application/pdf", "x-updated-at": String(++t) }, body: new Uint8Array([1]) });
  await new Promise((r) => setTimeout(r, 10));
  ok("资料文件传完 → 通知 kdoc（file）", notes().some((n) => n.type === "kdoc" && n.file));
  hubReqs.length = 0; await hitH("/api/report/hub-kd-1", { method: "DELETE", headers: AD });
  await new Promise((r) => setTimeout(r, 10));
  ok("删资料 → 通知 kdoc（deleted）", notes().some((n) => n.type === "kdoc" && n.deleted));

  /* Hub 自己的投递规则（WebSocket 收发只能在 Cloudflare 上跑，这里用假的 ctx / 连接测逻辑） */
  const { Hub } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : "./src/worker.js");
  const socks = [];
  const mk = (tag, who) => { const s = { tags: who ? [tag, "u:" + who] : [tag], sent: [], send(x) { this.sent.push(JSON.parse(x)); }, close() {} }; socks.push(s); return s; };
  const ctx = { getWebSockets: (tg) => socks.filter((s) => s.tags.includes(tg)), getTags: (s) => s.tags };
  const hub = new Hub(ctx, {});
  const ad = mk("admin", "boss"), ot = mk("other", "budi"), ot2 = mk("other", "sari"), ag = mk("agent", "@agent");
  const clear = () => socks.forEach((s) => { s.sent = []; });
  hub.notify({ type: "ask", id: "a", from: "admin" });
  ok("提问：管理员页面和服务收到，别的页面收不到", ad.sent.length === 1 && ag.sent.length === 1 && ot.sent.length === 0);
  clear(); hub.notify({ type: "ask", id: "q", from: "qc", owner: "budi" });
  ok("QC 的提问：管理员、提问人、服务收到，别的 QC 收不到", ad.sent.length === 1 && ot.sent.length === 1 && ag.sent.length === 1 && ot2.sent.length === 0);
  clear(); hub.notify({ type: "ask", id: "b", from: "admin", owner: "boss" });
  ok("管理员自己的提问：同一个连接只收一次", ad.sent.length === 1 && ot.sent.length === 0);
  clear(); hub.notify({ type: "kdoc", id: "k", from: "admin" });
  ok("资料：所有页面都收到（所有人能看）", ad.sent.length === 1 && ot.sent.length === 1 && ot2.sent.length === 1 && ag.sent.length === 1);
  clear(); hub.notify({ type: "ask", id: "a", from: "agent" });
  ok("服务自己写的回答：不回推给服务", ag.sent.length === 0 && ad.sent.length === 1);
  clear(); hub.notify({ type: "structjob", id: "j", from: "qc" });
  ok("结构图任务：所有页面 + 服务", ad.sent.length === 1 && ot.sent.length === 1 && ag.sent.length === 1);
  clear(); hub.notify({ type: "struct", id: "s", from: "admin" });
  ok("结构图发布：所有页面 + 服务（问答副本要更新）", ad.sent.length === 1 && ot.sent.length === 1 && ag.sent.length === 1);
  clear(); hub.notify({ type: "oqc", id: "o", from: "qc", at: 123 });
  ok("检验记录：所有页面 + 服务，带 at", ad.sent.length === 1 && ot.sent.length === 1 && ag.sent.length === 1 && ad.sent[0].at === 123 && ag.sent[0].type === "oqc");
  clear(); hub.notify({ type: "struct", id: "s", from: "agent" });
  ok("服务自己写的记录：不回推给服务", ag.sent.length === 0 && ad.sent.length === 1);
  clear(); hub.notify({ kind: "photo", id: "o" });
  ok("照片：所有页面 + 服务", ad.sent[0] && ad.sent[0].kind === "photo" && ot.sent.length === 1 && ag.sent.length === 1 && ag.sent[0].id === "o");
  clear(); hub.webSocketMessage(ag, JSON.stringify({ kind: "ask-progress", id: "a", text: "写到一半" }));
  ok("服务发来的答题进度：只转给管理员", ad.sent.length === 1 && ad.sent[0].text === "写到一半" && ot.sent.length === 0);
  clear(); hub.webSocketMessage(ag, JSON.stringify({ kind: "ask-progress", id: "q", text: "写到一半", owner: "budi" }));
  ok("带 owner 的答题进度：管理员 + 提问人，owner 不往下传", ad.sent.length === 1 && ot.sent.length === 1 && ot2.sent.length === 0 && !("owner" in ot.sent[0]));
  clear(); hub.webSocketMessage(ad, JSON.stringify({ kind: "ask-progress", id: "a", text: "伪造" }));
  ok("页面发来的消息一律不转", ad.sent.length === 0 && ot.sent.length === 0 && ag.sent.length === 0);
  clear(); socks.splice(socks.indexOf(ag), 1); hub.webSocketClose(ag, 1000, "");
  ok("服务断开 → 页面收到离线", ad.sent.some((m) => m.kind === "agent" && m.online === false) && ot.sent.some((m) => m.kind === "agent" && !m.online));
}

console.log("\n— 离线打开：/sw.js 和缓存脚本的行为 —");
{
  const sw = await hit("/sw.js");
  const src = await sw.text();
  ok("/sw.js 不要会话也能拿到", sw.status === 200 && /javascript/.test(sw.headers.get("content-type")));
  ok("/sw.js 是 no-cache（发版后浏览器能发现新脚本）", sw.headers.get("cache-control") === "no-cache");
  ok("应用页带 x-qc-app 头", (await hit("/", auth())).headers.get("x-qc-app") === "1");
  ok("口令页不带 x-qc-app 头", !(await hit("/")).headers.get("x-qc-app"));
  /* 发新版后刷新（2026-12-06）：页面定时读 /app-build.txt。登录了要原样走到静态文件；
     没登录拿到的是口令页（页面那边认不出 16 位十六进制就当没有新版） */
  {
    const saved = env.ASSETS;
    env.ASSETS = { fetch: async (req) => new URL(req.url).pathname === "/app-build.txt"
      ? new Response("0123456789abcdef", { headers: { "content-type": "text/plain" } })
      : new Response("ASSET_HTML", { headers: { "content-type": "text/html" } }) };
    const b = await hit("/app-build.txt", auth());
    ok("登录后 /app-build.txt 走到静态文件，原样回版本号", b.status === 200 && (await b.text()) === "0123456789abcdef");
    const g = await hit("/app-build.txt");
    ok("没登录 /app-build.txt 拿到的不是版本号", !/^[0-9a-f]{16}$/.test((await g.text()).trim()));
    env.ASSETS = saved;
  }

  if (src.includes("registration.unregister")) {
    /* 自我注销版（停用期间）：不能监听 fetch，否则照样可能卡住页面 */
    ok("自我注销版：不接管任何请求", !src.includes('"fetch"'));
  } else {
    /* 在 vm 里跑真的脚本：桩出 self / caches / fetch，模拟有网、断网、会话过期 */
    const { default: vm } = await import("node:vm");
    const mkSW = () => {
      const store = new Map(), handlers = {};
      const st = { net: null, deleted: 0 };
      const caches = {
        async open() { return { put: async (k, r) => { store.set(k, await r.text()); } }; },
        async match(k) { return store.has(k) ? new Response(store.get(k)) : undefined; },
        async delete() { st.deleted++; return store.delete("/"); },
      };
      const self = {
        location: { origin: "https://qc.example.com" },
        addEventListener: (t, fn) => { handlers[t] = fn; },
        skipWaiting() {}, clients: { claim: async () => {} },
      };
      vm.runInNewContext(src, { self, caches, fetch: async () => st.net(), URL, Response, Promise, setTimeout, clearTimeout });
      const nav = async (url, mode = "navigate") => {
        let res = null, waits = [];
        handlers.fetch({
          request: { url, mode, method: "GET" },
          respondWith: (p) => { res = p; },
          waitUntil: (p) => waits.push(p),
        });
        if (!res) return "没接管";
        try { const r = await res; await Promise.all(waits); return await r.text(); }
        catch (e) { return "抛错"; }
      };
      return { st, store, nav };
    };
    const app = () => new Response("APP", { headers: { "x-qc-app": "1" } });
    const gate = () => new Response("GATE");
    const offline = () => { throw new TypeError("Failed to fetch"); };

    const t = mkSW();
    t.st.net = offline;
    ok("从没存过 + 断网 → 照常失败（浏览器断网页）", (await t.nav("https://qc.example.com/")) === "抛错");
    t.st.net = app;
    ok("有网 → 拿网络上的最新页", (await t.nav("https://qc.example.com/?v=3#/fqc")) === "APP");
    ok("  并且存了一份", t.store.get("/") === "APP");
    t.st.net = offline;
    ok("断网 → 打开存着的那份", (await t.nav("https://qc.example.com/")) === "APP");
    ok("/api/* 不接管", (await t.nav("https://qc.example.com/api/index", "cors")) === "没接管");
    ok("照片不接管", (await t.nav("https://qc.example.com/api/photo/a/b.jpg", "no-cors")) === "没接管");
    t.st.net = () => new Response("ERR", { status: 502 });
    ok("服务器出错（502）→ 打开存着的那份，也不把它删掉", (await t.nav("https://qc.example.com/")) === "APP" && t.store.get("/") === "APP");
    { const t2 = mkSW(); t2.st.net = t.st.net; ok("  没存过的照实显示错误页", (await t2.nav("https://qc.example.com/")) === "ERR"); }
    t.st.net = gate;
    ok("会话过期（网络回口令页）→ 显示口令页", (await t.nav("https://qc.example.com/")) === "GATE");
    ok("  并且删掉存着的那份", !t.store.has("/") && t.st.deleted === 1);
    t.st.net = offline;
    ok("  之后断网不能绕过口令打开", (await t.nav("https://qc.example.com/")) === "抛错");
  }
}

console.log("\n— 个人账号：注册 / 登录 / 权限 / 谁建谁改 —");
{
  const envU = { ...env, QC_ADMIN_PASSCODE: "boss7777", QC_VIEWER_PASSCODE: "look7777", QC_INVITE_CODE: "gj668" };
  const call = (path, opts = {}) => worker.fetch(new Request("https://qc.example.com" + path, opts), envU);
  const post = (path, body, ck) => call(path, { method: "POST",
    headers: { "content-type": "application/json", ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(body) });
  const ckOf = (r) => {
    const all = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""];
    const s = all.find((c) => c.startsWith("qc_session=")) || "";
    return s.split(";")[0];
  };
  const cookieVal = (r, name) => {
    const all = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    const s = all.find((c) => c.startsWith(name + "=")) || "";
    return decodeURIComponent(s.split(";")[0].slice(name.length + 1));
  };
  const row = (id) => db.prepare("SELECT created_by, updated_by, created_at FROM reports WHERE id=?").all(id)[0];

  const g = await (await call("/")).text();
  ok("登录页有账号登录 / 注册 / 口令三栏", g.includes('data-tab="in"') && g.includes('data-tab="reg"') && g.includes('data-tab="pc"'));

  /* 注册 */
  let r = await post("/api/register", { invite: "nope", username: "agus", name: "Agus", password: "secret1" });
  ok("邀请码不对 → 403 bad_invite", r.status === 403 && (await r.json()).error === "bad_invite");
  r = await post("/api/register", { invite: "gj668", username: "a b", name: "Agus", password: "secret1" });
  ok("用户名带空格 → 400", r.status === 400 && (await r.json()).error === "bad_username");
  r = await post("/api/register", { invite: "gj668", username: "@qc", name: "X", password: "secret1" });
  ok("用户名不许 @ 开头（跟口令标记分开）", r.status === 400);
  r = await post("/api/register", { invite: "gj668", username: "agus", name: "Agus", password: "123" });
  ok("密码太短 → 400", r.status === 400 && (await r.json()).error === "bad_password");
  r = await post("/api/register", { invite: "gj668", username: "agus", name: "", password: "secret1" });
  ok("姓名空 → 400", r.status === 400 && (await r.json()).error === "bad_name");
  r = await post("/api/register", { invite: "gj668", username: "Agus", name: "Agus Salim", password: "secret1" });
  const agusCk = ckOf(r);
  ok("注册成功 → 200、默认检验员 QC、直接登录", r.status === 200 && (await r.json()).role === "qc" && !!agusCk);
  ok("  下发 qc_who = 用户名|姓名", cookieVal(r, "qc_who") === "Agus|Agus Salim");
  ok("  密码不存原文", !/secret1/.test(JSON.stringify(db.prepare("SELECT pw FROM users").all())));
  r = await post("/api/register", { invite: "gj668", username: "agus", name: "Other", password: "secret2" });
  ok("用户名不分大小写，重复 → 409", r.status === 409);
  r = await post("/api/register", { invite: "test1234", username: "budi", name: "Budi", password: "budipass" });
  ok("口令不能再当邀请码 → 403", r.status === 403 && (await r.json()).error === "bad_invite");
  r = await post("/api/register", { invite: " GJ668 ", username: "budi", name: "Budi", password: "budipass" });
  let budiCk = ckOf(r);
  ok("邀请码不分大小写、去首尾空格", r.status === 200 && !!budiCk);
  r = await worker.fetch(new Request("https://qc.example.com/api/register", { method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ invite: "", username: "zz", name: "Z", password: "zzzzzz" }) }), { ...envU, QC_INVITE_CODE: "" });
  ok("没配邀请码 = 暂停注册 → 403", r.status === 403);

  /* 新账号是检验员：能写记录，但管不了用户 */
  r = await call("/api/report/acc-0", { method: "PUT", headers: { cookie: agusCk, "content-type": "application/json" },
    body: JSON.stringify({ type: "fqc", updatedAt: 1000, payload: {} }) });
  ok("新账号（检验员）写记录 → saved", r.status === 200 && (await r.json()).status === "saved");
  r = await call("/api/me", { headers: { cookie: agusCk } });
  let me = await r.json();
  ok("/api/me 认得出是谁", me.role === "qc" && me.user.username === "Agus" && me.user.name === "Agus Salim");
  r = await call("/api/users", { headers: { cookie: agusCk } });
  ok("检验员看不了用户列表 → 403", r.status === 403);

  /* 登录 */
  r = await post("/api/login", { username: "agus", password: "wrong" });
  ok("密码错 → 401", r.status === 401 && !ckOf(r));
  r = await post("/api/login", { username: "nobody", password: "whatever" });
  ok("没这个用户 → 同样 401", r.status === 401 && (await r.json()).error === "bad_login");
  r = await post("/api/login", { username: "AGUS", password: "secret1" });
  ok("用户名不分大小写登录 → 200", r.status === 200 && !!ckOf(r));

  /* 管理员分配权限 */
  r = await post("/api/login", { passcode: "look7777", role: "viewer" });
  ok("观察者口令登录清掉 qc_who（免得显示上一个账号的名字）", cookieVal(r, "qc_who") === "");
  const bossCk = await acctCookie(envU, "admin");
  r = await call("/api/users", { headers: { cookie: bossCk } });
  const users = (await r.json()).users.filter((u) => !u.username.startsWith("acct"));
  const agus = users.find((u) => u.username === "Agus"), budi = users.find((u) => u.username === "budi");
  ok("管理员看得到用户列表，不含密码", users.length === 2 && !("pw" in agus) && agus.role === "qc");
  r = await post("/api/users/" + budi.id, { role: "nope" }, bossCk);
  ok("乱写角色 → 400", r.status === 400);
  r = await post("/api/users/" + budi.id, { role: "viewer" }, bossCk);
  ok("把 budi 改成观察者 → 200", r.status === 200);
  r = await call("/api/me", { headers: { cookie: budiCk } });
  ok("  budi 不用重登，下一个请求就是观察者", (await r.json()).role === "viewer");
  r = await call("/api/report/acc-1", { method: "PUT", headers: { cookie: budiCk, "content-type": "application/json" },
    body: JSON.stringify({ type: "fqc", updatedAt: 1500, payload: {} }) });
  ok("  观察者写记录 → 403", r.status === 403);
  r = await post("/api/password", { old: "budipass", new: "budipass2" }, budiCk);
  budiCk = ckOf(r) || budiCk;
  ok("  观察者也能改自己的密码", r.status === 200);
  r = await post("/api/users/" + budi.id, { role: "qc" }, bossCk);
  ok("再改回检验员 → 200", r.status === 200);

  /* 谁建谁改 */
  r = await call("/api/report/acc-1", { method: "PUT", headers: { cookie: budiCk, "content-type": "application/json" },
    body: JSON.stringify({ type: "fqc", updatedAt: 2000, payload: { fields: { itemNo: "X" } } }) });
  ok("检验员账号写记录 → saved", r.status === 200 && (await r.json()).status === "saved");
  let rw = row("acc-1");
  ok("  created_by / updated_by = 用户名", rw.created_by === "budi" && rw.updated_by === "budi" && rw.created_at > 0);
  r = await call("/api/report/acc-1", { method: "PUT", headers: { cookie: bossCk, "content-type": "application/json" },
    body: JSON.stringify({ type: "fqc", updatedAt: 3000, payload: { fields: { itemNo: "X2" } } }) });
  rw = row("acc-1");
  ok("  管理员账号再改：updated_by=管理员用户名，created_by 不变", rw.created_by === "budi" && /^acct\d+admin$/.test(rw.updated_by));
  r = await call("/api/report/acc-1", { method: "DELETE", headers: { cookie: bossCk } });
  ok("  删除也记 updated_by", r.status === 200 && /^acct\d+admin$/.test(row("acc-1").updated_by) && row("acc-1").created_by === "budi");
  r = await call("/api/report/acc-2", { method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ type: "fqc", updatedAt: 4000, payload: {} }) });
  ok("默认会话（管理员账号）写的记录 created_by=它的用户名", row("acc-2").created_by === "acct-base");

  /* 能力评分（2026-12-17）：管理员手动打 0–100；列表附近 30 天检验份数（按 created_by 数，删掉的不算） */
  const uOf = async (name) => (await (await call("/api/users", { headers: { cookie: bossCk } })).json()).users.find((u) => u.username === name);
  let ua = await uOf("Agus"), ub = await uOf("budi");
  ok("能力评分：新注册默认 100 分", ua.skill === 100 && ub.skill === 100);
  ok("  近 30 天检验份数：agus 建了 1 份 fqc；budi 那份删了不算", ua.jobs30 === 1 && ub.jobs30 === 0);
  r = await post("/api/users/" + agus.id, { skill: 85 }, bossCk);
  ok("  管理员打 85 分 → 200", r.status === 200 && (await uOf("Agus")).skill === 85);
  r = await post("/api/users/" + agus.id, { skill: 101 }, bossCk);
  ok("  超过 100 → 400 bad_skill", r.status === 400 && (await r.json()).error === "bad_skill");
  r = await post("/api/users/" + agus.id, { skill: 7.5 }, bossCk);
  ok("  小数 → 400", r.status === 400);
  r = await post("/api/users/" + agus.id, { role: "qc" }, bossCk);
  ok("  只改角色不传 skill，分数不动", r.status === 200 && (await uOf("Agus")).skill === 85);
  r = await post("/api/users/" + budi.id, { skill: 90 }, agusCk);
  ok("  检验员改不了别人的分 → 403", r.status === 403);
  r = await call("/api/me", { headers: { cookie: agusCk } });
  ok("  /api/me 带本人的评分（侧边栏显示）", (await r.json()).user.skill === 85);
  r = await post("/api/users/" + agus.id, { skill: null }, bossCk);
  ok("  传 null 清掉评分", r.status === 200 && (await uOf("Agus")).skill === null);
  r = await call("/api/me", { headers: { cookie: agusCk } });
  ok("  清掉后 /api/me 的评分 = null", (await r.json()).user.skill === null);

  /* 重置密码 → 必须先改 */
  r = await post("/api/users/" + budi.id + "/reset", {}, bossCk);
  const temp = (await r.json()).temp;
  ok("重置密码返回临时密码", r.status === 200 && typeof temp === "string" && temp.length === 10);
  r = await call("/api/me", { headers: { cookie: budiCk } });
  ok("  重置后旧会话作废 → 401", r.status === 401);
  r = await post("/api/login", { username: "budi", password: temp });
  const j = await r.json();
  budiCk = ckOf(r);
  ok("  用临时密码登录 → 200 + mustChange", r.status === 200 && j.mustChange === true);
  r = await call("/api/index", { headers: { cookie: budiCk } });
  ok("  没改密码之前别的接口 → 403 must_change", r.status === 403 && (await r.json()).error === "must_change");
  r = await call("/", { headers: { cookie: budiCk } });
  ok("  页面给的是登录页（显示改密码）", (await r.text()).includes('data-pane="chg"'));
  r = await post("/api/password", { old: "wrong", new: "newpass1" }, budiCk);
  ok("  旧密码不对 → 403", r.status === 403);
  r = await post("/api/password", { old: temp, new: "123" }, budiCk);
  ok("  新密码太短 → 400", r.status === 400);
  r = await post("/api/password", { old: temp, new: "newpass1" }, budiCk);
  const budiCk2 = ckOf(r);
  ok("  改好 → 200 并换新 cookie", r.status === 200 && !!budiCk2 && budiCk2 !== budiCk);
  r = await call("/api/index", { headers: { cookie: budiCk2 } });
  ok("  改完正常用", r.status === 200);
  r = await call("/api/index", { headers: { cookie: budiCk } });
  ok("  改密码前那张 cookie 作废", r.status === 401);

  /* 停用 */
  r = await post("/api/users/" + agus.id, { disabled: true }, bossCk);
  ok("停用 agus → 200", r.status === 200);
  r = await call("/api/me", { headers: { cookie: agusCk } });
  ok("  停用后马上进不来", r.status === 401);
  r = await post("/api/login", { username: "agus", password: "secret1" });
  ok("  停用的账号登录 → 403 disabled", r.status === 403 && (await r.json()).error === "disabled");
  await post("/api/users/" + agus.id, { disabled: false }, bossCk);

  /* 管理员账号不能把自己降级 / 停用 / 自己重置 */
  await post("/api/users/" + agus.id, { role: "admin" }, bossCk);
  r = await post("/api/login", { username: "agus", password: "secret1" });
  const agusAdm = ckOf(r);
  r = await call("/api/users", { headers: { cookie: agusAdm } });
  ok("管理员账号也能管用户", r.status === 200);
  r = await post("/api/users/" + agus.id, { role: "viewer" }, agusAdm);
  ok("  不能把自己降级", r.status === 400 && (await r.json()).error === "self");
  r = await post("/api/users/" + agus.id, { disabled: true }, agusAdm);
  ok("  不能停用自己", r.status === 400);
  r = await post("/api/users/" + agus.id + "/reset", {}, agusAdm);
  ok("  不能重置自己（自己的用改密码）", r.status === 400);
  r = await post("/api/users/" + budi.id, { name: "Budi Santoso" }, agusAdm);
  ok("  能改别人的姓名", r.status === 200);

  /* 连续输错锁定 */
  for (let i = 0; i < 5; i++) await post("/api/login", { username: "budi", password: "bad" + i });
  r = await post("/api/login", { username: "budi", password: "newpass1" });
  ok("连续输错 5 次 → 锁定，密码对也 429", r.status === 429 && (await r.json()).retryAfter > 0);
  db.prepare("UPDATE users SET lock_until=0").run();
  r = await post("/api/login", { username: "budi", password: "newpass1" });
  ok("  过了锁定时间就能登", r.status === 200);

  /* 伪造令牌 */
  const forged = agusAdm.replace(/u~([0-9a-f]{16})/, "u~" + budi.id);
  r = await call("/api/me", { headers: { cookie: forged } });
  ok("改令牌里的用户 id → 401（签名不对）", r.status === 401);
}

console.log("\n— 主管理员 —");
{
  const envO = { ...env, QC_ADMIN_PASSCODE: "boss5555", QC_INVITE_CODE: "gj668", QC_OWNER: "Owner1" };
  const call = (path, opts = {}) => worker.fetch(new Request("https://qc.example.com" + path, opts), envO);
  const post = (path, body, ck) => call(path, { method: "POST",
    headers: { "content-type": "application/json", ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(body) });
  const ckOf = (r) => ((r.headers.getSetCookie ? r.headers.getSetCookie() : []).find((c) => c.startsWith("qc_session=")) || "").split(";")[0];
  const reg = async (u) => ckOf(await post("/api/register", { invite: "gj668", username: u, name: u, password: "pass" + u }));
  const ownerCk = await reg("owner1"), a2Ck = await reg("admin2"), q3Ck = await reg("qc3");
  const boss = await acctCookie(envO, "admin");      // 不是主管理员的管理员
  const list = async (ck) => (await (await call("/api/users", { headers: { cookie: ck } })).json());
  let L = await list(boss);
  const id = (u) => L.users.find((x) => x.username === u).id;
  ok("列表标出主管理员（用户名不分大小写）", L.ownerSet && L.users.find((x) => x.username === "owner1").owner === true);
  ok("  普通管理员不是主管理员", L.meOwner === false);
  /* 先用口令管理员把 owner1 升成管理员 —— 规则 ② 下口令管理员不能任免管理员 */
  let r = await post("/api/users/" + id("owner1"), { role: "admin" }, boss);
  ok("普通管理员不能动主管理员 → 403 owner", r.status === 403 && (await r.json()).error === "owner");
  /* 测试库里直接把 owner1 设成管理员（线上是 manianwei 本来就是管理员） */
  db.prepare("UPDATE users SET role='admin' WHERE username='owner1'").run();
  r = await post("/api/users/" + id("admin2"), { role: "admin" }, boss);
  ok("普通管理员不能把人设成管理员 → 403 owner_only", r.status === 403 && (await r.json()).error === "owner_only");
  r = await post("/api/users/" + id("admin2"), { role: "admin" }, ownerCk);
  ok("主管理员能把人设成管理员", r.status === 200);
  L = await list(ownerCk);
  ok("  主管理员看列表时 meOwner=true", L.meOwner === true);
  const a2 = ckOf(await post("/api/login", { username: "admin2", password: "passadmin2" }));
  r = await post("/api/users/" + id("owner1"), { disabled: true }, a2);
  ok("别的管理员停用主管理员 → 403 owner", r.status === 403);
  r = await post("/api/users/" + id("owner1"), { role: "qc" }, a2);
  ok("别的管理员降级主管理员 → 403", r.status === 403);
  r = await post("/api/users/" + id("owner1") + "/reset", {}, a2);
  ok("别的管理员重置主管理员密码 → 403", r.status === 403);
  r = await post("/api/users/" + id("owner1") + "/reset", {}, boss);
  ok("普通管理员也重置不了主管理员", r.status === 403);
  r = await post("/api/users/" + id("qc3"), { role: "admin" }, a2);
  ok("别的管理员不能提拔管理员", r.status === 403 && (await r.json()).error === "owner_only");
  r = await post("/api/users/" + id("qc3"), { role: "viewer" }, a2);
  ok("别的管理员能在检验员 / 观察者之间调整普通账号", r.status === 200);
  r = await post("/api/users/" + id("qc3"), { disabled: true }, a2);
  ok("  也能停用普通账号", r.status === 200);
  r = await post("/api/users/" + id("qc3") + "/reset", {}, a2);
  ok("  也能重置普通账号密码", r.status === 200);
  r = await post("/api/users/" + id("admin2"), { disabled: true }, boss);
  ok("口令管理员不能停用管理员账号", r.status === 403);
  r = await post("/api/users/" + id("admin2") + "/reset", {}, boss);
  ok("口令管理员不能重置管理员密码", r.status === 403);
  r = await post("/api/users/" + id("admin2"), { role: "qc" }, ownerCk);
  ok("主管理员能撤掉管理员", r.status === 200);
  r = await post("/api/users/" + id("owner1"), { role: "qc" }, ownerCk);
  ok("主管理员也不能把自己降级（self）", r.status === 400);
  /* 没配 QC_OWNER：回到原来管理员之间都能改 */
  r = await worker.fetch(new Request("https://qc.example.com/api/users/" + id("qc3"), { method: "POST",
    headers: { "content-type": "application/json", cookie: boss }, body: JSON.stringify({ role: "admin" }) }), { ...envO, QC_OWNER: "" });
  ok("没配主管理员时口令管理员照旧能任免", r.status === 200);
}

console.log("\n— 用 Google 登录 —");
{
  const envG = { ...env, QC_INVITE_CODE: "gj668", GOOGLE_CLIENT_ID: "cid.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "gsecret" };
  const call = (path, opts = {}, e = envG) => worker.fetch(new Request("https://qc.example.com" + path, opts), e);
  const cookiesOf = (r) => (r.headers.getSetCookie ? r.headers.getSetCookie() : []);
  const ck = (r, name) => (cookiesOf(r).find((c) => c.startsWith(name + "=")) || "").split(";")[0];
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const realFetch = globalThis.fetch;
  let tokenReq = null;
  const fakeGoogle = (claims) => {
    globalThis.fetch = async (u, init) => {
      if (String(u).startsWith("https://oauth2.googleapis.com/token")) {
        tokenReq = { url: String(u), body: String(init.body) };
        return new Response(JSON.stringify({ id_token: "e30." + b64u(claims) + ".sig", access_token: "x" }),
                            { headers: { "content-type": "application/json" } });
      }
      return realFetch(u, init);
    };
  };
  const claimsFor = (sub, email, extra = {}) => ({ iss: "https://accounts.google.com", aud: envG.GOOGLE_CLIENT_ID,
    sub, email, email_verified: true, name: "Agus Salim", exp: Math.floor(Date.now() / 1000) + 600, ...extra });
  /* 走一遍 start → callback，返回 callback 的响应 */
  const roundTrip = async (claims) => {
    const s = await call("/api/oauth/google/start");
    const st = ck(s, "qc_gstate");
    const state = new URL(s.headers.get("location")).searchParams.get("state");
    fakeGoogle(claims);
    try {
      return await call("/api/oauth/google/callback?code=abc&state=" + encodeURIComponent(state), { headers: { cookie: st } });
    } finally { globalThis.fetch = realFetch; }
  };

  let r = await call("/login-art/l1.webp");
  ok("登录页产品图不用登录就能拿到（image/webp）", r.status === 200 && r.headers.get("content-type") === "image/webp" && (await r.arrayBuffer()).byteLength > 1000);
  r = await call("/login-art/nope.webp");
  ok("  没有的图 → 404", r.status === 404);
  r = await call("/privacy");
  ok("隐私说明不用登录就能打开（Google 品牌页要链接）", r.status === 200 && (await r.text()).includes("Privacy Notice"));
  r = await call("/");
  const gateHtml = await r.text();
  ok("配好 Google → 登录页显示 Google 按钮", gateHtml.includes('data-google="1"'));
  ok("登录页有 EN / 中文 / ID 切换", ['data-lang="en"', 'data-lang="zh"', 'data-lang="id"'].every((s) => gateHtml.includes(s)));
  /* 登录页脚本写在 worker.js 的模板字符串里，反斜杠会被吃掉：发到浏览器的脚本里不能出现
     被吃坏的正则（2026-11-21 出过：/\s+/ 变成 /s+/，带字母 s 的句子全翻不过去） */
  {
    const js = (gateHtml.match(/<script>([\s\S]*?)<\/script>/g) || []).join("\n");
    ok("登录页脚本里没有被吃掉反斜杠的 /s+/ 正则", !/\/\^?s[+*]/.test(js));
    let syntaxOk = true; try { new Function(js.replace(/<\/?script>/g, "")); } catch (_) { syntaxOk = false; }
    ok("登录页脚本语法正确", syntaxOk);
  }
  r = await call("/", {}, { ...envG, GOOGLE_CLIENT_SECRET: "" });
  ok("没配密钥 → 不显示 Google 按钮", (await r.text()).includes('data-google=""'));
  r = await call("/api/oauth/google/start", {}, { ...envG, GOOGLE_CLIENT_SECRET: "" });
  ok("没配密钥时点了也只是回登录页报错", r.status === 302 && r.headers.get("location") === "/?gerr=off");

  r = await call("/api/oauth/google/start");
  const loc = new URL(r.headers.get("location"));
  ok("start → 跳 Google，带客户端 ID、回调地址、state", r.status === 302 && loc.host === "accounts.google.com" &&
     loc.searchParams.get("client_id") === envG.GOOGLE_CLIENT_ID &&
     loc.searchParams.get("redirect_uri") === "https://qc.example.com/api/oauth/google/callback" &&
     loc.searchParams.get("scope") === "openid email profile" && !!loc.searchParams.get("state"));
  ok("  state cookie 是 HttpOnly", /HttpOnly/.test(cookiesOf(r).join(";")) && !!ck(r, "qc_gstate"));

  r = await call("/api/oauth/google/callback?code=abc&state=zzz");
  ok("callback 没有 state cookie → 回登录页 gerr=state", r.status === 302 && r.headers.get("location") === "/?gerr=state");
  r = await call("/api/oauth/google/callback?error=access_denied&state=zzz");
  ok("在 Google 那边点了取消 → gerr=denied", r.headers.get("location") === "/?gerr=denied");

  r = await roundTrip(claimsFor("g-111", "agus.salim@gmail.com", { aud: "someone-else" }));
  ok("id_token 的 aud 不是我们的客户端 → gerr=failed", r.headers.get("location") === "/?gerr=failed");
  ok("  换令牌时带上了客户端密钥和回调地址", /client_secret=gsecret/.test(tokenReq.body) &&
     tokenReq.body.includes(encodeURIComponent("https://qc.example.com/api/oauth/google/callback")));

  r = await roundTrip(claimsFor("g-111", "agus.salim@gmail.com"));
  const pend = ck(r, "qc_gpend");
  ok("没绑过的 Google 账号 → 回登录页填邀请码", r.headers.get("location") === "/?google=join" && !!pend && !ck(r, "qc_session"));
  r = await call("/api/oauth/google/pending", { headers: { cookie: pend } });
  let j = await r.json();
  ok("  pending 拿得到邮箱和姓名", j.email === "agus.salim@gmail.com" && j.name === "Agus Salim");
  r = await call("/api/oauth/google/pending", { headers: { cookie: pend.replace(/.$/, (c) => (c === "A" ? "B" : "A")) } });
  ok("  改过的待注册 cookie 不认", r.status === 404);
  const join = (body, c = pend) => call("/api/oauth/google/join", { method: "POST",
    headers: { "content-type": "application/json", cookie: c }, body: JSON.stringify(body) });
  r = await join({ invite: "nope", name: "Agus Salim" });
  ok("  邀请码不对 → 403", r.status === 403);
  r = await join({ invite: "GJ668", name: "Agus Salim" });
  j = await r.json();
  const gck = ck(r, "qc_session");
  ok("  邀请码对 → 建号并登录（检验员）", r.status === 200 && j.role === "qc" && j.username === "agus.salim" && !!gck);
  const urow = db.prepare("SELECT username,email,google_sub,pw,role FROM users WHERE google_sub='g-111'").all()[0];
  ok("  存了邮箱和 Google 编号，没有密码", urow && urow.email === "agus.salim@gmail.com" && urow.pw === "!");
  r = await join({ invite: "gj668", name: "Agus Salim" });
  ok("  同一个 Google 账号再点一次注册 → 直接登录，不建第二个号",
     r.status === 200 && db.prepare("SELECT COUNT(*) n FROM users WHERE google_sub='g-111'").all()[0].n === 1);

  r = await call("/api/me", { headers: { cookie: gck } });
  j = await r.json();
  ok("/api/me：Google 账号、还没有密码", j.user.google === true && j.user.hasPassword === false && j.user.email === "agus.salim@gmail.com");
  r = await call("/api/login", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "agus.salim", password: "" }) });
  ok("没设密码的 Google 账号，用户名 + 空密码登不进", r.status === 401);

  r = await roundTrip(claimsFor("g-111", "agus.salim@gmail.com"));
  ok("已绑的 Google 账号再来 → 直接进系统", r.headers.get("location") === "/" && !!ck(r, "qc_session"));

  r = await call("/api/password", { method: "POST", headers: { "content-type": "application/json", cookie: gck },
    body: JSON.stringify({ new: "batam2026" }) });
  const gck2 = ck(r, "qc_session");
  ok("没有密码的人设密码不用填旧密码", r.status === 200 && !!gck2);
  r = await call("/api/login", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "agus.salim", password: "batam2026" }) });
  ok("  设好之后用户名 + 密码也能登（国内打不开 Google 时用）", r.status === 200);
  r = await call("/api/password", { method: "POST", headers: { "content-type": "application/json", cookie: gck2 },
    body: JSON.stringify({ new: "other123" }) });
  ok("  有了密码之后再改，就要旧密码了", r.status === 403);

  r = await roundTrip(claimsFor("g-222", "agus.salim@company.co.id", { name: "Agus Two" }));
  r = await join({ invite: "gj668", name: "Agus Two" }, ck(r, "qc_gpend"));
  ok("邮箱前半截撞名 → 用户名自动加 2", (await r.json()).username === "agus.salim2");

  db.prepare("UPDATE users SET disabled=1 WHERE google_sub='g-111'").run();
  const uid = db.prepare("SELECT id FROM users WHERE google_sub='g-111'").all()[0].id;
  r = await roundTrip(claimsFor("g-111", "agus.salim@gmail.com"));
  ok("停用的 Google 账号 → gerr=disabled", r.headers.get("location") === "/?gerr=disabled");
  r = await roundTrip(claimsFor("g-333", "x@gmail.com", { email_verified: false }));
  ok("邮箱没验证过的 Google 账号 → 不收", r.headers.get("location") === "/?gerr=unverified");

  r = await call("/api/users", { headers: { cookie: await acctCookie(envG, "admin") } });
  const lst = (await r.json()).users;
  const gu = lst.find((u) => u.id === uid);
  ok("用户列表带邮箱、标出 Google 账号，不给 google_sub", gu && gu.email === "agus.salim@gmail.com" && gu.google === true && !("google_sub" in gu));
}

console.log("\n— 首页天气 /api/wx（机场实测 + BMKG + Open-Meteo）—");
{
  const { combineWx, metarWmo } = await import("./src/weather.js");
  const NOW = Date.parse("2026-11-30T03:10:00Z");            /* 巴淡岛 10:10 */
  const metar = [{ obsTime: Date.parse("2026-11-30T03:00:00Z") / 1000, temp: 25, dewp: 25, wdir: 230, wspd: 8, wxString: "-RA", cover: "SCT" }];
  const slot = (iso, t, w, tp = 0.2) => ({ datetime: iso, t, hu: 88, ws: 8.5, wd_deg: 245, weather: w, tp });
  const bmkg = { data: [{ cuaca: [[slot("2026-11-30T03:00:00Z", 27, 17), slot("2026-11-30T06:00:00Z", 30, 10, 1.4), slot("2026-11-30T09:00:00Z", 28, 3)]] }] };
  const om = { utc_offset_seconds: 25200, current: { time: "2026-11-30T10:00", temperature_2m: 28.8, relative_humidity_2m: 79, apparent_temperature: 34.4,
               precipitation: 0, precipitation_probability: 71, uv_index: 6, weather_code: 3, wind_speed_10m: 6.6, wind_direction_10m: 233 },
               daily: { temperature_2m_max: [31], temperature_2m_min: [24] } };
  let w = combineWx(metar, bmkg, om, NOW);
  ok("机场在下小雨 → 显示小雨（不是 Open-Meteo 的阴天）", w.current.weather_code === 61 && w.src.now === "metar");
  ok("温度、湿度、风用实测（25℃、露点相同 = 100%、8 节 ≈ 15 km/h）",
     w.current.temperature_2m === 25 && w.current.relative_humidity_2m === 100 && w.current.wind_speed_10m === 15);
  ok("今天最低～最高取 BMKG，并把实测当前温度算进去（25～30）",
     w.daily.temperature_2m_min[0] === 25 && w.daily.temperature_2m_max[0] === 30 && w.src.hilo === "bmkg");
  ok("降雨概率、紫外线照旧取 Open-Meteo", w.current.precipitation_probability === 71 && w.current.uv_index === 6 && w.src.extra === "om");
  ok("数据时间 = 机场报文时间", w.dataAt === Date.parse("2026-11-30T03:00:00Z"));
  ok("预计降水取 BMKG 还没过去的最近一档（06:00Z 那档 1.4 mm）", w.current.precip_3h === 1.4 && w.src.rain === "bmkg");
  {
    /* 2026-12-03 用户报晚上 11 点「今天 27～27℃」：BMKG 今天只剩一档。过去的时段用今天的机场实测补齐 */
    const N23 = Date.parse("2026-12-03T16:05:00Z");          /* 巴淡岛 23:05 */
    const obs = (iso, t) => ({ obsTime: Date.parse(iso) / 1000, temp: t, dewp: 25, wdir: 10, wspd: 5, wxString: "", cover: "FEW" });
    const m24 = [obs("2026-12-03T16:00:00Z", 27), obs("2026-12-03T06:00:00Z", 34), obs("2026-12-02T23:00:00Z", 26.5),
                 obs("2026-12-02T16:30:00Z", 22)];                 /* 最后一份是昨天 23:30，不算 */
    const b1 = { data: [{ cuaca: [[slot("2026-12-03T15:00:00Z", 30, 3), slot("2026-12-03T16:30:00Z", 27, 3)],
                                   [slot("2026-12-03T18:00:00Z", 25, 3)]] }] };   /* 15:00Z 已过去：有实测时不用；18:00Z 是明天 */
    const w23 = combineWx(m24, b1, om, N23);
    ok("晚上 11 点：今天最低～最高 = 今天的机场实测 + BMKG 今天还没到的档（26.5～34，不是 27～27）",
       w23.daily.temperature_2m_min[0] === 26.5 && w23.daily.temperature_2m_max[0] === 34 && w23.src.hilo === "bmkg",
       JSON.stringify(w23.daily));
    const w23b = combineWx(m24, { data: [{ cuaca: [[slot("2026-12-03T18:00:00Z", 25, 3)]] }] }, om, N23);
    ok("BMKG 今天一档都不剩 → 只用实测（BMKG 拉到了，hilo 仍记 bmkg，页面不会 3 分钟重取）",
       w23b.daily.temperature_2m_min[0] === 26.5 && w23b.daily.temperature_2m_max[0] === 34 && w23b.src.hilo === "bmkg");
    const w23c = combineWx(m24, null, om, N23);
    ok("BMKG 没拉到 → 今天最低最高只用实测（hilo=metar）",
       w23c.daily.temperature_2m_min[0] === 26.5 && w23c.daily.temperature_2m_max[0] === 34 && w23c.src.hilo === "metar");
  }
  w = combineWx([{ ...metar[0], obsTime: Date.parse("2026-11-30T01:00:00Z") / 1000 }], bmkg, om, NOW);
  ok("机场报文超过 90 分钟 → 现在退回 BMKG 当前这一档（雷阵雨 27℃）",
     w.src.now === "bmkg" && w.current.weather_code === 95 && w.current.temperature_2m === 27);
  w = combineWx(null, null, om, NOW);
  ok("机场和 BMKG 都拉不到 → 整份用 Open-Meteo", w.src.now === "om" && w.src.hilo === "om" && w.current.temperature_2m === 28.8);
  ok("三家都拉不到 → null", combineWx(null, null, null, NOW) === null);
  ok("METAR 现象：雷暴 / 阵雨 / 附近雷暴不算本站 / 多云",
     metarWmo("TSRA") === 95 && metarWmo("-SHRA") === 80 && metarWmo("VCTS", "BKN") === 2 && metarWmo("", "OVC") === 3);

  /* 把「现在」固定到当天雅加达时间中午：下面的预报是现在前后各 20 分钟两格，半夜 0 点前后跑会分到两天，
     当天最高最低少一格，测试就红、发布被拦（2026-12-29） */
  const realNow = Date.now, noon = Math.floor(realNow() / 86400e3) * 86400e3 + 5 * 3600e3, t00 = realNow();
  Date.now = () => noon + (realNow() - t00);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const s = String(u.url || u);
    const body = s.includes("aviationweather") ? [{ ...metar[0], obsTime: Math.floor(Date.now() / 1000) - 600 }]
      : s.includes("bmkg") ? bmkg : s.includes("open-meteo") ? om : null;
    return new Response(JSON.stringify(body), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
  };
  try {
    let r = await hit("/api/wx");
    ok("没登录 → 401", r.status === 401);
    r = await hit("/api/wx", { headers: { cookie: await acctCookie(env, "qc") } });
    const j = await r.json();
    ok("登录后拿到合好的天气，带来源", r.status === 200 && j.src && j.src.now === "metar" && j.current.weather_code === 61);

    /* BMKG 限流（2026-12-03）：模块带不同查询串 = 新起的 isolate，内存是空的 */
    let bmkgHits = 0, bmkg429 = false;
    const iso8 = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
    const bmkgToday = { data: [{ cuaca: [[slot(iso8(Date.now() - 20 * 60e3), 27, 17), slot(iso8(Date.now() + 20 * 60e3), 31, 3)]] }] };
    globalThis.fetch = async (u) => {
      const s = String(u.url || u);
      if (s.includes("bmkg")) { bmkgHits++; if (bmkg429) return new Response("{}", { status: 429 }); }
      const body = s.includes("aviationweather") ? [{ ...metar[0], obsTime: Math.floor(Date.now() / 1000) - 600 }]
        : s.includes("bmkg") ? bmkgToday : s.includes("open-meteo") ? om : null;
      return new Response(JSON.stringify(body), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
    };
    const r2 = { m: new Map(), async get(k) { const v = this.m.get(k); return v ? { arrayBuffer: async () => new TextEncoder().encode(v).buffer } : null; },
                 async put(k, v) { this.m.set(k, String(v)); } };
    const iso = async (n) => (await import("./src/weather.js?iso" + n)).apiWeather;
    let wj = await (await (await iso(1))({ PHOTOS: r2 })).json();
    ok("拉到 BMKG 后存一份到 R2", bmkgHits === 1 && r2.m.has("__wx/bmkg.json") && wj.src.hilo === "bmkg");
    wj = await (await (await iso(2))({ PHOTOS: r2 })).json();
    ok("新 isolate：R2 里那份不到一小时 → 不再去拉 BMKG", bmkgHits === 1 && wj.src.hilo === "bmkg" && !wj.err);
    const sv = JSON.parse(r2.m.get("__wx/bmkg.json")); sv.at -= 2 * 3600e3; r2.m.set("__wx/bmkg.json", JSON.stringify(sv));
    bmkg429 = true;
    wj = await (await (await iso(3))({ PHOTOS: r2 })).json();
    ok("BMKG 回 429：只撞一次不重试，用 R2 里 6 小时内的上一份，最低最高照常",
       bmkgHits === 2 && wj.src.hilo === "bmkg" && /429/.test(wj.err && wj.err.bmkg || ""), JSON.stringify(wj.err));
    sv.at -= 5 * 3600e3; r2.m.set("__wx/bmkg.json", JSON.stringify(sv));
    wj = await (await (await iso(4))({ PHOTOS: r2 })).json();
    ok("上一份也超过 6 小时 → 不用，最低最高退回 Open-Meteo", wj.src.hilo !== "bmkg" && bmkgHits === 3);
  } finally { globalThis.fetch = realFetch; Date.now = realNow; }
}

console.log("\n— 版本闸：两台设备同时推同一条、照片比新旧（2026-12-05 架构检查第 1、2 项）—");
{
  /* 记录那条的毛病出在「先查、隔一次 D1 往返、再写」。同步的 D1 桩里查和写之间插不进别人，
     所以包一层会延迟的：让旧的那次先查、写得慢，新的那次后出发、先落库。 */
  const lag = (ms) => new Promise((r) => setTimeout(r, ms));
  let delayFor = () => 0;
  const slowDB = { prepare(sql) {
    const mk = (args) => ({
      async run() { await lag(delayFor(sql, args)); return DB.prepare(sql).bind(...args).run(); },
      async first() { await lag(delayFor(sql, args)); return DB.prepare(sql).bind(...args).first(); },
      async all() { await lag(delayFor(sql, args)); return DB.prepare(sql).bind(...args).all(); },
    });
    return { bind: (...a) => mk(a), ...mk([]) };
  } };
  const envS = { ...env, DB: slowDB };
  const hitS = (path, opts = {}) => worker.fetch(new Request("https://qc.example.com" + path, opts), envS);
  const QA = { cookie: await acctCookie(env, "qc") }, QB = { cookie: await acctCookie(env, "qc") };
  const AD = { cookie: await acctCookie(env, "admin") };
  const putR = (h, id, at, locked, f = hitS) => f("/api/report/" + id, { method: "PUT",
    headers: { "content-type": "application/json", ...h },
    body: JSON.stringify({ type: "oqc", updatedAt: at, payload: { fields: { itemNo: "v" + at }, locked: locked ? at : 0 } }) });
  const rowR = (id) => db.prepare("SELECT updated_at, locked, payload FROM reports WHERE id=?").get(id);
  const T = Date.now() - 600000;
  /* 旧的那次（B，T+30s）写入那句晚 80ms 落库；新的那次（A，T+59s）晚 10ms 出发 */
  const slowOld = (sql, a) => /^\s*INSERT INTO reports/.test(sql) && a[4] === T + 30000 ? 80 : 2;

  await putR(QA, "vg-r1", T, false);
  delayFor = slowOld;
  const [rb, ra] = await Promise.all([putR(QB, "vg-r1", T + 30000, false),
                                      lag(10).then(() => putR(QA, "vg-r1", T + 59000, true))]);
  delayFor = () => 0;
  const r1 = rowR("vg-r1"), jb = await rb.json();
  ok("同时推：新的「提交并锁定」先落库、旧的那次后到 → 库里仍是新版本、仍锁定",
     r1.updated_at === T + 59000 && r1.locked === 1, JSON.stringify({ at: r1.updated_at - T, locked: r1.locked }));
  ok("  新的那次回 saved", ra.status === 200 && (await ra.json()).status === "saved");
  ok("  旧的那次不再回 saved：已锁 → 403 locked（客户端按「已提交锁定」拉服务端那份）",
     rb.status === 403 && jb.error === "locked" && jb.serverUpdatedAt === T + 59000, rb.status + " " + JSON.stringify(jb));

  await putR(QA, "vg-r2", T, false);
  delayFor = slowOld;
  const [sb, sa] = await Promise.all([putR(QB, "vg-r2", T + 30000, false),
                                      lag(10).then(() => putR(QA, "vg-r2", T + 59000, false))]);
  delayFor = () => 0;
  const r2 = rowR("vg-r2"), js = await sb.json();
  ok("同时推（都没锁）：旧的后到 → 库里仍是新的内容", r2.updated_at === T + 59000 &&
     JSON.parse(r2.payload).fields.itemNo === "v" + (T + 59000) && (await sa.json()).status === "saved");
  ok("  旧的那次回 stale、带服务器版本（客户端拉服务端那份、报「已被其他人修改」）",
     js.status === "stale" && js.serverUpdatedAt === T + 59000, JSON.stringify(js));
  ok("同一版本重推（网络重试）→ 仍是 saved", (await (await putR(QA, "vg-r2", T + 59000, false)).json()).status === "saved");

  /* 管理员不受锁限制：QC 锁定跟管理员更新的一版同时到，管理员那版照样落库 */
  await putR(QA, "vg-r3", T, false);
  delayFor = (sql, a) => /^\s*INSERT INTO reports/.test(sql) && a[4] === T + 60000 ? 80 : 2;
  const [ma] = await Promise.all([putR(AD, "vg-r3", T + 60000, false),
                                  lag(10).then(() => putR(QA, "vg-r3", T + 40000, true))]);
  delayFor = () => 0;
  ok("管理员更新的一版跟 QC 锁定同时到 → 管理员那版落库（锁不挡管理员）",
     (await ma.json()).status === "saved" && rowR("vg-r3").updated_at === T + 60000 && rowR("vg-r3").locked === 0);

  /* ── 照片 ── */
  await putR(QA, "vg-p", T, false, hit);
  const ph = (h, at, body, slot = "s1", m = "PUT", id = "vg-p") => hit("/api/photo/" + id + "/" + slot, { method: m,
    headers: { ...h, "content-type": "image/jpeg", ...(at != null ? { "x-updated-at": String(at) } : {}) },
    ...(m === "PUT" ? { body: Buffer.from(body) } : {}) });
  const prow = (slot = "s1", id = "vg-p") => db.prepare("SELECT updated_at, size, deleted FROM photos WHERE report_id=? AND slot=?").get(id, slot);
  const bytes = (slot = "s1", id = "vg-p") => { const o = store.get(id + "/" + slot + ".jpg"); return o ? o.buf.toString() : null; };

  ok("新照片（T+50s）→ saved", (await (await ph(QA, T + 50000, "NEW")).json()).status === "saved");
  ok("  R2 对象上记着这张的版本", store.get("vg-p/s1.jpg").meta.at === String(T + 50000));
  const st = await ph(QB, T + 20000, "OLD"), sj = await st.json();
  ok("旧照片（T+20s）后到 → 200 stale，不写", st.status === 200 && sj.status === "stale" && sj.serverUpdatedAt === T + 50000, JSON.stringify(sj));
  ok("  回包不带 updatedAt（没升级的页面会记成自己的旧戳，下次打开自己重下）", !("updatedAt" in sj));
  ok("  R2 里还是新的那张，D1 版本没倒退", bytes() === "NEW" && prow().updated_at === T + 50000);
  ok("同一版本重传（网络重试）→ saved", (await (await ph(QA, T + 50000, "NEW")).json()).status === "saved");
  ok("更新的版本 → saved，盖掉", (await (await ph(QB, T + 70000, "NEWER")).json()).status === "saved" &&
     bytes() === "NEWER" && prow().updated_at === T + 70000);
  store.get("vg-p/s1.jpg").meta = {};
  ok("老照片（R2 上没记版本）→ 照样按 D1 那一行比", (await (await ph(QA, T + 60000, "OLD2")).json()).status === "stale" && bytes() === "NEWER");

  ok("删除不带版本（老页面 / 画图服务）→ 照原样删", (await (await ph(QA, null, "", "s1", "DELETE")).json()).status === "deleted" &&
     !store.has("vg-p/s1.jpg") && prow().deleted === 1);
  ok("删了的格子：比墓碑旧的照样收（删了再重拍，设备钟慢也不丢照片）",
     (await (await ph(QA, T + 1000, "RESHOT")).json()).status === "saved" && bytes() === "RESHOT" && prow().deleted === 0);
  const ds = await (await ph(QB, T + 500, "", "s1", "DELETE")).json();
  ok("删除带的版本比服务器那张旧（别的设备之后重拍过）→ stale，不删", ds.status === "stale" && ds.serverUpdatedAt === T + 1000 &&
     bytes() === "RESHOT" && prow().deleted === 0, JSON.stringify(ds));
  ok("删除带的版本不旧 → deleted", (await (await ph(QB, T + 2000, "", "s1", "DELETE")).json()).status === "deleted" &&
     !store.has("vg-p/s1.jpg") && prow().deleted === 1);

  /* 查完到写之间别人写过这一格：R2 条件写入落空，重查。beforePut 在 put 之前插一脚（模拟别人那次的
     字节已经进了 R2、D1 那一行还没写） */
  await ph(QA, T + 100000, "BASE", "s2");
  beforePut = async (key) => { await PHOTOS.put(key, Buffer.from("THEIRS"), { customMetadata: { at: String(T + 130000) } }); };
  const c1 = await (await ph(QB, T + 120000, "MINE", "s2")).json();
  ok("查完之后别人写进了更新的一张 → 条件写入落空、重查 → stale，R2 留别人那张",
     c1.status === "stale" && bytes("s2") === "THEIRS", JSON.stringify(c1));
  beforePut = async (key) => { await PHOTOS.put(key, Buffer.from("OLDER"), { customMetadata: { at: String(T + 110000) } }); };
  const c2 = await (await ph(QB, T + 140000, "MINE2", "s2")).json();
  ok("查完之后别人写进了更旧的一张 → 重查后照写，字节和版本对得上",
     c2.status === "saved" && bytes("s2") === "MINE2" && prow("s2").updated_at === T + 140000 &&
     store.get("vg-p/s2.jpg").meta.at === String(T + 140000), JSON.stringify(c2));

  /* 慢网：图还在收（body 没读完）的时候，别的设备往这个原来空着的格子写进了一张。收完图必须重查，
     不能拿收图之前那次「格子是空的」去做写入判断 —— 那样会无条件写、把别人那张的字节盖掉 */
  const slowPut = (at, txt, slot) => {
    let sent = false;
    const body = new ReadableStream({ async pull(c) {
      if (sent) { c.close(); return; }
      sent = true;
      await PHOTOS.put("vg-p/" + slot + ".jpg", Buffer.from("FAST"), { customMetadata: { at: String(T + 400000) } });
      db.prepare("INSERT INTO photos (report_id,slot,updated_at,size,deleted) VALUES ('vg-p',?,?,4,0)").run(slot, T + 400000);
      c.enqueue(new TextEncoder().encode(txt));
    } }, { highWaterMark: 0 });   /* 0：有人读才拉。默认 1 的话流一建好就先拉一次，「别人写入」会跑到收图之前 */
    return worker.fetch(new Request("https://qc.example.com/api/photo/vg-p/" + slot, { method: "PUT", body, duplex: "half",
      headers: { ...QA, "content-type": "image/jpeg", "x-updated-at": String(at) } }), env);
  };
  const sp1 = await (await slowPut(T + 350000, "SLOW", "s4")).json();
  ok("空格子、收图期间别人写进了更新的一张 → 收完重查 → stale，R2 留别人那张",
     sp1.status === "stale" && bytes("s4") === "FAST" && prow("s4").updated_at === T + 400000, JSON.stringify(sp1) + " " + bytes("s4"));
  const sp2 = await (await slowPut(T + 450000, "SLOW", "s5")).json();
  ok("  这次的更新 → 收完重查后按条件写入盖掉，字节和版本对得上",
     sp2.status === "saved" && bytes("s5") === "SLOW" && prow("s5").updated_at === T + 450000, JSON.stringify(sp2));

  /* 服务端复制（结构图发布）走同一道闸 */
  await ph(AD, T + 200000, "XNEW", "x", "PUT", "vg-c");
  const cp = (at) => hit("/api/photo/vg-c/x", { method: "POST",
    headers: { ...AD, "content-type": "application/json", "x-updated-at": String(at) },
    body: JSON.stringify({ fromId: "vg-p", fromSlot: "s2" }) });
  const co = await (await cp(T + 150000)).json();
  ok("服务端复制：目标格更新 → stale，不盖", co.status === "stale" && bytes("x", "vg-c") === "XNEW", JSON.stringify(co));
  ok("  版本更新 → copied", (await (await cp(T + 250000)).json()).status === "copied" && bytes("x", "vg-c") === "MINE2");

  /* 没写成的（stale）不发通知 */
  const notes = [];
  const HUB = { idFromName: (n) => n, get: () => ({ fetch: async (u, init) => {
    const r = u instanceof Request ? u : new Request(u, init);
    if (r.url.endsWith("/notify")) notes.push(JSON.parse(await r.text()));
    return new Response("ok"); } }) };
  const envH = { ...env, HUB };
  const phH = (at, m = "PUT") => worker.fetch(new Request("https://qc.example.com/api/photo/vg-p/s3", { method: m,
    headers: { ...QA, "content-type": "image/jpeg", "x-updated-at": String(at) }, ...(m === "PUT" ? { body: Buffer.from("h") } : {}) }), envH);
  await phH(T + 300000); await lag(10);
  ok("传成了 → 通知 photo", notes.some((n) => n.kind === "photo" && n.id === "vg-p"));
  notes.length = 0; await phH(T + 290000); await lag(10);
  ok("旧照片 stale → 不通知", notes.length === 0, JSON.stringify(notes));
  notes.length = 0; await phH(T + 280000, "DELETE"); await lag(10);
  ok("删除 stale → 不通知", notes.length === 0, JSON.stringify(notes));
}

console.log("\n— 换域名（2026-12-20，prestova.app）—");
{
  const { readFileSync } = await import("node:fs");
  const wsrc = readFileSync(new URL("./src/login-page.js", import.meta.url), "utf8");
  const fsrc = readFrontend();
  const toml = readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8");
  const wFrom = /const MOVE_FROM = "([^"]+)"/.exec(wsrc), wTo = /const MOVE_TO = "([^"]+)"/.exec(wsrc);
  const fm = /const MOVE_FROM="([^"]+)", MOVE_TO="([^"]+)"/.exec(fsrc);
  ok("前端和 worker 的新旧地址一致", !!wFrom && !!wTo && !!fm && fm[1] === wFrom[1] && fm[2] === wTo[1]);
  ok("wrangler.toml 绑了新域名（自定义域名）", !!wTo && toml.includes(`{ pattern = "${new URL(wTo[1]).hostname}", custom_domain = true }`));
  ok("wrangler.toml 留着旧 workers.dev 地址（写了 routes 后默认会关）", /^workers_dev = true$/m.test(toml));

  const at = (origin, path, opts = {}) => worker.fetch(new Request(origin + path, opts), env);
  let r = await at("https://prestova.app", "/api/health");
  const hj = await r.json().catch(() => null);
  ok("/api/health 不用登录，回 app 名", r.status === 200 && !!hj && hj.app === "prestova-qc");
  ok("  允许旧地址跨域来问", r.headers.get("access-control-allow-origin") === "*");
  ok("  不下发 cookie", !r.headers.get("set-cookie"));

  r = await at("https://qc.prestova.workers.dev", "/api/index");
  ok("旧地址的接口照常（没登录 → 401，不是跳转）", r.status === 401);

  const gateAt = async (origin) => (await at(origin, "/")).text();
  const oldGate = await gateAt("https://qc.prestova.workers.dev");
  ok("旧地址的登录页带新地址", oldGate.includes('data-move="https://prestova.app"'));
  ok("新地址的登录页不跳", (await gateAt("https://prestova.app")).includes('data-move=""'));
  ok("版本预览地址的登录页不跳", (await gateAt("https://ab12cd34-qc.prestova.workers.dev")).includes('data-move=""'));
  ok("别的地址（本机测试）不跳", (await gateAt("https://qc.example.com")).includes('data-move=""'));
  {
    const js = (oldGate.match(/<script>([\s\S]*?)<\/script>/g) || []).join("\n");
    let syntaxOk = true; try { new Function(js.replace(/<\/?script>/g, "")); } catch (_) { syntaxOk = false; }
    ok("旧地址登录页脚本语法正确", syntaxOk);
    ok("  没有被吃掉反斜杠的 /s+/ 正则", !/\/\^?s[+*]/.test(js));
  }

  /* 登录页里那段「跳不跳」的脚本单独拿出来，在假的浏览器环境里跑三种情况 */
  const i0 = oldGate.indexOf('(function(){\n  const to=document.body.getAttribute("data-move");');
  const i1 = oldGate.indexOf("})();", i0);
  ok("找到登录页的换域名脚本", i0 > 0 && i1 > i0);
  const moveJs = oldGate.slice(i0, i1 + 5);
  const runGateMove = async ({ db, health = true, search = "" }) => {
    const out = { to: null, note: false };
    const location = { search, replace: (u) => { out.to = u; } };
    const document = { body: { getAttribute: () => "https://prestova.app" } };
    const $ = () => ({ set hidden(v) { out.note = !v; } });
    const store = { "qc-lang": "id", "qc-theme": "dark" };
    const localStorage = { getItem: (k) => (k in store ? store[k] : null) };
    const indexedDB = { open() {
      const req = {};
      setTimeout(() => {
        if (db === null) {          /* 本机没有这个库 */
          let aborted = false; req.transaction = { abort() { aborted = true; } };
          req.onupgradeneeded(); req.error = { name: aborted ? "AbortError" : "X" }; req.onerror();
          return;
        }
        req.result = { close() {}, objectStoreNames: { contains: () => true },
          transaction: () => ({ objectStore: () => ({ getAll() { const g = {}; setTimeout(() => { g.result = db; g.onsuccess(); }); return g; } }) }) };
        req.onsuccess();
      });
      return req;
    } };
    const fetch = async (u) => {
      out.asked = u;
      if (!health) throw new TypeError("net");
      return { ok: true, json: async () => ({ status: "ok", app: "prestova-qc" }) };
    };
    new Function("document", "location", "indexedDB", "fetch", "localStorage", "$", "URLSearchParams", moveJs)(
      document, location, indexedDB, fetch, localStorage, $, URLSearchParams);
    await new Promise((r) => setTimeout(r, 30));
    return out;
  };
  let g = await runGateMove({ db: null });
  ok("本机没有数据库 → 跳到新地址", !!g.to && g.to.startsWith("https://prestova.app/#qcmv="));
  ok("  问的是新地址的 /api/health", g.asked === "https://prestova.app/api/health");
  {
    const o = g.to ? JSON.parse(decodeURIComponent(g.to.split("#qcmv=")[1])) : {};
    ok("  带上了语言和深浅色", o["qc-lang"] === "id" && o["qc-theme"] === "dark");
  }
  g = await runGateMove({ db: [{ id: "a", updatedAt: 5, syncedAt: 5 }, { id: "b", updatedAt: 7, syncedAt: 7 }] });
  ok("本机记录都已上传 → 跳", !!g.to && !g.note);
  g = await runGateMove({ db: [{ id: "a", updatedAt: 5, syncedAt: 5 }, { id: "b", updatedAt: 9, syncedAt: 7 }] });
  ok("本机有没上传的记录 → 不跳，显示提示", g.to === null && g.note);
  g = await runGateMove({ db: [{ id: "a", updatedAt: 5, syncedAt: 5, photoPending: true }] });
  ok("本机有没上传的照片 → 不跳", g.to === null && g.note);
  g = await runGateMove({ db: [], health: false });
  ok("新地址不通 → 不跳，也不提示", g.to === null && !g.note);
  g = await runGateMove({ db: [], search: "?google=join" });
  ok("Google 注册半路上 → 不跳", g.to === null);
}

console.log("\n— 来料报告编号补编 / 自动清理空记录（2026-12-23）—");
{
  const NW = Date.now(), adm = auth({ "content-type": "application/json" });
  const put = (id, at, payload, type = "iqc") => hit("/api/report/" + id, { method: "PUT", ...adm, body: JSON.stringify({ type, updatedAt: at, payload }) }).then((r) => r.json());
  const row = async (id) => { const r = await (await hit("/api/report/" + id, auth())).json(); return r; };
  const no = async (id) => { const r = await hit("/api/iqcno/" + id, { method: "POST", ...auth() }); return { status: r.status, ...(await r.json()) }; };
  const iqc = (n, o = {}) => ({ fields: { date: "05/03/2026", supplier: "甲" }, iqc: { no: n, fb: "保留" }, locked: NW - 9000, ...o });
  await put("in-1", NW - 5000, iqc("26030507")); await put("in-2", NW - 5000, iqc("")); await put("in-3", NW - 5000, iqc(" ")); await put("in-4", NW - 5000, iqc("", { fields: {} }));
  const a = await no("in-2"), b = await no("in-3"), c = await no("in-2"), r2 = await row("in-2");
  ok("补编号：同一天最大号 + 1，接着往下排", a.no === "26030508" && b.no === "26030509", JSON.stringify([a, b]));
  ok("  已有编号的原样回，不再改", c.no === "26030508" && c.updatedAt === a.updatedAt);
  ok("  只写编号：锁定、别的内容都不动，版本只加 1", r2.payload.iqc.no === "26030508" && r2.payload.iqc.fb === "保留" && r2.payload.locked === NW - 9000 && r2.payload.fields.supplier === "甲" && r2.updatedAt === NW - 4999 && a.prev === NW - 5000, JSON.stringify(r2).slice(0, 300));
  ok("  没填进料日期：按当天", /^\d{6}01$/.test((await no("in-4")).no));
  await Promise.all(["p1", "p2", "p3"].map((x) => put("in-" + x, NW - 5000, iqc("", { fields: { date: "06/03/2026" } }))));
  const many = await Promise.all(["p1", "p2", "p3"].map((x) => no("in-" + x)));
  ok("  几台设备同时来：各拿各的号", new Set(many.map((x) => x.no)).size === 3, JSON.stringify(many));
  await put("ip-1", NW - 5000, { fields: {} }, "ipqc");
  ok("  不是来料的、不存在的 → 404；GET → 405", (await no("ip-1")).status === 404 && (await no("nope")).status === 404 && (await hit("/api/iqcno/in-2", auth())).status === 405);
  ok("  没登录 → 401", (await hit("/api/iqcno/in-2", { method: "POST" })).status === 401);

  const del = (id, at, h = {}) => hit("/api/report/" + id, { method: "DELETE", ...auth({ "x-updated-at": String(at), ...h }) });
  await put("bl-1", NW - 9000, { fields: {} }); await del("bl-1", NW - 9000, { "x-blank": "1" });
  const d1 = await row("bl-1"); ok("自动清理：照样删掉，时间只晚 1 毫秒", !!d1.deleted && d1.updatedAt === NW - 8999, JSON.stringify(d1).slice(0, 200));
  const w1 = await put("bl-1", NW - 5000, { fields: { po: "离线填的" } }), d2 = await row("bl-1");
  ok("  离线时填了内容的设备，联网后传得上来", w1.status === "saved" && !d2.deleted && d2.payload.fields.po === "离线填的", JSON.stringify(w1));
  ok("  回包说明这条是从已删恢复的，平常保存不带", w1.revived === true && (await put("bl-1", NW - 4000, { fields: { po: "x" } })).revived === undefined);
  const pic = (id, at) => hit("/api/photo/" + id + "/iq_p1", { method: "PUT", ...auth({ "content-type": "image/jpeg", "x-updated-at": String(at) }), body: Buffer.from("xyz") }).then((r) => r.json());
  await put("bl-3", NW - 9000, { fields: {} }); await pic("bl-3", NW - 9000);
  ok("  已经有照片的不清（409），照片还在", (await del("bl-3", NW - 9000, { "x-blank": "1" })).status === 409 && !(await row("bl-3")).deleted);
  await put("bl-4", NW - 9000, { fields: {} }); await del("bl-4", NW - 9000);
  const pd = await pic("bl-4", NW - 9000);
  ok("  往已删的记录传照片：不收，说明已删", pd.status === "report_deleted" && !((await row("bl-4")).photos || []).length, JSON.stringify(pd));
  /* 墓碑分得清「单独删的一张」和「跟着整条记录一起删的」；恢复之后告诉设备还缺哪几格 */
  const ph = (slot, at) => hit("/api/photo/bl-5/" + slot, { method: "PUT", ...auth({ "content-type": "image/jpeg", "x-updated-at": String(at) }), body: Buffer.from("xyz") });
  await put("bl-5", NW - 9000, { fields: {} }); for (const x of ["p1", "p2", "p3"]) await ph(x, NW - 9000);
  await hit("/api/photo/bl-5/p3", { method: "DELETE", ...auth() }); await del("bl-5", NW - 9000); await del("bl-5", Date.now());
  const sz = async () => (await row("bl-5")).photos.map((x) => x.slot + ":" + (x.deleted ? "x" : "") + x.size).sort().join();
  ok("照片墓碑记着是怎么没的（重复删也不变）", (await sz()) === "p1:x-2,p2:x-2,p3:x-1", await sz());
  const g1 = await put("bl-5", Date.now(), { fields: { po: "a" } }), g2 = await put("bl-5", Date.now(), { fields: { po: "b" } });
  ok("  恢复之后每次保存都说还缺哪几格，单独删的不算", g1.revived === true && !g2.revived && [g1, g2].every((g) => [...g.gone].sort().join() === "p1,p2"), JSON.stringify([g1, g2]));
  await ph("p1", Date.now()); const g3 = await put("bl-5", Date.now(), { fields: { po: "c" } });
  ok("  补回来的就不再说了", g3.gone.join() === "p2" && (await sz()).startsWith("p1:3,"), JSON.stringify(g3));
  /* 自动补传（x-fill）只填空格子 */
  const fl = (slot, body) => hit("/api/photo/bl-5/" + slot, { method: "PUT", ...auth({ "content-type": "image/jpeg", "x-updated-at": String(Date.now()), "x-fill": "1" }), body: Buffer.from(body) }).then((r) => r.json());
  const f1 = await fl("p1", "older"), f3 = await fl("p3", "older"), f2 = await fl("p2", "older"), f9 = await fl("p9", "older");
  ok("自动补传：有照片的不盖，人删掉的不许补回，空的收下", f1.status === "stale" && f3.status === "dropped" && f2.status === "saved" && f9.status === "saved" && /p1:3,p2:5,p3:x-1,p9:5/.test(await sz()), JSON.stringify([f1, f3, f2, f9, await sz()]));
  await ph("p3", Date.now()); ok("  人重新拍的照收", /p3:3/.test(await sz()));
  await del("bl-5", Date.now()); await put("bl-5", Date.now(), { fields: {}, locked: 1 });
  const QCK = await acctCookie(env, "qc");
  const lk = await (await hit("/api/photo/bl-5/p2", { method: "DELETE", ...auth({ cookie: QCK }) })).json();
  ok("  记录恢复并锁定之后，人原来要删的那格记成人删的", /p2:x-1/.test(await sz()), JSON.stringify([lk, await sz()]));
  await put("bl-2", NW - 9000, { fields: {} }); await del("bl-2", NW - 9000);
  ok("  人删的不受影响：更早的改动盖不回来", (await put("bl-2", NW - 5000, { fields: { po: "x" } })).status === "stale");
}

console.log("\n— 制程工序设置（ipqccat，2026-12-28）—");
{
  const J = { "content-type": "application/json" }, AD = { cookie: await acctCookie(env, "admin"), ...J }, QC = { cookie: await acctCookie(env, "qc"), ...J };
  const good = { ws: [{ zh: "枕头车间", id: "Bantal", en: "", off: 0, procs: [{ zh: "灌装", id: "", en: "", off: 0, defs: [{ zh: "克重不足", id: "", en: "", off: 0 }] }] }] };
  const put = (h, cat, id = "__ipqccat", at = Date.now()) => hit("/api/report/" + id, { method: "PUT", headers: h, body: JSON.stringify({ type: "ipqccat", updatedAt: at, payload: { fields: {}, ...(cat === undefined ? {} : { ipqccat: cat }) } }) });
  const q = await put(QC, good); ok("检验员改不了工序设置", q.status === 403 && (await q.json()).need === "admin");
  ok("  换个编号也不行", (await put(QC, good, "catx1")).status === 403);
  const t0 = Date.now(), a = await put(AD, good, "__ipqccat", t0); ok("管理员能存", a.status === 200 && (await a.json()).status === "saved");
  const e = await put(AD, undefined); ok("旧页面推上来的空壳不收，原来那份还在", e.status === 403 && (await e.json()).reason === "ipqccat_bad" && (await (await hit("/api/report/__ipqccat", { headers: QC })).json()).payload.ipqccat.ws[0].zh === "枕头车间");
  ok("  全部停用的不收", (await put(AD, { ws: [{ ...good.ws[0], off: 1 }] })).status === 403);
  const ix = (await (await hit("/api/index?v=2&types=ipqccat&since=" + (t0 - 5000), { headers: QC })).json()).reports;
  ok("别的设备增量同步拉得到", ix.length === 1 && ix[0].id === "__ipqccat", JSON.stringify(ix));
  ok("谁都删不掉", (await hit("/api/report/__ipqccat", { method: "DELETE", headers: AD })).status === 403);
  /* 整份覆盖式保存：要说明从哪一版改起（base），对不上不收 —— 不然后传的把先存的整份盖掉（2026-12-28 自查） */
  const cp = () => JSON.parse(JSON.stringify(good)), ws = (zh) => ({ ...cp().ws[0], zh }), now = async () => { const r = await (await hit("/api/report/__ipqccat", { headers: QC })).json(); return { at: r.updatedAt, ws: r.payload.ipqccat.ws.map((w) => w.zh).join() }; };
  const st = async (r) => (await r.json()).status, v1 = (await now()).at;
  ok("不说从哪一版改起的不收", await st(await put(AD, { ws: [ws("枕头车间"), ws("甲")] }, "__ipqccat", v1 + 5)) === "stale");
  ok("对得上版本：能加车间", await st(await put(AD, { ws: [ws("枕头车间"), ws("甲")], base: v1 }, "__ipqccat", v1 + 10)) === "saved" && (await now()).ws === "枕头车间,甲");
  ok("  同一次保存再传一遍（回包丢了）照收", await st(await put(AD, { ws: [ws("枕头车间"), ws("甲")], base: v1 }, "__ipqccat", v1 + 10)) === "saved");
  ok("拿旧版改的后传，不收，先存的还在", await st(await put(AD, { ws: [ws("枕头车间"), ws("乙")], base: v1 }, "__ipqccat", v1 + 20)) === "stale" && (await now()).ws === "枕头车间,甲");
  const less = await put(AD, { ws: [ws("枕头车间"), ws("改名")], base: v1 + 10 }, "__ipqccat", v1 + 30); ok("存过的中文名少一个就不收（改名、删除）", less.status === 403 && (await less.json()).reason === "ipqccat_names");
  const d2 = cp(); d2.ws[0].procs[0].defs = []; d2.ws.push(ws("甲")); d2.base = v1 + 10; ok("  不良描述也一样", (await put(AD, d2, "__ipqccat", v1 + 30)).status === 403);
  /* 两个人同时存：查完版本到写入之间隔着一次数据库往返，要用会延迟的库才测得到写入那一句的版本条件 */
  const lag = (ms) => new Promise((r) => setTimeout(r, ms)), slow = (sql, a) => { const x = env.DB.prepare(sql).bind(...a), w = (k) => async () => { await lag(3); return x[k](); }; return { run: w("run"), first: w("first"), all: w("all") }; };
  const envL = { ...env, DB: { prepare: (sql) => ({ bind: (...a) => slow(sql, a), ...slow(sql, []) }) } };
  const two = await Promise.all(["丙", "丁"].map((n, i) => worker.fetch(new Request("https://qc.example.com/api/report/__ipqccat", { method: "PUT", headers: AD, body: JSON.stringify({ type: "ipqccat", updatedAt: v1 + 40 + i, payload: { fields: {}, ipqccat: { ws: [ws("枕头车间"), ws("甲"), ws(n)], base: v1 + 10 } } }) }), envL).then(st)));
  const won = ["丙", "丁"][two.indexOf("saved")]; ok("两个人同时存，只收一个，存下的就是收下的那份", two.filter((x) => x === "saved").length === 1 && two.includes("stale") && (await now()).ws === "枕头车间,甲," + won, two.join() + " " + (await now()).ws);
  /* 只差空格、全角半角、大小写的新名字 */
  const like = async (zh, where) => { const v = await now(), c = JSON.parse(JSON.stringify((await (await hit("/api/report/__ipqccat", { headers: QC })).json()).payload.ipqccat)); where(c, zh); c.base = v.at; const r = await put(AD, c, "__ipqccat", v.at + 1); return r.status === 403 ? (await r.json()).reason : (await r.json()).status; };
  const aw = (c, zh) => c.ws.push(ws(zh)), ap = (c, zh) => c.ws[0].procs.push({ zh, id: "", en: "", off: 0, defs: [] }), adf = (c, zh) => c.ws[0].procs[0].defs.push({ zh, id: "", en: "", off: 0 });
  ok("新名字跟已有的只差空格、零宽字符：不收", await like("枕头 车间", aw) === "ipqccat_like" && await like("枕头车间\u200b", aw) === "ipqccat_like" && await like("克 重不足", adf) === "ipqccat_like");
  ok("  真是新的照收；之后只差全角半角、大小写的不收", await like("灌装(A)", ap) === "saved" && await like("灌装（a）", ap) === "ipqccat_like" && await like("灌装(B)", ap) === "saved");
  /* 没刷新的旧页面把新加的工序清空 */
  const rec = (h, id, at, fields) => hit("/api/report/" + id, { method: "PUT", headers: h, body: JSON.stringify({ type: "ipqc", updatedAt: at, payload: { fields: { itemNo: fields.ws, po: fields.proc, ...fields }, ipqc: { defects: [] } } }) }), got = async (id) => { const r = await (await hit("/api/report/" + id, { headers: QC })).json(), row = db.prepare("SELECT po FROM reports WHERE id=?").get(id); return [r.payload.fields.ws, r.payload.fields.proc, r.payload.fields.qty, row.po, r.updatedAt].join("|"); };
  const T = Date.now() - 60000; await rec(QC, "oldp", T, { ws: "枕头车间", proc: "灌装(A)", qty: "10" });
  const o1 = await (await rec(QC, "oldp", T + 100, { ws: "枕头车间", proc: "", qty: "11" })).json();
  ok("旧页面清空了新加的工序：改的数量收下，工序补回去，版本加 1", o1.status === "saved" && o1.updatedAt === T + 101 && await got("oldp") === "枕头车间|灌装(A)|11|灌装(A)|" + (T + 101), await got("oldp"));
  ok("  同一次再传一遍（回包丢了）：回 stale，去拉补好的那份", await st(await rec(QC, "oldp", T + 100, { ws: "枕头车间", proc: "", qty: "11" })) === "stale");
  await rec(QC, "oldp4", T, { ws: "枕头车间", proc: "灌装", qty: "1" }); await rec(QC, "oldp4", T + 200, { ws: "甲", proc: "", qty: "11" }); ok("  换了车间（那边也有同名工序）、工序还没选：照存空的", await got("oldp4") === "甲||11||" + (T + 200), await got("oldp4"));
  await rec(QC, "oldp2", T, { ws: "枕头车间", proc: "设置里没有的", qty: "1" }); await rec(QC, "oldp2", T + 1, { ws: "枕头车间", proc: "", qty: "1" }); ok("  设置里没有的工序不管", (await got("oldp2")).startsWith("枕头车间||1||"));
  db.prepare("UPDATE reports SET id='__cat_off' WHERE id='__ipqccat'").run(); await rec(QC, "oldp3", T, { ws: "枕头车间", proc: "灌装(A)", qty: "1" }); await rec(QC, "oldp3", T + 1, { ws: "枕头车间", proc: "", qty: "1" }); ok("  没存过工序设置：跟原来一样", await got("oldp3") === "枕头车间||1||" + (T + 1), await got("oldp3")); db.prepare("UPDATE reports SET id='__ipqccat' WHERE id='__cat_off'").run();
  const put2 = (type, id) => hit("/api/report/" + id, { method: "PUT", headers: AD, body: JSON.stringify({ type, updatedAt: Date.now(), payload: { fields: {} } }) });
  ok("管理员也不能换个类型写这条，或把这个类型写到别的编号", (await put2("fqc", "__ipqccat")).status === 403 && (await put(AD, good, "catx2")).status === 403);
}

console.log("\n— 48 条审查后修的（2026-12-29）—");
{
  const J = { "content-type": "application/json" }, ck = async (r) => { const c = await acctCookie(env, r), n = "acct" + acctN + r; return { h: { ...J, cookie: c }, n }; };
  const Q1 = await ck("qc"), Q2 = await ck("qc"), AD = await ck("admin"), T = Date.now() - 600000;
  const put = async (w, id, at, o = {}, type = "fqc") => { const r = await hit("/api/report/" + id, { method: "PUT", headers: w.h, body: JSON.stringify({ type, updatedAt: at, payload: { fields: { itemNo: o.v || "v" + at }, locked: o.lock || 0, ...(o.p || {}) }, ...(o.base ? { base: o.base } : {}), ...(o.author ? { author: o.author } : {}) }) }); return { code: r.status, ...(await r.json()) }; };
  const row = (id) => { const r = db.prepare("SELECT * FROM reports WHERE id=?").get(id); return { ...r, p: JSON.parse(r.payload) }; };

  await put(Q1, "a48-1", T); await put(Q1, "a48-1", T + 10, { lock: T + 10 });
  ok("提交成功、回包丢了，同一个人原样再传：回 saved，不说「已锁定」", (await put(Q1, "a48-1", T + 10, { lock: T + 10 })).status === "saved");
  ok("  别的检验员、或者改过内容再传：照旧拒绝", (await put(Q2, "a48-1", T + 10, { lock: T + 10 })).code === 403 && (await put(Q1, "a48-1", T + 20, { lock: T + 20 })).code === 403);
  let r = await put(AD, "a48-1", T + 5000, { v: "旧副本", base: T });
  ok("管理员拿着锁定之前的旧副本来存：不收，检验员提交的内容和锁都在", r.status === "stale" && row("a48-1").p.fields.itemNo === "v" + (T + 10) && row("a48-1").locked > 0, JSON.stringify(r));
  ok("  管理员在最新那版上改：照收", (await put(AD, "a48-1", T + 6000, { v: "改过", base: T + 10, lock: T + 10 })).status === "saved" && row("a48-1").p.fields.itemNo === "改过");
  ok("  自己上一版的回包丢了、又接着改：照收", (await put(AD, "a48-1", T + 7000, { v: "再改", base: T + 10, lock: T + 10 })).status === "saved");
  await put(Q1, "a48-2", T); await put(Q1, "a48-2", T + 10);
  ok("没锁定的记录：不看基于哪一版，照旧后写的算数", (await put(Q2, "a48-2", T + 20, { base: T })).status === "saved");
  ok("没刷新的旧页面不带基于哪一版：照收", (await put(AD, "a48-1", T + 8000, { lock: T + 10 })).status === "saved");
  r = await put(Q2, "a48-3", T, { author: Q1.n }); const m = row("a48-3");
  ok("换人登录后补传：建单人记填写的人，修改人记登录的人", r.status === "saved" && m.created_by === Q1.n && m.updated_by === Q2.n, JSON.stringify([m.created_by, m.updated_by]));
  await put(Q2, "a48-4", T, { author: "没有这个人" }); ok("  报了个不存在的账号：记登录的人", row("a48-4").created_by === Q2.n);
  await put(Q2, "a48-5", T, { author: Q1.n, p: { structjob: { status: "pending" } } }, "structjob"); ok("  画图任务、问答不认：不能记到别人名下", row("a48-5").created_by === Q2.n);

  const N = (at, list, base) => put(AD, "__notice", at, { p: { notice: list }, base }, "notice"), nt = db.prepare("SELECT updated_at FROM reports WHERE id='__notice'").get(), n0 = Math.max(T, nt ? Number(nt.updated_at) + 1 : 0);
  await N(n0, [{ id: "n1" }]); await N(n0 + 10, [{ id: "n2" }, { id: "n1" }], n0);
  r = await N(n0 + 20, [{ id: "n3" }, { id: "n1" }], n0); ok("两个人同时发公告：后到的不收、回去合并再发，前一条不会被冲掉", r.status === "stale" && row("__notice").p.notice.length === 2, JSON.stringify(r));

  const { n: U } = await ck("qc"), login = (p) => hit("/api/login", { method: "POST", headers: J, body: JSON.stringify({ username: U, password: p }) }).then((x) => x.status);
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => login("猜" + i)));
  ok("同时猜 12 次密码：最多 5 次有机会，其余直接拒绝，账号锁住", many.filter((x) => x === 401).length <= 5 && many.includes(429) && (await login("pass-" + U)) === 429, many.join());
  db.prepare("UPDATE users SET fails=4, lock_until=0 WHERE username=?").run(U);
  ok("  错过 4 次之后输对：能登录，次数清零", (await login("pass-" + U)) === 200 && db.prepare("SELECT fails+lock_until s FROM users WHERE username=?").get(U).s === 0);

  const pp = await (await hit("/api/people", { headers: Q1.h })).json(), of = (n) => (pp.people || pp.users || pp).find((x) => x.u === n);
  ok("人员名单：还是只有用户名和名字，不给角色", of(Q1.n) && !("role" in of(AD.n)), JSON.stringify(of(AD.n)));
}

console.log("\n— missing server config —");
{
  const r = await worker.fetch(new Request("https://qc.example.com/"), { ...env, QC_COOKIE_SECRET: "" });
  ok("没配 Cookie 密钥 → 500，不裸奔", r.status === 500);
  const r2 = await worker.fetch(new Request("https://qc.example.com/"), { ...env, QC_PASSCODE: undefined, QC_ADMIN_PASSCODE: undefined });
  ok("QC / 管理员口令 secret 删掉后照常服务（给登录页）", r2.status === 200 && (await r2.text()).includes("Viewer Passcode"));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);

