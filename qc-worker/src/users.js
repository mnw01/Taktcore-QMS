/* 用户管理（只给管理员）：账号列表、改角色 / 停用 / 改姓名 / 评分、重置密码，和「主管理员」规则。 */

import { json, readJson } from "./util.js";
import { ROLES, NAME_MAX, USER_COLS, makePw, tempPassword, forgetUser } from "./session.js";

/* ── 主管理员（用户 2026-11-21）──────────────────────────────────────
   wrangler.toml 的 QC_OWNER = 主管理员的用户名（不分大小写）。两条规则：
     ① 主管理员只有他自己能动：别的管理员（包括用共用管理员口令登录的）不能停用、
        降级、重置他的密码；
     ② 管理员的任免只有主管理员能做：把人设成管理员、撤掉管理员、停用或重置某个
        管理员账号，都要主管理员本人。其他管理员只能在检验员 / 观察者之间调整普通账号。
   没配 QC_OWNER 时没有主管理员，回到原来「管理员之间互相都能改」的规则。 */
const ownerKey = (env) => String(env.QC_OWNER || "").trim().toLowerCase();
const isOwnerName = (env, username) => !!ownerKey(env) && String(username || "").toLowerCase() === ownerKey(env);
const actorIsOwner = (env, auth) => !!(auth && auth.user) && isOwnerName(env, auth.user.username);

/* GET /api/users —— 用户列表（不含密码），新注册的排前面。
   顺带告诉前端谁是主管理员、当前操作的人是不是主管理员（只决定按钮摆不摆，规则在服务端） */
/* 能力评分（skill，管理员手动打 0–100，NULL = 没评过）只在这里和 apiUpdateUser 读写，
   不进 USER_COLS —— 登录、鉴权那条路径不依赖这一列。
   近 30 天检验份数（jobs30）现算：按 created_by = 用户名数六个检验板块和三个测试板块（SKILL_TYPES）里没删的记录，只做参考。 */
/* 新注册（用户名密码 / Google）的账号默认能力评分 100（用户 2026-12-17「新注册的进去默认是100分」） */
export const NEW_SKILL = 100;
export const SKILL_TYPES = ["iqc", "ipqc", "fqc", "oqc", "lab", "cfr1633", "rollus", "rolleu", "comprec"];
const JOBS_WINDOW_MS = 30 * 24 * 3600 * 1000;
export async function apiListUsers(env, auth) {
  const rows = (await env.DB.prepare(
    `SELECT ${USER_COLS},skill FROM users ORDER BY created_at DESC`
  ).all()).results || [];
  const jobs = new Map(((await env.DB.prepare(
    `SELECT created_by AS who, COUNT(*) AS n FROM reports
      WHERE deleted=0 AND created_at>=? AND type IN (${SKILL_TYPES.map(() => "?").join(",")})
      GROUP BY created_by`
  ).bind(Date.now() - JOBS_WINDOW_MS, ...SKILL_TYPES).all()).results || []).map((r) => [r.who, r.n]));
  /* google_sub 不往外给，只给「是不是 Google 账号」 */
  return json({
    users: rows.map(({ ver, google_sub, ...r }) =>
      ({ ...r, google: !!google_sub, disabled: !!r.disabled, must_change: !!r.must_change, owner: isOwnerName(env, r.username),
         jobs30: jobs.get(r.username) || 0 })),
    ownerSet: !!ownerKey(env), meOwner: actorIsOwner(env, auth),
  });
}

/* POST /api/users/:id {role?, disabled?, name?} —— 改角色 / 停用 / 改姓名。
   不许对自己降级或停用：管理员一手滑就把自己（可能是唯一的管理员账号）锁在外面。 */
export async function apiUpdateUser(request, env, id, auth) {
  const body = await readJson(request);
  if (!body) return json({ error: "bad_json" }, 400);
  const row = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE id=?`).bind(id).first();
  if (!row) return json({ error: "not_found" }, 404);
  const self = !!(auth.user && auth.user.id === id);
  const role = body.role == null ? null : String(body.role);
  if (role != null && !ROLES.has(role)) return json({ error: "bad_role" }, 400);
  const disabled = body.disabled == null ? null : (body.disabled ? 1 : 0);
  let name = null;
  if (body.name != null) {
    name = String(body.name).trim();
    if (!name || name.length > NAME_MAX) return json({ error: "bad_name" }, 400);
  }
  /* skill：0–100 的整数；传 null 表示清掉（回到「未评分」）。不传就不动 */
  const hasSkill = Object.prototype.hasOwnProperty.call(body, "skill");
  let skill = null;
  if (hasSkill && body.skill !== null) {
    skill = Number(body.skill);
    if (!Number.isInteger(skill) || skill < 0 || skill > 100) return json({ error: "bad_skill" }, 400);
  }
  if (self && ((role != null && role !== "admin") || disabled === 1)) return json({ error: "self" }, 400);
  if (ownerKey(env) && !actorIsOwner(env, auth)) {
    /* ① 主管理员只有自己能动（改姓名也不行） */
    if (isOwnerName(env, row.username)) return json({ error: "owner" }, 403);
    /* ② 管理员的任免、停用只有主管理员能做 */
    const touchesAdmin = row.role === "admin" || role === "admin";
    if (touchesAdmin && (role != null || disabled != null)) return json({ error: "owner_only" }, 403);
  }
  await env.DB.prepare(
    "UPDATE users SET role=COALESCE(?,role), disabled=COALESCE(?,disabled), name=COALESCE(?,name) WHERE id=?"
  ).bind(role, disabled, name, id).run();
  if (hasSkill) await env.DB.prepare("UPDATE users SET skill=? WHERE id=?").bind(skill, id).run();
  forgetUser(id);
  return json({ status: "ok" });
}

/* POST /api/users/:id/reset —— 重置密码：生成临时密码（只在这次响应里出现一次），
   对方用它登录后必须先改密码才能用。旧会话一并作废。 */
export async function apiResetPassword(env, id, auth) {
  if (auth.user && auth.user.id === id) return json({ error: "self" }, 400);
  const row = await env.DB.prepare("SELECT id,username,role FROM users WHERE id=?").bind(id).first();
  if (!row) return json({ error: "not_found" }, 404);
  /* 重置管理员的密码等于能登进他的账号 —— 跟任免一样，只有主管理员能做；主管理员本人谁也不能重置 */
  if (ownerKey(env) && !actorIsOwner(env, auth)) {
    if (isOwnerName(env, row.username)) return json({ error: "owner" }, 403);
    if (row.role === "admin") return json({ error: "owner_only" }, 403);
  }
  const temp = tempPassword();
  await env.DB.prepare(
    "UPDATE users SET pw=?, must_change=1, ver=ver+1, fails=0, lock_until=0 WHERE id=?"
  ).bind(await makePw(temp), id).run();
  forgetUser(id);
  return json({ status: "ok", temp });
}
