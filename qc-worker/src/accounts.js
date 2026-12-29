/* 自己的账号：用户名密码登录、注册、我是谁、改密码。 */

import { json, safeEqual, readJson } from "./util.js";
import {
  UNAME_RE, PW_MIN, PW_MAX, NAME_MAX, LOCK_FAILS, LOCK_MS, USER_COLS, NO_PW, NEW_ROLE, makePw,
  checkPw, DUMMY_PW, newUserId, forgetUser, userCookies
} from "./session.js";
import { NEW_SKILL } from "./users.js";

/* ── 个人账号接口 ─────────────────────────────────────────────────────
   注册 / 登录不需要会话（在路由的鉴权之前处理）；/api/me、/api/password 要会话；
   /api/users* 只给管理员（管理员口令或管理员账号都行）。 */

/* POST /api/login 带 username 时走这里。
   连续输错 LOCK_FAILS 次锁 LOCK_MS（按账号锁，不按 IP —— 厂里一个出口 IP 大家共用）。 */
export async function apiAccountLogin(env, body, secure) {
  const uname = String(body.username || "").trim();
  const pw = String(body.password || "");
  const row = uname
    ? await env.DB.prepare(`SELECT ${USER_COLS},pw,fails,lock_until FROM users WHERE uname_key=?`)
        .bind(uname.toLowerCase()).first()
    : null;
  const now = Date.now();
  if (row && Number(row.lock_until) > now) {
    return json({ error: "locked", retryAfter: Math.ceil((Number(row.lock_until) - now) / 1000) }, 429);
  }
  /* 先记一次、再验密码（2026-12-29）：原来是验完按读到的次数 +1，同时发一堆请求读到的都是同一个数，
     「输错 5 次锁 15 分钟」就绕过去了。加一和「满 5 次就锁」在同一句里；已经锁上的一行都不改 = 拒绝。
     密码对的在下面清零。 */
  if (row) {
    const hit = await env.DB.prepare(
      `UPDATE users SET lock_until = CASE WHEN fails + 1 >= ? THEN ? ELSE lock_until END,
         fails = CASE WHEN fails + 1 >= ? THEN 0 ELSE fails + 1 END
       WHERE id = ? AND lock_until <= ?`).bind(LOCK_FAILS, now + LOCK_MS, LOCK_FAILS, row.id, now).run();
    if (hit && hit.meta && hit.meta.changes === 0) return json({ error: "locked", retryAfter: Math.ceil(LOCK_MS / 1000) }, 429);
  }
  const good = await checkPw(pw, row ? row.pw : DUMMY_PW);
  if (!row || !good) {
    return json({ error: "bad_login" }, 401);
  }
  if (row.disabled) return json({ error: "disabled" }, 403);
  await env.DB.prepare("UPDATE users SET fails=0, lock_until=0, last_seen=? WHERE id=?").bind(now, row.id).run();
  forgetUser(row.id);
  return json({ status: "ok", role: row.role, mustChange: !!row.must_change }, 200, {},
              await userCookies(env, row, secure));
}

/* POST /api/register {invite, username, name, password}
   邀请码是单独一个（wrangler.toml 的 QC_INVITE_CODE，用户 2026-11-21 定为 gj668），
   不再拿口令当邀请码。不分大小写、去掉首尾空格 —— 手机输入法常把首字母自动大写。
   没配这个变量就是「暂停注册」，谁也注册不了。
   新账号默认检验员 QC（NEW_ROLE），注册完直接登录。 */
export async function apiRegister(env, body, secure) {
  const inv = String(body.invite ?? "").trim().toLowerCase();
  const code = String(env.QC_INVITE_CODE || "").trim().toLowerCase();
  if (!code || !inv || !safeEqual(inv, code)) return json({ error: "bad_invite" }, 403);
  const username = String(body.username || "").trim();
  const name = String(body.name || "").trim();
  const pw = String(body.password || "");
  if (!UNAME_RE.test(username)) return json({ error: "bad_username" }, 400);
  if (!name || name.length > NAME_MAX) return json({ error: "bad_name" }, 400);
  if (pw.length < PW_MIN || pw.length > PW_MAX) return json({ error: "bad_password", min: PW_MIN }, 400);
  const key = username.toLowerCase();
  if (await env.DB.prepare("SELECT id FROM users WHERE uname_key=?").bind(key).first()) {
    return json({ error: "username_taken" }, 409);
  }
  const u = { id: newUserId(), username, name, role: NEW_ROLE, ver: 1 };
  try {
    await env.DB.prepare(
      `INSERT INTO users (id,username,uname_key,name,pw,role,ver,created_at,last_seen,skill)
       VALUES (?,?,?,?,?,?,1,?,?,?)`
    ).bind(u.id, username, key, name, await makePw(pw), NEW_ROLE, Date.now(), Date.now(), NEW_SKILL).run();
  } catch (e) {
    /* 两个人同时抢同一个用户名：上面那句查不出来，UNIQUE 在这里挡 */
    if (/UNIQUE/i.test(String(e && e.message))) return json({ error: "username_taken" }, 409);
    throw e;
  }
  return json({ status: "ok", role: NEW_ROLE }, 200, {}, await userCookies(env, u, secure));
}

/* GET /api/me —— 当前是谁。口令会话 user 为 null。
   hasPassword：用 Google 注册、还没设过密码的是 false（「修改密码」那里变成「设置密码」）。 */
export async function apiMe(env, auth) {
  const u = auth.user;
  if (!u) return json({ status: "ok", role: auth.role, user: null });
  const row = await env.DB.prepare("SELECT pw,skill FROM users WHERE id=?").bind(u.id).first();
  /* skill：本人的能力评分（用户 2026-12-17「每个QC自己这里可以显示自己的分数」），侧边栏名字下面显示 */
  return json({ status: "ok", role: auth.role,
                user: { username: u.username, name: u.name, email: u.email || "", google: !!u.google_sub,
                        mustChange: !!u.must_change, hasPassword: !!row && row.pw !== NO_PW,
                        skill: row && row.skill != null ? Number(row.skill) : null } });
}

/* POST /api/password {old, new} —— 改自己的密码（被重置后第一次登录也走这里）。
   还没有密码的（Google 注册的）不用填旧密码，直接设一个 —— 设好之后用户名 + 密码也能登。
   改完 ver +1：别的设备上的旧会话作废，这台设备拿新 cookie 继续用。 */
export async function apiChangePassword(request, env, auth, secure) {
  if (!auth.user) return json({ error: "no_account" }, 400);
  const body = await readJson(request);
  if (!body) return json({ error: "bad_json" }, 400);
  const row = await env.DB.prepare(`SELECT ${USER_COLS},pw FROM users WHERE id=?`).bind(auth.user.id).first();
  if (!row) return json({ error: "unauthorized" }, 401);
  if (row.pw !== NO_PW && !(await checkPw(String(body.old || ""), row.pw))) return json({ error: "bad_password" }, 403);
  const pw = String(body.new || "");
  if (pw.length < PW_MIN || pw.length > PW_MAX) return json({ error: "weak_password", min: PW_MIN }, 400);
  const ver = Number(row.ver) + 1;
  await env.DB.prepare(
    "UPDATE users SET pw=?, must_change=0, ver=?, fails=0, lock_until=0 WHERE id=?"
  ).bind(await makePw(pw), ver, row.id).run();
  forgetUser(row.id);
  return json({ status: "ok" }, 200, {}, await userCookies(env, { ...row, ver }, secure));
}
