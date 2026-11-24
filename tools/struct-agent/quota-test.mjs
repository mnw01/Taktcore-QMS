/* node tools/struct-agent/quota-test.mjs —— 提示文字都是这台电脑上真实出现过的，或官方 errors 文档里的原文 */
import { quotaUntil } from "./quota.mjs";
let bad = 0;
const at = (s) => new Date(s).getTime();
const p = (t) => { const d = new Date(t); const z = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
const run = (text, now) => quotaUntil({ code: 1, err: "", out: JSON.stringify({ type: "result", is_error: true, result: text }) }, at(now));
/* want 是提示里的恢复时间；函数会多给 1 分钟 */
function t(text, now, want) {
  const got = run(text, now);
  const ok = want === null ? got === null : got !== null && p(got - 60e3) === want;
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text.slice(0, 78), "@", now, "→", got === null ? "不是额度" : p(got - 60e3), ok ? "" : "想要 " + want);
}
const TZ = " (Asia/Jakarta)";
t("You've hit your weekly limit · resets Nov 27, 2pm" + TZ, "2026-11-24T23:30", "2026-11-27T14:00");
t("You've hit your weekly limit · resets Sep 11, 2pm" + TZ, "2026-09-09T15:15", "2026-09-11T14:00");
t("You've hit your weekly limit · resets 2pm" + TZ, "2026-11-20T11:43", "2026-11-20T14:00");
t("You've hit your weekly limit · resets Mon 12:00am", "2026-11-25T10:00", "2026-11-30T00:00");
t("You've hit your weekly limit · resets Wed 2pm", "2026-11-25T10:00", "2026-11-25T14:00");
t("You've hit your weekly limit · resets Wed 2pm", "2026-11-25T15:00", "2026-12-02T14:00");
t("You've hit your weekly limit · resets Jan 2, 9:30am" + TZ, "2026-12-30T10:00", "2027-01-02T09:30");
t("You've hit your weekly limit · resets Jan 2, 2027, 2pm", "2026-12-30T10:00", "2027-01-02T14:00");
t("You've hit your weekly limit · resets Nov 27 at 2:30pm", "2026-11-24T10:00", "2026-11-27T14:30");
t("You've hit your session limit · resets 1pm" + TZ, "2026-11-13T10:54", "2026-11-13T13:00");
t("You've hit your session limit · resets 1:10pm" + TZ, "2026-11-16T11:20", "2026-11-16T13:10");
t("You've hit your session limit · resets 1am" + TZ, "2026-09-06T21:25", "2026-09-07T01:00");
t("You've hit your session limit · resets 11:50pm" + TZ, "2026-09-06T21:25", "2026-09-06T23:50");
t("You've hit your session limit · resets 12:50pm" + TZ, "2026-09-06T11:25", "2026-09-06T12:50");
t("You've hit your 5-hour limit · resets 6pm" + TZ, "2026-11-13T15:11", "2026-11-13T18:00");
t("You've hit your 5-hour limit · resets 11pm" + TZ, "2026-11-13T19:38", "2026-11-13T23:00");
t("You've hit your Opus limit · resets 3:45pm", "2026-11-13T10:00", "2026-11-13T15:45");
t("You've hit your monthly spend limit · raise it at claude.ai/settings/usage?from=cc_cli_limit_message · your weekly limit resets Sep 11, 2pm" + TZ, "2026-09-09T15:34", "2026-09-11T14:00");
t("spend limit reached · resets Dec 1", "2026-11-25T10:00", "2026-12-01T00:00");
t("You've hit your individual spend limit · ask your admin for a higher limit", "2026-11-25T10:00", "2026-11-25T10:30");   /* 没写时间：30 分钟 */
t("You've hit your team's shared budget · ask your admin to raise it", "2026-11-25T10:00", "2026-11-25T10:30");
t("Claude AI usage limit reached|1795762800", "2026-11-25T10:00", p(1795762800e3));
t("You've hit your weekly limit · resets Nov 24, 2pm", "2026-11-24T15:00", "2026-11-24T15:30");                           /* 刚过点：30 分钟后再试，别跳到明年 */
t("Failed to authenticate: OAuth session expired and could not be refreshed", "2026-11-25T10:00", null);
t("API Error: 529 Overloaded", "2026-11-25T10:00", null);
t("工艺单里没有找到主表", "2026-11-25T10:00", null);
const raw = quotaUntil({ code: 1, out: "", err: "You've hit your weekly limit · resets Nov 27, 2pm (Asia/Jakarta)" }, at("2026-11-24T23:30"));
if (p(raw - 60e3) !== "2026-11-27T14:00") { bad++; console.log("FAIL 不是 JSON 时从 stderr 认"); } else console.log("PASS 不是 JSON 时从 stderr 认");
console.log(bad ? bad + " 条没过" : "全过");
process.exit(bad ? 1 : 0);
