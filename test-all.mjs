/**
 * 发布前要过的全部测试（qc-worker 的 npm test 跑完服务端测试后接着跑这个）。
 * 原来发布时只跑服务端测试，页面、合格判定、问答统计的测试要人记得手动跑（2026-12-29 起一起跑）。
 * 用法: node test-all.mjs
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL(".", import.meta.url)), S = "tools/struct-agent/";
const LIST = [["test-client.mjs"], ["test-verdict.mjs"], [S + "quota-test.mjs"], [S + "path-guard-test.mjs"], [S + "qa-mcp-test.mjs"],
  ...["lab", "ipqc", "fqc,iqc", "cfr1633,comprec,other"].map((p) => [S + "qa-stats-test.mjs", "--part=" + p])];
const res = await Promise.all(LIST.map((a) => new Promise((done) => {
  const t = Date.now(); let out = "";
  const c = spawn(process.execPath, ["--no-warnings", ...a], { cwd: ROOT });
  c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
  c.on("close", (code) => done({ name: a.join(" "), code, out, s: ((Date.now() - t) / 1000).toFixed(1) }));
})));
for (const r of res) {
  if (r.code) console.log("\n===== 没通过：" + r.name + " =====\n" + r.out.split("\n").filter((l) => !/^\s*(PASS|✓)/.test(l)).join("\n").slice(-6000));
}
console.log("\n" + res.map((r) => (r.code ? "没通过  " : "通过    ") + r.name + "（" + r.s + " 秒）").join("\n"));
process.exit(res.some((r) => r.code) ? 1 : 0);
