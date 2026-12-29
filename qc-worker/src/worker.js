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
 * 每条记录的 created_by / updated_by 由服务端按会话写，见 reports.js apiPutReport。
 *
 * ── 代码在哪个文件（2026-12-28 拆分）──────────────────────────────────
 * 这个文件只剩路由：认出是谁、按网址把请求交给下面各文件。别处注释里写的「见 worker.js 某某函数」，
 * 现在按函数名到对应文件里找：
 *   util.js          共用小工具            session.js       会话、cookie、密码散列
 *   login-page.js    登录页、隐私页、换域名  accounts.js      登录、注册、改密码
 *   google-login.js  Google 登录          users.js         用户管理、主管理员
 *   record-types.js  记录类型登记          write-gates.js   写入前的权限检查
 *   reports.js       检验记录读写          photos.js        照片与附件
 *   iqc-number.js    来料报告编号          ncr.js           不合格处理（规则在 ncr-flow.js）
 *   offline-page.js  离线缓存脚本          hub.js           通知通道
 *   ipqc-catalog.js  制程工序设置的检查
 *   weather.js       天气                 login-art.js     登录页图片
 */

import { LOGIN_ART, LOGIN_ART_VER } from "./login-art.js";
import { apiWeather } from "./weather.js";
import { json, safeEqual, readCookie, SLOT_RE, ID_RE, readJson } from "./util.js";
import {
  COOKIE, makeToken, tokenAuth, setCookie, setRoleCookie, setWhoCookie, clearCookie
} from "./session.js";
import { MOVE_FROM, MOVE_TO, GATE, PRIVACY, loginArtBytes } from "./login-page.js";
import { ASK_TYPE, canAsk, isConfigRecord } from "./record-types.js";
import {
  parseTypes, apiIndex, apiGetReport, apiGetReports, apiPutReport, apiDeleteReport
} from "./reports.js";
import { apiIqcNo } from "./iqc-number.js";
import { jobGateReport, viewerAskWrite, jobGatePhoto } from "./write-gates.js";
import { viewerNcrWrite } from "./ncr.js";
import { apiGetPhoto, apiPutPhoto, apiCopyPhoto, photoGate, apiDeletePhoto } from "./photos.js";
import { apiAccountLogin, apiRegister, apiMe, apiChangePassword } from "./accounts.js";
import { apiListUsers, apiUpdateUser, apiResetPassword } from "./users.js";
import {
  googleOn, apiGoogleStart, apiGoogleCallback, apiGooglePending, apiGoogleJoin
} from "./google-login.js";
import { SW_JS } from "./offline-page.js";
import { apiList, apiRows, apiFind } from "./direct-read.js";
import { hubNotify } from "./hub.js";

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
      /* 按编号取多条：编号多，只能放在请求体里，所以是 POST，但它只读，放在下面那道「观察者只读」之前 */
      if (seg[1] === "rows" && !seg[2]) return m === "POST" ? apiRows(request, env) : json({ error: "method" }, 405);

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

      if (seg[1] === "list" && !seg[2]) return m === "GET" ? apiList(env, url) : json({ error: "method" }, 405);
      if (seg[1] === "find" && !seg[2]) return m === "GET" ? apiFind(env, url) : json({ error: "method" }, 405);

      if (seg[1] === "index" && m === "GET") {
        const types = parseTypes(url);
        /* 问答记录：管理员 / 问答服务拿全部，别人只拿自己建的（2026-11-27 起所有角色可用）；资料所有人都能读 */
        const askIn = !!types && types.includes(ASK_TYPE);
        return apiIndex(env, types, url.searchParams.get("v") !== "2", role === "agent",
                        Math.max(0, Number(url.searchParams.get("since")) || 0),
                        askIn && !canAsk(role) ? String(who || "") : null,
                        askIn && role === "admin" && types.length === 1);
      }

      /* 通知通道（Durable Object「Hub」，见 hub.js）：WebSocket。认证照常走上面的会话 / 画图服务密钥，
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

/* wrangler.toml 的 Durable Object 绑定按类名从入口文件里找 Hub，所以要从这里转出去 */
export { Hub } from "./hub.js";
