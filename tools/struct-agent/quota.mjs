/* Claude 额度用完的识别：claude -p 照样退出，输出里写着 limit / resets。认出来就返回「几点再试」（毫秒，
   多等 1 分钟），不是额度问题返回 null。只在**没出图**时才调，免得正常结果里碰巧有这些词。
   单独一个文件是为了能测：node tools/struct-agent/quota-test.mjs

   踩过的坑：
   · 2026-11-13 实际说法是「You've hit your session limit · resets 1pm (Asia/Jakarta)」，当时只认
     hit your limit，没认出来 —— 当成普通失败、马上领下一个，3 分钟把排队的 8 个全标成失败。
   · 2026-11-24 周额度「resets Nov 27, 2pm」的日期认不出，而且超过 24 小时一律改成 30 分钟后 ——
     于是每 30 分钟白试一次，页面上的恢复时间也是错的。
   · 2.1.321 起同一种额度改叫「5-hour limit」（带数字和连字符），旧正则也认不出。 */
const LIMIT = /usage limit|session limit|weekly limit|\d+-hour limit|limit reached|hit your [\w' -]*(?:limit|budget)|rate.?limit|quota|exceeded your|额度/i;
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DOW = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/* resets 后面：[月 日[, 年] | 星期] [时[:分][am/pm]]。时区括号不用换算：claude 按这台电脑的时区写 */
const RESET = new RegExp("resets?\\s+(?:at\\s+|on\\s+)?(?:(?:(" + MON.join("|") + ")[a-z]*\\.?\\s+(\\d{1,2})(?!\\d|:)(?:,?\\s+(\\d{4}))?|(" +
  DOW.join("|") + ")[a-z]*)(?:,|\\s+at\\b)?\\s*)?(?:(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?)?", "i");
const FALLBACK = 30 * 60e3, MAX = 35 * 86400e3;      /* 月度额度最远 31 天；再远就是认错了 */

export function quotaUntil(r, now = Date.now()) {
  let txt = (r.err || "") + " " + (r.out || "");
  try { txt = (JSON.parse(r.out).result || "") + " " + txt; } catch (_) {}
  if (!LIMIT.test(txt)) return null;
  let until = null;
  const ep = /\|(\d{10})\b/.exec(txt);
  const m = ep ? null : RESET.exec(txt);
  if (ep) until = +ep[1] * 1000;
  else if (m && (m[1] || m[4] || m[5])) {
    let h = m[5] ? +m[5] : 0;                          /* 只写日期没写钟点：那天 0 点 */
    if (m[7]) h = (h % 12) + (m[7].toLowerCase() === "pm" ? 12 : 0);
    const d = new Date(now);
    if (m[1]) {
      d.setFullYear(m[3] ? +m[3] : d.getFullYear(), MON.indexOf(m[1].toLowerCase()), +m[2]);
      d.setHours(h, +(m[6] || 0), 0, 0);
      if (!m[3] && d.getTime() < now - 180 * 86400e3) d.setFullYear(d.getFullYear() + 1);   /* 12 月说「Jan 2」 */
    } else {
      d.setHours(h, +(m[6] || 0), 0, 0);
      if (m[4]) d.setDate(d.getDate() + (DOW.indexOf(m[4].toLowerCase()) - d.getDay() + 7) % 7);
      if (d.getTime() <= now) d.setDate(d.getDate() + (m[4] ? 7 : 1));
    }
    until = d.getTime();
  }
  if (!until || until - now > MAX || until < now) until = now + FALLBACK;
  return until + 60e3;
}
