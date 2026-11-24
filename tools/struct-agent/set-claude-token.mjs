#!/usr/bin/env node
/* 画图服务用的 Claude 长期令牌（一年有效，扣的还是自己的订阅额度）。
   为什么要它：claude.ai 的普通登录有固定期限，一直用也不会延长，到期画图就中断（2026-11-23 出过）。

   要本人在**普通 PowerShell 窗口**里跑（别在 Claude 桌面应用自带的终端里跑：那里对 %LOCALAPPDATA%
   的新文件有隔离，存进去画图服务看不到。存完会自查，发现存进了隔离副本就删掉并提示）：
     node set-claude-token.mjs            生成令牌 → 粘贴 → 验证 → 保存
     node set-claude-token.mjs --remove   删掉，恢复用这台电脑的普通登录
   令牌只存 %LOCALAPPDATA%\prestova-struct-agent\claude-token.json，粘贴时不显示，不进仓库、不上传系统。
   存好以后画图服务下一个任务就用，不用重启。 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = path.join(process.env.LOCALAPPDATA || os.homedir(), "prestova-struct-agent");
const FILE = path.join(HOME, "claude-token.json");
const CLAUDE = path.join(os.homedir(), ".local", "bin", "claude.exe");
const die = (msg) => { console.error("\n" + msg); process.exit(1); };

if (process.argv.includes("--remove")) {
  fs.rmSync(FILE, { force: true });
  console.log("已删除。画图服务从下一个任务起改用这台电脑的普通登录。");
  process.exit(0);
}
if (!process.stdin.isTTY) die("请直接在 PowerShell 窗口里运行。");
if (!fs.existsSync(CLAUDE)) die("找不到 " + CLAUDE);

console.log("第 1 步：接下来会打开浏览器，用画图用的那个 Claude 账号点同意。完成后窗口里会出现一串 sk-ant-oat01- 开头的令牌，把它复制下来。\n");
const st = spawnSync(CLAUDE, ["setup-token"], { stdio: "inherit" });
if (st.status !== 0) die("没有生成令牌（claude setup-token 退出码 " + st.status + "），没有改动任何东西。");

/* 不回显地读一次粘贴。令牌在窄窗口里会折行，复制出来可能带换行：收到回车后再等一小会儿，没有后续才算完 */
function readSecret(label) {
  return new Promise((resolve) => {
    process.stdout.write(label);
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding("utf8");
    let buf = "", timer = null;
    const done = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeAllListeners("data");
                         process.stdout.write("\n"); resolve(buf.replace(/\x1b\[20[01]~/g, "").replace(/\s+/g, "")); };
    process.stdin.on("data", (d) => {
      if (d.includes("\u0003")) { process.stdin.setRawMode(false); die("已取消，没有改动任何东西。"); }
      clearTimeout(timer);
      for (const c of d) { if (c === "\b" || c === "\x7f") buf = buf.slice(0, -1); else buf += c; }
      if (/[\r\n]\s*$/.test(buf) && buf.trim()) timer = setTimeout(done, 400);
    });
  });
}
const token = await readSecret("\n第 2 步：粘贴令牌（不会显示），然后按回车：");
if (!/^sk-ant-oat\d+-[A-Za-z0-9_-]{40,}$/.test(token)) die("这不像 setup-token 给的令牌（应该是 sk-ant-oat01- 开头），没有保存。");

console.log("第 3 步：验证令牌……");
/* 验证时只给这个令牌，免得别的凭据排在它前面，验的不是它 */
const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token };
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete env[k];
const t = spawnSync(CLAUDE, ["-p", "只回复 ok", "--output-format", "json", "--max-turns", "1"],
  { env, encoding: "utf8", cwd: os.tmpdir(), timeout: 120000, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let res = null; try { res = JSON.parse(t.stdout); } catch (_) {}
const text = String((res && res.result) || t.stderr || "").split(token).join("***").slice(0, 200);
const limited = /hit your [a-z0-9 -]*limit|usage limit/i.test(text);      /* 额度用完 = 令牌认得，只是现在没额度 */
if (!res || (res.is_error && !limited)) die("验证没通过，没有保存：" + (text || "没有返回结果"));

fs.mkdirSync(HOME, { recursive: true });
fs.writeFileSync(FILE, JSON.stringify({ token, savedAt: Date.now() }));
/* 存进了桌面应用的隔离副本？那画图服务读不到，删掉 */
const pk = path.join(process.env.LOCALAPPDATA || "", "Packages");
let iso = false;
try { iso = fs.readdirSync(pk).some((d) => /^Claude_/i.test(d) &&
  fs.existsSync(path.join(pk, d, "LocalCache", "Local", "prestova-struct-agent", "claude-token.json"))); } catch (_) {}
if (iso) { fs.rmSync(FILE, { force: true }); die("存进了 Claude 桌面应用的隔离区，画图服务读不到，已删掉。请从开始菜单打开普通的 PowerShell 窗口再跑一次。"); }
console.log("\n完成，一年内有效" + (limited ? "（令牌有效，只是现在额度用完了）" : "") + "。画图服务下一个任务就用它。\n请关掉这个窗口，令牌还留在上面的文字里。");
