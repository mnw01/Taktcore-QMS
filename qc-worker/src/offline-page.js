/* 离线打开页面用的缓存脚本（/sw.js）。 */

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
export const SW_JS = `"use strict";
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
      const res = await Promise.race([net, slow]);
      /* 服务器出错（5xx）：有存着的页面就用它，照样能录入（2026-12-29） */
      if (res && res.status >= 500) return (await cached()) || res;
      return res;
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
