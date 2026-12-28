/* 来料检验：给已提交、还没有编号的批次补编报告编号。 */

import { json } from "./util.js";
import { hubNotify } from "./hub.js";

/* POST /api/iqcno/:id —— 给已提交、还没有报告编号的来料批次编号（2026-12-23）。
   锁定的记录检验员写不进去，原来打印时在页面上编的号存不下来，下一批又会编出同一个。
   这里**只补空着的编号**，别的内容一个字不动，所以不算动锁定的证据；已经有编号的原样回。
   规则跟页面一样：进料日期 YYMMDD + 两位流水，同一天已用的最大号 + 1。取号和写入在同一句里，
   两台设备同时来不会拿到同一个号。updated_at 只加 1 毫秒，别的设备照常拉到。 */
const iqcNoOf = (row) => { try { return String((JSON.parse(row.payload).iqc || {}).no || "").trim(); } catch (_) { return ""; } };
export async function apiIqcNo(env, ctx, id, role) {
  if (role !== "qc" && role !== "admin") return json({ error: "forbidden", need: "qc", role }, 403);
  const get = () => env.DB.prepare("SELECT type, deleted, payload, updated_at FROM reports WHERE id=?").bind(id).first();
  const cur = await get();
  if (!cur || cur.deleted || cur.type !== "iqc") return json({ error: "not_found" }, 404);
  const prev = Number(cur.updated_at);
  if (iqcNoOf(cur)) return json({ status: "ok", no: iqcNoOf(cur), prev, updatedAt: prev });
  let date = ""; try { date = String((JSON.parse(cur.payload).fields || {}).date || ""); } catch (_) {}
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date.trim());
  const d = new Date(Date.now() + 7 * 3600e3);      /* 没填进料日期：按印尼西部时间的今天 */
  const p2 = (n) => String(n).padStart(2, "0");
  const ymd = m ? m[3].slice(2) + p2(m[2]) + p2(m[1]) : String(d.getUTCFullYear()).slice(2) + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate());
  const w = await env.DB.prepare(
    `UPDATE reports SET updated_at=updated_at+1, srv_at=?,
       payload=json_set(payload,'$.iqc.no', ? || printf('%02d', 1 + COALESCE((
         SELECT MAX(CAST(substr(json_extract(x.payload,'$.iqc.no'),7) AS INTEGER)) FROM reports x
          WHERE x.type='iqc' AND x.deleted=0 AND substr(json_extract(x.payload,'$.iqc.no'),1,6)=?), 0)))
      WHERE id=? AND updated_at=? AND deleted=0 AND json_type(payload,'$.iqc')='object'
        AND TRIM(COALESCE(json_extract(payload,'$.iqc.no'),''))=''`
  ).bind(Date.now(), ymd, ymd, id, prev).run();
  const now = await get(), no = now ? iqcNoOf(now) : "";
  if (!no) return json({ error: "busy" }, 503);
  if (w && w.meta && w.meta.changes) hubNotify(env, ctx, { kind: "changed", type: "iqc", id, from: role, at: Number(now.updated_at) });
  /* 期间管理员又保存过一版：不给 prev，设备就不会把自己那份旧内容当成最新的，照常去拉 */
  const mine = !!(w && w.meta && w.meta.changes) && Number(now.updated_at) === prev + 1;
  return json({ status: "ok", no, prev: mine ? prev : 0, updatedAt: Number(now.updated_at) });
}
