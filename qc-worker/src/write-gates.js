/* 写入前的权限检查：结构图任务、画图 / 问答服务、问答记录，以及观察者只读那道闸给问答开的口子。
   不合格处理单的检查在 ncr.js；锁定、配置记录在 reports.js / photos.js。 */

import { json } from "./util.js";
import { ASK_TYPE, KDOC_TYPE, PRIVATE_TYPES, JOB_TYPE, AGENT_TYPE, NCR_TYPE } from "./record-types.js";
import { ncrGateReport, ncrGatePhoto } from "./ncr.js";

/* ── 结构图生成任务（structjob）和画图服务心跳（structagent）的写闸 ──────────
   流程：QC / 管理员提交工艺单 → 一条 structjob（status "queued"）+ 工艺单文件放在
   "src" 槽位 → 管理员电脑上的画图服务（tools/struct-agent，role "agent"）领走、
   出图、把 PNG/PDF 传到这条任务上、改成 "review" → 管理员在页面上发布 / 重画 / 删除。
   观察者照旧一刀切只读（用户 2026-10-27 定的：这个口子不开），提交不了。

     · QC：只能**建**任务，或者改一条还在待批准（pending）的任务，写进去的状态也必须是
       pending —— 管理员批准（改成 queued）之后画图服务才领；照片只能传 "src"（工艺单）。
       批准之后的任务、出的图、心跳一概不能碰。
     · agent：只能写 structjob / structagent 这两种，照片只能写在 structjob 上；
       别的记录、删除一律不行。
     · 管理员：不受这道闸限制（发布 / 重画就是管理员改任务）。
   返回 null = 交给后面的常规检查；否则就是要直接回的响应。 */

const jobStatus = (raw) => {
  try { return ((typeof raw === "string" ? JSON.parse(raw) : raw || {}).structjob || {}).status || null; }
  catch (_) { return null; }
};
export async function jobGateReport(request, env, id, role, who) {
  if (role === "admin") return null;
  let body = {};
  try { body = await request.clone().json(); } catch (_) {}
  const type = String(body.type || "fqc");
  const cur = await env.DB.prepare("SELECT type, payload, created_by FROM reports WHERE id=?").bind(id).first();
  const curType = cur ? cur.type : null;
  const no = (why) => json({ error: "forbidden", reason: why }, 403);
  if (role === "agent") {
    if ((type === JOB_TYPE || type === AGENT_TYPE) && (!cur || curType === type)) return null;
    /* 问答 / 知识库：只能往已经建好的那条里写（回答、抽字结果），不能新建 */
    if (PRIVATE_TYPES.has(type) && cur && curType === type) return null;
    return no("agent_scope");
  }
  /* 改类型只有管理员能做（2026-11-27 修）：原来「只有管理员能写」只看请求里自报的类型，QC 把一张已发布
     结构图（ADMIN_TYPES，编号是随机串、不以 __ 打头）报成 fqc 就能整条覆盖掉。正常页面从不改一条记录的
     类型（老记录没有 type 的，两边都按 fqc 算），所以这一刀不误伤。 */
  if (cur && curType !== type) return no("type_change");
  /* 问答（2026-11-27 起所有角色可用）：能新建，已有的只能写自己建的那条 */
  if (type === ASK_TYPE) return !cur || (!!who && cur.created_by === who) ? null : no("not_owner");
  if (type === KDOC_TYPE) return no("admin_only");
  if (type === NCR_TYPE) return ncrGateReport(cur, body, role);
  if (type === AGENT_TYPE || curType === AGENT_TYPE) return no("agent_only");
  /* QC 交的任务先是 pending（待批准），管理员批准才改成 queued、画图服务才领（用户 2026-10-27：
     「不能一提交就全部自动去生成」）。所以 QC 只能写 pending，也只能改还在 pending 的。 */
  if (type === JOB_TYPE || curType === JOB_TYPE) {
    if (type !== JOB_TYPE || jobStatus(body.payload) !== "pending") return no("job_submit_only");
    if (cur && jobStatus(cur.payload) !== "pending") return no("job_taken");
  }
  return null;
}
/* 观察者「只读」那道闸给 AI 智能问答开的口子（2026-11-27 起所有角色可用）：只放行 PUT 一条问答记录
   （新建，或改自己的 —— 归属 jobGateReport 还会再核一遍）和 DELETE 自己的问答对话；2026-12-03 起再加
   往自己的问答记录里传 / 删附图。别的写照旧 403。 */
export async function viewerAskWrite(request, env, seg, m, who) {
  if (seg[1] === "photo" && seg[2] && seg[3] && (m === "PUT" || m === "DELETE")) {
    let id = ""; try { id = decodeURIComponent(seg[2]); } catch (_) { return false; }
    const c = await env.DB.prepare("SELECT type, created_by FROM reports WHERE id=?").bind(id).first();
    return !!c && c.type === ASK_TYPE && !!who && c.created_by === who;
  }
  if (seg[1] !== "report" || !seg[2] || seg[3]) return false;
  if (m === "PUT") {
    let b = null; try { b = await request.clone().json(); } catch (_) {}
    return !!b && b.type === ASK_TYPE;
  }
  if (m === "DELETE") {
    let id = ""; try { id = decodeURIComponent(seg[2]); } catch (_) { return false; }
    const c = await env.DB.prepare("SELECT type, created_by FROM reports WHERE id=?").bind(id).first();
    return !!c && c.type === ASK_TYPE && !!who && c.created_by === who;
  }
  return false;
}

export async function jobGatePhoto(env, id, slot, role, method, who) {
  if (role === "admin") return null;
  const cur = await env.DB.prepare("SELECT type, payload, created_by FROM reports WHERE id=?").bind(id).first();
  const t = cur ? cur.type : null;
  const no = (why) => json({ error: "forbidden", reason: why }, 403);
  if (role === "agent") return t === JOB_TYPE ? null : no("agent_scope");
  /* 问答附图（用户 2026-12-03：「拍照问这个工艺做的对不对」）：提问人往自己那条问答记录里传 / 删图片。
     别人的问答记录、资料（kdoc）照旧只限管理员 */
  if (t === ASK_TYPE) return !!who && cur.created_by === who ? null : no("not_owner");
  if (t === NCR_TYPE) return ncrGatePhoto(env, id, cur, slot, role, who, method);
  if (PRIVATE_TYPES.has(t)) return no("admin_only");
  if (t === AGENT_TYPE) return no("agent_only");
  if (t === JOB_TYPE) {
    /* 工艺单可能比管理员批准晚一步传完（大文件、网慢），所以批准后（queued）也还让传 */
    const st = jobStatus(cur.payload);
    if (method !== "PUT" || slot !== "src" || (st !== "pending" && st !== "queued")) return no("job_submit_only");
  }
  return null;
}
