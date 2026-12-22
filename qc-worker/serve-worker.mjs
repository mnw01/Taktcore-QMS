/**
 * Runs the REAL worker.js over plain HTTP on localhost, backed by real SQLite
 * and an in-memory R2 stand-in, so a browser can exercise the actual front-end
 * sync code against the actual backend code. workerd won't start on this
 * machine and production credentials are (correctly) not available here.
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import worker, { Hub } from "./src/worker.js";
import { createHash } from "node:crypto";
import { schemaSQL } from "./load-schema.mjs";

/* 一个响应里有两张 cookie（qc_session + qc_role），而遍历 Headers 会把同名的
   set-cookie 折叠成一条，res.setHeader 再逐个覆盖 —— 结果 HttpOnly 的
   qc_session 丢了，登录看着成功、下一个请求就 401。getSetCookie() 才拿得全。
   （加角色 cookie 之前只有一张，所以老代码一直没暴露这个问题。） */
function forwardHeaders(r, res, skip) {
  for (const [k, v] of r.headers) {
    if (k === "set-cookie") continue;
    if (skip && k === skip) continue;
    res.setHeader(k, v);
  }
  const cookies =
    typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
  if (cookies.length) res.setHeader("set-cookie", cookies);
}

const PORT = Number(process.argv[2] || 8799);
const PAGE = readFileSync("./public/index.html");

const db = new DatabaseSync(":memory:");
db.exec(schemaSQL());

const DB = {
  prepare(sql) {
    const mk = (args) => ({
      run() { return { meta: { changes: db.prepare(sql).run(...args).changes } }; },
      first() { const r = db.prepare(sql).all(...args); return r.length ? r[0] : null; },
      all() { return { results: db.prepare(sql).all(...args) }; },
    });
    return { bind: (...a) => mk(a), ...mk([]) };
  },
};

const blobs = new Map();
/* put / head 照真的 R2：onlyIf.etagMatches 对不上就不写、回 null；customMetadata 存着给 head 读（照片版本闸要用） */
let etagN = 0;
const PHOTOS = {
  async put(key, buf, opts) {
    const m = opts?.onlyIf?.etagMatches, cur = blobs.get(key);
    if (m !== undefined && (!cur || cur.etag !== m)) return null;
    const o = { buf: Buffer.from(buf), ct: opts?.httpMetadata?.contentType, meta: { ...(opts?.customMetadata || {}) }, etag: "e" + (++etagN) };
    blobs.set(key, o);
    return { key, etag: o.etag, size: o.buf.length };
  },
  async head(key) { const o = blobs.get(key); return o ? { key, etag: o.etag, size: o.buf.length, customMetadata: o.meta } : null; },
  async get(key) {
    const o = blobs.get(key);
    return o ? { body: o.buf, httpEtag: '"e"', httpMetadata: { contentType: o.ct } } : null;
  },
  async delete(key) { blobs.delete(key); },
  async list({ prefix }) {
    return { objects: [...blobs.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) };
  },
};

const env = {
  DB, PHOTOS,
  /* 检验员 / 管理员共用口令 2026-11-23 起取消；本机只留观察者口令。
     driver.js 自动登录用下面启动时建的管理员账号 harness / test1234 */
  QC_VIEWER_PASSCODE: "look1234",
  QC_INVITE_CODE: "gj668",
  QC_OWNER: "nianwei",
  /* 只为了让本机登录页露出 Google 按钮；密钥是假的，真点了换令牌会失败 */
  GOOGLE_CLIENT_ID: "831065780785-d45g5ptmbic6ika0btre97i4fvfommhe.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "harness-placeholder",
  QC_COOKIE_SECRET: "harness-secret",
  /* 画图服务连本机测：STRUCT_AGENT_CONFIG 指一个 {"server":"http://localhost:8811","token":"harness-agent"} */
  QC_AGENT_TOKEN: "harness-agent",
  /* 版本号文件每次现读：改一下 public/app-build.txt 就能在本机模拟「刚发了新版」 */
  ASSETS: { fetch: async (req) => {
    if (new URL(req.url).pathname === "/app-build.txt") {
      try { return new Response(readFileSync("./public/app-build.txt", "utf8"), { headers: { "content-type": "text/plain; charset=utf-8" } }); }
      catch (e) { return new Response("not found", { status: 404 }); }
    }
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  } },
};

/* Test-only: served ungated, and injected into every HTML response so the
   driver script also runs on the Worker-generated login page. Nothing here
   exists in the deployed Worker. */
const TEST_JS = readFileSync("./driver.js");

/* 通知通道（Durable Object「Hub」）的本机替身：「谁该收到什么」用 worker.js 里真的 Hub 类，WebSocket 收发
   用 node 的原始 socket 手写（帧只实现到够用：文本、ping/pong、close）。workerd 在这台机器上起不来，没有它
   本机就测不到推送那条路。认证跟线上一样：带着 cookie / 密钥去问 worker 的 /api/whoami。 */
const hubSocks = [];
const hubCtx = { getWebSockets: (t) => hubSocks.filter((s) => s.tags.includes(t)), getTags: (s) => s.tags };
const hub = new Hub(hubCtx, {});
env.HUB = { idFromName: (n) => n, get: () => ({ fetch: (u, init) => hub.fetch(u instanceof Request ? u : new Request(u, init)) }) };
function wsFrame(op, buf) {
  const n = buf.length; let h;
  if (n < 126) h = Buffer.from([0x80 | op, n]);
  else if (n < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(n, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, buf]);
}
async function hubUpgrade(req, sock) {
  if (req.url.split("?")[0] !== "/api/hub") return sock.destroy();
  const who = await worker.fetch(new Request("http://localhost:" + PORT + "/api/whoami", { headers: req.headers }), env);
  if (who.status !== 200) { sock.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return; }
  const wj = await who.json(), role = wj.role;
  const tag = role === "agent" ? "agent" : role === "admin" ? "admin" : "other";
  const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  const ws = { tag, tags: wj.who ? [tag, "u:" + wj.who] : [tag], send(t) { try { sock.write(wsFrame(1, Buffer.from(String(t)))); } catch (_) {} },
               close() { try { sock.end(wsFrame(8, Buffer.alloc(0))); } catch (_) {} } };
  hubSocks.push(ws);
  if (tag === "agent") { hub.broadcast(["admin", "other"], { kind: "agent", online: true }); ws.send(JSON.stringify({ kind: "hello", data: 1 })); }   /* 跟 worker.js 的 Hub.fetch 一致 */
  else ws.send(JSON.stringify({ kind: "hello", agent: hub.agentOnline() }));
  let buf = Buffer.alloc(0);
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const mk = buf[1] & 128 ? buf.subarray(off, off + 4) : null; if (mk) off += 4;
      if (buf.length < off + len) return;
      let p = Buffer.from(buf.subarray(off, off + len)); buf = buf.subarray(off + len);
      if (mk) for (let i = 0; i < p.length; i++) p[i] ^= mk[i % 4];
      if (op === 8) { sock.end(); return; }
      if (op === 9) { sock.write(wsFrame(10, p)); continue; }
      if (op === 1) { const t = p.toString(); if (t === "ping") ws.send("pong"); else hub.webSocketMessage(ws, t); }
    }
  });
  const gone = () => { const i = hubSocks.indexOf(ws); if (i >= 0) { hubSocks.splice(i, 1); hub.webSocketClose(ws, 1000, ""); } };
  sock.on("close", gone); sock.on("error", gone);
}

/* 启动时建一个管理员账号给 driver.js 自动登录（库是内存的，每次启动都是空的） */
{
  const reg = await worker.fetch(new Request("http://localhost:" + PORT + "/api/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ invite: env.QC_INVITE_CODE, username: "harness", name: "Harness Admin", password: "test1234" }),
  }), env);
  db.exec("UPDATE users SET role='admin' WHERE username='harness'");
  console.log("harness admin account:", reg.status);
}

const server = createServer(async (req, res) => {
  if (req.url.split("?")[0] === "/__test.js") {
    res.setHeader("content-type", "application/javascript");
    return res.end(TEST_JS);
  }

  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  /* 灌预览数据用：整条直接写进本机内存库。处理单在真接口上只能一步一步做，而且时间不能倒填，造不出「走了一个月」的单 */
  if (req.method === "POST" && req.url === "/__put") {
    const b = JSON.parse(String(body)), p = b.payload || {}, f = p.fields || {};
    db.prepare(`INSERT OR REPLACE INTO reports (id,type,item_no,po,updated_at,deleted,locked,payload,created_by,created_at,updated_by,srv_at)
      VALUES (?,?,?,?,?,0,?,?,'',?,'',?)`).run(b.id, b.type, f.itemNo || "", f.po || "", b.at, p.locked ? 1 : 0, JSON.stringify(p), b.at, Date.now());
    return res.end("{}");
  }
  const request = new Request("http://localhost:" + PORT + req.url, {
    method: req.method,
    headers: req.headers,
    body,
  });
  let r;
  try { r = await worker.fetch(request, env); }
  catch (e) { r = new Response("harness error: " + e.stack, { status: 500 }); }

  const ct = r.headers.get("content-type") || "";
  if (ct.includes("text/html")) {
    let html = await r.text();
    html = html.replace(/<\/body>/i, '<script src="/__test.js"></script></body>');
    if (!html.includes("__test.js")) html += '<script src="/__test.js"></script>';
    res.statusCode = r.status;
    forwardHeaders(r, res, "content-length");
    return res.end(html);
  }

  res.statusCode = r.status;
  forwardHeaders(r, res);
  res.end(Buffer.from(await r.arrayBuffer()));
});
server.on("upgrade", (req, sock) => { hubUpgrade(req, sock).catch(() => sock.destroy()); });
server.listen(PORT, "127.0.0.1", () => console.log("harness listening on " + PORT));
