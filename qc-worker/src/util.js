/* 各文件共用的小工具：JSON 响应、编码、签名、读请求、编号格式、时钟容差。这里不碰数据库、不含任何业务规则。 */

/* 时钟超前多少算「这台设备的钟坏了」。记录和照片两条写入路径共用同一个容差，
   免得哪天只调一处、两条路对同一台设备给出不同答案。 */
export const SKEW_TOL = 5 * 60 * 1000;

export const enc = new TextEncoder();

/** cookies 传数组时逐条 append —— 一个响应要同时下发 session 和 role 两张 */
export const json = (data, status = 200, headers = {}, cookies = []) => {
  const h = new Headers({ "content-type": "application/json; charset=utf-8", ...headers });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(data), { status, headers: h });
};

export function b64url(buf) {
  let s = "";
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Length-independent compare so a wrong passcode can't be timed character by character. */
export function safeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export async function sign(secret, msg) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}

export function unb64url(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function readCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

/* 照片槽位、记录编号的格式 */
export const SLOT_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function readJson(request) {
  try { return await request.json(); } catch (_) { return null; }
}
