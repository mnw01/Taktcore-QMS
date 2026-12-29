/* 页面直接读服务器用的三个只读接口（用户 2026-12-29：「都改成直接读」）：
     GET  /api/list   按记录类型和日期，回「这一段有几条、对不对得上」和变化过的编号
     POST /api/rows   按编号一次取多条完整内容（不带照片清单）
     GET  /api/find   按关键字翻全部检验、测试记录
   判定、统计仍在页面上算，这里不另写一份规则。 */

import { json, ID_RE } from "./util.js";
import { SYNC_TYPES, PRIVATE_TYPES } from "./record-types.js";

/* ── 业务日期 ─────────────────────────────────────────────────────────
   检验日期在记录内容里（日/月/年），各板块的字段名不一样。这里换成 年-月-日，才能按月份取。
   认不出的（没填、格式不对）是空串，取哪一段都带上 —— 页面上「没日期的在任何范围里都显示」。
   实验室按批号里的日期归月，首页却按测试日期，所以多一个 day2。
   迁移 0008 把这两个式子做成 reports 的两列并建索引；**没跑迁移也能用**，只是每次要把这个板块翻一遍。
   改这里的式子要同时新建迁移重做那两列，test.mjs 会比对两种算法的结果。 */
const DMY = (x) => `CASE WHEN ${x} GLOB '[0-9][0-9]/[0-9][0-9]/[0-9][0-9][0-9][0-9]' THEN COALESCE(date(substr(${x},7,4)||'-'||substr(${x},4,2)||'-'||substr(${x},1,2)),'') ELSE '' END`;
const F = (path) => `trim(COALESCE(json_extract(payload,'${path}'),''))`;
const YMD = "COALESCE(json_extract(payload,'$.lab.ymd'),'')";
export const DAY_SQL = `CASE WHEN type='fqc' THEN ${DMY(F("$.fields.inspDate"))} ` +
  `WHEN type='lab' THEN CASE WHEN ${YMD} GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]' THEN COALESCE(date('20'||substr(${YMD},1,2)||'-'||substr(${YMD},3,2)||'-'||substr(${YMD},5,2)),'') ELSE ${DMY(F("$.fields.testDate"))} END ` +
  `WHEN type IN ('cfr1633','comprec','rollus','rolleu') THEN ${DMY(F("$.fields.testDate"))} ` +
  `ELSE ${DMY(F("$.fields.date"))} END`;
export const DAY2_SQL = `CASE WHEN type='lab' THEN ${DMY(F("$.fields.testDate"))} END`;

/* 线上有没有跑过迁移 0008：先按有那两列查，报「没有这一列」就改用式子，五分钟后再试一次 */
let noColUntil = 0;
async function withDay(run) {
  if (Date.now() >= noColUntil) {
    try { return await run("day", "day2"); }
    catch (e) {
      if (!/no such column/i.test(String((e && e.message) || e) + String((e && e.cause) || ""))) throw e;
      noColUntil = Date.now() + 5 * 60 * 1000;
    }
  }
  return run(`(${DAY_SQL})`, `(${DAY2_SQL})`);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const typesOf = (raw) => [...new Set(String(raw || "").split(",").map((s) => s.trim()).filter((t) => SYNC_TYPES.has(t) && !PRIVATE_TYPES.has(t)))];
const marks = (a) => a.map(() => "?").join(",");
/* updated_at 有 13 位，几千条加起来超出 JS 能准确表示的整数，取余数再加。页面上用同一个数，见「同步-直接读取」 */
export const SUM_MOD = 16777213;

/* 这一段的条件。分成几句 UNION ALL，每句都能用上 (type, day) 索引 */
function scopeSQL(types, from, to, day, day2, cols) {
  const base = `SELECT ${cols} FROM reports WHERE deleted=0 AND `;
  if (!from && !to) return { sql: base + `type IN (${marks(types)})`, args: types };
  const lo = from || "0000", hi = to || "9999";
  const plain = types.filter((t) => t !== "lab"), out = [], args = [];
  if (plain.length && day !== "day") {      /* 没有那一列时用不上索引，拆成两句等于翻两遍 */
    out.push(base + `type IN (${marks(plain)}) AND (${day}='' OR ${day} BETWEEN ? AND ?)`); args.push(...plain, lo, hi);
  } else if (plain.length) {
    out.push(base + `type IN (${marks(plain)}) AND ${day} BETWEEN ? AND ?`); args.push(...plain, lo, hi);
    out.push(base + `type IN (${marks(plain)}) AND ${day}=''`); args.push(...plain);
  }
  if (types.includes("lab")) {
    out.push(base + `type='lab' AND (${day}='' OR ${day2}='' OR ${day} BETWEEN ? AND ? OR ${day2} BETWEEN ? AND ?)`); args.push(lo, hi, lo, hi);
  }
  return { sql: out.join(" UNION ALL "), args };
}

/* GET /api/list?types=a,b&from=2026-12-01&to=2026-12-31&since=…
   回 { now, n, sum, rows, all }：
     n、sum  这一段现在有几条、各条改动时间的校验和。页面拿自己手上的算一遍，一样就是跟服务器完全一致；
     rows    [编号, 类型, 改动时间, 删没删]。带 since 只给这些类型里服务器在那之后收到过的（含删除，不分日期），
             不带就是这一段的全部（all=1）。页面对不上 n / sum 时会不带 since 再问一次。
   一次最多两条查询，读的行数 = 这一段的条数（没跑迁移时 = 这几个板块的总条数）。 */
export async function apiList(env, url) {
  const q = url.searchParams, types = typesOf(q.get("types"));
  if (!types.length) return json({ error: "bad_types" }, 400);
  const from = q.get("from") || "", to = q.get("to") || "";
  if ((from && !DAY_RE.test(from)) || (to && !DAY_RE.test(to))) return json({ error: "bad_day" }, 400);
  const since = Math.max(0, Number(q.get("since")) || 0), now = Date.now();
  const pack = (r) => [r.id, r.type, Number(r.updated_at), r.deleted ? 1 : 0];
  if (!since) {
    const rows = await withDay((d, d2) => {
      const s = scopeSQL(types, from, to, d, d2, "id,type,updated_at,deleted");
      return env.DB.prepare(s.sql).bind(...s.args).all();
    });
    const list = (rows.results || []).map(pack);
    return json({ now, all: 1, n: list.length, sum: list.reduce((a, r) => a + (r[2] % SUM_MOD), 0), rows: list });
  }
  /* 先查变化、再数总数：两次查询之间有人存了一条，页面会对不上、再问一次全部，不会漏 */
  const ch = await env.DB.prepare(
    /* type 前面的 + 是叫 SQLite 不要走 type 那个索引：那样会把这几个板块整个翻一遍，走 srv_at 只读变过的几条 */
    `SELECT id,type,updated_at,deleted FROM reports WHERE srv_at > ? AND +type IN (${marks(types)})`
  ).bind(since, ...types).all();
  const tot = await withDay((d, d2) => {
    const s = scopeSQL(types, from, to, d, d2, "updated_at");
    return env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(updated_at % ${SUM_MOD}),0) AS s FROM (${s.sql})`).bind(...s.args).first();
  });
  return json({ now, n: Number(tot.n), sum: Number(tot.s), rows: (ch.results || []).map(pack) });
}

/* POST /api/rows {ids:[…]}：一次最多 500 条。形状跟 /api/report/:id 一样，照片清单也一起带（含删掉的那几格的说明）：
   少了清单，别人拍过照的记录在断网、网慢时打开，照片格是空的，会被再拍一张盖掉（2026-12-29 审查）。只读，观察者也能用；问答和资料不从这里出。
   编号整包放进一个参数（json_each），不受 D1 一条查询 100 个参数的限制。 */
export const ROWS_MAX = 500;
export async function apiRows(request, env) {
  let body = null;
  try { body = await request.json(); } catch (_) {}
  const ids = [...new Set(Array.isArray(body && body.ids) ? body.ids.map(String) : [])];
  if (!ids.length) return json({ error: "no_ids" }, 400);
  if (ids.length > ROWS_MAX) return json({ error: "too_many", max: ROWS_MAX }, 400);
  if (!ids.every((id) => ID_RE.test(id))) return json({ error: "bad_id" }, 400);
  const pack = JSON.stringify(ids);
  const rows = ((await env.DB.prepare(
    "SELECT id,type,updated_at,deleted,payload FROM reports WHERE id IN (SELECT value FROM json_each(?)) AND type NOT IN ('ask','kdoc')"
  ).bind(pack).all()).results || []);
  const ph = new Map();
  for (const { report_id: id, ...p } of (await env.DB.prepare(
    "SELECT report_id,slot,updated_at,size,deleted FROM photos WHERE report_id IN (SELECT value FROM json_each(?))"
  ).bind(pack).all()).results || []) { if (!ph.has(id)) ph.set(id, []); ph.get(id).push(p); }
  const found = new Set(rows.map((r) => r.id));
  return json({ rows: rows.map((r) => rowBody(r, ph.get(r.id) || [])), missing: ids.filter((id) => !found.has(id)) });
}
/* photos 不给 = 搜索结果，页面只拿来列名字，不存进本机 */
function rowBody(r, photos) {
  let payload = {};
  try { payload = JSON.parse(r.payload); } catch (_) {}
  return { id: r.id, type: r.type, updatedAt: Number(r.updated_at), deleted: !!r.deleted, payload, ...(photos ? { photos } : {}) };
}

/* GET /api/find?types=…&q=[{"w":"n-100","d":"03/11/2026","t":["cfr1633"]}]
   几段都要对上。w = 小写的字；d = 这一段也可能是个日期；t = 这一段对得上哪几类记录的名称、判定（页面上才有的字）。
   这里只挑「有可能的」，最后对不对由页面用原来的规则再筛一遍。整个字段正好等于输入的排最前，其余新改的在前。
   用 instr 不用 LIKE：D1 的 LIKE 最长 50 字节。一次把检验记录翻一遍，约 1.2 万行。 */
export const FIND_MAX = 120;
export async function apiFind(env, url) {
  const types = typesOf(url.searchParams.get("types"));
  let words = null;
  try { words = JSON.parse(url.searchParams.get("q") || ""); } catch (_) {}
  if (!types.length || !Array.isArray(words)) return json({ error: "bad_query" }, 400);
  words = words.slice(0, 8).map((x) => ({
    w: String((x && x.w) || "").toLowerCase().slice(0, 80), d: String((x && x.d) || "").slice(0, 10),
    t: (Array.isArray(x && x.t) ? x.t : []).filter((t) => types.includes(t)),
  })).filter((x) => x.w);
  if (!words.length) return json({ error: "bad_query" }, 400);
  const esc = (s) => JSON.stringify(s).slice(1, -1);      /* 内容是 JSON，引号和反斜杠在里面是转义过的 */
  const cond = [], args = [];
  for (const x of words) {
    const or = ["instr(low,?)>0"]; args.push(esc(x.w));
    if (x.d) { or.push("instr(low,?)>0"); args.push(x.d); }
    if (x.t.length) { or.push(`type IN (${marks(x.t)})`); args.push(...x.t); }
    cond.push("(" + or.join(" OR ") + ")");
  }
  const whole = '"' + esc(words.map((x) => x.w).join(" ")) + '"';
  const rows = (await env.DB.prepare(
    `SELECT id,type,updated_at,deleted,payload FROM (SELECT id,type,updated_at,deleted,payload,lower(payload) AS low FROM reports WHERE deleted=0 AND type IN (${marks(types)}))
      WHERE ${cond.join(" AND ")} ORDER BY instr(low,?)>0 DESC, updated_at DESC LIMIT ${FIND_MAX + 1}`
  ).bind(...types, ...args, whole).all()).results || [];
  return json({ more: rows.length > FIND_MAX, rows: rows.slice(0, FIND_MAX).map((r) => rowBody(r)) });
}
