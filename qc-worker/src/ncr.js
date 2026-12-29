/* 不合格处理：谁能写、按操作执行、排单号、照片附件归哪一步。流程规则本身在 ncr-flow.js（页面有一份相同的）。 */

import { NCF } from "./ncr-flow.js";
import { SKEW_TOL, json } from "./util.js";
import { NCR_TYPE } from "./record-types.js";
import { hubNotify } from "./hub.js";

/* 不合格处理单（ncr，2026-12-21）给观察者开的第二个口子。用户：「采购财务来处理吗？」—— 来料不合格的 8D、
   退货扣款由采购 / 仓库 / 财务跟，这几个人的账号是观察者（只看检验记录）。给他们改 QC 角色等于也能改检验报告，
   口子太大；所以只放行**处理单**：
     · 必须是个人账号（共用的观察者口令 "@viewer" 不算 —— 不记名，填了谁也查不到是谁）；
     · 只能改**已经有**的处理单（开单是 QC / 管理员的事），类型不许变；
     · 已锁定（全部结案 / 作废）的不行（本人锁定前加的照片补传除外）—— reports.js apiPutReport、photos.js photoGate 那两道照常拦；
     · 照片 / 附件同理：只能往已有、没锁的处理单上传 / 删。
   2026-12-21 用户选「收紧」：哪一步归谁服务端也核（见下面 apiPutNcr / ncrGatePhoto），不再只靠页面。 */
const NCR_MAX = 1.5e6;      /* 字节：汉字一个占 3 字节，D1 的一行上限按字节算 */
const byteLen = (s) => new TextEncoder().encode(String(s || "")).length;
export async function viewerNcrWrite(request, env, seg, m, who) {
  if (!who || who === "@viewer") return false;
  let id = ""; try { id = decodeURIComponent(seg[2] || ""); } catch (_) { return false; }
  if (!id) return false;
  const c = await env.DB.prepare("SELECT type, locked, deleted FROM reports WHERE id=?").bind(id).first();
  if (!c || c.type !== NCR_TYPE || c.deleted) return false;
  if (c.locked) {
    /* 最后一步往往是仓库 / 财务做的：操作先到、单子当场结案锁定，同一批加的照片后到。单上已经收下、是本人加的
       文件让他把内容传完；能不能写还要过 ncrGatePhoto 和 photoGate（只补空格子、只收锁定前加的） */
    if (seg[1] !== "photo" || !seg[3] || m !== "PUT") return false;
    let slot = ""; try { slot = decodeURIComponent(seg[3]); } catch (_) { return false; }
    const f = (ncrOf(await env.DB.prepare("SELECT payload FROM reports WHERE id=?").bind(id).first()).files || {})[slot];
    return !!f && f.by === ncrUser(who);
  }
  if (seg[1] === "photo" && seg[3] && (m === "PUT" || m === "DELETE")) return true;
  if (seg[1] === "report" && !seg[3] && m === "PUT") {
    let b = null; try { b = await request.clone().json(); } catch (_) {}
    return !!b && b.type === NCR_TYPE;
  }
  return false;
}
/* ── 不合格处理单：按操作执行（2026-12-22，用户：「修好评分和并行保存，权限也一起收紧」）──
   原来页面把整张单推上来覆盖，有两个毛病：
     · 采购走 8D、仓库走退货是并行的，后推的那台拿着没同步到的旧单一盖，先做完的那一步就没了；
     · 只要手上有一格没做完就能改整张单 —— 采购可以把退货改成让步、扣款清零、直接结案。
   现在页面发的是操作（ops），服务端读出库里最新的单，用 ncr-flow.js 的规则逐条核对权限、执行，
   结果写回去并整张回给页面。请求里那份 payload.ncr 只在**开单**时用（来源、内容、数量这些登记信息），
   状态、步骤、负责人、时限一概不看。
   谁能做什么（跟页面 ncCanCell / ncCanFile 同一套，规则在 NCF.may）：
     · QC 的步骤（登记、隔离标识、制程单的验证关闭、来料单的效果确认）：任何 QC 账号；
     · 别的步骤：这一步的负责人、代理人、品质负责人（流程设置里的 mgr）；没设负责人时只有管理员（隔离标识例外：任何 QC）；
     · 作废、解除锁定只有管理员。
   品质负责人在服务端任何时候都放行（页面上「完成本步」要等超时升级才给他，改派随时可以）。
   没通过的操作不算出错：回 200，列在 rejected 里，页面换上最新的单并说明。 */
async function ncrCfg(env) {
  const r = await env.DB.prepare("SELECT payload FROM reports WHERE id='__ncrcfg'").first();
  try { return NCF.cfgNorm((JSON.parse(r && r.payload || "{}") || {}).ncrcfg); } catch (_) { return NCF.cfgNorm(null); }
}
const ncrPayload = (row) => { try { return JSON.parse(row && row.payload || "{}") || {}; } catch (_) { return {}; } };
const ncrOf = (row) => ncrPayload(row).ncr || {};
/* 单号：同一天（印尼时间）已有的最大流水号 + 1。删掉的单号还占着，不再发给别的单；这张单自己以前有号的照旧用。
   旧式单号（后三位是字母数字识别码）不参加排号。查完到写进去之间可能被别人抢先，写的时候再核一次，见 apiPutNcr */
const NCR_NO = /^NCR-\d{6}-\d{2,}$/;
async function ncrNextNo(env, cur, at) {
  if (cur && NCR_NO.test(cur.item_no || "")) return cur.item_no;
  const pre = NCF.noDay(at);
  const r = await env.DB.prepare(
    `SELECT MAX(CAST(substr(item_no,12) AS INTEGER)) n FROM reports
      WHERE type=? AND substr(item_no,1,11)=? AND length(item_no)>12 AND substr(item_no,12) NOT GLOB '*[^0-9]*'`
  ).bind(NCR_TYPE, pre).first();
  return pre + String((Number(r && r.n) || 0) + 1).padStart(2, "0");
}
const ncrUser = (who) => (who && who[0] !== "@" ? String(who) : "");
export function ncrGateReport(cur, body, role) {
  if (role === "admin") return null;      /* 不带操作的管理员也不收，见 apiPutReport */
  if (!cur && role !== "qc") return json({ error: "forbidden", reason: "ncr_new" }, 403);     /* 开单：QC / 管理员 */
  if (!Array.isArray(body && body.ops)) return json({ error: "forbidden", reason: "ncr_ops" }, 403);
  return null;
}
export async function apiPutNcr(body, env, id, role, who, ctx) {
  const ops = body.ops.slice(0, 500);
  const stamp = Number(body.updatedAt) || Date.now();
  /* 时钟快了的设备照旧拒收（理由见 apiPutReport）；操作自带的时间也一起看 */
  const born = Number(((body.payload || {}).ncr || {}).at) || 0;
  const skew = ops.reduce((a, o) => Math.max(a, Number(o && o.at) || 0), Math.max(stamp, born)) - Date.now();
  if (skew > SKEW_TOL) {
    console.warn("clock skew rejected (ncr)", { id, skewMs: skew });
    return json({ status: "clock_skew", skewMs: skew, serverNow: Date.now() });
  }
  const cfg = await ncrCfg(env), u = ncrUser(who);
  const ur = u ? await env.DB.prepare("SELECT name FROM users WHERE username=?").bind(u).first() : null;
  const me = { role, u, n: String((ur && ur.name) || u), mgr: cfg.mgr };
  /* 开单的登记信息。发现人记的是登录的这个人，不听请求里自报的；检验判 NG 自动开的（编号由检验记录推出来）
     只有检验员姓名，没有账号；作废后重开的，发现人照旧，重开的人记登录的这个人 */
  const prevId = String(((body.payload || {}).ncr || {}).prev || "");
  const prev0 = prevId ? ncrOf(await env.DB.prepare("SELECT payload FROM reports WHERE id=? AND type=?").bind(prevId, NCR_TYPE).first()) : {}, prevBy0 = prev0.by;
  const birth = () => {
    const o = { ...((body.payload || {}).ncr || {}) };
    const auto = !!o.auto && !!o.srcId && id === ("nc_" + o.srcId).slice(0, 64);
    o.auto = auto ? 1 : 0;
    if (auto) o.by = { u: "", n: String((o.by || {}).n || "") };
    else if (o.prev) { if (prev0.no) o.prevNo = prev0.no; if (prevBy0) o.by = prevBy0; if (u) o.prevBy = me.n; }
    else if (u) o.by = { u, n: me.n, ...(role !== "qc" ? { x: 1 } : {}) };
    return o;
  };
  /* 读 → 执行 → 只有库里还是刚才那一版才写；期间被别人抢先写了、抢先用了这个单号，就拿新的再执行一遍 */
  for (let i = 0; i < 8; i++) {
    const cur = await env.DB.prepare("SELECT type, item_no, updated_at, locked, deleted, payload, created_by FROM reports WHERE id=?").bind(id).first();
    if (cur && cur.type !== NCR_TYPE) return json({ error: "forbidden", reason: "type_change" }, 403);
    /* 库里那张没有内容（只剩个空壳）：当成还没开，由手上有内容的设备补回来 */
    const p0 = ncrPayload(cur), hollow = !!cur && !cur.deleted && !(p0.ncr && Array.isArray(p0.ncr.steps));
    const fresh = !cur || !!cur.deleted || hollow;
    if (fresh && role !== "admin" && role !== "qc") return json({ error: "forbidden", reason: "ncr_new" }, 403);
    const p = fresh ? { ...(body.payload || {}) } : p0;
    const rec = fresh ? { locked: 0, ncr: NCF.make(id, birth(), cfg) }
                      : { locked: Number(p.locked) || 0, ncr: p.ncr };
    if (fresh && !(rec.ncr.at > 0)) return json({ error: "bad_ncr" }, 400);
    if (fresh) rec.ncr.no = await ncrNextNo(env, cur, rec.ncr.at);
    const rejected = []; let did = 0, size = cur ? byteLen(cur.payload) : 0;
    for (const op of ops) {
      /* 一行最多存 2 MB：快满了就不再收评论、催办、附件，留出地方让流程走完 */
      if (op && (op.k === "cmt" || op.k === "file" || op.act === "nudge")) {
        size += op.k === "file" ? 2 * byteLen((op.f || {}).n) + 300 : byteLen(op.w) + 200;
        if (size > NCR_MAX) { rejected.push({ id: String(op.id || ""), why: "full" }); continue; }
      }
      const n0 = rec.ncr.log.length, why = NCF.apply(rec, op, cfg, me);
      /* 操作时间是设备自己报的（离线做的，联网后才到）：跟收到的时间差一小时以上，把收到的时间也记下，页面上写明 */
      if (!why && rec.ncr.log.length > n0 && Date.now() - (Number(op.at) || 0) > 3600e3) rec.ncr.log[n0].rt = Date.now();
      if (!why) did++;
      else if (why !== "dup" && why !== "same") rejected.push({ id: String((op && op.id) || ""), why });
    }
    const reply = (at) => json({ status: "saved", updatedAt: at, ncr: rec.ncr, locked: rec.locked, rejected });
    if (!fresh && !did) return reply(Number(cur.updated_at));
    /* 版本号必须比库里的大，别的设备才会来拉 */
    const at = cur ? Math.max(stamp, Number(cur.updated_at) + 1) : stamp;
    p.ncr = rec.ncr; p.locked = rec.locked;
    p.fields = { ...(p.fields || {}), itemNo: rec.ncr.no, po: rec.ncr.where };
    const now = Date.now(), by = String(who || ""), raw = JSON.stringify(p);
    const w = cur
      ? await env.DB.prepare(
          `UPDATE reports SET item_no=?, po=?, updated_at=?, deleted=0, locked=?, payload=?, updated_by=?, srv_at=?
           WHERE id=? AND type=? AND updated_at=? AND locked=? AND deleted=?
             AND (?=0 OR NOT EXISTS (SELECT 1 FROM reports x WHERE x.type=? AND x.item_no=? AND x.id<>?))`
        ).bind(rec.ncr.no, rec.ncr.where, at, rec.locked ? 1 : 0, raw, by, now, id, NCR_TYPE, cur.updated_at, cur.locked, cur.deleted,
               fresh ? 1 : 0, NCR_TYPE, rec.ncr.no, id).run()
      : await env.DB.prepare(
          `INSERT INTO reports (id,type,item_no,po,updated_at,deleted,locked,payload,created_by,created_at,updated_by,srv_at)
           SELECT ?,?,?,?,?,0,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM reports x WHERE x.type=? AND x.item_no=?)
           ON CONFLICT(id) DO NOTHING`
        ).bind(id, NCR_TYPE, rec.ncr.no, rec.ncr.where, at, rec.locked ? 1 : 0, raw, by, now, by, now, NCR_TYPE, rec.ncr.no).run();
    if (w && w.meta && w.meta.changes === 0) continue;
    hubNotify(env, ctx, { kind: "changed", type: NCR_TYPE, id, from: role, at });
    return reply(at);
  }
  return json({ error: "busy" }, 503);      /* 页面留着操作，下一轮再发 */
}
/* 照片 / 附件的槽位名里带着它属于哪一格（ps3_…、nfa2_…），按那一格核权限 */
const ncrSlotKey = (slot) => { const m = /^(?:p|nf)([sabe]\d)_/.exec(String(slot || "")); return m ? m[1] : ""; };
export async function ncrGatePhoto(env, id, cur, slot, role, who, method) {
  if (role === "admin") return null;
  const key = ncrSlotKey(slot);
  if (!key) return json({ error: "forbidden", reason: "ncr_bad_slot" }, 403);
  const u = ncrUser(who), t = ncrOf(cur), f = (t.files || {})[slot];
  /* 单上登记着的文件：不能绕开操作直接删内容（删要先发 delf，由规则判断）；内容已经在的也不能再换
     （回 kept，页面当作传完），不然已提交的依据可以被悄悄换掉 */
  if (f && method === "DELETE") return json({ error: "forbidden", reason: "ncr_file_listed" }, 403);
  /* 单上已经收下这个文件、是本人加的：照样让他把内容传完（加了照片马上改派给别人，内容晚一步才到） */
  const mine = method === "PUT" && !!u && !!f && f.by === u;
  if (!mine && !NCF.may(t, key, { role, u, mgr: (await ncrCfg(env)).mgr })) return json({ error: "forbidden", reason: "ncr_not_your_step" }, 403);
  if (f) {
    const have = await env.DB.prepare("SELECT updated_at, size FROM photos WHERE report_id=? AND slot=? AND deleted=0").bind(id, slot).first();
    if (have) return json({ status: "kept", updatedAt: Number(have.updated_at), size: have.size });
  }
  return null;
}
