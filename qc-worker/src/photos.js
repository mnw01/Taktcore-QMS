/* 照片与附件：读、传、复制、删、版本闸、锁定后的补传。文件存在 R2，photos 表只存索引。 */

import { SKEW_TOL, json, SLOT_RE, ID_RE } from "./util.js";
import { isConfigRecord, NCR_TYPE } from "./record-types.js";

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_SRC_BYTES = 30 * 1024 * 1024;
/* 放宽到 30MB 的槽位：结构图任务的工艺单 "src"，和不合格处理单每一步的附件 "nf…"（2026-12-21：
   供应商 8D 报告、扣款单这类 PDF / Excel，扫描件常常超过 8MB）。照片仍是 8MB。
   跟前端 ST_SRC_MAX / NC_FILE_MAX 是同一个数，改一个必须改另一个。 */
const bigSlot = (slot) => slot === "src" || /^nf/.test(slot);

export const PHOTO_DEL = -1, PHOTO_GONE = -2;

const photoKey = (id, slot) => `${id}/${slot}.jpg`;

/* 文件类型白名单（2026-11-27 修）：原来上传时请求里写什么类型就存什么、下载时原样回，QC 传一份 text/html
   当照片，管理员直接打开那个网址，里面的脚本就在本站身份下执行（能以管理员身份调任何接口）。现在只认
   图片（不含 SVG，SVG 能带脚本）、PDF、Office / 压缩包、纯文本 / CSV，其余一律当 octet-stream；
   老数据下载时也过一遍。页面自己用到的都在名单里（照片 jpeg/webp/png、报告 PDF、工艺单 / 资料的 Office 文件）。 */
const SAFE_CT_RE = /^(image\/(jpeg|jpg|png|webp|gif|heic|heif|avif|bmp)|application\/(pdf|octet-stream|zip|x-zip-compressed|msword|vnd\.[\w.+-]+)|text\/(plain|csv))$/;
const safeCt = (ct) => { const c = String(ct || "").split(";")[0].trim().toLowerCase(); return SAFE_CT_RE.test(c) ? c : "application/octet-stream"; };
export async function apiGetPhoto(env, id, slot) {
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

export async function apiPutPhoto(request, env, id, slot) {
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
export async function apiCopyPhoto(request, env, id, slot) {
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
export async function photoGate(env, id, role, slot, method, stamp) {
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

export async function apiDeletePhoto(env, id, slot, stamp) {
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
