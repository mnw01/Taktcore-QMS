/* 通知通道。wrangler.toml 里绑定的类名是 Hub，由 worker.js 转出去，改名会断开线上的通知。 */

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
export function hubNotify(env, ctx, ev) {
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
