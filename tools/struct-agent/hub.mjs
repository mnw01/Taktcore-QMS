/* 通知通道客户端 —— 跟 worker.js 末尾的 Durable Object「Hub」配对（用户 2026-11-26）。
   画图 / 问答服务开机后跟 Hub 保持一条 WebSocket 长连接：
     · 收：有人提问、传资料、交工艺单、批准任务 → Hub 推一条 {kind:"changed", type, id}，服务马上去拉，不等轮询；
     · 发：问答答题过程中的进度（ask-progress），Hub 只转给管理员页面，面板边答边显示。
   认证跟 API 一样带「Authorization: Bearer <密钥>」请求头（Node 自带的 WebSocket 支持自定义请求头），
   密钥不进地址，所以不会出现在 Cloudflare 的访问日志里。
   连不上 / 断了就退避重连（2 秒起，最多 60 秒）；连着的时候每 30 秒发一个 ping（Hub 自动回 pong，
   不唤醒、不计费），75 秒没收到 pong 就当连接已死、主动断开重连 —— 工厂网络的路由器会悄悄丢掉空闲连接。
   通道只是加速：服务照旧保留低频轮询兜底，断线期间的活一件不会漏。 */
export function makeHub({ cfg, log, onEvent }) {
  let ws = null, open = false, retry = 0, pingT = null, lastPong = 0, timer = null;
  const url = () => cfg.server.replace(/\/$/, "").replace(/^http/i, "ws") + "/api/hub";
  function later() {
    if (timer) return;
    const ms = Math.min(60e3, 2e3 * 2 ** Math.min(retry++, 5));
    timer = setTimeout(() => { timer = null; connect(); }, ms);
  }
  function drop(s, why) {
    if (ws !== s) return;
    const was = open;
    ws = null; open = false; clearInterval(pingT);
    try { s.close(); } catch (_) {}
    if (was) { log("通知通道断开（" + why + "），稍后重连"); onEvent({ kind: "disconnected" }); }
    later();
  }
  function connect() {
    if (!cfg.token || ws) return;
    let s;
    try { s = new WebSocket(url(), { headers: { authorization: "Bearer " + cfg.token } }); }
    catch (e) { later(); return; }
    ws = s;
    s.onopen = () => {
      open = true; retry = 0; lastPong = Date.now();
      log("通知通道已连上");
      pingT = setInterval(() => {
        if (Date.now() - lastPong > 75e3) return drop(s, "75 秒没有回应");
        try { s.send("ping"); } catch (_) {}
      }, 30e3);
      onEvent({ kind: "connected" });
    };
    s.onmessage = (e) => {
      lastPong = Date.now();
      const d = String(e.data);
      if (d === "pong") return;
      let m = null; try { m = JSON.parse(d); } catch (_) { return; }
      try { onEvent(m); } catch (err) { log("通知处理出错：", String(err.message || err).slice(0, 200)); }
    };
    s.onclose = () => drop(s, "连接关闭");
    s.onerror = () => {};   /* 之后一定跟着 close */
  }
  return {
    start: connect,
    connected: () => open,
    /* 发出去了返回 true；没连着就算了（进度丢几条不要紧，最后的回答走 PUT） */
    send(obj) {
      if (!open || !ws) return false;
      try { ws.send(JSON.stringify(obj)); return true; } catch (_) { return false; }
    },
  };
}

/* 能被提前叫醒的等待：nap(ms) 睡到时间或者被 wake()；wake() 时没人在睡，就记一笔，下一次 nap 立刻返回 */
export function makeNap() {
  let wakeUp = null, pending = false;
  return {
    nap(ms) {
      if (pending) { pending = false; return Promise.resolve(); }
      return new Promise((res) => {
        const t = setTimeout(() => { wakeUp = null; res(); }, ms);
        wakeUp = () => { clearTimeout(t); wakeUp = null; res(); };
      });
    },
    wake() { if (wakeUp) wakeUp(); else pending = true; },
  };
}
