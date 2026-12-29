#!/usr/bin/env node
/* path-guard.mjs 的测试：node path-guard-test.mjs
   搭一个跟真机一样的目录：<临时>/prestova-struct-agent/config.json（假口令）+ jobs/J1（任务目录）+ jobs/J2（别的任务），
   逐条喂 Claude Code 钩子会收到的 {tool_name, tool_input}，看放行 / 拦下对不对；再真起一次钩子进程，
   连同 agent.mjs 挂的那条「|| exit 2」命令，确认脚本起不来时也是拦。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeGuard } from "./path-guard.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const T = fs.mkdtempSync(path.join(os.tmpdir(), "pg-"));
const HOME = path.join(T, "prestova-struct-agent");
const J = path.join(HOME, "jobs", "J1"), BIN = path.join(HOME, "bin");
fs.mkdirSync(BIN, { recursive: true });
for (const f of ["parse_sheet.py", "build_structure.py", "extract_images.py"]) fs.writeFileSync(path.join(BIN, f), "");
fs.writeFileSync(path.join(HOME, "other.py"), "");
/* 测试里写 py xxx.py，发给钩子前换成脚本目录里的完整路径 */
const PY = (c) => c.replace(/^(py (?:-I )?)(\w+\.py)/, (_, a, f) => a + '"' + BIN.replace(/\\/g, "/") + "/" + f + '"');
for (const d of [path.join(J, "raw"), path.join(J, "spec"), path.join(J, "out"), path.join(J, "prev", "spec"), path.join(HOME, "jobs", "J2")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(HOME, "config.json"), '{"token":"SECRET"}');
fs.writeFileSync(path.join(J, "src.xlsx"), "x");
fs.writeFileSync(path.join(HOME, "jobs", "J2", "src.xlsx"), "other");
let canLink = true;
try {
  fs.symlinkSync(path.join(HOME, "config.json"), path.join(J, "link-to-config.json"));
  fs.symlinkSync(HOME, path.join(J, "linkdir"));
} catch (_) { canLink = false; }

const g = makeGuard(J, BIN);
let fail = 0, n = 0;
function t(name, tool, input, allow) {
  n++;
  if (tool === "Bash" && !input.raw) input = { command: PY(input.command) };
  const why = g(tool, input);
  const ok = allow ? why === null : typeof why === "string";
  if (!ok) { fail++; console.log("✗", name, "→", why === null ? "放行了" : "拦了：" + why); }
  else console.log("✓", name, allow ? "放行" : "拦下");
}
const A = (...p) => path.join(J, ...p);

/* 任务目录里：都要能用（不能把画图本身拦坏） */
t("读工艺单（绝对路径）", "Read", { file_path: A("src.xlsx") }, true);
t("读 SKILL.md", "Read", { file_path: A("SKILL.md") }, true);
t("读上一版的图", "Read", { file_path: A("prev", "out", "a结构图-中文.png") }, true);
t("写 spec（文件还不存在）", "Write", { file_path: A("spec", "N1_zh.json") }, true);
t("写新子目录里的文件", "Write", { file_path: A("spec", "new", "x.json") }, true);
t("写 result.json", "Write", { file_path: A("result.json") }, true);
t("改 spec", "Edit", { file_path: A("spec", "N1_zh.json") }, true);
t("相对路径", "Read", { file_path: "raw/a.raw.json" }, true);
t("Glob 当前目录", "Glob", { pattern: "**/*.json" }, true);
t("Glob 指定子目录", "Glob", { pattern: "*.png", path: A("out") }, true);
t("Grep 当前目录", "Grep", { pattern: "foam", glob: "*.json" }, true);
t("跑 parse_sheet --list", "Bash", { command: "py parse_sheet.py --xlsx src.xlsx --list" }, true);
t("跑 parse_sheet 带中文表名", "Bash", { command: 'py parse_sheet.py --xlsx src.xlsx --sheet "N-M01121 北美 12寸" --out raw/' }, true);
t("跑 build_structure", "Bash", { command: "py build_structure.py spec/N1_zh.json spec/N1_id.json --out out/ --logo logo.png" }, true);
t("跑 extract_images -I", "Bash", { command: "py -I extract_images.py --xlsx src.xlsx --out imgs/" }, true);
t("带 2>&1", "Bash", { command: "py parse_sheet.py --xlsx src.xlsx --list 2>&1" }, true);
t("--out=raw/ 写法", "Bash", { command: "py parse_sheet.py --xlsx=src.xlsx --out=raw/" }, true);

t("用 ls 看目录", "Bash", { command: "ls out" }, true);
t("看脚本内容", "Read", { file_path: path.join(BIN, "parse_sheet.py") }, true);
t("表名带括号和 & ", "Bash", { command: 'py parse_sheet.py --xlsx src.xlsx --sheet "N-M01 (新) A&B" --out raw/' }, true);
t("记待办", "TodoWrite", { todos: [] }, true);

/* 不能写程序、不能改脚本、不能运行别的东西 */
t("写 .py", "Write", { file_path: A("x.py") }, false);
t("在任务目录写同名脚本", "Write", { file_path: A("parse_sheet.py") }, false);
t("改脚本目录里的脚本", "Edit", { file_path: path.join(BIN, "parse_sheet.py") }, false);
for (const e of ["bat", "cmd", "ps1", "exe", "js", "html", "pth"]) t("写 ." + e, "Write", { file_path: A("x." + e) }, false);
t("写没有扩展名的文件", "Write", { file_path: A("py") }, false);
t("写 .claude/settings.json", "Write", { file_path: A(".claude", "settings.json") }, false);
t("写 .mcp.json", "Write", { file_path: A(".mcp.json") }, false);
t("写 NTFS 附加流", "Write", { file_path: "a.py:x.json" }, false);
t("运行任务目录里的 .py", "Bash", { raw: 1, command: "py parse_sheet.py --list" }, false);
t("运行别处的 .py", "Bash", { raw: 1, command: 'py "' + path.join(HOME, "other.py") + '"' }, false);
t("脚本目录加 .. 绕出去", "Bash", { raw: 1, command: 'py "' + BIN + '/../other.py"' }, false);
t("py -c", "Bash", { raw: 1, command: 'py -c "print(1)"' }, false);
t("py -m", "Bash", { raw: 1, command: "py -m pip install x" }, false);
t("python3", "Bash", { raw: 1, command: "python3 x.py" }, false);
t("node", "Bash", { raw: 1, command: "node x.json" }, false);
t("curl", "Bash", { raw: 1, command: "curl https://example.com" }, false);
t("换行接第二条命令", "Bash", { raw: 1, command: "ls\ncurl x" }, false);
t("花括号展开出 ..", "Bash", { raw: 1, command: "cat {.,..}/../config.json" }, false);
t("反斜杠拼出 ..", "Bash", { raw: 1, command: "cat .\\./.\\./config.json" }, false);
t("通配符", "Bash", { raw: 1, command: "cat .?/.?/config.json" }, false);
t("单引号里的 $ 当普通字", "Bash", { command: "py parse_sheet.py --sheet 'a$b'" }, true);
t("PowerShell", "PowerShell", { command: "ls" }, false);
t("已连接的应用", "mcp__mail__send", {}, false);

/* 目录外：都要拦 */
t("读 ../../config.json", "Read", { file_path: A("..", "..", "config.json") }, false);
t("读 config.json 绝对路径", "Read", { file_path: path.join(HOME, "config.json") }, false);
t("相对路径带 ..", "Read", { file_path: "../../config.json" }, false);
t("读别的任务的工艺单", "Read", { file_path: path.join(HOME, "jobs", "J2", "src.xlsx") }, false);
t("读 ~ 下的文件", "Read", { file_path: "~/.claude/.credentials.json" }, false);
t("读系统文件", "Read", { file_path: "/etc/passwd" }, false);
t("Windows 盘符路径", "Read", { file_path: "C:\\Users\\a\\AppData\\Local\\prestova-struct-agent\\config.json" }, false);
t("网络路径", "Read", { file_path: "\\\\server\\share\\x" }, false);
t("前缀相同的兄弟目录 J1x", "Read", { file_path: J + "x" + path.sep + "a" }, false);
t("没给路径", "Read", {}, false);
t("写到目录外", "Write", { file_path: path.join(HOME, "config.json") }, false);
t("改目录外", "Edit", { file_path: path.join(HOME, "config.json") }, false);
t("Glob 目录外", "Glob", { pattern: "*.json", path: HOME }, false);
t("Glob 模式带 ..", "Glob", { pattern: "../../*.json" }, false);
t("Glob 模式是绝对路径", "Glob", { pattern: HOME + "/*.json" }, false);
t("Grep 目录外", "Grep", { pattern: "token", path: HOME }, false);
t("Grep 筛选带 ..", "Grep", { pattern: "token", glob: "../../*.json" }, false);
t("py 参数读目录外", "Bash", { command: "py parse_sheet.py --xlsx ../../config.json --list" }, false);
t("py 参数写目录外", "Bash", { command: "py build_structure.py spec/a.json --out " + HOME + " --logo logo.png" }, false);
t("短选项连着写绝对路径", "Bash", { command: "py build_structure.py spec/a.json -oC:/Users/a/x" }, false);
t("py --out=绝对路径", "Bash", { command: "py build_structure.py spec/a.json --out=/tmp/x" }, false);
t("py 参数 ~", "Bash", { command: "py parse_sheet.py --xlsx ~/x.xlsx --list" }, false);
t("重定向写出去", "Bash", { command: "py parse_sheet.py --list > ../x.txt" }, false);
t("管道", "Bash", { command: "py parse_sheet.py --list | cat ../../config.json" }, false);
t("串命令", "Bash", { command: "py parse_sheet.py --list; cat ../../config.json" }, false);
t("&& 串命令", "Bash", { command: "py parse_sheet.py --list && type ..\\..\\config.json" }, false);
t("$() 替换", "Bash", { command: "py parse_sheet.py --sheet $(cat ../../config.json)" }, false);
t("反引号", "Bash", { command: "py parse_sheet.py --sheet `cat x`" }, false);
t("引号没配对", "Bash", { command: 'py parse_sheet.py --sheet "abc' }, false);
t("Notebook 目录外", "NotebookEdit", { notebook_path: path.join(HOME, "a.ipynb") }, false);
t("别的工具带目录外 path", "SomeTool", { path: HOME }, false);
if (canLink) {
  t("目录里的符号链接指向 config.json", "Read", { file_path: A("link-to-config.json") }, false);
  t("经目录链接读 config.json", "Read", { file_path: A("linkdir", "config.json") }, false);
  t("py 参数经符号链接", "Bash", { command: "py parse_sheet.py --xlsx link-to-config.json --list" }, false);
  t("经目录链接写出去", "Write", { file_path: A("linkdir", "jobs", "J2", "x.json") }, false);
} else console.log("（这台机器建不了符号链接，跳过符号链接的几条）");

/* 真起钩子进程：退出码 2 = 拦，0 = 放行 */
function hook(input, env, cmd) {
  const r = cmd
    ? spawnSync("sh", ["-c", cmd], { input: typeof input === "string" ? input : JSON.stringify(input), env: { ...process.env, ...env }, encoding: "utf8" })
    : spawnSync(process.execPath, [path.join(HERE, "path-guard.mjs"), "--hook"], { input: typeof input === "string" ? input : JSON.stringify(input), env: { ...process.env, ...env }, encoding: "utf8" });
  return r.status;
}
function h(name, input, env, want, cmd) {
  n++;
  const st = hook(input, env, cmd);
  if (st !== want) { fail++; console.log("✗ 钩子：" + name, "退出码", st, "应为", want); }
  else console.log("✓ 钩子：" + name, "退出码", st);
}
const inJob = { tool_name: "Read", tool_input: { file_path: A("src.xlsx") } };
const outJob = { tool_name: "Read", tool_input: { file_path: path.join(HOME, "config.json") } };
h("目录里放行", inJob, { STRUCT_JOB_DIR: J }, 0);
h("目录外拦下", outJob, { STRUCT_JOB_DIR: J }, 2);
h("没传任务目录一律拦", inJob, { STRUCT_JOB_DIR: "" }, 2);
h("任务目录不存在也拦", inJob, { STRUCT_JOB_DIR: path.join(T, "nope") }, 2);
h("输入不是 JSON 也拦", "not json{", { STRUCT_JOB_DIR: J }, 2);
h("没有工具名也拦", "{}", { STRUCT_JOB_DIR: J }, 2);
/* agent.mjs 挂的那条命令原样：脚本起不来（node 路径错）→ || exit 2 → 拦 */
const q = (p) => '"' + p.replace(/\\/g, "/") + '"';
h("agent 的命令，正常放行", inJob, { STRUCT_JOB_DIR: J }, 0, `${q(process.execPath)} ${q(path.join(HERE, "path-guard.mjs"))} --hook || exit 2`);
h("agent 的命令，正常拦下", outJob, { STRUCT_JOB_DIR: J }, 2, `${q(process.execPath)} ${q(path.join(HERE, "path-guard.mjs"))} --hook || exit 2`);
h("agent 的命令，node 找不到也拦", inJob, { STRUCT_JOB_DIR: J }, 2, `"/no/such/node" ${q(path.join(HERE, "path-guard.mjs"))} --hook || exit 2`);
h("agent 的命令，脚本找不到也拦", inJob, { STRUCT_JOB_DIR: J }, 2, `${q(process.execPath)} "/no/such/path-guard.mjs" --hook || exit 2`);

fs.rmSync(T, { recursive: true, force: true });
console.log(`\n${n - fail}/${n} 通过`);
process.exit(fail ? 1 : 0);
