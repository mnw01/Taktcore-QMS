/* ── 首页顶栏的巴淡岛天气（/api/wx，用户 2026-11-30）──────────────────────────
   原来页面直接调 Open-Meteo。它是天气模型推算、不是实测，热带的局部雷阵雨常常算不出来：
   2026-11-30 上午 10 点机场在下小雨（7～9 点雷暴），Open-Meteo 写「阴、无降水、28.8℃」，实测 25℃。
   用户要的是「下雨了却显示没下」别再发生，界面照旧，只换数据来源。分工（每一项只取一家，不混着显示）：
     · 现在的天气 / 温度 / 体感 / 湿度 / 风 —— 巴淡岛杭纳丁机场 WIDD 的 METAR 实测（aviationweather.gov），
       半小时一份，离工厂约 13 公里；
     · 今天最低～最高 —— BMKG（印尼气象局）按村给的 3 小时一档预报，用离工厂最近的 Mangsang（约 2 公里）；
     · 降雨概率、紫外线 —— 只有 Open-Meteo 有，照旧用它。
   机场报文超过 90 分钟没更新（接口不通 / 停报）：「现在」退回 BMKG 当前这一档，再没有就用 Open-Meteo；
   来源随之写进 src，页面详情底部照实显示。
   两家都不允许网页跨域直接调，所以由这里转一道。结果在 isolate 内存里放 10 分钟，所有设备共用；
   拉不到的那家只缺那几项，三家都拉不到才回 502（页面会退回直接调 Open-Meteo）。
   请求里只有机场代码、村代码和工厂经纬度，不带任何用户 / 记录数据。

   BMKG 限流（2026-12-03 查，用户「天气查一下」）：7 天里 BMKG 回了 190 次 429。它按来源 IP 限流，而 Worker
   出口是 Cloudflare 跟别的客户共用的 IP，我们自己一天才几百次，撞的是别人的量 —— 少拉只能少撞，躲不掉。
   所以：① BMKG 一小时最多拉一次（3 小时一档、一天发两次预报，10 分钟拉一次纯属白撞）；② 拉到的那份放 R2
   （workers.dev 上 Cache API 不生效），各个 isolate 共用，新起的 isolate 先读它，不用自己再去撞；
   ③ 撞上 429 不再隔 1.5 秒重试（重试只会再撞一次），直接用 R2 / 内存里 6 小时内的上一份，最低最高、预计降水照常显示。 */

const LAT = 1.0456, LON = 104.0305;
/* hours=24：今天已经过去的每一份实测都要，「今天最低～最高」里过去的那段用实测（见 combineWx） */
const METAR_URL = "https://aviationweather.gov/api/data/metar?ids=WIDD&format=json&hours=24";
const BMKG_URL = "https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=21.71.07.1003";   /* Mangsang, Sei Beduk */
const OM_URL = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
  "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,precipitation_probability,uv_index,weather_code,wind_speed_10m,wind_direction_10m" +
  "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max&timezone=Asia%2FJakarta&forecast_days=1";
const TZ_MS = 7 * 3600e3;            /* 巴淡岛 UTC+7 */
const TTL = 10 * 60e3, OBS_STALE = 90 * 60e3;
const UA = { "user-agent": "qc-weather/1.0", accept: "application/json" };

let CACHE = null, INFLIGHT = null;
/* 每家上一次拉成功的原始回包：这一轮哪家没拉到（偶尔超时），就先用它上一次的，
   免得降雨概率 / 紫外线 / 今天最低最高几行时有时无。机场的不留 —— 实测过了 90 分钟本来就不用 */
const LAST = { bmkg: null, om: null };
const KEEP = { bmkg: 6 * 3600e3, om: 2 * 3600e3 };

async function getJson1(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error("http " + r.status), { status: r.status });
  return r.json();
}
/* 失败隔 1.5 秒再试一次（2026-11-30 用户手机上那个节点拉 BMKG 失败、详情里没有 BMKG，同时别的节点正常）；
   429（限流）不重试，见文件头 */
async function getJson(url) {
  try { return await getJson1(url); }
  catch (e) { if (e.status === 429) throw e; await new Promise(r => setTimeout(r, 1500)); return getJson1(url); }
}
const errText = e => String(e && (e.cause && e.cause.code || e.message) || e);

/* BMKG：内存 → R2 共享的那份 → 真去拉，一小时内拉到过就不再拉。永不抛错：拉不到回 6 小时内的上一份（可能 null） */
const BMKG_FRESH = 60 * 60e3, BMKG_KEY = "__wx/bmkg.json";
async function bmkgGet(env, ctx, t) {
  const R2 = env && env.PHOTOS;
  if (LAST.bmkg && t - LAST.bmkg.at < BMKG_FRESH) return { x: LAST.bmkg.x };
  if (R2) {
    try {
      const o = await R2.get(BMKG_KEY);
      const s = o && JSON.parse(new TextDecoder().decode(await o.arrayBuffer()));
      if (s && s.at && s.x && (!LAST.bmkg || s.at > LAST.bmkg.at)) LAST.bmkg = { at: s.at, x: s.x };
    } catch (_) {}
    if (LAST.bmkg && t - LAST.bmkg.at < BMKG_FRESH) return { x: LAST.bmkg.x };
  }
  try {
    const x = await getJson(BMKG_URL);
    LAST.bmkg = { at: t, x };
    if (R2) {
      const p = R2.put(BMKG_KEY, JSON.stringify({ at: t, x }), { httpMetadata: { contentType: "application/json" } }).catch(() => {});
      if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
    }
    return { x };
  } catch (e) {
    console.warn("wx", "bmkg", errText(e));
    return { x: LAST.bmkg && t - LAST.bmkg.at < KEEP.bmkg ? LAST.bmkg.x : null, err: errText(e) };
  }
}

/* METAR 天气现象 + 云量 → WMO 天气代码（页面 wxKind 认的那套） */
export function metarWmo(wx, cover) {
  const s = String(wx || "").split(/\s+/).filter(w => w && !/^VC/.test(w) && !/^RE/.test(w)).join(" ");
  if (/TS/.test(s)) return 95;
  const heavy = /\+/.test(s), light = /(^|\s)-/.test(s);
  if (/SH/.test(s)) return heavy ? 82 : light ? 80 : 81;
  if (/RA/.test(s)) return heavy ? 65 : light ? 61 : 63;
  if (/DZ/.test(s)) return heavy ? 55 : light ? 51 : 53;
  if (/FG|BR|HZ|FU/.test(s)) return 45;
  const c = String(cover || "").toUpperCase();
  if (c === "OVC" || c === "OVX") return 3;
  if (c === "BKN" || c === "SCT") return 2;
  if (c === "FEW") return 1;
  return 0;                          /* SKC / CLR / NSC / CAVOK */
}
/* BMKG 天气代码 → WMO */
export function bmkgWmo(code) {
  const c = +code;
  if (c === 0) return 0;
  if (c === 1 || c === 2) return 1;
  if (c === 3) return 2;
  if (c === 4) return 3;
  if (c === 5 || c === 10 || c === 45) return 45;
  if (c === 60) return 61;
  if (c === 61) return 63;
  if (c === 63) return 65;
  if (c === 80) return 80;
  if (c === 17 || c === 95 || c === 97) return 95;
  return 2;
}
/* 露点 → 相对湿度（Magnus） */
export function rhOf(t, td) {
  const f = x => Math.exp(17.625 * x / (243.04 + x));
  return Math.max(0, Math.min(100, Math.round(100 * f(td) / f(t))));
}
/* 体感温度，跟 Open-Meteo 同一个公式（澳大利亚气象局 Steadman），风速 m/s */
export function feelsLike(t, rh, kmh) {
  const e = rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t));
  return Math.round((t + 0.33 * e - 0.70 * (kmh / 3.6) - 4.0) * 10) / 10;
}
/* 赤道附近，日出约 6:00、日落约 18:20，全年变化不到 20 分钟 */
const isDayAt = ms => { const h = new Date(ms + TZ_MS).getUTCHours() + new Date(ms + TZ_MS).getUTCMinutes() / 60; return h >= 6 && h < 18.35 ? 1 : 0; };
const localDay = ms => new Date(ms + TZ_MS).toISOString().slice(0, 10);

/* 三家的原始回包 → 页面用的格式（字段名沿用 Open-Meteo 的，页面 wxPaint 不用改读法） */
export function combineWx(metar, bmkg, om, now = Date.now()) {
  const omc = (om && om.current) || null, omd = (om && om.daily) || {};
  const slots = [];
  try { (bmkg.data[0].cuaca || []).forEach(day => (day || []).forEach(s => slots.push(s))); } catch (_) {}
  slots.forEach(s => { s._at = Date.parse(s.datetime || (String(s.utc_datetime || "").replace(" ", "T") + "Z")); });
  const ok = slots.filter(s => isFinite(s._at));

  const cur = { precipitation: 0, precipitation_probability: null, uv_index: null };
  if (omc) { cur.precipitation_probability = omc.precipitation_probability ?? null; cur.uv_index = omc.uv_index ?? null; }
  let src = null, dataAt = 0;
  const ob = Array.isArray(metar) ? metar.filter(m => m && isFinite(m.temp) && m.obsTime)
                                         .sort((a, b) => b.obsTime - a.obsTime)[0] : null;
  if (ob && now - ob.obsTime * 1000 < OBS_STALE) {
    const t = +ob.temp, rh = isFinite(ob.dewp) ? rhOf(t, +ob.dewp) : null, kmh = Math.round((+ob.wspd || 0) * 1.852);
    Object.assign(cur, {
      temperature_2m: t, relative_humidity_2m: rh,
      apparent_temperature: rh == null ? t : feelsLike(t, rh, kmh),
      weather_code: metarWmo(ob.wxString, ob.cover),
      wind_speed_10m: kmh, wind_direction_10m: isFinite(+ob.wdir) ? +ob.wdir : 0,
    });
    dataAt = ob.obsTime * 1000; src = "metar";
  } else {
    /* 当前这一档：已经开始的最后一档（3 小时一档） */
    const s = ok.filter(x => x._at <= now + 90 * 60e3).sort((a, b) => b._at - a._at)[0];
    if (s && isFinite(s.t)) {
      const t = +s.t, rh = +s.hu, kmh = Math.round(+s.ws || 0);
      Object.assign(cur, { temperature_2m: t, relative_humidity_2m: rh, apparent_temperature: feelsLike(t, rh, kmh),
                           weather_code: bmkgWmo(s.weather), wind_speed_10m: kmh, wind_direction_10m: +s.wd_deg || 0 });
      dataAt = Math.min(now, s._at); src = "bmkg";
    } else if (omc) {
      ["temperature_2m", "relative_humidity_2m", "apparent_temperature", "weather_code", "wind_speed_10m",
       "wind_direction_10m", "precipitation"].forEach(k => { cur[k] = omc[k]; });
      const t = Date.parse(String(omc.time || "") + ":00Z");
      dataAt = isFinite(t) ? t - (+om.utc_offset_seconds || 0) * 1000 : now; src = "om";
    }
  }
  if (!src) return null;
  cur.is_day = isDayAt(dataAt || now);
  /* 预计降水（用户 2026-11-30「没有降雨量吗」→「加」）：机场报文不报雨量，只有 BMKG 给每一档的 tp（mm）。
     取还没过去的最近一档（≈ 接下来 3 小时），是预报不是实测，页面上就写「预计降水（3 小时）」 */
  const nx = ok.filter(x => x._at >= now && isFinite(+x.tp)).sort((a, b) => a._at - b._at)[0];
  let rain = null;
  if (nx) { cur.precip_3h = Math.round(+nx.tp * 10) / 10; rain = "bmkg"; }

  /* 今天最低～最高 = 今天（当地日期）已经过去的机场实测 + BMKG 今天还没到的各档。
     原来只看 BMKG 今天的档：BMKG 只给分析时刻以后的档，越到晚上今天剩的档越少，
     2026-12-03 晚上 11 点只剩一档 → 显示「今天 27～27℃」（用户报）。现在白天过去的那段用实测补齐。
     机场报文一份都没拿到时照旧只看 BMKG 今天的各档；两边都凑不出两个数就用 Open-Meteo。 */
  const today = localDay(now);
  const obsT = (Array.isArray(metar) ? metar : [])
    .filter(m => m && isFinite(+m.temp) && m.obsTime && localDay(m.obsTime * 1000) === today && m.obsTime * 1000 <= now)
    .map(m => +m.temp);
  const fcT = ok.filter(s => localDay(s._at) === today && isFinite(s.t) && (!obsT.length || s._at > now)).map(s => +s.t);
  const ts = obsT.concat(fcT);
  let daily = {}, hilo = null;
  if (ts.length >= 2) {
    daily = { temperature_2m_max: [Math.max(...ts)], temperature_2m_min: [Math.min(...ts)] };
    /* 拉到了 BMKG 就记 bmkg（页面拿 hilo!=="bmkg" 判「BMKG 没拉到、3 分钟后重取」），只有实测才记 metar */
    hilo = ok.length ? "bmkg" : "metar";
  }
  else if ((omd.temperature_2m_max || [])[0] != null) {
    daily = { temperature_2m_max: omd.temperature_2m_max, temperature_2m_min: omd.temperature_2m_min }; hilo = "om";
  }
  return { current: cur, daily, dataAt, src: { now: src, hilo, rain, extra: omc ? "om" : null } };
}

export async function apiWeather(env, ctx) {
  const now = Date.now();
  if (CACHE && now - CACHE.at < CACHE.ttl) return reply(CACHE.body);
  if (!INFLIGHT) {
    INFLIGHT = (async () => {
      const t0 = Date.now();
      const [m, b, o] = await Promise.allSettled([getJson(METAR_URL), bmkgGet(env, ctx, t0), getJson(OM_URL)]);
      const t = Date.now(), v = x => x.status === "fulfilled" ? x.value : null;
      [m, o].forEach((x, i) => { if (x.status !== "fulfilled") console.warn("wx", ["metar", "om"][i], errText(x.reason)); });
      const keep = (k, x) => {
        if (x) { LAST[k] = { at: t, x }; return x; }
        return LAST[k] && t - LAST[k].at < KEEP[k] ? LAST[k].x : null;
      };
      const bk = v(b) || {}, bm = bk.x || null, oo = v(o);
      const body = combineWx(v(m), bm, keep("om", oo), t);
      /* 这一轮哪家没拉到、为什么，附在回包里（页面不读，排查用：浏览器里直接打开 /api/wx 就看得到）。
         BMKG 拉不到但用上了上一份的，也照实记一笔 */
      const err = {};
      if (m.status !== "fulfilled") err.metar = errText(m.reason).slice(0, 80);
      if (bk.err) err.bmkg = bk.err.slice(0, 80) + (bm ? "（用上一份）" : "");
      if (o.status !== "fulfilled") err.om = errText(o.reason).slice(0, 80);
      if (body && Object.keys(err).length) body.err = err;
      /* 有哪家这一轮没数据，2 分钟后再试，不等满 10 分钟（BMKG 用上了上一份的不算没数据，免得限流时每 2 分钟再去撞） */
      if (body) CACHE = { at: t, body, ttl: v(m) && bm && oo ? TTL : 2 * 60e3 };
      return body;
    })().finally(() => { INFLIGHT = null; });
  }
  let body = null;
  try { body = await INFLIGHT; } catch (_) {}
  if (!body) {
    /* 都没拉到：手上有 1 小时内的旧结果就先给旧的 */
    if (CACHE && now - CACHE.at < 3600e3) return reply(CACHE.body);
    return new Response(JSON.stringify({ error: "wx_unavailable" }), { status: 502, headers: { "content-type": "application/json" } });
  }
  return reply(body);
}
const reply = body => new Response(JSON.stringify(body), {
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, max-age=120" },
});
