/**
 * prestova-qc — inspection report sync backend.
 *
 * Serves the single-file front end and a small JSON API over D1 (report text)
 * and R2 (photos). Conflict rule is last-write-wins on the client's
 * `updated_at`, which is what a per-container form actually wants — two people
 * rarely edit the same container, and when they do the later save should stand.
 *
 * ── 共用口令：只剩观察者（2026-11-23）────────────────────────────────
 * 原来 QC_PASSCODE（检验员）、QC_ADMIN_PASSCODE（管理员）、QC_VIEWER_PASSCODE（观察者）
 * 三个共用口令。用户 2026-11-23：「把共用口令全部踢出去，删除 QC 和管理员共享口令登录，
 * 只保留一个观察者，并修改密码」。现在：
 *   · 检验员、管理员只能用个人账号（用户名密码 / Google）登录；QC / 管理员口令一律 401，
 *     那两个 secret 已经不读了，可以从 Cloudflare 删掉。
 *   · 以前用 QC / 管理员口令登进来的会话，令牌一律不认（下一个请求 401，页面回登录页）。
 *   · 观察者口令保留。观察者会话的签名把**当前观察者口令**也算进去：改了口令，
 *     所有旧的观察者会话自动失效，不用另外踢人。
 *
 * 角色写进那张 HMAC 签名的 cookie 里（个人账号是每次现查），**客户端伪造不了**：
 * qc 角色发来的删除请求、写基础资料/标准表的请求，服务端这一层直接 403。
 * 前端也按角色藏按钮，但那只是不碍眼，真正的闸门在这里。
 *
 * ── 个人账号（2026-11-21）──────────────────────────────────────────
 * 用户名 + 密码（或 Google 账号）。凭邀请码 QC_INVITE_CODE 自己注册，默认检验员 QC；管理员在
 * 「用户管理」里改角色、停用、重置密码。账号会话的令牌里只带用户 id 和密码版本号，**角色每次现查**
 * （USER_CACHE 缓存 30 秒），所以改角色 / 停用不用等对方重登。
 * 每条记录的 created_by / updated_by 由这里按会话写，见 apiPutReport。
 */

import { LOGIN_ART, LOGIN_ART_VER } from "./login-art.js";
import { apiWeather } from "./weather.js";
import { NCF } from "./ncr-flow.js";

const COOKIE = "qc_session";
/* 给前端读的角色副本：**不是** HttpOnly，前端拿它决定显示哪些按钮。
   改它只能让自己多看见几个按钮，真正的权限在 qc_session 那张签名 cookie 里。 */
const ROLE_COOKIE = "qc_role";
const TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days — a shift shouldn't re-login
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_SRC_BYTES = 30 * 1024 * 1024;
/* 放宽到 30MB 的槽位：结构图任务的工艺单 "src"，和不合格处理单每一步的附件 "nf…"（2026-12-21：
   供应商 8D 报告、扣款单这类 PDF / Excel，扫描件常常超过 8MB）。照片仍是 8MB。
   跟前端 ST_SRC_MAX / NC_FILE_MAX 是同一个数，改一个必须改另一个。 */
const bigSlot = (slot) => slot === "src" || /^nf/.test(slot);
/* 时钟超前多少算「这台设备的钟坏了」。记录和照片两条写入路径共用同一个容差，
   免得哪天只调一处、两条路对同一台设备给出不同答案。 */
const SKEW_TOL = 5 * 60 * 1000;

/* ── helpers ─────────────────────────────────────────────────────────── */

const enc = new TextEncoder();

/** cookies 传数组时逐条 append —— 一个响应要同时下发 session 和 role 两张 */
const json = (data, status = 200, headers = {}, cookies = []) => {
  const h = new Headers({ "content-type": "application/json; charset=utf-8", ...headers });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(data), { status, headers: h });
};

function b64url(buf) {
  let s = "";
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Length-independent compare so a wrong passcode can't be timed character by character. */
function safeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function sign(secret, msg) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}

/* 认得的角色**只此一份**。加角色时只改这里 —— 早先 tokenRole 里写的是
   `role !== "qc" && role !== "admin"`，跟登录那边的名单各存一份；加 viewer 时
   漏了这处，结果令牌发得出去、下一个请求验签就被打回，整个角色静默失效。 */
const ROLES = new Set(["qc", "admin", "viewer"]);

/* 观察者口令会话的签名密钥：Cookie 密钥 + 当前观察者口令。改了口令 = 换了密钥，
   旧的观察者会话一个都验不过，不用另外踢人。 */
const viewerKey = (env) => `${env.QC_COOKIE_SECRET}|viewer|${env.QC_VIEWER_PASSCODE}`;

/* 共用口令会话的令牌：只剩观察者一种（QC / 管理员口令 2026-11-23 取消） */
async function makeToken(env, role) {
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
async function tokenAuth(env, token, ctx) {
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
  const u = await userById(env, id);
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
const UNAME_RE = /^[\p{L}\p{N}._-]{2,32}$/u;   // 不许 @ 开头，跟 "@qc" 这类口令标记分开
const PW_MIN = 6, PW_MAX = 128, NAME_MAX = 40;
const LOCK_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const USER_CACHE_MS = 30 * 1000;
const SEEN_EVERY_MS = 60 * 60 * 1000;
const USER_COLS = "id,username,name,role,disabled,must_change,ver,created_at,last_seen,email,google_sub";
/* 用 Google 注册、还没设过密码的账号存这个：checkPw 认不出格式，任何密码都对不上 */
const NO_PW = "!";
/* 新注册（用户名密码 / Google）的默认角色。用户 2026-11-21 从观察者改成检验员 QC：
   邀请码只发给自己人，注册完就要能录检验。管理员仍可在「用户管理」里改。 */
const NEW_ROLE = "qc";

function unb64url(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function pbkdf2(pw, salt, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return b64url(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}
async function makePw(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${PBKDF2_ITER}$${b64url(salt)}$${await pbkdf2(pw, salt, PBKDF2_ITER)}`;
}
async function checkPw(pw, stored) {
  const [alg, iter, salt, hash] = String(stored || "").split("$");
  if (alg !== "pbkdf2-sha256" || !/^\d+$/.test(iter || "") || !salt || !hash) return false;
  return safeEqual(await pbkdf2(String(pw), unb64url(salt), Number(iter)), hash);
}
/* 用户名不存在时也算一遍哈希，免得靠响应快慢试出哪些用户名存在 */
const DUMMY_PW = `pbkdf2-sha256$${PBKDF2_ITER}$AAAAAAAAAAAAAAAAAAAAAA$x`;
const newUserId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
/* 重置用的临时密码：去掉 0/o/1/l/i 这些容易看错的字 */
function tempPassword() {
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
const forgetUser = (id) => USER_CACHE.delete(id);

function readCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

const setCookie = (token, secure) =>
  `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${
    Math.floor(TTL_MS / 1000)}${secure ? "; Secure" : ""}`;

const setRoleCookie = (role, secure) =>
  `${ROLE_COOKIE}=${role}; Path=/; SameSite=Lax; Max-Age=${
    Math.floor(TTL_MS / 1000)}${secure ? "; Secure" : ""}`;

/* 「用户名|姓名」副本，给前端显示「当前登录：谁」。共用口令会话没有这张（Max-Age=0 清掉，
   免得这台设备上次用账号登过、换口令登进来还显示上一个人的名字）。 */
const setWhoCookie = (u, secure) => u
  ? `${WHO_COOKIE}=${encodeURIComponent(u.username + "|" + (u.name || ""))}; Path=/; SameSite=Lax; Max-Age=${
      Math.floor(TTL_MS / 1000)}${secure ? "; Secure" : ""}`
  : `${WHO_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;

const clearCookie = (secure) => [
  `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
  `${ROLE_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
  setWhoCookie(null, secure),
];

/* 个人账号登录成功（登录 / 注册 / 改密码之后）下发的三张 cookie */
const userCookies = async (env, u, secure) =>
  [setCookie(await makeUserToken(env, u), secure), setRoleCookie(u.role, secure), setWhoCookie(u, secure)];

/* ── passcode gate page ──────────────────────────────────────────────── */

/* 公司标志（房子 + 叶子，96px PNG），跟前端源文件里的 CO_MARK 是同一张（test.mjs 校验两边一致）。
   登录卡片上的图和浏览器标签页图标都用它（用户 2026-11-20：标签页图标换成公司 logo）。 */
const CO_MARK = "data:image/png;base64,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";

/* 浏览器标签页图标：CO_MARK 削圆角的那张，跟前端源文件里的 CO_ICON 同一张（test.mjs 校验） */
const CO_ICON = "data:image/png;base64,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";

/* ── 换域名（用户 2026-12-20：买了 prestova.app，系统换到这个根域名上，不带 qc.）──────────────
   旧地址 qc.prestova.workers.dev 不关（wrangler.toml 里 workers_dev = true）：
     · 接口在旧地址照常能用 —— 各台设备本机没上传的记录要从旧地址传上来（浏览器的本机数据按网址隔离，
       新地址读不到旧地址存的东西）；画图服务的配置文件里写的也还是旧地址。
     · 页面在旧地址打开时：本机没有待上传的记录 → 跳到新地址；有 → 留在旧地址，传完再跳。
       已登录的走应用里的 moveMaybe（前端源文件），没登录的走登录页脚本（这一页，body 的 data-move）。
     · 跳之前先问一下新地址的 /api/health：新地址还没通（自定义域名没建好、证书没签好）就不跳，
       大家照常在旧地址用。
     · 跳的时候把语言、深浅色这几个本机设置带过去（地址 # 后面的 qcmv=，新地址读完就从地址栏抹掉）。
   前端源文件里有同样的 MOVE_FROM / MOVE_TO，test.mjs 核对两边一致。 */
const MOVE_FROM = "qc.prestova.workers.dev";
const MOVE_TO = "https://prestova.app";

/* 「Continue with Google」按钮：Google 官方的四色 G */
const GOOGLE_BTN = `<a class="gbtn" href="/api/oauth/google/start"><svg viewBox="0 0 48 48" aria-hidden="true">` +
  `<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>` +
  `<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>` +
  `<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>` +
  `<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>` +
  `</svg>Continue with Google</a>`;

const GATE = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Prestova · Quality Management System</title>
<meta name="apple-mobile-web-app-title" content="Prestova QMS">
<link rel="icon" type="image/png" href="${CO_ICON}"><link rel="apple-touch-icon" href="${CO_MARK}">
<script>
/* 从旧地址跳过来的：把带过来的几项本机设置存下，再把它从地址栏抹掉（见 worker.js「换域名」）。
   只认这几个键、只认这几个值，别的一律不存 —— 谁都能拼一个这样的链接。 */
try{ if(location.hash.indexOf("#qcmv=")===0){
  const o=JSON.parse(decodeURIComponent(location.hash.slice(6)))||{};
  const OK={"qc-lang":["zh","id","en"],"qc-gate-lang":["en","zh","id"],"qc-theme":["light","dark"],"qc-side-mini":["0","1"]};
  Object.keys(OK).forEach(k=>{ if(OK[k].indexOf(o[k])>=0) localStorage.setItem(k,o[k]); });
  history.replaceState(null,"",location.pathname+location.search);
} }catch(e){}
/* 跟主应用同一个开关（localStorage qc-theme，同源所以读得到），默认浅色 */
try{document.documentElement.setAttribute("data-theme",localStorage.getItem("qc-theme")==="dark"?"dark":"light")}catch(e){}
</script>
<style>
/* 2026-10-07 跟主应用新界面对齐：内容区的格子底、白卡片、公司 logo；
   深色是 Claude 面板那套暖灰。这一页是 worker 独立发的一段 HTML，拿不到主应用的
   样式表，所以值写一遍 —— 改这里的时候记得跟前端源文件里「界面风格：照 Cloudflare
   控制台」那段 token 一起改。按钮 2026-12-27 由蓝改成素色：浅色跟主应用一样深灰，
   深色时它和「使用 Google 继续」那条用同一个浅灰 #f2f2f2（用户要两条一样；Google 品牌规范只准白 / #131314 / #f2f2f2 三种底，所以不用主应用的米灰）。
   字体：主应用内联了 Inter，这一页没有（48KB 不值得为一个登录框带上），
   用系统无衬线，Windows 上是 Segoe UI，观感接近。 */
:root{
  color-scheme:light;
  --canvas:#fbfbfb; --grid:rgba(15,23,41,.055);
  --card:#ffffff; --card-line:rgba(10,10,10,.1);
  --ink:#18181b; --ink-2:#525252; --ink-3:#737373;
  --field:#ffffff; --field-line:rgba(10,10,10,.14);
  --accent:#005FB8; --accent-fill:#262624; --accent-on:#ffffff; --accent-hv:1.1; --no:#b0342a;
  --sh:0 1px 2px rgba(0,0,0,.05);
}
:root[data-theme="dark"]{
  color-scheme:dark;
  --canvas:#262624; --grid:rgba(235,225,205,.05);
  --card:#30302e; --card-line:#3e3d39;
  --ink:#e3e1d9; --ink-2:#bcbab1; --ink-3:#8e8c85;
  --field:#262624; --field-line:#4a4844;
  --accent:#4CC2FF; --accent-fill:#f2f2f2; --accent-on:#1f1f1f; --accent-hv:.95; --no:#e08c82;
  --sh:none;
}
*{box-sizing:border-box}
/* 2026-11-21 改版（用户：「登录页面重新设计一下，去看看其他大型网站是怎么做的」）。
   照 GitHub / Microsoft / Atlassian / Cloudflare 这类登录页的共同做法：
     · 电脑上左右分栏：左边品牌区（公司标志、系统名、各检验板块），右边一栏表单；
     · 一次只做一件事：主页面就是「登录」，注册、口令登录是下面的文字链接，不再是三个切换栏；
     · 第三方登录（Google）放最上面，下面一条「or」分隔线再是用户名密码；
     · 字号跟原来一样（用户：「字体大小不变」），只有每一页的大标题是新加的。
   手机上左边那栏收成表单上方的一行标志 + 公司名。 */
/* 品牌区配色：深墨蓝底 + 公司标志的米色（不随浅色 / 深色主题变 —— 它本来就是深底）。
   用户嫌第一版「太土」（蓝渐变 + 格子 + 板块清单），这一版走高端家居品牌的路子：
   衬线大标题、米色斜体、一张床垫剖面图（像工艺单上的结构示意，逐层细线标注）。 */
:root{ --main:#ffffff;
  --b-bg:#e8ecf1; --b-bg-2:#f8fafc; --b-ink:#14233a; --b-ink-2:rgba(20,35,58,.66);
  --b-sand:#8c6a36; --b-sand-2:#b39567; --b-line:rgba(20,35,58,.12); --b-sh:.16; --b-grid:rgba(20,35,58,.06) }
/* 深色：左边用暖调炭灰，比右边那块（应用原来的 #262624）深一档，同一个色调 */
:root[data-theme="dark"]{ --main:#262624;
  --b-bg:#1b1b19; --b-bg-2:#2f2e2b; --b-ink:#ece8df; --b-ink-2:rgba(236,232,223,.62);
  --b-sand:#dcc59b; --b-sand-2:#c9b48c; --b-line:rgba(220,197,155,.16); --b-sh:.42; --b-grid:rgba(255,255,255,.045) }
body{margin:0;min-height:100vh;background:var(--main);color:var(--ink);font-size:14px;letter-spacing:-.01em;
     font-family:"Segoe UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB",system-ui,-apple-system,sans-serif}
.shell{min-height:100vh;display:grid;grid-template-columns:minmax(400px,44%) 1fr}

/* ── 左：品牌区 ── */
.brand{position:relative;overflow:hidden;display:flex;flex-direction:column;gap:40px;
  padding:44px 52px 32px;color:var(--b-ink);
  background:radial-gradient(900px 620px at 0% 0%,var(--b-bg-2) 0%,transparent 62%),
             radial-gradient(700px 520px at 100% 100%,rgba(227,207,168,.07) 0%,transparent 60%),var(--b-bg)}
/* 格子底（用户 2026-11-21「像这样加个底格子」）：16px 方格细线（跟系统里的格子一样大），从上往下淡出 */
.brand::before{content:"";position:absolute;inset:0;pointer-events:none;
  background-image:linear-gradient(to right,var(--b-grid) 1px,transparent 1px),linear-gradient(to bottom,var(--b-grid) 1px,transparent 1px);
  background-size:16px 16px;-webkit-mask-image:linear-gradient(to bottom,#000 30%,transparent);mask-image:linear-gradient(to bottom,#000 30%,transparent)}
.brand > *{position:relative}
.b-top{display:flex;align-items:center;gap:14px}
.logo{flex:0 0 52px;width:52px;height:52px;border-radius:12px;box-shadow:0 0 0 1px var(--b-line)}
.b-co{display:block;font-size:15px;font-weight:600;line-height:1.3;letter-spacing:.01em}
.b-mid{margin-top:auto;max-width:31em}
.b-eyebrow{display:flex;align-items:center;gap:12px;margin:0 0 22px;font-size:11px;font-weight:600;
  letter-spacing:.22em;text-transform:uppercase;color:var(--b-sand)}
.b-eyebrow::before{content:"";width:28px;height:1px;background:var(--b-sand)}
.b-claim{margin:0 0 22px;font-family:Georgia,"Times New Roman","Noto Serif","Songti SC",serif;font-size:44px;
  font-weight:400;line-height:1.08;letter-spacing:-.015em}
.b-claim em{display:block;font-style:italic;color:var(--b-sand)}
.b-lede{margin:0;font-size:14.5px;line-height:1.65;color:var(--b-ink-2);max-width:27em}
/* 床垫剖面图：每层颜色、弹簧袋、海绵气孔都画在 SVG 里，标注线和字用米色 */
.b-art{margin:0 0 auto;max-width:540px}
.b-art svg{display:block;width:100%;height:auto}
/* 产品图（用户 2026-11-21 给的床垫分层图，去掉了标志，切成 7 层）：图片都到齐后，各层从压在一起
   慢慢拉开到原图的位置（--d 是合拢时每层要往下挪多少）。系统设了减少动态效果就直接显示原图 */
.b-art .ly{transform-box:view-box}
.b-art:not(.go) .ly{opacity:0}
.b-art.go .ly{animation:lyRise 1.5s cubic-bezier(.22,.8,.2,1) .1s both}
@keyframes lyRise{from{transform:translateY(var(--d))}}
@media (prefers-reduced-motion:reduce){ .b-art .ly{animation:none} }
.b-bot{display:flex;justify-content:space-between;gap:16px;padding-top:18px;border-top:1px solid var(--b-line);
  font-size:12px;color:var(--b-ink-2)}
.b-bot p{margin:0}
.b-bot a{color:var(--b-sand);text-decoration:none}
.b-bot a:hover{text-decoration:underline}
.m-copy a{color:inherit}

/* ── 右：表单 ── */
.main{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 24px}
.box{width:min(380px,100%)}
.m-head{display:none}
h2{margin:0 0 6px;font-size:22px;font-weight:600;letter-spacing:-.02em;line-height:1.3}
.sub2{margin:0 0 24px;font-size:13.5px;color:var(--ink-3);line-height:1.5}
label{display:block;font-size:13px;font-weight:500;color:var(--ink-2);margin-bottom:6px}
input,select{width:100%;height:40px;padding:0 12px;font-size:16px;border:1px solid var(--field-line);
  border-radius:8px;background:var(--field);color:var(--ink);font-family:inherit}
select{margin-bottom:16px}
input:focus,select:focus{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);
  outline-offset:1px;border-color:var(--accent)}
button{width:100%;height:40px;margin-top:20px;font-size:14px;font-weight:600;color:var(--accent-on);
       background:var(--accent-fill);border:1px solid var(--accent-fill);border-radius:8px;cursor:pointer;font-family:inherit}
button:hover:not(:disabled){filter:brightness(var(--accent-hv))}
button:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);outline-offset:2px}
button:disabled{opacity:.6;cursor:default}
.err{margin-top:10px;font-size:13px;color:var(--no);min-height:1.2em}
.err:empty{margin:0;min-height:0}
.f + .f{margin-top:14px}
.hint{margin:6px 0 0;font-size:12px;color:var(--ink-3);line-height:1.45}
.lead{margin:0 0 20px;font-size:13.5px;color:var(--ink-2);line-height:1.5}
/* 表单下面那几行：「还没有账号？注册」这种 */
.foot{margin-top:22px;padding-top:18px;border-top:1px solid var(--card-line);display:grid;gap:8px;
  font-size:13px;color:var(--ink-3);line-height:1.5}
.lnk{display:inline;width:auto;height:auto;margin:0;padding:0;background:none;border:0;border-radius:3px;
  color:var(--accent-fill);font-size:inherit;font-weight:600;cursor:pointer}
.lnk:hover:not(:disabled){filter:none;text-decoration:underline}
[hidden]{display:none!important}
.copy{margin:0;font-size:12px;color:var(--ink-3);text-align:center}
.m-copy{display:none;margin-top:28px}
/* 用 Google 登录：彩色 G，浅色主题白底、深色主题浅灰底（都是 Google 品牌规范里的样子）。
   服务端没配好 Google 时 body 的 data-google 是空的，整块藏起来。 */
body:not([data-google="1"]) .gwrap{display:none}
.gbtn{display:flex;align-items:center;justify-content:center;gap:10px;height:40px;border-radius:8px;
  border:1px solid #dadce0;background:#fff;color:#1f1f1f;font-size:14px;font-weight:500;text-decoration:none}
.gbtn:hover{background:#f7f8f8}
:root[data-theme="dark"] .gbtn{background:var(--accent-fill);border-color:var(--accent-fill)}
:root[data-theme="dark"] .gbtn:hover{filter:brightness(var(--accent-hv))}
.gbtn:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);outline-offset:2px}
.gbtn svg{width:18px;height:18px;flex:0 0 18px}
.or{display:flex;align-items:center;gap:12px;margin:18px 0 16px;font-size:12px;color:var(--ink-3)}
.or::before,.or::after{content:"";flex:1;height:1px;background:var(--card-line)}
.who{font-weight:600;color:var(--ink)}
/* 右上角语言：地球 + 当前语言 + 小箭头，点开一个小菜单（各语言用它自己的文字写）。
   用户嫌上一版 EN / 中文 / ID 分段按钮不好看，改成大网站常见的这种。 */
.main{position:relative}
.lang{position:absolute;top:16px;right:18px;z-index:3}
.lang-btn{display:flex;align-items:center;gap:7px;width:auto;height:32px;margin:0;padding:0 10px;border:0;border-radius:8px;
  background:transparent;color:var(--ink-2);font-size:13px;font-weight:500}
.lang-btn:hover:not(:disabled){filter:none;color:var(--ink);background:color-mix(in srgb,var(--ink) 6%,transparent)}
.lang-btn svg{width:16px;height:16px;flex:0 0 16px}
.lang-btn .chev{width:11px;height:11px;flex-basis:11px;opacity:.7;transition:transform .15s}
.lang-btn[aria-expanded="true"] .chev{transform:rotate(180deg)}
.lang-menu{position:absolute;top:38px;right:0;min-width:190px;padding:5px;border-radius:10px;background:var(--card);
  border:1px solid var(--card-line);box-shadow:0 12px 32px -10px rgba(0,0,0,.28)}
.lang-menu button{display:flex;align-items:center;justify-content:space-between;width:100%;height:34px;margin:0;padding:0 12px;
  border:0;border-radius:7px;background:transparent;color:var(--ink);font-size:13.5px;font-weight:500;text-align:left}
.lang-menu button:hover:not(:disabled){filter:none;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.lang-menu button[aria-checked="true"]{font-weight:600}
.lang-menu button[aria-checked="true"]::after{content:"";width:14px;height:14px;background:var(--accent);
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 14 14%27%3E%3Cpath d=%27M3 7.5l2.6 2.6L11 4.6%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/14px no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 14 14%27%3E%3Cpath d=%27M3 7.5l2.6 2.6L11 4.6%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/14px no-repeat}

/* 右边表单不再居中，靠左、离中线留 clamp(48px,6vw,112px)（用户 2026-11-21「中间空太多了」）。
   左边内容曾经一起往中线靠，用户又要回原位（靠左），只保留右边这一半。只管电脑（≥901）。 */
@media (min-width:901px){
  .main{align-items:flex-start;padding-left:clamp(48px,6vw,112px)}
}
/* 左右之间一条细线（浅色时左右都是浅底，靠它分开） */
.brand{box-shadow:inset -1px 0 0 var(--b-line)}
.b-art .sh{opacity:var(--b-sh)}

/* 电脑上整页固定一屏（用户：「一页展示完」）：页面本身不滚，左边产品图按剩下的高度缩放，
   标题和间距跟着屏幕高度收；右边表单太长（注册）时只在右边那一栏里滚。
   屏幕矮到 560 以下就不锁了，照常整页滚，免得内容被裁掉。 */
@media (min-width:901px) and (min-height:560px){
  body{overflow:hidden}
  .shell{height:100vh;height:100dvh;min-height:0}
  .brand{gap:clamp(14px,3vh,36px);padding:clamp(22px,4.5vh,44px) 52px clamp(16px,3vh,30px)}
  .b-mid{margin-top:0}
  .b-eyebrow{margin-bottom:clamp(10px,2vh,22px)}
  .b-claim{font-size:clamp(28px,4.8vh,44px);margin-bottom:clamp(10px,2vh,22px)}
  /* 左右各占一半、床垫在左栏里左右留得一样宽（用户 2026-12-08「就不能一直保持床垫左边像右边一样宽？中线向右移一点」）：
     原来笔记本上左栏 44%、图封顶 540 宽贴左边，右侧空得比左侧多；大屏上图封顶 860 后也偏左。
     现在图框占满左栏（扣掉左右边距），床垫按可用高度缩放、在框里居中；框到 860 宽封顶后整个框居中。 */
  .shell{grid-template-columns:50% 1fr}
  .b-art{flex:1 1 0;min-height:0;margin:0;display:flex;width:100%;max-width:860px;align-self:center}
  .b-art svg{width:100%;height:100%}
  /* 居中用 margin:auto 而不用 justify-content:center —— 表单比一屏高时上面不会被裁到滚不上去 */
  .main{overflow-y:auto;justify-content:flex-start}
  .box{margin-block:auto}
}

/* 大屏（27 寸 1920×1080 这类，用户 2026-12-08「27寸的屏幕登陆页感觉没有16寸的那么协调」）：
   原来产品图封顶 540×440、表单 380 宽，屏幕一大全缩在左上角和中间，四周大片空白。
   字号不动（用户定过「字号不能放大，只能拉宽」），只放开图、拉宽表单、按屏宽加边距：
   表单 440 宽，离中线的距离跟着屏宽走；左边距放宽。
   不在 1600 一下跳过去（用户 2026-12-08 同意改成平滑过渡）：1600 宽时每一项都正好等于笔记本那一档的值，
   往上按屏宽直线变大，到 1920 宽时到达大屏的值，再往上照大屏的算法。下面每个式子在 1600 / 1920 两头都对得上
   （左栏一半宽、产品图怎么放，现在所有电脑屏幕都一样，写在上面那段里）：
     左边距 52 → 4.2vw（80.6） ：8.95vw - 91.2px
     表单左距 6vw（96）→ 9vw   ：24vw - 288px
     表单宽 380 → 440          ：18.75vw + 80px */
@media (min-width:1600px) and (min-height:560px){
  .brand{padding-left:min(calc(8.95vw - 91.2px),4.2vw,108px);padding-right:min(calc(8.95vw - 91.2px),4.2vw,108px)}
  .main{padding-left:min(calc(24vw - 288px),9vw,240px)}
  .box{width:min(clamp(380px,calc(18.75vw + 80px),440px),100%)}
}

/* 平板 / 手机：不分栏，品牌区收成表单上方一行 */
@media (max-width:900px){
  .shell{grid-template-columns:1fr}
  .brand{display:none}
  /* 整块竖直居中，再整体往下压一点：上边距大、下边距小，看起来偏下（原来贴顶，用户 2026-11-21：
     「手机登录页面太靠上了」，居中后又说「还要往下，要看起来偏下」）。
     内容比屏幕高时（注册表单）min-height 跟着撑开，不会被裁 */
  .main{justify-content:center;min-height:100vh;min-height:100dvh;padding:88px 20px 20px}
  .m-head{display:flex;align-items:center;gap:12px;width:min(380px,100%);margin:0 0 28px}
  .m-head .logo{flex-basis:40px;width:40px;height:40px;border-radius:10px;box-shadow:0 0 0 1px var(--card-line)}
  .m-head b{display:block;font-size:14px;font-weight:600;line-height:1.3}
  .m-head span{display:block;font-size:12px;color:var(--ink-3)}
  .m-copy{display:block}
  /* 手机：语言切换放到表单下面、版权行上面居中（放顶上会贴着公司名，用户 2026-11-21 嫌挤），
     菜单往上弹 */
  .m-head{order:0} .box{order:1} .lang{order:2} .m-copy{order:3}
  .lang{position:relative;top:auto;right:auto;align-self:center;margin:26px 0 0}
  .lang-menu{top:auto;bottom:38px;right:auto;left:50%;transform:translateX(-50%)}
  .m-copy{margin-top:14px}
}
</style></head><body data-google="" data-move="">
<div class="shell">
  <aside class="brand">
    <div class="b-top">
      <img class="logo" alt="Prestova Home Living" src="${CO_MARK}">
      <span class="b-co">PT. Prestova Home Living Indonesia</span>
    </div>
    <div class="b-mid">
      <p class="b-eyebrow">Quality Management System</p>
      <h1 class="b-claim">Crafted for comfort.<em>Verified for quality.</em></h1>
      <p class="b-lede">Inspection, testing and compliance records for every stage of production — from incoming materials to the loaded container.</p>
    </div>
    <figure class="b-art" aria-hidden="true">
      <svg viewBox="0 0 852.0 671.2" preserveAspectRatio="xMidYMid meet"><image class="ly" data-src="/login-art/l7.webp?v=b56cb0c879" x="0.0" y="360.2" width="852" height="311" style="--d:0px"/><image class="ly" data-src="/login-art/l6.webp?v=b56cb0c879" x="1.1" y="265.6" width="844" height="259" style="--d:8.7px"/><image class="ly" data-src="/login-art/l5.webp?v=b56cb0c879" x="1.1" y="196.6" width="844" height="205" style="--d:44.1px"/><image class="ly" data-src="/login-art/l4.webp?v=b56cb0c879" x="0.6" y="147.3" width="846" height="163" style="--d:74.2px"/><image class="ly" data-src="/login-art/l3.webp?v=b56cb0c879" x="0.6" y="99.7" width="846" height="146" style="--d:107.9px"/><image class="ly" data-src="/login-art/l2.webp?v=b56cb0c879" x="1.1" y="59.1" width="845" height="123" style="--d:141.5px"/><image class="ly" data-src="/login-art/l1.webp?v=b56cb0c879" x="1.7" y="0.0" width="849" height="127" style="--d:169.9px"/></svg>
    </figure>
    <div class="b-bot">
      <p>© 2026 PT. Prestova Home Living Indonesia</p>
      <p>Batam · Indonesia · <a href="/privacy">Privacy</a></p>
    </div>
  </aside>

  <main class="main">
    <div class="lang" id="lang">
      <button type="button" class="lang-btn" id="langbtn" aria-haspopup="menu" aria-expanded="false" aria-label="Language"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.3 3.6 8.5s-1.2 6.1-3.6 8.5M12 3.5C9.6 5.9 8.4 8.8 8.4 12s1.2 6.1 3.6 8.5"/></svg><span id="langcur">English</span><svg class="chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button>
      <div class="lang-menu" id="langmenu" role="menu" hidden>
        <button type="button" role="menuitemradio" data-lang="en">English</button>
        <button type="button" role="menuitemradio" data-lang="zh">中文</button>
        <button type="button" role="menuitemradio" data-lang="id">Bahasa Indonesia</button>
      </div>
    </div>
    <div class="m-head">
      <img class="logo" alt="" src="${CO_MARK}">
      <div><b>PT. Prestova Home Living Indonesia</b><span>Quality Management System</span></div>
    </div>
    <div class="box">

  <form data-pane="in" id="fin" hidden>
    <h2>Sign in</h2>
    <p class="sub2">Welcome back. Sign in to continue.</p>
    <div class="gwrap">${GOOGLE_BTN}<div class="or">or</div></div>
    <div class="f"><label for="iu">Username</label>
      <input id="iu" autocomplete="username" autocapitalize="none" spellcheck="false"></div>
    <div class="f"><label for="ip">Password</label>
      <input id="ip" type="password" autocomplete="current-password"></div>
    <button type="submit">Sign in</button>
    <div class="err"></div>
    <p class="hint" id="mvnote" hidden>This device has records that are not uploaded yet. Sign in here first. After they upload, the system moves to the new address by itself.</p>
    <div class="foot">
      <span>No account yet? <button type="button" class="lnk" data-tab="reg">Create an account</button></span>
      <span>Forgot your password? Contact an administrator to reset it.</span>
      <span>Read-only access? <button type="button" class="lnk" data-tab="pc">Sign in with the Viewer Passcode</button></span>
    </div>
  </form>

  <form data-pane="reg" id="freg" hidden>
    <h2>Create your account</h2>
    <p class="sub2">An invite code from your supervisor is required.</p>
    <div class="gwrap">${GOOGLE_BTN}<div class="or">or create a username and password</div></div>
    <div class="f"><label for="ru">Username</label>
      <input id="ru" autocomplete="username" autocapitalize="none" spellcheck="false">
      <p class="hint">2–32 letters or digits, no spaces. You sign in with this.</p></div>
    <div class="f"><label for="rn">Full name</label>
      <input id="rn" autocomplete="name"></div>
    <div class="f"><label for="rp">Password</label>
      <input id="rp" type="password" autocomplete="new-password">
      <p class="hint">At least 6 characters.</p></div>
    <div class="f"><label for="rp2">Confirm password</label>
      <input id="rp2" type="password" autocomplete="new-password"></div>
    <div class="f"><label for="ri">Invite code</label>
      <input id="ri" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
    <button type="submit">Create account</button>
    <div class="err"></div>
    <div class="foot">
      <span>New accounts start as QC Inspector. An administrator can change your role.</span>
      <span>Already have an account? <button type="button" class="lnk" data-tab="in">Sign in</button></span>
    </div>
  </form>

  <form data-pane="pc" id="f" hidden>
    <h2>Viewer Passcode</h2>
    <p class="sub2">Read-only access. Request the passcode from an administrator.</p>
    <label for="p">Passcode</label>
    <input id="p" name="p" type="password" autocomplete="current-password">
    <button type="submit">Enter</button>
    <div class="err"></div>
    <div class="foot">
      <span>Have your own account? <button type="button" class="lnk" data-tab="in">Sign in</button></span>
    </div>
  </form>

  <form data-pane="join" id="fjoin" hidden>
    <h2>Finish creating your account</h2>
    <p class="lead">Signed in with Google as <span class="who" id="jemail"></span>.
      Enter the invite code from your supervisor to finish.</p>
    <div class="f"><label for="jn">Full name</label>
      <input id="jn" autocomplete="name"></div>
    <div class="f"><label for="ji">Invite code</label>
      <input id="ji" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
    <button type="submit">Create account</button>
    <div class="err"></div>
    <div class="foot">
      <span><button type="button" class="lnk" id="jback">Cancel</button></span>
    </div>
  </form>

  <form data-pane="chg" id="fchg" hidden>
    <h2>Set a new password</h2>
    <p class="lead">Your password was reset. Set a new password to continue.</p>
    <div class="f"><label for="co">Current password</label>
      <input id="co" type="password" autocomplete="current-password">
      <p class="hint">The temporary password from your administrator.</p></div>
    <div class="f"><label for="cn">New password</label>
      <input id="cn" type="password" autocomplete="new-password">
      <p class="hint">At least 6 characters.</p></div>
    <div class="f"><label for="cn2">Confirm new password</label>
      <input id="cn2" type="password" autocomplete="new-password"></div>
    <button type="submit">Save and continue</button>
    <div class="err"></div>
    <div class="foot">
      <span><button type="button" class="lnk" id="cout">Sign out</button></span>
    </div>
  </form>

    </div>
    <p class="copy m-copy">© 2026 PT. Prestova Home Living Indonesia · <a href="/privacy">Privacy</a></p>
  </main>
</div>
<script>
const $=s=>document.querySelector(s);
/* 登录页语言（用户 2026-11-21：「登录页增加中文、印尼语切换，默认英语」）。
   页面上的字都写英文，这里按英文原句查表换成中文 / 印尼语 —— 跟应用里的 DOM 词典同一个思路，
   原句存在节点上，切回英文时还原。在这里选了哪种语言，顺手把应用自己的语言（qc-lang）也设成一样，
   登进去就是同一种语言（2026-12-21 应用加了英语，选英文也跟着设）。 */
const GL_KEY="qc-gate-lang";
const WS=new RegExp(String.fromCharCode(92)+"s+","g");   /* 「连续空白」的正则，用 fromCharCode 拼反斜杠，理由见 applyLang */
const DICT={
  "Quality Management System":["品质管理系统","Sistem Manajemen Mutu"],
  "Crafted for comfort.":["为舒适而造。","Dibuat untuk kenyamanan."],
  "Verified for quality.":["为品质把关。","Teruji untuk kualitas."],
  "Inspection, testing and compliance records for every stage of production — from incoming materials to the loaded container.":
    ["从来料到装柜，每一道工序的检验、测试与合规记录。","Catatan pemeriksaan, pengujian, dan kepatuhan untuk setiap tahap produksi — dari bahan masuk hingga kontainer dimuat."],
  "Privacy":["隐私","Privasi"],
  "Sign in":["登录","Masuk"],
  "Welcome back. Sign in to continue.":["欢迎回来，请登录。","Selamat datang kembali. Silakan masuk."],
  "Continue with Google":["使用 Google 继续","Lanjutkan dengan Google"],
  "or":["或","atau"],
  "Username":["用户名","Nama pengguna"],
  "Password":["密码","Kata sandi"],
  "No account yet?":["尚未注册账号？","Belum punya akun?"],
  "Create an account":["注册账号","Buat akun"],
  "Forgot your password? Contact an administrator to reset it.":["忘记密码？请联系管理员重置。","Lupa kata sandi? Hubungi administrator untuk mengatur ulang."],
  "Read-only access?":["仅需查看？","Hanya melihat?"],
  "Sign in with the Viewer Passcode":["使用观察者口令登录","Masuk dengan kode akses pengamat"],
  "Viewer Passcode":["观察者口令","Kode akses pengamat"],
  "Read-only access. Request the passcode from an administrator.":["仅可查看，不可修改。请向管理员索取口令。","Akses hanya untuk melihat. Silakan minta kode akses kepada administrator."],
  "Incorrect passcode.":["口令不正确。","Kode akses salah."],
  "Create your account":["注册账号","Buat akun Anda"],
  "An invite code from your supervisor is required.":["注册需要邀请码，请向主管索取。","Anda memerlukan kode undangan dari atasan."],
  "or create a username and password":["或设置用户名和密码","atau buat nama pengguna dan kata sandi"],
  "2–32 letters or digits, no spaces. You sign in with this.":["2–32 个字母或数字，不含空格，用于登录。","2–32 huruf atau angka, tanpa spasi. Digunakan untuk masuk."],
  "Full name":["姓名","Nama lengkap"],
  "At least 6 characters.":["至少 6 位。","Minimal 6 karakter."],
  "Confirm password":["确认密码","Ulangi kata sandi"],
  "Invite code":["邀请码","Kode undangan"],
  "Create account":["注册","Buat akun"],
  "New accounts start as QC Inspector. An administrator can change your role.":["新注册账号的默认角色为检验员（QC），管理员可调整角色。","Akun baru otomatis menjadi Inspektur QC. Administrator dapat mengubah peran Anda."],
  "Already have an account?":["已有账号？","Sudah punya akun?"],
  "QC Inspector":["检验员 QC","Inspektur QC"],
  "Viewer":["观察者","Pengamat"],
  "Administrator":["管理员","Administrator"],
  "Passcode":["口令","Kode akses"],
  "Enter":["进入","Masuk"],
  "Have your own account?":["已有个人账号？","Punya akun sendiri?"],
  "Finish creating your account":["完成注册","Selesaikan pembuatan akun"],
  "Signed in with Google as":["已通过 Google 账号","Masuk dengan Google sebagai"],
  ". Enter the invite code from your supervisor to finish.":[" 登录。请填写主管提供的邀请码以完成注册。",". Masukkan kode undangan dari atasan untuk menyelesaikan."],
  "Cancel":["取消","Batal"],
  "Set a new password":["设置新密码","Buat kata sandi baru"],
  "Your password was reset. Set a new password to continue.":["您的密码已重置，请设置新密码后继续。","Kata sandi Anda telah direset. Buat kata sandi baru untuk melanjutkan."],
  "Current password":["当前密码","Kata sandi saat ini"],
  "The temporary password from your administrator.":["管理员提供的临时密码。","Kata sandi sementara dari administrator."],
  "New password":["新密码","Kata sandi baru"],
  "Confirm new password":["确认新密码","Ulangi kata sandi baru"],
  "Save and continue":["保存并继续","Simpan dan lanjutkan"],
  "Sign out":["退出登录","Keluar"],
  /* 报错 */
  "Network error. Try again.":["网络错误，请重试。","Kesalahan jaringan. Coba lagi."],
  "This account has been disabled. Contact an administrator.":["该账号已被停用，请联系管理员。","Akun ini telah dinonaktifkan. Hubungi administrator."],
  "Incorrect username or password.":["用户名或密码错误。","Nama pengguna atau kata sandi salah."],
  "The passwords do not match.":["两次输入的密码不一致。","Kedua kata sandi tidak sama."],
  "Incorrect invite code.":["邀请码不正确。","Kode undangan salah."],
  "Username must be 2–32 letters or digits (. _ - allowed), no spaces.":["用户名须为 2–32 个字母或数字（可使用 . _ -），不可包含空格。","Nama pengguna harus 2–32 huruf atau angka (boleh . _ -), tanpa spasi."],
  "That username is already taken.":["该用户名已被占用。","Nama pengguna sudah digunakan."],
  "Enter your full name.":["请填写姓名。","Silakan isi nama lengkap Anda."],
  "Password must be at least 6 characters.":["密码至少 6 位。","Kata sandi minimal 6 karakter."],
  "Could not create the account.":["注册失败。","Gagal membuat akun."],
  "Too many attempts. Please try again later.":["尝试次数过多，请稍后再试。","Terlalu banyak percobaan. Silakan coba lagi nanti."],
  "The current password is incorrect.":["当前密码不正确。","Kata sandi saat ini salah."],
  "New password must be at least 6 characters.":["新密码至少 6 位。","Kata sandi baru minimal 6 karakter."],
  "Could not change the password.":["修改密码失败。","Gagal mengganti kata sandi."],
  "The request timed out. Click Cancel and continue with Google again.":["等待超时，请点击「取消」后重新使用 Google 登录。","Waktu tunggu habis. Klik Batal, lalu lanjutkan kembali dengan Google."],
  "Google sign-in was cancelled.":["已取消 Google 登录。","Masuk dengan Google dibatalkan."],
  "This Google account's email is not verified.":["该 Google 账号的邮箱未验证。","Email akun Google ini belum diverifikasi."],
  "Google sign-in is not available right now.":["暂时无法使用 Google 登录。","Masuk dengan Google sedang tidak tersedia."],
  "Google sign-in failed. Try again.":["Google 登录失败，请重试。","Masuk dengan Google gagal. Coba lagi."],
  "Google sign-in expired. Try again.":["Google 登录已过期，请重试。","Sesi Google kedaluwarsa. Coba lagi."],
  "This device has records that are not uploaded yet. Sign in here first. After they upload, the system moves to the new address by itself.":
    ["本机还有没上传的记录，请先在这里登录。上传完成后，系统会自动转到新地址。",
     "Perangkat ini masih punya catatan yang belum terunggah. Silakan masuk di sini dulu. Setelah terunggah, sistem akan pindah ke alamat baru dengan sendirinya."]
};
let GL="en";
try{ const g=localStorage.getItem(GL_KEY); if(g==="zh"||g==="id") GL=g; }catch(_){}
const t=s=>{ if(GL==="en") return s; const d=DICT[s]; return d ? d[GL==="zh"?0:1] : s; };
/* 输错锁定那句带分钟数，按语言拼 */
const tLocked=n=> GL==="zh" ? "输入错误次数过多，请 "+n+" 分钟后再试。"
               : GL==="id" ? "Terlalu banyak percobaan salah. Coba lagi dalam "+n+" menit."
               : "Too many failed attempts. Please try again in "+n+" min.";
function applyLang(){
  document.documentElement.lang = GL==="zh" ? "zh-CN" : GL;
  document.title = (GL==="zh" ? "荣升家居" : "Prestova")+" · "+t("Quality Management System");      /* 跟应用里的标题一样 */
  const w=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode:n=>
    (n.parentElement && /^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  for(let n=w.nextNode(); n; n=w.nextNode()){
    if(n.__en==null) n.__en=n.nodeValue;
    /* 注意：这段脚本在 worker.js 的模板字符串里，反斜杠会被吃掉（反斜杠 + s 到浏览器就只剩 s），
       所以空白不用正则写，用 trim / split 处理 */
    const raw=n.__en, key=raw.trim().split(WS).join(" ");
    if(!key || !DICT[key]) continue;
    const lead=raw.slice(0, raw.length-raw.trimStart().length), trail=raw.slice(raw.trimEnd().length);
    n.nodeValue = (lead?" ":"") + t(key) + (trail?" ":"");
  }
  document.querySelectorAll("[data-lang]").forEach(b=>b.setAttribute("aria-checked", String(b.dataset.lang===GL)));
  const cur=document.getElementById("langcur"); if(cur) cur.textContent = GL==="zh" ? "中文" : GL==="id" ? "Bahasa Indonesia" : "English";
  /* 报错文字是上一种语言的，清掉，免得混着两种语言 */
  document.querySelectorAll(".err").forEach(e=>{ e.textContent=""; });
}
/* 菜单开关：点按钮开 / 关，点别处或按 Esc 关 */
const langBtn=document.getElementById("langbtn"), langMenu=document.getElementById("langmenu");
const langOpen=on=>{ langMenu.hidden=!on; langBtn.setAttribute("aria-expanded",String(on)); };
langBtn.addEventListener("click",e=>{ e.stopPropagation(); langOpen(langMenu.hidden); });
document.addEventListener("click",e=>{ if(!langMenu.hidden && !e.target.closest("#lang")) langOpen(false); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !langMenu.hidden){ langOpen(false); langBtn.focus(); } });
document.querySelectorAll("[data-lang]").forEach(b=>b.addEventListener("click",()=>{
  langOpen(false);
  GL=b.dataset.lang;
  try{
    localStorage.setItem(GL_KEY,GL);
    if(GL==="zh") localStorage.setItem("qc-lang","zh");
    if(GL==="id") localStorage.setItem("qc-lang","id");
    if(GL==="en") localStorage.setItem("qc-lang","en");
  }catch(_){}
  applyLang();
}));
applyLang();
/* 换域名（见 worker.js 顶上「换域名」）：旧地址的登录页才有 data-move。
   本机没有待上传的记录、新地址也通了 → 直接跳到新地址去登录；
   有待上传的 → 留在这儿，显示一句提示，登录进应用后会先上传再跳。
   读本机数据库出错、新地址不通 → 什么都不做，照常在旧地址登录。
   Google 登录的半路上（?gerr= / ?google=join）不跳，免得把注册打断。 */
(function(){
  const to=document.body.getAttribute("data-move");
  if(!to) return;
  const q=new URLSearchParams(location.search);
  if(q.get("gerr") || q.get("google")) return;
  /* 本机待上传条数：-1 = 读不出来。判断跟应用里的「N 条待同步」一样 */
  const pending=()=>new Promise(res=>{
    let r;
    try{ r=indexedDB.open("prestova-ir"); }catch(_){ res(0); return; }
    /* 本机根本没有这个库：别替应用建一个空库，中止掉就行（中止后库不会留下） */
    r.onupgradeneeded=()=>{ try{ r.transaction.abort(); }catch(_){} };
    r.onerror=()=>res(r.error && r.error.name==="AbortError" ? 0 : -1);
    r.onsuccess=()=>{
      const d=r.result;
      try{
        if(!d.objectStoreNames.contains("meta")){ d.close(); res(0); return; }
        const g=d.transaction("meta","readonly").objectStore("meta").getAll();
        g.onsuccess=()=>{ const n=(g.result||[]).filter(m=>(m.updatedAt||0)!==(m.syncedAt||0) || m.photoPending).length; d.close(); res(n); };
        g.onerror=()=>{ d.close(); res(-1); };
      }catch(_){ try{ d.close(); }catch(__){} res(-1); }
    };
  });
  const ready=()=>fetch(to+"/api/health",{cache:"no-store",credentials:"omit"})
    .then(r=>r.ok ? r.json() : null).then(j=>!!j && j.app==="prestova-qc").catch(()=>false);
  const prefs=()=>{
    const o={};
    ["qc-lang","qc-gate-lang","qc-theme","qc-side-mini"].forEach(k=>{ try{ const v=localStorage.getItem(k); if(v!=null) o[k]=v; }catch(_){} });
    return "#qcmv="+encodeURIComponent(JSON.stringify(o));
  };
  Promise.all([pending(), ready()]).then(([n,ok])=>{
    if(n===0 && ok){ location.replace(to+"/"+prefs()); return; }
    if(n>0) $("#mvnote").hidden=false;
  }).catch(()=>{});
})();
/* 左边产品图：左栏看得见（电脑）才下载 7 张分层图，都到齐后加 .go 开始展开动画；手机上不下载 */
(function(){
  const art=document.querySelector(".b-art"); if(!art || !matchMedia("(min-width:901px)").matches) return;
  const imgs=[...art.querySelectorAll("image[data-src]")]; let left=imgs.length;
  const done=()=>{ if(--left===0) art.classList.add("go"); };
  imgs.forEach(im=>{
    const pre=new Image(); pre.onload=pre.onerror=()=>{ im.setAttribute("href",im.dataset.src); done(); };
    pre.src=im.dataset.src;
  });
})();
const TAB_KEY="qc-gate-tab";
function show(t){
  document.querySelectorAll("[data-pane]").forEach(p=>{ p.hidden = p.dataset.pane!==t; });
  document.querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-selected", String(b.dataset.tab===t)));
  if(t!=="chg" && t!=="join"){ try{ localStorage.setItem(TAB_KEY,t); }catch(_){} }
  const first=document.querySelector('[data-pane="'+t+'"] input, [data-pane="'+t+'"] select');
  if(first && t!=="pc") first.focus(); else if(t==="pc") $("#p").focus();
}
document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>show(b.dataset.tab)));
async function post(url, body){
  const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  let j={}; try{ j=await r.json(); }catch(_){}
  return {r, j};
}
/* 每个表单一样的套路：按钮变灰、清掉上次的错，跑 fn；fn 返回字符串就是要显示的错 */
function wire(form, fn){
  form.addEventListener("submit",async ev=>{
    ev.preventDefault();
    const b=form.querySelector('button[type="submit"]'), e=form.querySelector(".err");
    b.disabled=true; e.textContent="";
    try{ const msg=await fn(); if(msg) e.textContent=msg; }
    catch(_){ e.textContent=t("Network error. Try again."); }
    b.disabled=false;
  });
}
const v=id=>document.getElementById(id).value;
wire($("#fin"), async()=>{
  const {r,j}=await post("/api/login",{username:v("iu").trim(),password:v("ip")});
  if(r.ok){ if(j.mustChange){ show("chg"); return ""; } location.replace("/"); return ""; }
  if(r.status===429) return tLocked(Math.max(1,Math.ceil((j.retryAfter||60)/60)));
  if(j.error==="disabled") return t("This account has been disabled. Contact an administrator.");
  return t("Incorrect username or password.");
});
wire($("#freg"), async()=>{
  if(v("rp")!==v("rp2")) return t("The passwords do not match.");
  const {r,j}=await post("/api/register",{invite:v("ri"),username:v("ru").trim(),name:v("rn").trim(),password:v("rp")});
  if(r.ok){ location.replace("/"); return ""; }
  return ({bad_invite:t("Incorrect invite code."),
           bad_username:t("Username must be 2–32 letters or digits (. _ - allowed), no spaces."),
           username_taken:t("That username is already taken."),
           bad_name:t("Enter your full name."),
           bad_password:t("Password must be at least 6 characters.")})[j.error] || t("Could not create the account.");
});
wire($("#f"), async()=>{
  const {r}=await post("/api/login",{passcode:v("p"),role:"viewer"});
  if(r.ok){ location.replace("/"); return ""; }
  return r.status===429 ? t("Too many attempts. Please try again later.") : t("Incorrect passcode.");
});
wire($("#fchg"), async()=>{
  if(v("cn")!==v("cn2")) return t("The passwords do not match.");
  const {r,j}=await post("/api/password",{old:v("co"),new:v("cn")});
  if(r.ok){ location.replace("/"); return ""; }
  if(j.error==="bad_password") return t("The current password is incorrect.");
  if(j.error==="weak_password") return t("New password must be at least 6 characters.");
  return t("Could not change the password.");
});
$("#cout").addEventListener("click",async()=>{
  try{ await fetch("/api/logout",{method:"POST"}); }catch(_){}
  show("in");
});
/* Google 账号第一次进来：填邀请码（和姓名）建号 */
wire($("#fjoin"), async()=>{
  const {r,j}=await post("/api/oauth/google/join",{invite:v("ji"),name:v("jn").trim()});
  if(r.ok){ location.replace("/"); return ""; }
  return ({bad_invite:t("Incorrect invite code."), bad_name:t("Enter your full name."),
           disabled:t("This account has been disabled. Contact an administrator."),
           expired:t("The request timed out. Click Cancel and continue with Google again.")})[j.error]
         || t("Could not create the account.");
});
$("#jback").addEventListener("click",()=>{ show("in"); });
let start="in"; try{ const t=localStorage.getItem(TAB_KEY); if(t==="reg"||t==="pc") start=t; }catch(_){}
const qs=new URLSearchParams(location.search);
const gerr=qs.get("gerr"), gjoin=qs.get("google")==="join";
if(gerr || gjoin) history.replaceState(null,"","/");
show(start);
if(gerr){
  show("in");
  $("#fin .err").textContent=({
    disabled:t("This account has been disabled. Contact an administrator."),
    denied:t("Google sign-in was cancelled."),
    unverified:t("This Google account's email is not verified."),
    off:t("Google sign-in is not available right now.")})[gerr] || t("Google sign-in failed. Try again.");
}
if(gjoin){
  fetch("/api/oauth/google/pending").then(r=>r.ok?r.json():null).then(j=>{
    if(!j){ show("in"); $("#fin .err").textContent=t("Google sign-in expired. Try again."); return; }
    $("#jemail").textContent=j.email||"";
    $("#jn").value=j.name||"";
    show("join");
    $("#ji").focus();
  }).catch(()=>{});
}
/* 被管理员重置过密码、已经登进来的会话：服务端给的还是这一页，直接显示改密码 */
fetch("/api/me").then(r=>r.ok?r.json():null).then(j=>{ if(j && j.user && j.user.mustChange) show("chg"); }).catch(()=>{});
</script></body></html>`;

/* ── 隐私说明（公开页，不用登录）──────────────────────────────────────
   Google 要求「用 Google 登录」的应用正式发布前，在品牌页填一个隐私权政策链接。
   内容只写这套系统实际做的事；不放任何个人邮箱（公开网页）。 */
const PRIVACY = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Privacy · Prestova Quality Management System</title>
<link rel="icon" type="image/png" href="${CO_ICON}">
<style>
:root{--ink:#18181b;--ink-2:#525252;--bg:#ffffff;--line:rgba(10,10,10,.1);--accent:#005FB8}
@media (prefers-color-scheme:dark){:root{--ink:#e3e1d9;--ink-2:#bcbab1;--bg:#262624;--line:#3e3d39;--accent:#4CC2FF}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 "Segoe UI",system-ui,-apple-system,sans-serif}
main{max-width:680px;margin:0 auto;padding:48px 20px 64px}
h1{font-size:26px;line-height:1.3;margin:0 0 6px;letter-spacing:-.01em}
.sub{color:var(--ink-2);margin:0 0 32px;font-size:14px}
h2{font-size:16px;margin:28px 0 6px}
p,li{color:var(--ink-2)} ul{padding-left:20px}
a{color:var(--accent)}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;color:var(--ink-2)}
</style></head><body><main>
<h1>Privacy Notice</h1>
<p class="sub">Prestova Quality Management System · PT. Prestova Home Living Indonesia · Last updated 21 November 2026</p>
<p>This system is an internal tool used by employees of PT. Prestova Home Living Indonesia to record quality inspections. It is not a public service.</p>
<h2>What we collect</h2>
<ul>
<li>Account details you enter when you register: username, full name and a password (stored only as a one-way hash).</li>
<li>If you choose “Continue with Google”: your name, email address and Google account ID, received from Google when you sign in. We do not access your Gmail, contacts, files or any other Google data.</li>
<li>Which account created or last changed each inspection record, and basic request logs (time, approximate location and device type) kept by our hosting provider for security.</li>
</ul>
<h2>How we use it</h2>
<p>Only to let you sign in, to control what each account may see or change, and to keep a record of who created or changed inspection data.</p>
<h2>Sharing</h2>
<p>We do not sell or share this information. It is stored with our hosting provider (Cloudflare) and is visible only to the system’s administrators.</p>
<h2>Your choices</h2>
<p>Ask an administrator of the system to correct your details or to disable your account.</p>
<footer>© 2026 PT. Prestova Home Living Indonesia · <a href="/">Back to sign in</a></footer>
</main></body></html>`;

/* 登录页产品图：base64 → 字节，解一次就缓存在内存里 */
const LOGIN_ART_CACHE = new Map();
function loginArtBytes(name) {
  let b = LOGIN_ART_CACHE.get(name);
  if (!b) {
    const s = atob(LOGIN_ART[name]); b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    LOGIN_ART_CACHE.set(name, b);
  }
  return b;
}

/* ── API ─────────────────────────────────────────────────────────────── */

/* 客户端能要求的类型。白名单挡住乱传的值 —— 不是为了防注入（参数是 bind
   的），是为了避免一个拼错的类型让某台设备静默地少同步一整个板块。

   ⚠ **加新板块时必须在这里登记，否则它的记录永远拉不下来。**
   2026-09-02 就是这么坏的：cfr1633 上线了却没登记，parseTypes 把它静默过滤掉，
   而客户端总会附带 CFG_TYPES（labstd/iqcmat/ipqcmat），过滤后永远非空，
   所以下面那条「一个合法值都没有就回退全量」的保险从来不触发 —— QC 的手机
   只看得见自己本地建的那几条，互相不同步，管理员（不带 types，走全量）
   反而正常，表现为「每台设备数据都不一样」。PUT 那条路没有白名单，所以数据
   上得去、下不来。test.mjs 里有一条针对这个的回归。 */
const SYNC_TYPES = new Set(["fqc", "lab", "iqc", "ipqc", "oqc", "cfr1633",
                            "labstd", "iqcmat", "ipqcmat", "notice", "struct",
                            "structjob", "structagent", "ask", "kdoc",
                            /* 测试 · 美标 / 欧标滚压测试（2026-12-17） */
                            "rollus", "rolleu", "comprec",
                            /* 阻燃检验 · 留样清单（2026-12-17，配置记录 __retain） */
                            "retain",
                            /* 不合格处理（2026-12-21）：处理单 ncr，流程设置是配置记录 __ncrcfg（ncrcfg） */
                            "ncr", "ncrcfg"]);

/* ── 数据问答（ask）──────────────────────────────────────────────────────
   管理员在侧边栏「数据问答」里提问 → 一条 ask 记录（问题排在 payload.ask.turns 末尾，
   st "queued"）→ 管理员电脑上的问答服务（tools/struct-agent/qa.mjs，role "agent"）领走、
   用本机 Claude 查系统数据、把回答写回同一条记录。走的是用户本人的 Claude 订阅，所以
   只给管理员（用户 2026-11-26 定）：
     · 读写都只限管理员和问答服务。QC / 观察者 GET 不到（索引里也滤掉），写一律 403；
     · 问答服务只能改已有的 ask 记录（不能新建），照片一张都不能传；
     · 不带 ?types= 的全量索引**不含** ask：管理员设备的同步因此完全不碰问答记录，
       问答面板自己直接跟服务器读写，各板块的本地数据、空白清理、首页列表都不受影响。
   知识库（kdoc，用户 2026-11-26）：管理员在问答面板「资料」里上传的公司文件，问答只认系统数据和
   这些文件。一份文件一条 kdoc 记录，文件本身在它的 "src" 槽位（跟工艺单同一个 30MB 上限）。规矩跟
   ask 完全一样（读写只限管理员和问答服务、不进全量索引）；问答服务只回写抽字结果，不传文件。
   **2026-11-27 起开放给所有角色**（用户：「开放给所有角色，除了管理员其他的不能选 opus」）：
     · 问答记录**各看各的**：QC / 观察者只读写自己建的（created_by = 本人；观察者共用口令登录的都是
       "@viewer"，共用一份），管理员和问答服务看全部。观察者「只读」那道闸给问答单独开了口子（见路由）。
     · 资料（kdoc）所有人能读、能打开原文件；上传 / 删除仍只限管理员，问答服务只回写抽字结果。
     · 哪些模型谁能用（Opus 只给管理员）由问答服务按提问人的角色把关，见 qa.mjs。 */
const ASK_TYPE = "ask", KDOC_TYPE = "kdoc";
const PRIVATE_TYPES = new Set([ASK_TYPE, KDOC_TYPE]);
/* 看得到全部问答记录的：管理员和问答服务 */
const canAsk = (role) => role === "admin" || role === "agent";
/* 这条问答记录这个人能不能读：管理员 / 问答服务全部，别人只能读自己建的 */
const askVisible = (row, role, who) => row.type !== ASK_TYPE || canAsk(role) || (!!who && row.created_by === who);

/* 不带 ?types= 就是全量，跟这个参数存在之前完全一样 —— 管理员和任何老客户端
   走的都是这条路。传了但一个合法值都没有时也回退到全量：宁可多读，
   不能让人少看到数据。 */
function parseTypes(url) {
  const raw = url.searchParams.get("types");
  if (!raw) return null;
  const out = [...new Set(raw.split(",").map((s) => s.trim())
                             .filter((t) => SYNC_TYPES.has(t)))];
  return out.length ? out : null;
}

/* who = 问答服务（role "agent"）在读：多带谁建的 / 建的时间 / 最后谁改的（删除的那条就是谁删的），
   全量索引再附上账号的用户名和名字，让数据问答能答「这条记录谁删的」（用户 2026-11-26）。
   这几列仍然不发给任何设备 —— 跟 2026-11-21 定的「只在服务端查得到」一致，问答服务在管理员电脑上。
   同一批行多取三列，读行数不变；账号表才十几行。 */
/* since（增量同步，用户 2026-11-27）：只要服务器在这个时刻之后收到过的行（srv_at，见迁移 0006），
   墓碑也在里面，所以删除照样传得到。回包带 now = 服务器这次查询开始的时间，客户端下次拿它（往前退
   一段重叠）当 since —— 用服务器的钟，不用设备的钟。不带 since 跟以前完全一样（全量）。
   读行数：有 since 时走 idx_reports_srv_at，只扫变化的那几行，跟表多大无关。 */
/* owner：只要问答记录里这个人自己建的（QC / 观察者读问答历史时，见路由）；askBy：管理员读问答历史时
   多带一列 created_by，面板上标出是谁问的（只有问答这一种，别的记录照旧不发「谁建的」给设备） */
async function apiIndex(env, types, wantPhotos, who, since, owner, askBy) {
  const now = Date.now();
  /* 问答服务（who）把删掉的记录的 updated_at 当「什么时候删的」：自动清理的空记录这一列记的不是现在（见 apiDeleteReport），给它收到删除的时间 */
  const cols = "id,type,item_no,po," + (who ? "CASE WHEN deleted=1 THEN MAX(updated_at,srv_at) ELSE updated_at END AS updated_at" : "updated_at") + ",deleted,locked" + (who ? ",created_by,created_at,updated_by" : askBy ? ",created_by" : "");
  const inc = since > 0 ? "srv_at > ? AND " : "", incArg = since > 0 ? [since] : [];
  const own = owner != null ? " AND (type <> 'ask' OR created_by = ?)" : "", ownArg = owner != null ? [owner] : [];
  const reports = types
    ? await env.DB.prepare(
        `SELECT ${cols} FROM reports
          WHERE ${inc}type IN (${types.map(() => "?").join(",")})${own}`
      ).bind(...incArg, ...types, ...ownArg).all()
    : await env.DB.prepare(
        `SELECT ${cols} FROM reports WHERE ${inc}type NOT IN ('ask','kdoc')`
      ).bind(...incArg).all();
  const users = who && !types
    ? { users: (await env.DB.prepare("SELECT username,name,role FROM users").all()).results || [] } : {};
  /* v=2 的客户端不要这份照片索引：它改成从 /api/report/:id 的 photos 现拿，
     而那个接口本来就在跑同一条 WHERE report_id=? 查询，所以这里读出来是纯浪费
     —— 客户端只在「正在重拉这条记录」时才用得上它。

     实测 2026-08-30：这条无 WHERE 的全表扫描一天读 1,252 万行，占整库读行数的
     81.7%；而 reports 那几条有 types 过滤 + idx_reports_type_updated 兜着，
     一次才 484~990 行。（上一版注释写的「一共 13 行，加 JOIN 反而多读」是照片
     还没铺开时的事，别照着它判断 —— 先跑 wrangler d1 insights 再说。）

     不带 v=2 的老客户端照旧拿完整索引，所以升级期间新旧并存不会有窗口。 */
  if (!wantPhotos) return json({ reports: reports.results || [], photos: [], now, ...users });
  /* 老客户端的整张照片索引：问答记录本来没有照片，这里照样排除掉别人的（2026-11-27 检查时发现这张表
     不分类型全发，当时资料只给管理员，资料编号就是从这里漏出去的） */
  const photos = owner != null
    ? await env.DB.prepare(
        `SELECT report_id,slot,updated_at,size,deleted FROM photos
          WHERE report_id NOT IN (SELECT id FROM reports WHERE type='ask' AND created_by IS NOT ?)`
      ).bind(owner).all()
    : await env.DB.prepare(
    "SELECT report_id,slot,updated_at,size,deleted FROM photos"
  ).all();
  return json({ reports: reports.results || [], photos: photos.results || [], now, ...users });
}

/* 单条和批量共用这一个出口 —— 两边返回的形状必须一字不差，客户端拿到哪种都
   走同一个 adoptServer()。别在批量那边另拼一份。 */
function reportBody(row, photos) {
  let payload = {};
  try { payload = JSON.parse(row.payload); } catch (_) {}
  return {
    id: row.id, type: row.type, updatedAt: row.updated_at,
    deleted: !!row.deleted, payload, photos: photos || [],
  };
}

async function apiGetReport(env, id, role, who) {
  const row = await env.DB.prepare(
    "SELECT id,type,item_no,po,updated_at,deleted,payload,created_by FROM reports WHERE id=?"
  ).bind(id).first();
  if (!row || !askVisible(row, role, who)) return json({ error: "not_found" }, 404);
  const ph = await env.DB.prepare(
    "SELECT slot,updated_at,size,deleted FROM photos WHERE report_id=?"
  ).bind(id).all();
  return json(reportBody(row, ph.results));
}

/* GET /api/reports?ids=a,b,c —— 一次拿多条完整记录，给首次同步用。
   原来首次同步是一条一个请求（实验室 1,500 条 = 1,500 次往返），时间几乎全耗在
   往返上。这里一次最多 REPORTS_BATCH 条，两条查询拿完（记录 + 照片行）。
   读的行数跟逐条拿完全一样，D1 读行数不增加。

   ⚠ 上限 50 不是随手定的：D1 一条查询最多 100 个绑定参数，IN (?,?,…) 一个 id
   占一个，留一半余量。客户端那边的分批大小（SYNC_BATCH）跟这里对齐。

   权限跟单条 GET 一样：任何登录角色都能读（观察者也是 GET，不受那道写闸影响）。
   不存在的 id 不报错，放进 missing 里 —— 单条接口回 404，客户端按「这条没了」
   处理；批量里一条没了不该拖垮整批。 */
const REPORTS_BATCH = 50;
async function apiGetReports(env, raw, role, who) {
  const ids = [...new Set(String(raw || "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (!ids.length) return json({ error: "no_ids" }, 400);
  if (ids.length > REPORTS_BATCH) return json({ error: "too_many", max: REPORTS_BATCH }, 400);
  if (!ids.every((id) => ID_RE.test(id))) return json({ error: "bad_id" }, 400);
  const q = ids.map(() => "?").join(",");
  const rows = ((await env.DB.prepare(
    `SELECT id,type,item_no,po,updated_at,deleted,payload,created_by FROM reports WHERE id IN (${q})`
  ).bind(...ids).all()).results || []).filter((r) => askVisible(r, role, who));
  const phs = (await env.DB.prepare(
    `SELECT report_id,slot,updated_at,size,deleted FROM photos WHERE report_id IN (${q})`
  ).bind(...ids).all()).results || [];
  const byReport = new Map();
  for (const r of phs) {
    const { report_id, ...rest } = r;
    if (!byReport.has(report_id)) byReport.set(report_id, []);
    byReport.get(report_id).push(rest);
  }
  const found = new Set(rows.map((r) => r.id));
  return json({
    reports: rows.map((r) => reportBody(r, byReport.get(r.id))),
    missing: ids.filter((id) => !found.has(id)),
  });
}

async function apiPutReport(request, env, id, role, who, ctx) {
  let body;
  try { body = await request.json(); } catch (_) { return json({ error: "bad_json" }, 400); }
  const updatedAt = Number(body.updatedAt) || Date.now();
  const type = String(body.type || "fqc");
  const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
  const f = payload.fields || {};

  if (role !== "admin" && isConfigRecord(id, type)) {
    return json({ error: "forbidden", need: "admin" }, 403);
  }
  /* 不合格处理单：带着操作来的，由服务端在最新的那张单上执行。整张覆盖谁都不收，管理员也一样 ——
     没刷新的旧页面不认识这个类型，推上来的是一张空单，会把流程、负责人、附件清单全冲掉（2026-12-22 审查实测） */
  /* 同一个毛病的另一条：旧页面推上来的流程设置是空的，收下就等于把负责人、时限全清了 */
  if (type === "ncrcfg" && !(payload.ncrcfg && typeof payload.ncrcfg === "object")) return json({ error: "forbidden", reason: "ncrcfg_empty" }, 403);
  if (type === NCR_TYPE) {
    if (!Array.isArray(body.ops)) return json({ error: "forbidden", reason: "ncr_ops" }, 403);
    return apiPutNcr(body, env, id, role, who, ctx);
  }

  // 同一句里把 locked 一起取出来 —— 多一个字段，不多读一行
  const cur = await env.DB.prepare(
    `SELECT updated_at, locked, created_by, deleted,
       (SELECT group_concat(slot) FROM photos p WHERE p.report_id=reports.id AND p.deleted=1 AND p.size=?) AS gone
       FROM reports WHERE id=?`).bind(PHOTO_GONE, id).first();

  /* 已提交锁定的记录只有管理员能写。解锁本身也是一次写，所以这一条规则同时
     覆盖了"QC 不能自己解锁"。**这不是安全加固，是功能必需** —— 少了它，
     一台没同步到锁状态的设备照样能改，而且 last-write-wins 会让它赢。 */
  if (cur && cur.locked && role !== "admin") {
    return json({ error: "locked", need: "admin",
                  serverUpdatedAt: Number(cur.updated_at) }, 403);
  }

  /* 时钟不准的设备直接**拒收**，不替它纠正。
     时间戳是客户端本地时钟给的（Date.now()，UTC epoch，跟设备设在哪个时区
     无关）。一台钟快了的设备会把未来时间写进库，那条记录就谁也改不动了：
     正常设备推上来的值比它小、被判 stale 打回；而 pullAll 只在「服务端更新」
     时才拉，本地那份也不修正 —— 两头卡死，要等真实时间追上去。
     2026-09-03 现场就这么坏了 10 条（一台设备快了近两天）。

     为什么拒收而不是悄悄钳到当前时间：钳了之后「首页显示未来日期」这个唯一
     的症状就没了，毛病彻底静默，下次再发生没人知道。拒收是响的 —— 拿着那台
     设备的人当场就看到，而且**不丢数据**：这条记录留在本地（updatedAt 仍不等于
     syncedAt），照常计入「N 条待同步」，校完时下一轮自己就推上去了。

     **必须回 200 + status，不能回 4xx**：客户端 api() 遇到非 2xx 就 throw，
     pushOne 只容忍 403，别的错误会把整轮同步掀掉，连累其它记录。
     只挡未来方向：离线设备隔几小时才补传是正常的，偏旧的时间戳原样收下，
     last-write-wins 才判得对。 */
  const skew = updatedAt - Date.now();
  if (skew > SKEW_TOL) {
    console.warn("clock skew rejected", { id, type, skewMs: skew });
    return json({ status: "clock_skew", skewMs: skew, serverNow: Date.now() });
  }

  if (cur && Number(cur.updated_at) > updatedAt) {
    return json({ status: "stale", serverUpdatedAt: Number(cur.updated_at) });
  }

  const locked = payload.locked ? 1 : 0;   // 真源在 payload，这里只是抽出来存一列
  /* 谁建的 / 谁改的：created_by、created_at 只在第一次插入时写（服务器时间），之后不动；
     updated_by 每次保存都换成这次的人。值来自会话（tokenAuth 的 who），客户端改不了。
     注意「建」是指**服务器第一次收到**：离线建的记录要等那台设备同步上来才有这一行。 */
  /* 「比新旧、看锁」要跟写入**在同一句里**（2026-12-05，架构检查第 1 项）。
     上面那两道是先 SELECT 再判断，判断完到这句真正落库之间隔着一次 D1 往返。两台设备几乎同时
     推同一条时，旧的那次可能先查（库里还是更早的版本、没锁）、后写 —— 新的那次（比如「提交并
     锁定」）已经落库，又被旧的整条盖回去：锁没了、内容倒回旧版本，两台设备都收到 saved，各自
     以为推成功了，之后谁也不会再拉这条，两边从此对不上。本机用延迟 D1 复现过。
     所以 DO UPDATE 带上同样两条件：库里那份不比这次新、没锁（管理员不受锁限制）。条件不成立
     就一行都不改（changes = 0），再读一次库，按现在的样子回 locked / stale —— 跟上面两道的回法
     一样，客户端原有的处理（拉服务端那份覆盖、报「已被其他人修改」/「已提交锁定」）照常接得住。
     上面两道先查的留着：大多数情况在那儿就挡掉了，不用白写一次。 */
  const w = await env.DB.prepare(
    /* srv_at：服务器收到这次写入的时间（增量同步用，见迁移 0006） */
    `INSERT INTO reports (id,type,item_no,po,updated_at,deleted,locked,payload,created_by,created_at,updated_by,srv_at)
     VALUES (?,?,?,?,?,0,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       type=excluded.type, item_no=excluded.item_no, po=excluded.po,
       updated_at=excluded.updated_at, deleted=0,
       locked=excluded.locked, payload=excluded.payload,
       updated_by=excluded.updated_by, srv_at=excluded.srv_at
     WHERE reports.updated_at <= excluded.updated_at AND (reports.locked = 0 OR ? = 1)`
  ).bind(
    id, type,
    String(f.itemNo || "").trim(),
    String(f.po || "").trim(),
    updatedAt,
    locked,
    JSON.stringify(payload),
    String(who || ""), Date.now(), String(who || ""), Date.now(),
    role === "admin" ? 1 : 0
  ).run();
  /* 只认明确的 0：D1 的 run() 一定带 meta.changes（官方文档），万一哪天没有，按原来的「写成了」走，别把每次保存都判成输 */
  if (w && w.meta && w.meta.changes === 0) {
    const now = await env.DB.prepare("SELECT updated_at, locked FROM reports WHERE id=?").bind(id).first();
    if (now && now.locked && role !== "admin") {
      return json({ error: "locked", need: "admin", serverUpdatedAt: Number(now.updated_at) }, 403);
    }
    return json({ status: "stale", serverUpdatedAt: now ? Number(now.updated_at) : 0 });
  }

  /* at：这一版的 updatedAt。设备按它判断本机那份是不是旧了，不用再去读索引 */
  /* 问答记录的通知只推给管理员和提问的那个人（owner = 谁建的这条） */
  hubNotify(env, ctx, { kind: "changed", type, id, from: role, at: updatedAt,
                        ...(type === ASK_TYPE ? { owner: cur ? String(cur.created_by || "") : String(who || "") } : {}) });
  /* revived：库里这条原来是删掉的，这次保存又恢复了。删的时候照片从 R2 真删了，设备收到这个要把手上的照片重传一遍。
     gone：跟着记录一起删掉、到现在还没人补回来的格子。只靠 revived 不够：那次回包丢了，或者是别的设备先恢复的，
     手上有照片的这台就再也不知道 */
  return json({ status: "saved", updatedAt, ...(cur && cur.deleted ? { revived: true } : {}),
                ...(cur && cur.gone ? { gone: String(cur.gone).split(",") } : {}) });
}

/* ifUpdatedAt（请求头 x-updated-at，2026-12-19）：客户端删的是它手里那一版。
   服务器上这条在那之后又被人改过（updated_at 更大），就**不删**、回 409，
   跟写入那道版本闸同一个规则。不带这个头的老客户端照旧无条件删（兼容还没刷新的设备）。
   起因：管理员设备启动时清空记录用的是本机副本，同步没成功时那份是旧的 ——
   别人已经在另一台设备上填好了，这边还看着是空壳，一删连照片一起没了，R2 找不回。 */
/* blank（请求头 x-blank，2026-12-23）：管理员设备自动清理空记录。删除时间只记成「原来那版 + 1 毫秒」，不记现在：
   别的设备离线时往这条里填了内容的，时间比原来那版晚、比现在早 —— 记成现在的话，联网后人填的被判成旧版，
   整份（连照片）被这个空删除盖掉。srv_at 照记现在，别的设备照样知道它删了。 */
const PHOTO_DEL = -1, PHOTO_GONE = -2;
async function apiDeleteReport(env, id, who, ifUpdatedAt, blank) {
  const now = Date.now();
  const at = blank && ifUpdatedAt > 0 ? Math.min(ifUpdatedAt + 1, now) : now;
  const guard = Number.isFinite(ifUpdatedAt) && ifUpdatedAt > 0;
  /* 删除也记一笔是谁删的（updated_by），created_by 留着 */
  const res = await env.DB.prepare(
    "UPDATE reports SET deleted=1, updated_at=?, payload='{}', updated_by=?, srv_at=? WHERE id=?" +
    (guard ? " AND (updated_at <= ? OR deleted = 1)" : "") +
    /* 照片比记录晚到：判空的那台设备还不知道这条已经有照片了 */
    (blank ? " AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.report_id = reports.id AND p.deleted = 0)" : "")
  ).bind(...(guard ? [at, String(who || ""), now, id, ifUpdatedAt] : [at, String(who || ""), now, id])).run();
  /* 同 apiPutReport：只认明确的 changes===0 */
  if (guard && res && res.meta && res.meta.changes === 0) {
    const cur = await env.DB.prepare("SELECT updated_at FROM reports WHERE id=?").bind(id).first();
    /* 行不存在：没什么可删的，照旧往下走（清掉可能残留的照片），结果一样是 deleted */
    if (cur) return json({ status: "conflict", updatedAt: cur.updated_at }, 409);
  }
  /* 墓碑的 size 记「怎么没的」（2026-12-23）：PHOTO_GONE 跟着整条记录一起删的，PHOTO_DEL 人单独删的那一张，
     0 = 这次改动之前的，分不清。记录之后又被人恢复的话，手上还有这些照片的设备靠它知道该重传，而不是跟着删 */
  await env.DB.prepare(
    "UPDATE photos SET size=CASE WHEN deleted=0 THEN ? ELSE size END, deleted=1, updated_at=? WHERE report_id=?"
  ).bind(PHOTO_GONE, at, id).run();
  // free the storage; the rows stay as tombstones so peers learn about it
  const list = await env.PHOTOS.list({ prefix: `${id}/` });
  await Promise.all((list.objects || []).map(o => env.PHOTOS.delete(o.key)));
  return json({ status: "deleted", updatedAt: at });
}

/* POST /api/iqcno/:id —— 给已提交、还没有报告编号的来料批次编号（2026-12-23）。
   锁定的记录检验员写不进去，原来打印时在页面上编的号存不下来，下一批又会编出同一个。
   这里**只补空着的编号**，别的内容一个字不动，所以不算动锁定的证据；已经有编号的原样回。
   规则跟页面一样：进料日期 YYMMDD + 两位流水，同一天已用的最大号 + 1。取号和写入在同一句里，
   两台设备同时来不会拿到同一个号。updated_at 只加 1 毫秒，别的设备照常拉到。 */
const iqcNoOf = (row) => { try { return String((JSON.parse(row.payload).iqc || {}).no || "").trim(); } catch (_) { return ""; } };
async function apiIqcNo(env, ctx, id, role) {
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

/* 基础资料 / 标准表这类"配置记录"：一改就影响所有人、覆盖式导入还会整份换掉，
   所以只有管理员能写。判据用 type 和 id 两条，任意一条命中就算。 */
/* notice（公告）也在内：公告是「管理层发的」，QC 和观察者都不能写。
   走的是跟基础资料同一道闸，不用另写权限判断。 */
/* struct（结构示意图）同理：工艺资料由管理员上传，其余角色只看、只下载。
   删除不受影响 —— DELETE 那道闸只按 id 认配置记录，结构图的 id 是随机串。 */
/* retain（留样清单，2026-12-17）同理：每月的留样表由管理员导入，QC 只按编号选样。 */
const ADMIN_TYPES = new Set(["labstd", "iqcmat", "ipqcmat", "notice", "struct", "retain", "ncrcfg"]);
const isConfigRecord = (id, type) => ADMIN_TYPES.has(type) || /^__/.test(id);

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
const JOB_TYPE = "structjob", AGENT_TYPE = "structagent";
const jobStatus = (raw) => {
  try { return ((typeof raw === "string" ? JSON.parse(raw) : raw || {}).structjob || {}).status || null; }
  catch (_) { return null; }
};
async function jobGateReport(request, env, id, role, who) {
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
async function viewerAskWrite(request, env, seg, m, who) {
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
/* 不合格处理单（ncr，2026-12-21）给观察者开的第二个口子。用户：「采购财务来处理吗？」—— 来料不合格的 8D、
   退货扣款由采购 / 仓库 / 财务跟，这几个人的账号是观察者（只看检验记录）。给他们改 QC 角色等于也能改检验报告，
   口子太大；所以只放行**处理单**：
     · 必须是个人账号（共用的观察者口令 "@viewer" 不算 —— 不记名，填了谁也查不到是谁）；
     · 只能改**已经有**的处理单（开单是 QC / 管理员的事），类型不许变；
     · 已锁定（全部结案 / 作废）的不行（本人锁定前加的照片补传除外）—— 下面 apiPutReport / photoGate 那两道照常拦；
     · 照片 / 附件同理：只能往已有、没锁的处理单上传 / 删。
   2026-12-21 用户选「收紧」：哪一步归谁服务端也核（见下面 apiPutNcr / ncrGatePhoto），不再只靠页面。 */
const NCR_TYPE = "ncr", NCR_MAX = 1.5e6;      /* 字节：汉字一个占 3 字节，D1 的一行上限按字节算 */
const byteLen = (s) => new TextEncoder().encode(String(s || "")).length;
async function viewerNcrWrite(request, env, seg, m, who) {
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
function ncrGateReport(cur, body, role) {
  if (role === "admin") return null;      /* 不带操作的管理员也不收，见 apiPutReport */
  if (!cur && role !== "qc") return json({ error: "forbidden", reason: "ncr_new" }, 403);     /* 开单：QC / 管理员 */
  if (!Array.isArray(body && body.ops)) return json({ error: "forbidden", reason: "ncr_ops" }, 403);
  return null;
}
async function apiPutNcr(body, env, id, role, who, ctx) {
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
    else if (u) o.by = { u, n: me.n };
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
async function ncrGatePhoto(env, id, cur, slot, role, who, method) {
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
async function jobGatePhoto(env, id, slot, role, method, who) {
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

const photoKey = (id, slot) => `${id}/${slot}.jpg`;
const SLOT_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/* 文件类型白名单（2026-11-27 修）：原来上传时请求里写什么类型就存什么、下载时原样回，QC 传一份 text/html
   当照片，管理员直接打开那个网址，里面的脚本就在本站身份下执行（能以管理员身份调任何接口）。现在只认
   图片（不含 SVG，SVG 能带脚本）、PDF、Office / 压缩包、纯文本 / CSV，其余一律当 octet-stream；
   老数据下载时也过一遍。页面自己用到的都在名单里（照片 jpeg/webp/png、报告 PDF、工艺单 / 资料的 Office 文件）。 */
const SAFE_CT_RE = /^(image\/(jpeg|jpg|png|webp|gif|heic|heif|avif|bmp)|application\/(pdf|octet-stream|zip|x-zip-compressed|msword|vnd\.[\w.+-]+)|text\/(plain|csv))$/;
const safeCt = (ct) => { const c = String(ct || "").split(";")[0].trim().toLowerCase(); return SAFE_CT_RE.test(c) ? c : "application/octet-stream"; };
async function apiGetPhoto(env, id, slot) {
  const obj = await env.PHOTOS.get(photoKey(id, slot));
  if (!obj) return new Response("not found", { status: 404 });
  const h = new Headers();
  h.set("content-type", safeCt(obj.httpMetadata?.contentType || "image/jpeg"));
  /* 再加两道：不许浏览器猜类型；就算被当成网页直接打开，也放进沙箱、不跑脚本（对 <img>、fetch 没影响） */
  h.set("x-content-type-options", "nosniff");
  h.set("content-security-policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  h.set("etag", obj.httpEtag);
  h.set("cache-control", "private, max-age=31536000, immutable");
  return new Response(obj.body, { headers: h });
}

async function apiPutPhoto(request, env, id, slot) {
  /* 跟 apiPutReport 同一道时钟防线：同一个容差、同一个回法（200 + status，**不能
     回 4xx** —— 非 2xx 会被客户端 api() 抛出来，而 pushOne 现在把 4xx 当成「这一张
     永远传不上去」直接丢掉这一格，回 4xx 就等于拒收即丢照片）。客户端收到
     clock_skew 什么都不动：photoOps 留着，下一轮再推，跟记录那条一模一样。

     早年这里是**有意不设**的，理由写的是「照片时间戳不参与任何判断，歪着也卡不住
     谁」。那条理由 2026-09-04 失效了：客户端加了 photoAt，hydratePhotos 现在拿
     serverPhotos[slot].updatedAt 跟手上那张比大小，来决定要不要重下。一台快钟设备
     传上来的未来时间戳，会让这一格从此比谁都「新」—— 之后任何一台正常设备重拍这
     一格，新戳都比它小，谁也拉不下来，全厂一直看着那张旧图，而且不自愈。
     这条路径确实到得了：pushOne 的 clock_skew 分支不 return，记录被拒收之后照片
     循环照跑，x-updated-at 用的就是那个刚被拒收的值。

     挡在读 body 之前：不然一台钟坏了的设备每轮都要把整张图重传一遍再被拒。
     只挡未来方向，偏旧的照收 —— 离线补传不是故障。 */
  const stamp = Number(request.headers.get("x-updated-at")) || 0;
  const skew = stamp - Date.now();
  if (skew > SKEW_TOL) {
    console.warn("clock skew rejected (photo)", { id, slot, skewMs: skew });
    return json({ status: "clock_skew", skewMs: skew, serverNow: Date.now() });
  }
  /* 先比一次版本再读 body：这一格服务器上已经是更新的那张，就不用把整张图收下来再扔掉。
     这一次只管「早点放弃」，**不拿去做写入判断** —— 车间网慢时一张 8MB 的图要收好几分钟，这期间
     别的设备可能已经往这一格（尤其是原来空着的格子）写进了一张，收完图要重新查（putSlotVersioned
     传 null 就是重查），条件写入盯的是那时候的 etag。 */
  const now = stamp || Date.now();
  /* 记录已经删了：照片不收（收了也没有地方能看到），让设备知道 —— 它手上还有这张没传的，会把整条重新保存（2026-12-23） */
  const own = await env.DB.prepare("SELECT type, updated_at FROM reports WHERE id=? AND deleted=1").bind(id).first();
  if (own && own.type !== NCR_TYPE && !isConfigRecord(id, own.type)) return json({ status: "report_deleted", updatedAt: Number(own.updated_at) });
  /* x-fill（2026-12-23）：设备自动补传的旧照片（记录被删后又恢复），只补空着的格子。这一格已经有照片
     （别人后来拍的）不盖，回 stale；人单独删掉的不许补回来，回 dropped，设备把手上那张也去掉 */
  const fill = request.headers.get("x-fill") === "1";
  const early = await slotVersion(env, id, slot);
  if (fill && early.dropped) return json({ status: "dropped" });
  if (early.at > now || (fill && early.live)) return photoStale(early.at);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return json({ error: "empty" }, 400);
  /* 结构图任务的工艺单（"src" 槽位）单独放宽：整本工艺单导出能有 25MB（46 张表），
     照片那 8MB 装不下。跟前端 ST_SRC_MAX 是同一个数，改一个必须改另一个。 */
  if (buf.byteLength > (bigSlot(slot) ? MAX_SRC_BYTES : MAX_PHOTO_BYTES)) return json({ error: "too_large" }, 413);
  const r = await putSlotVersioned(env, id, slot, buf,
    safeCt(request.headers.get("content-type") || "image/jpeg"), now, fill);
  if (r.dropped) return json({ status: "dropped" });
  if (r.stale) return photoStale(r.stale);
  if (r.busy) return json({ error: "busy" }, 503);
  return json({ status: "saved", size: buf.byteLength, updatedAt: now });
}

/* ── 一格照片的版本（2026-12-05，架构检查第 2 项）────────────────────────────
   记录是「新的赢」（apiPutReport 比 updated_at），照片原来没有这条：服务器收到就盖。本机复现过：
   先传一张新的（x-updated-at = T2），再来一张旧的（T1 < T2），R2 里留下的是旧的那张，photos 行
   的 updated_at 也倒回 T1。实际到得了：两台设备改了同一条记录，抢写输掉的那台（pushOne 拿到
   stale）照样把自己那几格照片推上来，后到的旧图盖掉先到的新图；它自己的 photoAt 记的是服务器
   回的版本，于是这台看自己那张、别的设备看另一张，谁也不自愈。
   现在跟记录同一个规矩：这一格服务器上**现有的那张**比这次推的新，就不写，回 200 + "stale"
   （跟记录的 stale 一样回 200：非 2xx 客户端会当错误，4xx 还会被当成「永远传不上去」丢掉）。
   版本就是 x-updated-at，客户端填的是记录的 updatedAt，跟记录那一列同一把尺子。
     · 只跟**还在的**那张比，墓碑不算：删除写的是服务器时间（apiDeletePhoto），设备的钟慢几分钟
       就比它小 —— 同一台设备删了再重拍，新拍那张会被当成旧的挡掉，照片就丢了。删了的格子照旧
       谁传都收。
     · 版本取 D1 那一行和 R2 对象上记的那份（customMetadata.at）里大的：D1 那一行要等字节写完才写，
       中间那一下只有 R2 上那份是新的。老照片 R2 上没记，只看 D1。
     · 写 R2 用 etag 做条件写入：查完到写之间这一格被别人写过，这次就落空（put 回 null），重查
       一遍再说。只比不锁的话，两台设备几乎同时传同一格，两边都查到「我比较新」，R2 里留下的是
       后到的那份字节，D1 记的却是新的版本号，字节和版本对不上。
     · 还剩一种挡不住：这一格**原来是空的**，两台设备在同一瞬间（几百毫秒内）各传第一张。R2 文档
       没写清「仅当不存在才写」能不能用，没把握的写法不上线。 */
const photoStale = (at) =>
  /* 回包**不带 updatedAt**，改叫 serverUpdatedAt：老版本页面不认 "stale"，会走成功那一支、拿
     updatedAt 记这一格的版本。不给它，它就记成自己这次的戳（比服务器旧），下次打开这条时
     hydratePhotos 看到服务器那张更新，自己会下回来 —— 没升级的页面也能自愈。 */
  json({ status: "stale", serverUpdatedAt: at });
async function slotVersion(env, id, slot) {
  const [row, head] = await Promise.all([
    env.DB.prepare("SELECT updated_at, size, deleted FROM photos WHERE report_id=? AND slot=?").bind(id, slot).first(),
    env.PHOTOS.head(photoKey(id, slot)),
  ]);
  const live = !!row && !row.deleted, dropped = !!row && !!row.deleted && row.size === PHOTO_DEL;
  const at = Math.max(live ? Number(row.updated_at) || 0 : 0,
                      head ? Number((head.customMetadata || {}).at) || 0 : 0);
  return { at, head, live, dropped };
}
/* 按版本写一格（PUT 和服务端复制共用）。返回 {saved} / {stale: 服务器那张的版本} / {busy}：
   条件写入连着落空几次（有人一直在写这一格）回 busy，路由回 503，客户端当临时失败下轮再试。 */
async function putSlotVersioned(env, id, slot, buf, contentType, ver, fill) {
  let cur = null;
  for (let i = 0; i < 4; i++) {
    if (!cur) cur = await slotVersion(env, id, slot);
    if (fill && cur.dropped) return { dropped: true };
    if (cur.at > ver || (fill && cur.live)) return { stale: cur.at };
    const put = await env.PHOTOS.put(photoKey(id, slot), buf, {
      httpMetadata: { contentType },
      customMetadata: { at: String(ver) },
      ...(cur.head ? { onlyIf: { etagMatches: cur.head.etag } } : {}),
    });
    if (!put) { cur = null; continue; }
    /* D1 这一行也带同一道版本闸，墓碑照旧能被覆盖。走到这里还被挡，只可能是上面说的「空格子
       同一瞬间两张」：字节已经是这次的了，D1 记的是对方的版本，照实回 stale。 */
    const w = await env.DB.prepare(
      `INSERT INTO photos (report_id,slot,updated_at,size,deleted) VALUES (?,?,?,?,0)
       ON CONFLICT(report_id,slot) DO UPDATE SET
         updated_at=excluded.updated_at, size=excluded.size, deleted=0
       WHERE photos.deleted = 1${fill ? "" : " OR photos.updated_at <= excluded.updated_at"}`
    ).bind(id, slot, ver, buf.byteLength).run();
    if (w && w.meta && w.meta.changes === 0) {
      const now = await env.DB.prepare("SELECT updated_at FROM photos WHERE report_id=? AND slot=?").bind(id, slot).first();
      return { stale: now ? Number(now.updated_at) : ver };
    }
    return { saved: true };
  }
  return { busy: true };
}

/* POST /api/photo/:id/:slot  body {fromId, fromSlot, type?}  —— 服务端复制一张照片/文件。
   给结构图「发布」用（用户 2026-11-16）：画图服务出的 PNG/PDF 本来就在 R2 里，原来发布要
   管理员电脑先下载 4 个文件（约 5.8 MB）再原样传回来，厂里出口 30~60 KB/s 时一次发布
   要好几分钟，按钮灰着像卡死。现在在 R2 里直接复制，跟厂里网速无关。
   只给管理员（发布本来就是管理员的事）；时间戳规则跟 apiPutReport / apiPutPhoto 一样：
   超前的拒收、回 200 + clock_skew。源不存在回 404，客户端退回老路（下载再上传）。 */
const CT_RE = /^[\w.+-]+\/[\w.+-]+$/;
async function apiCopyPhoto(request, env, id, slot) {
  const stamp = Number(request.headers.get("x-updated-at")) || 0;
  const skew = stamp - Date.now();
  if (skew > SKEW_TOL) return json({ status: "clock_skew", skewMs: skew, serverNow: Date.now() });
  let body;
  try { body = await request.json(); } catch (_) { return json({ error: "bad_json" }, 400); }
  const fromId = String(body.fromId || ""), fromSlot = String(body.fromSlot || "");
  if (!ID_RE.test(fromId) || !SLOT_RE.test(fromSlot)) return json({ error: "bad_key" }, 400);
  const src = await env.PHOTOS.get(photoKey(fromId, fromSlot));
  if (!src) return json({ error: "source_missing" }, 404);
  const buf = await src.arrayBuffer();
  if (!buf.byteLength) return json({ error: "empty" }, 400);
  const type = safeCt(CT_RE.test(String(body.type || "")) ? String(body.type)
             : (src.httpMetadata?.contentType || "image/jpeg"));
  /* 跟 apiPutPhoto 同一道版本闸（见 putSlotVersioned）。目标格已经是更新的版本就回 stale，
     页面（stPubCopy）只认 "copied"，别的一律退回老路：下载再走 photoOps 上传，那条路同样会被版本闸挡下。 */
  const now = stamp || Date.now();
  const r = await putSlotVersioned(env, id, slot, buf, type, now);
  if (r.stale) return photoStale(r.stale);
  if (r.busy) return json({ error: "busy" }, 503);
  return json({ status: "copied", size: buf.byteLength, updatedAt: now });
}

/* 照片写入的准入检查 —— 跟 apiPutReport 那两道同源，两条照片路径共用。
   返回 null = 放行；否则就是要直接回给客户端的那个响应。

   为什么服务端非有不可，理由跟记录那头逐字相同：**这不是安全加固，是功能必需**。
   一台还没 pullAll 到锁状态的设备，前端那句 if(!FT||FT.locked) return 拦不住它 ——
   它手上那份 locked 还是 0，界面照常给按钮。而照片没有 last-write-wins 那层兜底：
   apiDeletePhoto 把 R2 对象真删了，一张已提交报告的证据照删了就没了，记录本身还
   看不出改过。
   记录不存在时放行：pushOne 是先推记录再传照片，但记录那次可能被 clock_skew 挡下
   （那一支不 return，照片照传），这时库里还没有这一行 —— 照收，跟以前一样。 */
/* 已锁定记录的**补传**（用户 2026-11-18）：
   QC 拍完封柜照马上「提交并锁定」，网慢时照片还没传完，锁定先到了服务器 —— 剩下的照片
   一律 403，客户端当暂时失败每轮重传、永远被拒（实测 24h 照片闸 16.8 万次、真写进去 2,539 张；
   最近一周已提交的装柜大多缺封柜最后两张，KOCU4314705 43 格装柜过程一张都没有）。
   照片还在 QC 设备上，规则放开一点让它们传上来，**证据照规则不变**：
     · PUT 到一个服务器上还**空着**的格子，且照片时间戳（x-updated-at）不晚于记录现在的版本
       （= 提交之前拍的）→ 放行，照常写。
     · 那一格服务器上**已经有**照片 → 不覆盖，回 200 + status "kept"（带服务器那张的版本），
       客户端当作传完、清掉待传标记，不再重传。回 403 的话它会永远重传。
     · 提交之后才拍的（时间戳更晚）、以及 DELETE 一张**还在的**照片 → 照旧 403，只有管理员能动。
     · DELETE 一个本来就没照片的格子（2026-11-24）→ 回 200 gone，什么都不写、不删。锁定前就删掉了、
       设备上的待删标记没清的，原来每轮同步都 403、永远重试（实测两柜 14 格一天 6,000 多次）。 */
async function photoGate(env, id, role, slot, method, stamp) {
  if (role === "admin") return null;
  const cur = await env.DB.prepare("SELECT type, locked, updated_at FROM reports WHERE id=?").bind(id).first();
  /* 配置记录光看 id 就判得出来（__ 打头），所以库里还没这一行也拦得住 */
  if (isConfigRecord(id, cur ? cur.type : "")) return json({ error: "forbidden", need: "admin" }, 403);
  if (cur && cur.locked) {
    if (method === "PUT" && stamp && stamp <= Number(cur.updated_at)) {
      const have = await env.DB.prepare(
        "SELECT updated_at, size FROM photos WHERE report_id=? AND slot=? AND deleted=0"
      ).bind(id, slot).first();
      if (!have) return null;                                   /* 空格子：补传 */
      return json({ status: "kept", updatedAt: Number(have.updated_at), size: have.size });
    }
    if (method === "DELETE" && !(await env.DB.prepare(
      "SELECT 1 x FROM photos WHERE report_id=? AND slot=? AND deleted=0").bind(id, slot).first())) {
      /* 跟着整条记录一起没了的那一张，人本来就要删：记成人删的，别的设备才不会又补传回来 */
      await env.DB.prepare("UPDATE photos SET size=? WHERE report_id=? AND slot=? AND deleted=1 AND size=?")
        .bind(PHOTO_DEL, id, slot, PHOTO_GONE).run();
      return json({ status: "gone" });
    }
    return json({ error: "locked", need: "admin" }, 403);
  }
  return null;
}

async function apiDeletePhoto(env, id, slot, stamp) {
  /* 删除也比版本（2026-12-05，跟 putSlotVersioned 同一件事）：页面现在带着 x-updated-at（记录的 updatedAt）
     来删。这一格服务器上那张比它新 —— 别的设备在这台删之后又重拍过 —— 就不删，回 stale，页面放弃这次
     删除、把服务器那张下回来。R2 的删除没法撤回，宁可多留一张，也别删掉一张新的。
     不带版本的（老版本页面、画图服务删旧图）照原样删。 */
  if (stamp) {
    const cur = await slotVersion(env, id, slot);
    if (cur.at > stamp) return photoStale(cur.at);
  }
  const now = Date.now();
  await env.PHOTOS.delete(photoKey(id, slot));
  await env.DB.prepare(
    `INSERT INTO photos (report_id,slot,updated_at,size,deleted) VALUES (?,?,?,?,1)
     ON CONFLICT(report_id,slot) DO UPDATE SET updated_at=excluded.updated_at, size=excluded.size, deleted=1`
  ).bind(id, slot, now, PHOTO_DEL).run();
  return json({ status: "deleted", updatedAt: now });
}

/* ── 个人账号接口 ─────────────────────────────────────────────────────
   注册 / 登录不需要会话（在路由的鉴权之前处理）；/api/me、/api/password 要会话；
   /api/users* 只给管理员（管理员口令或管理员账号都行）。 */

async function readJson(request) {
  try { return await request.json(); } catch (_) { return null; }
}

/* POST /api/login 带 username 时走这里。
   连续输错 LOCK_FAILS 次锁 LOCK_MS（按账号锁，不按 IP —— 厂里一个出口 IP 大家共用）。 */
async function apiAccountLogin(env, body, secure) {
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
  const good = await checkPw(pw, row ? row.pw : DUMMY_PW);
  if (!row || !good) {
    if (row) {
      const fails = Number(row.fails) + 1;
      if (fails >= LOCK_FAILS) {
        await env.DB.prepare("UPDATE users SET fails=0, lock_until=? WHERE id=?").bind(now + LOCK_MS, row.id).run();
      } else {
        await env.DB.prepare("UPDATE users SET fails=? WHERE id=?").bind(fails, row.id).run();
      }
    }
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
async function apiRegister(env, body, secure) {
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
async function apiMe(env, auth) {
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
async function apiChangePassword(request, env, auth, secure) {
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
const NEW_SKILL = 100;
const SKILL_TYPES = ["iqc", "ipqc", "fqc", "oqc", "lab", "cfr1633", "rollus", "rolleu", "comprec"];
const JOBS_WINDOW_MS = 30 * 24 * 3600 * 1000;
async function apiListUsers(env, auth) {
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
async function apiUpdateUser(request, env, id, auth) {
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
async function apiResetPassword(env, id, auth) {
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
const googleOn = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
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

function apiGoogleStart(url, env, secure) {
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

async function apiGoogleCallback(request, url, env, secure) {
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

async function apiGooglePending(request, env) {
  const p = await unpackSigned(env, readCookie(request, GPEND_COOKIE));
  if (!p) return json({ error: "none" }, 404);
  return json({ email: p.email, name: p.name });
}

/* POST /api/oauth/google/join {invite, name} —— Google 账号第一次进来：邀请码对了就建号 */
async function apiGoogleJoin(request, env, secure) {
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

/* ── 离线打开：Service Worker ───────────────────────────────────────────
   数据早就离线存在 IndexedDB 里了，但页面本身没缓存 —— 手机没网时**重新打开**
   页面就是浏览器的断网页，只有一直开着没关的那个标签还能用。

   策略是**网络优先**：有网每次照样拿最新的页面（顺手存一份），只有网络失败才拿
   存着的那份。所以发版之后不会出现「手机一直停在旧版」—— 那是缓存优先的毛病。

   · 只管打开页面（navigate 到 /），/api/* 和照片一律不碰，照常走网络。
   · 只缓存真正的应用页（带 x-qc-app 头的那个），不缓存口令页。
   · 网络回来的是口令页 = 会话过期或已退出 → 把存着的那份删掉，否则断网时
     不用口令就能打开。前端点「退出」时也会自己删一次。
   · 网络 8 秒没回就先用存着的那份（国内晚高峰 workers.dev 能卡很久），网络
     回来的新版照样存下，下次打开就是新的。

   · 存 / 删缓存出任何错都吞掉，照样把网络上的页面交出去 —— 缓存是锦上添花，
     绝不能因为它让页面打不开。

   **必须写成字符串，不能写成函数再 toString()**（2026-10-06 踩过）：wrangler 打包
   时开了 keepNames，会把函数里的箭头函数包成 __name(() => …, "cached")，而 __name
   只在 worker 的打包产物里有定义。toString 出来发到浏览器，一调用就
   ReferenceError，每次打开页面都 ERR_FAILED。本地 test.mjs 直接 import 源码、
   不经过打包，所以测不出来。字符串打包器不会碰。test.mjs 在 vm 里跑的就是这个
   字符串，语法错误照样会红。 */
const SHELL_CACHE = "qc-shell";
const SW_JS = `"use strict";
const CACHE = "${SHELL_CACHE}", PAGE = "/", WAIT_MS = 8000;
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", function (e) {
  const req = e.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin || (u.pathname !== "/" && u.pathname !== "/index.html")) return;

  const net = fetch(req).then(async function (res) {
    try {
      if (res.ok && res.headers.get("x-qc-app") === "1") {
        await (await caches.open(CACHE)).put(PAGE, res.clone());
      } else if (res.ok) {
        await caches.delete(CACHE);
      }
    } catch (err) {}
    return res;
  });
  e.waitUntil(net.catch(function () {}));
  e.respondWith((async function () {
    const cached = async function () {
      try { return await caches.match(PAGE, { cacheName: CACHE }); } catch (err) { return undefined; }
    };
    let timer;
    const slow = new Promise(function (ok) { timer = setTimeout(ok, WAIT_MS); })
      .then(cached).then(function (hit) { return hit || net; });
    try {
      return await Promise.race([net, slow]);
    } catch (err) {
      const hit = await cached();
      if (hit) return hit;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  })());
});
`;

/* ── router ──────────────────────────────────────────────────────────── */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    const secure = url.protocol === "https:";

    if (!env.QC_COOKIE_SECRET) {
      return json({ error: "server_not_configured",
                    hint: "set QC_COOKIE_SECRET as a Worker secret" }, 500);
    }

    /* 缓存脚本不需要会话：里面没有任何数据，而浏览器后台检查它有没有更新时，
       会话可能已经过期了 —— 那时候拿到口令页，更新就失败了。 */
    if (p === "/sw.js") {
      return new Response(SW_JS, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
      });
    }

    /* 登录页左边的分层产品图：不用登录（登录页要用）。字节在 login-art.js 里，文件名带版本号，长期缓存 */
    if (p.startsWith("/login-art/")) {
      const name = p.slice("/login-art/".length);
      if (!Object.prototype.hasOwnProperty.call(LOGIN_ART, name)) return new Response("not found", { status: 404 });
      return new Response(loginArtBytes(name), { headers: {
        "content-type": "image/webp",
        "cache-control": url.searchParams.get("v") === LOGIN_ART_VER ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      } });
    }
    /* 新地址通没通：旧地址的页面跳过去之前先问这一句（见「换域名」）。不用登录、不带任何数据；
       回的是固定的 app 名，确认接电话的是这套系统，而不是域名停放页之类。旧地址跨域来问，所以放开 CORS。 */
    if (p === "/api/health") {
      return json({ status: "ok", app: "prestova-qc" }, 200,
                  { "access-control-allow-origin": "*", "cache-control": "no-store" });
    }
    /* 隐私说明：公开页，Google 品牌页要链接到这里 */
    if (p === "/privacy") {
      return new Response(PRIVACY, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
    }

    // login / register / logout are the only routes reachable without a session
    if (p === "/api/register") {
      if (request.method !== "POST") return json({ error: "method" }, 405);
      const body = await readJson(request);
      if (!body) return json({ error: "bad_json" }, 400);
      return apiRegister(env, body, secure);
    }
    if (p === "/api/login") {
      if (request.method !== "POST") return json({ error: "method" }, 405);
      let body;
      try { body = await request.json(); } catch (_) { return json({ error: "bad_json" }, 400); }
      /* 带 username 的是个人账号登录，否则是原来的口令登录 */
      if (body && body.username != null) return apiAccountLogin(env, body, secure);
      /* 共用口令只剩观察者（2026-11-23）。QC / 管理员口令、选了别的角色，一律当口令不对 ——
         不另给「已停用」之类的提示，免得替猜口令的人确认哪个口令曾经是对的。
         没配 QC_VIEWER_PASSCODE 就谁也进不来，这是想要的行为：免得漏配一个 secret
         就等于把全部检验数据对着网址公开。 */
      const pc = String(body.passcode ?? "");
      const want = body.role == null || body.role === "" ? "viewer" : body.role;
      const role = want === "viewer" && !!env.QC_VIEWER_PASSCODE && safeEqual(pc, env.QC_VIEWER_PASSCODE) ? "viewer" : null;
      if (!role) return json({ error: "bad_passcode" }, 401);
      return json({ status: "ok", role }, 200, {},
                  [setCookie(await makeToken(env, role), secure), setRoleCookie(role, secure),
                   setWhoCookie(null, secure)]);
    }
    if (p === "/api/logout") {
      return json({ status: "ok" }, 200, {}, clearCookie(secure));
    }
    /* 用 Google 登录的四个接口都不需要会话（本来就是来建会话的） */
    if (p === "/api/oauth/google/start" && request.method === "GET") return apiGoogleStart(url, env, secure);
    if (p === "/api/oauth/google/callback" && request.method === "GET") return apiGoogleCallback(request, url, env, secure);
    if (p === "/api/oauth/google/pending" && request.method === "GET") return apiGooglePending(request, env);
    if (p === "/api/oauth/google/join" && request.method === "POST") return apiGoogleJoin(request, env, secure);

    const auth = await tokenAuth(env, readCookie(request, COOKIE), ctx);
    let role = auth ? auth.role : null;
    let who = auth ? auth.who : "";
    /* 画图服务（管理员电脑上的 tools/struct-agent）不走口令登录：带
       「Authorization: Bearer <QC_AGENT_TOKEN>」。密钥只在 Worker secret 和那台电脑
       的配置文件里；没配这个 secret 就没有 agent 这个角色。它只能调 /api，能写什么
       见 jobGateReport / jobGatePhoto。 */
    if (!role && env.QC_AGENT_TOKEN) {
      const bm = /^Bearer\s+(\S+)$/.exec(request.headers.get("authorization") || "");
      if (bm && safeEqual(bm[1], env.QC_AGENT_TOKEN)) {
        if (!p.startsWith("/api/")) return json({ error: "not_found" }, 404);
        role = "agent";
        who = "@agent";
      }
    }
    /* 管理员重置过密码的账号：登进来之后什么都不能做，先改密码。页面给登录页
       （它会问 /api/me，发现要改密码就直接显示改密码那一栏）。 */
    const mustChange = !!(auth && auth.user && auth.user.must_change);
    if (!role || (mustChange && !p.startsWith("/api/"))) {
      if (p.startsWith("/api/")) return json({ error: "unauthorized" }, 401);
      /* 登录页上的 Google 按钮：客户端 ID 和密钥都配好了才露出来 */
      /* 旧地址的登录页带上新地址，脚本据此决定跳不跳（见「换域名」）。只认旧地址本身：
         版本预览地址（xxx-qc.prestova.workers.dev）不跳，不然预览就没法看了 */
      const gate = GATE.replace('data-google=""', `data-google="${googleOn(env) ? "1" : ""}"`)
        .replace('data-move=""', `data-move="${url.hostname === MOVE_FROM ? MOVE_TO : ""}"`);
      return new Response(gate, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (p.startsWith("/api/")) {
      const seg = p.split("/").filter(Boolean); // ["api", ...]
      const m = request.method;

      /* 自己的账号：观察者也要能改自己的密码，所以放在下面那道「观察者只读」之前 */
      if (seg[1] === "me" && !seg[2] && m === "GET") return apiMe(env, auth);
      if (seg[1] === "password" && !seg[2] && m === "POST") return apiChangePassword(request, env, auth, secure);
      if (mustChange) return json({ error: "must_change" }, 403);

      /* 观察者：只读，一句话拦在路由最前面。
         **故意不逐条加判断** —— qc 那种「挡特定几样」（配置记录、删除）的写法
         每加一个新接口都要记得补一次，漏一次就是个洞。观察者的语义是「所有写
         都不行」，那就按方法名一刀切：以后新增任何写接口都自动被这条盖住。
         GET 之外全挡，包括 PUT/DELETE/POST。登录/登出在这之前就处理完了，
         不受影响。 */
      if (role === "viewer" && m !== "GET" && !(await viewerAskWrite(request, env, seg, m, who))
          && !(await viewerNcrWrite(request, env, seg, m, who))) {
        return json({ error: "forbidden", need: "qc", role: "viewer" }, 403);
      }

      /* 账号名单（2026-12-21，不合格处理选负责人 / 改派用）：所有登录的人都能读，只给用户名和姓名，
         停用的不列。用户：「不是已经有用户管理了吗，直接从里面选」—— 选人就从这里选，不另建名单。
         角色、密码、Google 绑定、登录时间一概不给（完整名单仍只在下面的 /api/users，只给管理员）。 */
      if (seg[1] === "people" && !seg[2] && m === "GET") {
        if (role === "agent") return json({ error: "forbidden" }, 403);
        const rows = (await env.DB.prepare("SELECT username, name FROM users WHERE disabled=0 ORDER BY name").all()).results || [];
        return json({ people: rows.map((r) => ({ u: r.username, n: r.name || r.username })) });
      }

      /* 用户管理：只给管理员 */
      if (seg[1] === "users") {
        if (role !== "admin") return json({ error: "forbidden", need: "admin" }, 403);
        if (!seg[2]) {
          if (m === "GET") return apiListUsers(env, auth);
          return json({ error: "method" }, 405);
        }
        const uid = decodeURIComponent(seg[2]);
        if (!/^[0-9a-f]{16}$/.test(uid)) return json({ error: "bad_id" }, 400);
        if (!seg[3] && m === "POST") return apiUpdateUser(request, env, uid, auth);
        if (seg[3] === "reset" && !seg[4] && m === "POST") return apiResetPassword(env, uid, auth);
        return json({ error: "not_found" }, 404);
      }

      /* 首页顶栏天气：机场实测 + BMKG + Open-Meteo 合在一起转给页面（见 weather.js），所有角色都能读 */
      if (seg[1] === "wx" && !seg[2] && m === "GET") return apiWeather(env, ctx);

      if (seg[1] === "index" && m === "GET") {
        const types = parseTypes(url);
        /* 问答记录：管理员 / 问答服务拿全部，别人只拿自己建的（2026-11-27 起所有角色可用）；资料所有人都能读 */
        const askIn = !!types && types.includes(ASK_TYPE);
        return apiIndex(env, types, url.searchParams.get("v") !== "2", role === "agent",
                        Math.max(0, Number(url.searchParams.get("since")) || 0),
                        askIn && !canAsk(role) ? String(who || "") : null,
                        askIn && role === "admin" && types.length === 1);
      }

      /* 通知通道（Durable Object「Hub」，见文件末尾）：WebSocket。认证照常走上面的会话 / 画图服务密钥，
         这里只按角色给连接打标签，决定它能收到哪些通知。观察者也能连（只是 GET），只收结构图那类。 */
      if (seg[1] === "hub" && !seg[2] && m === "GET") {
        if (!env.HUB) return json({ error: "no_hub" }, 404);
        if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") return json({ error: "upgrade_required" }, 426);
        const h = new Headers(request.headers);
        h.set("x-hub-role", role === "agent" ? "agent" : role === "admin" ? "admin" : "other");
        /* 再按人打一个标签：问答的通知 / 进度只推给管理员和提问的那个人 */
        h.set("x-hub-who", String(who || ""));
        return env.HUB.get(env.HUB.idFromName("hub")).fetch(new Request(request, { headers: h }));
      }

      if (seg[1] === "reports" && !seg[2]) {
        if (m === "GET") return apiGetReports(env, url.searchParams.get("ids"), role, who);
        return json({ error: "method" }, 405);
      }

      if (seg[1] === "report" && seg[2]) {
        const id = decodeURIComponent(seg[2]);
        if (!ID_RE.test(id)) return json({ error: "bad_id" }, 400);
        if (m === "GET") return apiGetReport(env, id, role, who);
        if (m === "PUT") {
          const jg = await jobGateReport(request, env, id, role, who);
          if (jg) return jg;
          return apiPutReport(request, env, id, role, who, ctx);
        }
        /* 删除是**不可恢复**的：payload 清空、R2 里的照片直接删掉，只留墓碑。
           所以这一条只给管理员，前端藏按钮只是顺带。 */
        if (m === "DELETE") {
          /* 删之前先记下类型：删完 payload 清空了，通知要知道是哪种记录。
             例外：自己的问答对话谁都能删（2026-11-27 起所有角色可用；问答服务不删） */
          const dcur = (await env.DB.prepare("SELECT type, created_by FROM reports WHERE id=?").bind(id).first()) || {};
          const ownAsk = dcur.type === ASK_TYPE && role !== "agent" && !!who && dcur.created_by === who;
          if (role !== "admin" && !ownAsk) return json({ error: "forbidden", need: "admin" }, 403);
          /* 配置记录（__ 开头 / ADMIN_TYPES）**谁都不许删**，管理员也不行。
             跟锁定记录那道闸同一个道理：**这不是安全加固，是功能必需** ——
             删除是客户端发起的，而客户端可能是旧版本。

             2026-09-09 实际发生：加公告时漏了 cleanupBlanks 的类型清单，
             __notice 被当成空壳，满 1 小时就被删。客户端那边补上之后公告**又
             没了** —— 因为修的是客户端，而 DELETE 是发给服务端的：一台还没
             刷新、跑着旧 JS 的管理员设备，启动时照样把它删掉，墓碑再经 pullAll
             扩散到所有设备。一台旧客户端就能毒死全公司，客户端补丁挡不住。

             配置记录本来也没有「删除」这个操作：公告删单条走的是 PUT（改数组），
             基础资料/标准表是覆盖式导入。所以这里一刀切没有误伤。 */
          if (isConfigRecord(id)) {
            return json({ error: "forbidden", reason: "config_record" }, 403);
          }
          const ifAt = Number(request.headers.get("x-updated-at"));
          const dres = await apiDeleteReport(env, id, who, ifAt, request.headers.get("x-blank") === "1");
          if (dres.status !== 200) return dres;      /* 409：服务器那份更新，没删，不通知 */
          hubNotify(env, ctx, { kind: "changed", type: dcur.type || null, id, from: role, deleted: true, at: Date.now(),
                                ...(dcur.type === ASK_TYPE ? { owner: String(dcur.created_by || "") } : {}) });
          return dres;
        }
        return json({ error: "method" }, 405);
      }

      if (seg[1] === "iqcno" && seg[2] && !seg[3]) {
        const id = decodeURIComponent(seg[2]);
        if (!ID_RE.test(id)) return json({ error: "bad_id" }, 400);
        if (m === "POST") return apiIqcNo(env, ctx, id, role);
        return json({ error: "method" }, 405);
      }

      if (seg[1] === "photo" && seg[2] && seg[3]) {
        const id = decodeURIComponent(seg[2]);
        const slot = decodeURIComponent(seg[3]).replace(/\.jpg$/i, "");
        if (!ID_RE.test(id) || !SLOT_RE.test(slot)) return json({ error: "bad_key" }, 400);
        if (m === "GET") {
          /* 问答附的图片：跟问答记录一样各看各的（管理员和问答服务看全部）。只查 ask- 打头的
             （页面建问答记录的编号都是这样），别的照片照旧不查库、人人能看 */
          if (id.startsWith("ask-") && !canAsk(role)) {
            const c = await env.DB.prepare("SELECT type, created_by FROM reports WHERE id=?").bind(id).first();
            if (c && c.type === ASK_TYPE && !(who && c.created_by === who)) return json({ error: "not_found" }, 404);
          }
          return apiGetPhoto(env, id, slot);
        }
        /* 读不设限（看照片本来就人人能看），写和删要过 locked / 配置记录那两道 */
        if (m === "PUT" || m === "DELETE") {
          const jg = await jobGatePhoto(env, id, slot, role, m, who);
          if (jg) return jg;
          const gate = await photoGate(env, id, role, slot, m, Number(request.headers.get("x-updated-at")) || 0);
          if (gate) return gate;
        }
        /* 通知只在真写了 / 真删了的时候发：stale（版本旧了，没写）、clock_skew（钟快了，拒收）也是 200，
           什么都没变，用不着让开着这条的页面再去要一遍照片清单 */
        const did = async (res, st) => res.status === 200 && (await res.clone().json().catch(() => ({}))).status === st;
        if (m === "PUT") {
          const pres = await apiPutPhoto(request, env, id, slot);
          const saved = await did(pres, "saved");
          /* 资料文件 / 工艺单（都在 src 槽位）传完了：通知问答 / 画图服务马上处理，不用等它下一轮来问 */
          if (slot === "src" && env.HUB && saved) {
            const t = ((await env.DB.prepare("SELECT type FROM reports WHERE id=?").bind(id).first()) || {}).type;
            hubNotify(env, ctx, { kind: "changed", type: t, id, from: role, file: true });
          }
          /* 照片单独补传 / 删掉，记录本身不变：告诉正开着这条的页面重新拿照片清单 */
          if (saved) hubNotify(env, ctx, { kind: "photo", id });
          return pres;
        }
        if (m === "DELETE") {
          const pd = await apiDeletePhoto(env, id, slot, Number(request.headers.get("x-updated-at")) || 0);
          if (await did(pd, "deleted")) hubNotify(env, ctx, { kind: "photo", id });
          return pd;
        }
        if (m === "POST") {
          if (role !== "admin") return json({ error: "forbidden", need: "admin" }, 403);
          return apiCopyPhoto(request, env, id, slot);
        }
        return json({ error: "method" }, 405);
      }

      if (seg[1] === "whoami" && m === "GET") return json({ status: "ok", role, who });

      return json({ error: "not_found" }, 404);
    }

    // The app is one HTML file that is replaced on every deploy, so it must be
    // revalidated rather than reused from cache — otherwise a fix ships and the
    // phone keeps rendering yesterday's build until someone clears the cache.
    const asset = await env.ASSETS.fetch(request);
    if ((asset.headers.get("content-type") || "").includes("text/html")) {
      const h = new Headers(asset.headers);
      h.set("cache-control", "no-cache");   // may cache, must revalidate (cheap 304)
      h.set("x-qc-app", "1");               // 缓存脚本只存带这个头的（口令页没有）
      /* 每次发页面都把角色副本 cookie 重写一遍：前端只读这个决定显示哪些按钮，
         刷一次就不会出现"session 还在、角色 cookie 被清掉"导致按钮乱掉。 */
      h.append("set-cookie", setRoleCookie(role, secure));
      h.append("set-cookie", setWhoCookie(auth && auth.user, secure));
      return new Response(asset.body, { status: asset.status, headers: h });
    }
    return asset;
  },
};

/* ── 通知通道：Durable Object「Hub」（用户 2026-11-26）───────────────────────────
   原来问答服务每 5 秒、画图服务每 60 秒来问一次「有没有新活」，问答面板每 2.5 秒读一次回答。
   现在大家跟这一个 Hub 保持 WebSocket 长连接，有变化它马上推过去：
     · 管理员提问 / 上传资料 / 删资料、QC 或管理员交工艺单 / 批准任务 → 推给问答 / 画图服务（role agent），
       它们马上去拉，不再等轮询；服务那边照旧留低频轮询兜底，断线期间不会漏。
     · 问答服务答题过程中发来的进度（ask-progress：已经写出的字、查到第几次）→ 只转给管理员，
       问答面板边答边显示。进度不落库，最后的回答照旧 PUT 进 ask 记录。
     · 结构图任务 / 结构图变了 → 推给所有打开了结构图页的设备，它们马上同步一次。
     · 问答 / 画图服务连上、断开 → 推给页面（面板的「在线 / 离线」）。
   用的是休眠版 WebSocket 接口：连接挂着、没消息时 Hub 不在内存里，不计运行时长；ping 由
   setWebSocketAutoResponse 自动回 pong，不唤醒。连接认证在 Worker 路由里做完（会话 / 密钥），
   这里只认 Worker 打上的 x-hub-role 标签（agent / admin / other），客户端改不了。
   不继承 DurableObject（那要 import "cloudflare:workers"，本机 node 跑的测试加载不了），所以通知走
   stub.fetch，不走 RPC。 */
/* 各种记录都通知：页面的各板块同步是「收到通知就增量同步一次」（用户 2026-11-27）；问答服务的数据副本
   也是收到通知就在后台增量更新（用户 2026-11-28），所以检验记录、照片变化也推给服务（服务自己写的除外）。
   画图服务的心跳（structagent，每 2 分钟一次）不通知：没人需要为它同步。 */
function hubNotify(env, ctx, ev) {
  if (!env.HUB || !ev || ev.type === "structagent" || (!ev.type && ev.kind !== "photo")) return;
  const p = env.HUB.get(env.HUB.idFromName("hub"))
    .fetch("https://hub/notify", { method: "POST", body: JSON.stringify(ev) }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}
export class Hub {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")); } catch (_) {}
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/notify" && request.method === "POST") {
      let ev = null; try { ev = await request.json(); } catch (_) {}
      if (ev) this.notify(ev);
      return new Response("ok");
    }
    const tag = request.headers.get("x-hub-role");
    if (!["agent", "admin", "other"].includes(tag)) return new Response("forbidden", { status: 403 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    /* 第二个标签 u:<用户名>：问答的通知 / 进度只推给管理员和提问人（见 notify） */
    const who = String(request.headers.get("x-hub-who") || "").slice(0, 120);
    this.ctx.acceptWebSocket(server, who ? [tag, "u:" + who] : [tag]);
    /* hello 里的 data：告诉问答服务「各种记录、照片的变化都会推给你」—— 它据此改成后台增量更新副本、
       提问时不再先等更新；连的是没有这句的旧服务器，它就照旧提问时更新 */
    if (tag === "agent") { this.broadcast(["admin", "other"], { kind: "agent", online: true }); server.send(JSON.stringify({ kind: "hello", data: 1 })); }
    else server.send(JSON.stringify({ kind: "hello", agent: this.agentOnline() }));
    return new Response(null, { status: 101, webSocket: client });
  }
  agentOnline(except) { return this.ctx.getWebSockets("agent").some((s) => s !== except); }
  /* 谁该收到什么：问答只给管理员页面和提问人（owner）；别的记录给所有页面；服务自己写的不回推给服务
     （画图服务按类型分：structjob 叫醒画图，ask / kdoc 叫醒问答，其余的只更新问答的数据副本） */
  notify(ev) {
    if (ev.kind === "photo") return this.broadcast(["admin", "other", "agent"], { kind: "photo", id: ev.id });
    const pages = ev.type === "ask" ? ["admin"].concat(ev.owner ? ["u:" + ev.owner] : []) : ["admin", "other"];
    const toAgent = ev.from !== "agent";
    const m = { kind: "changed", type: ev.type, id: ev.id, deleted: !!ev.deleted, file: !!ev.file, at: Number(ev.at) || 0 };
    this.broadcast(toAgent ? pages.concat("agent") : pages, m);
  }
  webSocketMessage(ws, msg) {
    if (!this.ctx.getTags(ws).includes("agent")) return;   /* 页面只听不说（ping 已经自动回了） */
    let m = null; try { m = JSON.parse(String(msg)); } catch (_) { return; }
    /* 答题进度：问答服务带上提问人（owner），推给管理员和那个人；owner 不往下传 */
    if (m && m.kind === "ask-progress") {
      const { owner, ...rest } = m;
      this.broadcast(["admin"].concat(owner ? ["u:" + String(owner)] : []), rest);
    }
  }
  webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch (_) {}
    if (this.ctx.getTags(ws).includes("agent") && !this.agentOnline(ws))
      this.broadcast(["admin", "other"], { kind: "agent", online: false });
  }
  webSocketError(ws) { this.webSocketClose(ws, 1011, "error"); }
  broadcast(tags, m) {
    const s = JSON.stringify(m), sent = new Set();   /* 管理员问的：既是 admin 又是 u:本人，只发一次 */
    for (const t of tags) for (const ws of this.ctx.getWebSockets(t)) {
      if (sent.has(ws)) continue; sent.add(ws);
      try { ws.send(s); } catch (_) {}
    }
  }
}
