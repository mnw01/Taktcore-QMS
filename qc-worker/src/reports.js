/* 检验记录的读写：索引（全量 / 增量）、单条、批量、保存、删除。各板块共用，不按板块分。
   谁能写什么先过 write-gates.js，再到这里过版本闸和锁。 */

import { SKEW_TOL, json, ID_RE } from "./util.js";
import { SYNC_TYPES, ASK_TYPE, askVisible, isConfigRecord, NCR_TYPE } from "./record-types.js";
import { apiPutNcr } from "./ncr.js";
import { PHOTO_GONE } from "./photos.js";
import { hubNotify } from "./hub.js";
import { SKILL_TYPES } from "./users.js";
import { CATALOG_ID, CATALOG_TYPE, catalogBase, catalogGate, lostProc } from "./ipqc-catalog.js";

/* 不带 ?types= 就是全量，跟这个参数存在之前完全一样 —— 管理员和任何老客户端
   走的都是这条路。传了但一个合法值都没有时也回退到全量：宁可多读，
   不能让人少看到数据。 */
export function parseTypes(url) {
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
/* owner：只要问答记录里这个人自己建的（QC / 观察者读问答历史时，见 worker.js 路由）；askBy：管理员读问答历史时
   多带一列 created_by，面板上标出是谁问的（只有问答这一种，别的记录照旧不发「谁建的」给设备） */
export async function apiIndex(env, types, wantPhotos, who, since, owner, askBy) {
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

export async function apiGetReport(env, id, role, who) {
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
export async function apiGetReports(env, raw, role, who) {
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

/* 实验室、阻燃的报告编号存在记录的哪里。页面提交时自动编的号带 rptNo 上来，写入那一句里核对，见 apiPutReport */
const RPT_NO = { lab: "$.lab.rpt.no", cfr1633: "$.cfr1633.rpt.no" };

export async function apiPutReport(request, env, id, role, who, ctx) {
  let body;
  try { body = await request.json(); } catch (_) { return json({ error: "bad_json" }, 400); }
  let updatedAt = Number(body.updatedAt) || Date.now();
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
  /* 工序设置：空的、残缺的不收，不然所有设备的下拉选项一起坏（没刷新的旧页面推上来的就是空的） */
  if (id === CATALOG_ID || type === CATALOG_TYPE) {
    const no = await catalogGate(env, id, type, payload.ipqccat, updatedAt);
    if (no) return no;
  }
  if (type === NCR_TYPE) {
    if (!Array.isArray(body.ops)) return json({ error: "forbidden", reason: "ncr_ops" }, 403);
    return apiPutNcr(body, env, id, role, who, ctx);
  }

  // 同一句里把 locked 一起取出来 —— 多一个字段，不多读一行
  const cur = await env.DB.prepare(
    `SELECT updated_at, locked, created_by, updated_by, deleted,
       (SELECT group_concat(slot) FROM photos p WHERE p.report_id=reports.id AND p.deleted=1 AND p.size=?) AS gone
       FROM reports WHERE id=?`).bind(PHOTO_GONE, id).first();

  /* 已提交锁定的记录只有管理员能写。解锁本身也是一次写，所以这一条规则同时
     覆盖了"QC 不能自己解锁"。**这不是安全加固，是功能必需** —— 少了它，
     一台没同步到锁状态的设备照样能改，而且 last-write-wins 会让它赢。 */
  if (cur && cur.locked && role !== "admin") {
    /* 就是他自己刚提交的这一版：上次已经收下了，只是回包没到（断网）。照样回 saved，不然检验员会看到
       「已提交锁定，刚才的修改未保存」，其实一个字没丢（2026-12-29） */
    if (!cur.deleted && Number(cur.updated_at) === updatedAt && String(cur.updated_by || "") === String(who || "")) {
      return json({ status: "saved", updatedAt });
    }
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
  /* base = 这台设备改之前手上是哪一版（2026-12-29）。两种情况要求它就是库里现在这版，不然不收、回 stale：
     · 管理员写一条**已锁定**的记录：他手上可能是锁定之前的旧副本，时间却更晚，收下就把检验员提交的内容和锁一起冲掉。
       库里那版本来就是他自己写的除外（上次的回包丢了又接着改）；
     · 公告：整份清单一条记录，拿旧清单发新公告会冲掉别人刚发的。
     没带 base 的（没刷新的旧页面、重新导入的）照旧只比时间。 */
  const base = Number(body.base) || 0, isNotice = type === "notice";
  const baseBad = (c) => base > 0 && !!c && !c.deleted && Number(c.updated_at) !== base && Number(c.updated_at) !== updatedAt &&
    (isNotice || (!!c.locked && String(c.updated_by || "") !== String(who || "")));
  if (baseBad(cur)) return json({ status: "stale", serverUpdatedAt: Number(cur.updated_at) });
  /* 换人登录后才传上来的新检验记录：created_by 记填写的那个人（客户端报的，要真有这个账号、没停用才认），
     updated_by 照记这次登录的人，两个都查得到 */
  let maker = String(who || "");      /* 只认检验记录：问答、画图任务不能记到别人名下 */
  const author = String(body.author || "").trim();
  if (!cur && SKILL_TYPES.includes(type) && author && author !== maker && !maker.startsWith("@")) {
    const a = await env.DB.prepare("SELECT username FROM users WHERE uname_key=? AND disabled=0").bind(author.toLowerCase()).first();
    if (a) maker = String(a.username);
  }

  /* 旧页面把新加的工序清空了：补回去，版本加 1 毫秒，那台设备下一轮同步就会把补好的拉回去 */
  if (type === "ipqc" && cur && f.ws && !f.proc) {
    const proc = await lostProc(env, id, f.ws);
    if (proc) { f.proc = f.po = proc; updatedAt += 1; }
  }

  const isCat = type === CATALOG_TYPE;      /* 工序设置：写入时再对一次版本，两个管理员同时存只收先到的 */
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
  /* 提交时自动编的报告编号（2026-12-29）：别的报告已经用了就不写，回 rptno_used，页面换下一个再传。断网提交的、几乎同时
     提交的，各台设备互相看不到，只有这里看得到；核对跟写入在同一句里，两台同时到也只收一台。
     人填的、已经打印过的、旧页面传来的不带 rptNo，照收 */
  const rptNo = RPT_NO[type] && locked && !(cur && cur.locked) ? String(body.rptNo || "") : "";
  const w = await env.DB.prepare(
    /* srv_at：服务器收到这次写入的时间（增量同步用，见迁移 0006） */
    `INSERT INTO reports (id,type,item_no,po,updated_at,deleted,locked,payload,created_by,created_at,updated_by,srv_at)
     ${rptNo ? `SELECT ?,?,?,?,?,0,?,?,?,?,?,? WHERE NOT EXISTS
       (SELECT 1 FROM reports r WHERE r.type=? AND r.deleted=0 AND r.id<>? AND json_extract(r.payload,?)=?)` : "VALUES (?,?,?,?,?,0,?,?,?,?,?,?)"}
     ON CONFLICT(id) DO UPDATE SET
       type=excluded.type, item_no=excluded.item_no, po=excluded.po,
       updated_at=excluded.updated_at, deleted=0,
       locked=excluded.locked, payload=excluded.payload,
       updated_by=excluded.updated_by, srv_at=excluded.srv_at
     WHERE reports.updated_at <= excluded.updated_at AND (reports.locked = 0 OR ? = 1)
       AND (? = 0 OR reports.deleted = 1 OR reports.updated_at IN (?, ?) OR (? = 0 AND (reports.locked = 0 OR reports.updated_by = ?)))${isCat ? " AND reports.updated_at IN (?, ?)" : ""}`
  ).bind(
    id, type,
    String(f.itemNo || "").trim(),
    String(f.po || "").trim(),
    updatedAt,
    locked,
    JSON.stringify(payload),
    maker, Date.now(), String(who || ""), Date.now(),
    ...(rptNo ? [type, id, RPT_NO[type], rptNo] : []),
    role === "admin" ? 1 : 0,
    base, base, updatedAt, isNotice ? 1 : 0, String(who || ""),      /* 跟上面 baseBad 同一条规则，写入那一刻再验一次 */
    ...(isCat ? [catalogBase(payload.ipqccat), updatedAt] : [])
  ).run();
  /* 只认明确的 0：D1 的 run() 一定带 meta.changes（官方文档），万一哪天没有，按原来的「写成了」走，别把每次保存都判成输 */
  if (w && w.meta && w.meta.changes === 0) {
    if (rptNo) {
      /* 同一天的编号一起告诉页面，它好一次挑到没人用的 */
      const used = (await env.DB.prepare("SELECT DISTINCT json_extract(payload,?) AS no FROM reports WHERE type=? AND deleted=0 AND id<>? AND substr(json_extract(payload,?),1,6)=?")
        .bind(RPT_NO[type], type, id, RPT_NO[type], rptNo.slice(0, 6)).all()).results.map((r) => String(r.no));
      if (used.includes(rptNo)) return json({ status: "rptno_used", used });
    }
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

export async function apiDeleteReport(env, id, who, ifUpdatedAt, blank) {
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
