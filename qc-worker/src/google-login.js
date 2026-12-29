/* 用 Google 登录。 */

import { enc, json, b64url, safeEqual, sign, unb64url, readCookie, readJson } from "./util.js";
import { NAME_MAX, USER_COLS, NO_PW, NEW_ROLE, newUserId, forgetUser, userCookies } from "./session.js";
import { NEW_SKILL } from "./users.js";

/* ── 用 Google 登录（2026-11-21）──────────────────────────────────────
   标准的「授权码」流程，全在服务端：
     /api/oauth/google/start     → 发一张 state cookie，跳去 Google 选账号
     /api/oauth/google/callback  → 核对 state，拿授权码 + 客户端密钥向 Google 换 id_token
       · 这个 Google 账号已经绑过 → 直接登录
       · 没绑过 → 发一张签名的「待注册」cookie（15 分钟），回登录页填邀请码
     /api/oauth/google/pending   → 登录页拿「待注册」的邮箱、姓名来显示
     /api/oauth/google/join      → 邀请码对了就建账号（检验员 QC）并登录
   id_token 是我们拿客户端密钥、走 TLS 直接从 Google 换来的，按 OpenID 规范这种情况
   不必再验签名，只核对 aud / iss / exp / email_verified。
   国内打不开 Google：这条路走不通时，用户名 + 密码照样能登（Google 注册的人可以在
   「修改密码」里给自己设一个密码）。 */
export const googleOn = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const GSTATE_COOKIE = "qc_gstate", GPEND_COOKIE = "qc_gpend", GPEND_MS = 15 * 60 * 1000;
const googleRedirect = (url) => `${url.origin}/api/oauth/google/callback`;
const redirect = (to, cookies = []) => {
  const h = new Headers({ location: to, "cache-control": "no-store" });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(null, { status: 302, headers: h });
};
const gCookie = (name, value, maxAgeSec, secure, path = "/") =>
  `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;

/* 「待注册」cookie：JSON 打成 base64url 再签名，客户端改不了里面的 Google 账号 */
async function packSigned(env, obj) {
  const body = b64url(enc.encode(JSON.stringify(obj)));
  return `${body}.${await sign(env.QC_COOKIE_SECRET, "gpend." + body)}`;
}
async function unpackSigned(env, raw) {
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot < 1) return null;
  const body = raw.slice(0, dot), sig = raw.slice(dot + 1);
  if (!safeEqual(sig, await sign(env.QC_COOKIE_SECRET, "gpend." + body))) return null;
  try {
    const o = JSON.parse(new TextDecoder().decode(unb64url(body)));
    return o && Number(o.exp) > Date.now() && o.sub ? o : null;
  } catch (_) { return null; }
}

export function apiGoogleStart(url, env, secure) {
  if (!googleOn(env)) return redirect("/?gerr=off");
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: googleRedirect(url), response_type: "code",
    scope: "openid email profile", state, prompt: "select_account",
  });
  return redirect("https://accounts.google.com/o/oauth2/v2/auth?" + q.toString(),
                  [gCookie(GSTATE_COOKIE, state, 600, secure, "/api/oauth/google")]);
}

/* 用 Google 账号的邮箱前半截生成用户名（不许 @、空格这些），撞了就加 2、3… */
async function freeUsername(env, email) {
  let base = String(email || "").split("@")[0].toLowerCase().replace(/[^\p{L}\p{N}._-]/gu, "").slice(0, 28);
  if (base.length < 2) base = "user";
  for (let i = 1; i < 1000; i++) {
    const cand = i === 1 ? base : base + i;
    if (!(await env.DB.prepare("SELECT id FROM users WHERE uname_key=?").bind(cand).first())) return cand;
  }
  return base + "-" + newUserId().slice(0, 6);
}

export async function apiGoogleCallback(request, url, env, secure) {
  const clearState = gCookie(GSTATE_COOKIE, "", 0, secure, "/api/oauth/google");
  const fail = (why) => redirect("/?gerr=" + why, [clearState]);
  if (!googleOn(env)) return fail("off");
  if (url.searchParams.get("error")) return fail("denied");
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  const want = readCookie(request, GSTATE_COOKIE) || "";
  if (!code || !state || !want || !safeEqual(state, want)) return fail("state");

  let tok;
  try {
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirect(url), grant_type: "authorization_code",
      }).toString(),
    });
    if (!r.ok) { console.warn("google token exchange failed", r.status); return fail("failed"); }
    tok = await r.json();
  } catch (e) { console.warn("google token exchange error", String(e)); return fail("failed"); }

  let claims = null;
  try { claims = JSON.parse(new TextDecoder().decode(unb64url(String(tok.id_token || "").split(".")[1] || ""))); }
  catch (_) {}
  if (!claims || claims.aud !== env.GOOGLE_CLIENT_ID ||
      !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) ||
      Number(claims.exp) * 1000 < Date.now() || !claims.sub) return fail("failed");
  if (claims.email_verified === false) return fail("unverified");

  const sub = String(claims.sub), email = String(claims.email || "");
  const row = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE google_sub=?`).bind(sub).first();
  if (row) {
    if (row.disabled) return fail("disabled");
    const now = Date.now();
    await env.DB.prepare("UPDATE users SET last_seen=?, email=? WHERE id=?").bind(now, email || row.email, row.id).run();
    forgetUser(row.id);
    return redirect("/", [clearState, ...(await userCookies(env, row, secure))]);
  }
  const pend = await packSigned(env, { sub, email, name: String(claims.name || "").slice(0, NAME_MAX),
                                       exp: Date.now() + GPEND_MS });
  return redirect("/?google=join", [clearState, gCookie(GPEND_COOKIE, pend, GPEND_MS / 1000, secure)]);
}

export async function apiGooglePending(request, env) {
  const p = await unpackSigned(env, readCookie(request, GPEND_COOKIE));
  if (!p) return json({ error: "none" }, 404);
  return json({ email: p.email, name: p.name });
}

/* POST /api/oauth/google/join {invite, name} —— Google 账号第一次进来：邀请码对了就建号 */
export async function apiGoogleJoin(request, env, secure) {
  const p = await unpackSigned(env, readCookie(request, GPEND_COOKIE));
  if (!p) return json({ error: "expired" }, 400);
  const body = await readJson(request);
  if (!body) return json({ error: "bad_json" }, 400);
  const inv = String(body.invite ?? "").trim().toLowerCase();
  const code = String(env.QC_INVITE_CODE || "").trim().toLowerCase();
  if (!code || !inv || !safeEqual(inv, code)) return json({ error: "bad_invite" }, 403);
  const name = String(body.name || "").trim();
  if (!name || name.length > NAME_MAX) return json({ error: "bad_name" }, 400);
  const clearPend = gCookie(GPEND_COOKIE, "", 0, secure);
  /* 同一个 Google 账号在两个标签里同时点了注册：第二个直接登录，不建第二个号 */
  const had = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE google_sub=?`).bind(p.sub).first();
  if (had) {
    if (had.disabled) return json({ error: "disabled" }, 403);
    return json({ status: "ok", role: had.role }, 200, {}, [clearPend, ...(await userCookies(env, had, secure))]);
  }
  const username = await freeUsername(env, p.email);
  const u = { id: newUserId(), username, name, role: NEW_ROLE, ver: 1 };
  try {
    await env.DB.prepare(
      `INSERT INTO users (id,username,uname_key,name,pw,role,ver,created_at,last_seen,email,google_sub,skill)
       VALUES (?,?,?,?,?,?,1,?,?,?,?,?)`
    ).bind(u.id, username, username.toLowerCase(), name, NO_PW, NEW_ROLE, Date.now(), Date.now(),
           p.email, p.sub, NEW_SKILL).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) return json({ error: "retry" }, 409);
    throw e;
  }
  return json({ status: "ok", role: NEW_ROLE, username }, 200, {}, [clearPend, ...(await userCookies(env, u, secure))]);
}
