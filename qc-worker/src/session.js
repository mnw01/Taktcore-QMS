/* 登录会话：认人（tokenAuth）、发令牌、三张 cookie、密码散列、用户缓存。
   登录 / 注册 / 改密码的接口在 accounts.js，Google 登录在 google-login.js。 */

import { enc, b64url, safeEqual, sign, unb64url } from "./util.js";

export const COOKIE = "qc_session";
/* 给前端读的角色副本：**不是** HttpOnly，前端拿它决定显示哪些按钮。
   改它只能让自己多看见几个按钮，真正的权限在 qc_session 那张签名 cookie 里。 */
const ROLE_COOKIE = "qc_role";
const TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days — a shift shouldn't re-login

/* 认得的角色**只此一份**。加角色时只改这里 —— 早先 tokenRole 里写的是
   `role !== "qc" && role !== "admin"`，跟登录那边的名单各存一份；加 viewer 时
   漏了这处，结果令牌发得出去、下一个请求验签就被打回，整个角色静默失效。 */
export const ROLES = new Set(["qc", "admin", "viewer"]);

/* 观察者口令会话的签名密钥：Cookie 密钥 + 当前观察者口令。改了口令 = 换了密钥，
   旧的观察者会话一个都验不过，不用另外踢人。 */
const viewerKey = (env) => `${env.QC_COOKIE_SECRET}|viewer|${env.QC_VIEWER_PASSCODE}`;

/* 共用口令会话的令牌：只剩观察者一种（QC / 管理员口令 2026-11-23 取消） */
export async function makeToken(env, role) {
  if (role !== "viewer") throw new Error("shared passcode sessions are viewer-only");
  const exp = String(Date.now() + TTL_MS);
  const msg = `${exp}.${role}`;
  return `${msg}.${await sign(viewerKey(env), msg)}`;
}

/* 个人账号的令牌：第二段是 `u~<用户 id>~<密码版本>`，不带角色 —— 角色每次现查。
   改密码 / 重置密码时 ver +1，旧令牌就对不上了。 */
async function makeUserToken(env, u) {
  const exp = String(Date.now() + TTL_MS);
  const msg = `${exp}.u~${u.id}~${Number(u.ver) || 1}`;
  return `${msg}.${await sign(env.QC_COOKIE_SECRET, msg)}`;
}

/** 验签并认出是谁；签不过、过期、格式不对、账号停用或密码已改都返回 null。
 *  返回 { role, who, user }：who 是写进记录 created_by / updated_by 的那个值，
 *  共用口令是 "@qc" 这种，个人账号是用户名；user 只有个人账号才有。
 *  老版本的 cookie 是 `exp.sig` 两段、不带角色，这里认不了 —— 换版之后所有人
 *  重登一次，正好让现场那几台重新用 QC 口令进来。
 *  先验签再查库：乱填的 cookie 不会打到数据库上。 */
export async function tokenAuth(env, token, ctx) {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const msg = token.slice(0, dot), sig = token.slice(dot + 1);
  const parts = msg.split(".");
  if (parts.length !== 2) return null;
  const [exp, who] = parts;
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return null;
  if (!ROLES.has(who) && !/^u~[0-9a-f]{16}~\d+$/.test(who)) return null;
  if (ROLES.has(who)) {
    /* 共用口令会话：只认观察者，而且要跟当前观察者口令对得上。
       以前 QC / 管理员口令登进来的会话（who = qc / admin）一律不认 —— 2026-11-23 起全部踢出去。 */
    if (who !== "viewer" || !env.QC_VIEWER_PASSCODE) return null;
    if (!safeEqual(sig, await sign(viewerKey(env), msg))) return null;
    return { role: who, who: "@" + who, user: null };
  }
  if (!safeEqual(sig, await sign(env.QC_COOKIE_SECRET, msg))) return null;
  const [, id, ver] = who.split("~");
  let u = await userById(env, id);
  /* 会话比缓存新：刚在别的实例上改过密码。缓存里那份是旧的，重查一次再判（不然改完密码最多 30 秒内会被踢回登录页） */
  if (u && Number(ver) > Number(u.ver)) { forgetUser(id); u = await userById(env, id); }
  if (!u || u.disabled || Number(u.ver) !== Number(ver) || !ROLES.has(u.role)) return null;
  /* 「最近使用」一小时最多写一次，不是每个请求都写 */
  const now = Date.now();
  if (now - Number(u.last_seen || 0) > SEEN_EVERY_MS) {
    u.last_seen = now;
    const p = env.DB.prepare("UPDATE users SET last_seen=? WHERE id=?").bind(now, id).run();
    if (ctx && ctx.waitUntil) ctx.waitUntil(Promise.resolve(p).catch(() => {}));
    else await p;
  }
  return { role: u.role, who: u.username, user: u };
}

/* ── 个人账号：密码、查用户 ──────────────────────────────────────────── */

const WHO_COOKIE = "qc_who";          // 前端读：「用户名|姓名」，只用来显示，不是权限
const PBKDF2_ITER = 100000;           // Workers 的 PBKDF2 上限就是 10 万次
export const UNAME_RE = /^[\p{L}\p{N}._-]{2,32}$/u;   // 不许 @ 开头，跟 "@qc" 这类口令标记分开
export const PW_MIN = 6, PW_MAX = 128, NAME_MAX = 40;
export const LOCK_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const USER_CACHE_MS = 30 * 1000;
const SEEN_EVERY_MS = 60 * 60 * 1000;
export const USER_COLS = "id,username,name,role,disabled,must_change,ver,created_at,last_seen,email,google_sub";
/* 用 Google 注册、还没设过密码的账号存这个：checkPw 认不出格式，任何密码都对不上 */
export const NO_PW = "!";
/* 新注册（用户名密码 / Google）的默认角色。用户 2026-11-21 从观察者改成检验员 QC：
   邀请码只发给自己人，注册完就要能录检验。管理员仍可在「用户管理」里改。 */
export const NEW_ROLE = "qc";

async function pbkdf2(pw, salt, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return b64url(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}
export async function makePw(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${PBKDF2_ITER}$${b64url(salt)}$${await pbkdf2(pw, salt, PBKDF2_ITER)}`;
}
export async function checkPw(pw, stored) {
  const [alg, iter, salt, hash] = String(stored || "").split("$");
  if (alg !== "pbkdf2-sha256" || !/^\d+$/.test(iter || "") || !salt || !hash) return false;
  return safeEqual(await pbkdf2(String(pw), unb64url(salt), Number(iter)), hash);
}
/* 用户名不存在时也算一遍哈希，免得靠响应快慢试出哪些用户名存在 */
export const DUMMY_PW = `pbkdf2-sha256$${PBKDF2_ITER}$AAAAAAAAAAAAAAAAAAAAAA$x`;
export const newUserId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
/* 重置用的临时密码：去掉 0/o/1/l/i 这些容易看错的字 */
export function tempPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(r, (b) => abc[b % abc.length]).join("");
}

/* 每个请求都要认人，不能每次都查库：缓存 30 秒。本 isolate 里改了用户就当场作废；
   别的 isolate 最多晚 30 秒生效 —— 停用 / 改角色「半分钟内」起作用。 */
const USER_CACHE = new Map();
async function userById(env, id) {
  const c = USER_CACHE.get(id);
  if (c && Date.now() - c.at < USER_CACHE_MS) return c.u;
  const u = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE id=?`).bind(id).first();
  USER_CACHE.set(id, { u, at: Date.now() });
  return u;
}
export const forgetUser = (id) => USER_CACHE.delete(id);

export const setCookie = (token, secure) =>
  `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${
    Math.floor(TTL_MS / 1000)}${secure ? "; Secure" : ""}`;

export const setRoleCookie = (role, secure) =>
  `${ROLE_COOKIE}=${role}; Path=/; SameSite=Lax; Max-Age=${
    Math.floor(TTL_MS / 1000)}${secure ? "; Secure" : ""}`;

/* 「用户名|姓名」副本，给前端显示「当前登录：谁」。共用口令会话没有这张（Max-Age=0 清掉，
   免得这台设备上次用账号登过、换口令登进来还显示上一个人的名字）。 */
export const setWhoCookie = (u, secure) => u
  ? `${WHO_COOKIE}=${encodeURIComponent(u.username + "|" + (u.name || ""))}; Path=/; SameSite=Lax; Max-Age=${
      Math.floor(TTL_MS / 1000)}${secure ? "; Secure" : ""}`
  : `${WHO_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;

export const clearCookie = (secure) => [
  `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
  `${ROLE_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
  setWhoCookie(null, secure),
];

/* 个人账号登录成功（登录 / 注册 / 改密码之后）下发的三张 cookie */
export const userCookies = async (env, u, secure) =>
  [setCookie(await makeUserToken(env, u), secure), setRoleCookie(u.role, secure), setWhoCookie(u, secure)];
