/* 制程检验的车间 / 工序 / 不良描述目录（配置记录 __ipqccat，类型 ipqccat）收下之前的检查。
   这份目录一改，所有手机的下拉选项跟着变：空的、残缺的、重名的收下来，现场就没法录了。
   格式：payload.ipqccat = { ws:[ { zh, id, en, off, procs:[ { zh, id, en, off, defs:[ { zh, id, en, off } ] } ] } ] }
   库里没有这条记录时，页面用内置目录（前端/脚本/制程-工序与不良项目.js）。
   页面保存前按同样的规则先查一遍（前端/脚本/制程-工序设置.js ipqcCatCheck），改一边要改另一边。

   payload.ipqccat.base：这份是从库里哪一版（updated_at）改出来的。整份覆盖式保存，不对版本的话，
   两个管理员先后改，后传的会把先存的（连同新加的车间）整份盖掉。 */

import { json } from "./util.js";

export const CATALOG_ID = "__ipqccat", CATALOG_TYPE = "ipqccat";

const NAME_MAX = 160, LIST_MAX = { ws: 40, procs: 80, defs: 600 };
const str = (v) => v == null || (typeof v === "string" && v.length <= NAME_MAX);

function listOk(list, max, key) {
  if (!Array.isArray(list) || list.length > max) return false;
  const seen = new Set();
  return list.every((x) => {
    if (!x || typeof x !== "object" || typeof x.zh !== "string" || !str(x.zh) || !str(x.id) || !str(x.en)) return false;
    const zh = x.zh.trim();
    /* 车间和工序用「车间|工序」当键，名字里不能带竖线 */
    if (!zh || zh !== x.zh || seen.has(zh) || (key && zh.includes("|"))) return false;
    seen.add(zh);
    return true;
  });
}

export function catalogOk(cat) {
  if (!cat || typeof cat !== "object" || !listOk(cat.ws, LIST_MAX.ws, true)) return false;
  if (!cat.ws.every((w) => listOk(w.procs, LIST_MAX.procs, true) && w.procs.every((p) => listOk(p.defs, LIST_MAX.defs, false)))) return false;
  /* 至少留一个能选的车间，里面至少有一道能选的工序 */
  return cat.ws.some((w) => !w.off && w.procs.some((p) => !p.off));
}

/* 存过的中文名一个都不能少：记录里存的就是中文名，少了一个，以前的记录就对不上了（只能停用） */
export function keepsNames(old, cat) {
  const has = (a, b, kids) => (a || []).every((x) => {
    const y = (b || []).find((v) => v.zh === x.zh);
    return !!y && (!kids.length || has(x[kids[0]], y[kids[0]], kids.slice(1)));
  });
  return has(old && old.ws, cat.ws, ["procs", "defs"]);
}

/* 收下之前的检查（编号或类型有一个是它就要过）。不能收就回要直接返回的响应；能收回 null。
   版本不对回 stale（页面原有的处理：换成服务器那份，提示已被别人修改）。
   这里查完到真正写入之间隔着一次数据库往返，写入那一句另带同样的版本条件（reports.js）。 */
export async function catalogGate(env, id, type, cat, updatedAt) {
  const no = (reason) => json({ error: "forbidden", reason }, 403);
  if (id !== CATALOG_ID || type !== CATALOG_TYPE || !catalogOk(cat)) return no("ipqccat_bad");
  const cur = await env.DB.prepare("SELECT updated_at, payload FROM reports WHERE id=? AND deleted=0").bind(id).first();
  if (!cur) return null;
  const at = Number(cur.updated_at);
  if (at !== updatedAt && at !== catalogBase(cat)) return json({ status: "stale", serverUpdatedAt: at });
  let old = null; try { old = JSON.parse(cur.payload).ipqccat; } catch (_) {}
  return keepsNames(old, cat) ? null : no("ipqccat_names");
}
export const catalogBase = (cat) => Number(cat && cat.base) || 0;
