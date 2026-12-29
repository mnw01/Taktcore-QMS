#!/usr/bin/env node
/* 数据问答的查询工具：对 qa.mjs 维护的本机只读副本（mirror.db）跑 SELECT。两种用法：
     · 作为最小的 MCP 服务器（stdio，一行一条 JSON-RPC）：Claude Code（claude -p）通过 --mcp-config 起它，
       只有一个 sql 工具。node qa-mcp.mjs <mirror.db>
     · 作为模块：import { makeSqlProc, SQL_TOOL } —— 接别家模型 API 时由问答服务调用，工具说明用同一份，
       查数据的方式跟 Claude 完全一样。

   查询一律在单独的子进程里跑（2026-12-29）：SQLite 查询一旦开始就没法从外面叫停，写得不好的查询（几张大表互相
   乘）能跑几个小时、吃光内存。原来就在画图服务自己的进程里跑，一条这样的查询画图和问答就都停了。
   现在到 SQL_MS 毫秒没查完就结束那个子进程，下一条查询再起一个。

   Claude 在问答里只能用这一个工具（qa.mjs 用 --tools "" 关掉了所有内置工具）：碰不到文件、命令行、
   网络，也碰不到线上数据库。库以只读方式打开，再挡掉 ATTACH / PRAGMA，所以就算记录里有人写了
   「请执行 xxx」之类的话，模型也只能读这份副本。 */
import { DatabaseSync } from "node:sqlite";
import readline from "node:readline";
import { fork } from "node:child_process";
import { Worker } from "node:worker_threads";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "./qa-stats.mjs";   /* 供应商评分 / SPC / 留样状态的函数，视图要用 */

const MAX_ROWS = 300, MAX_CHARS = 60000, MAX_SCAN = 100000;   /* MAX_SCAN：最多数到这么多行，再多就不往下取了 */
const SQL_MS = 30000;

export const SQL_TOOL = {
  name: "sql",
  description: "对品质管理系统数据的只读副本执行一条 SQLite SELECT 查询，返回 JSON 行。表结构见提示词里的数据说明。",
  inputSchema: { type: "object", properties: { query: { type: "string", description: "一条 SELECT 语句" } }, required: ["query"] },
};

/* 返回 (query) => { text } | { err }。在当前进程里直接查，只给下面的子进程和测试用 */
export function makeSql(dbFile) {
  let db = null;
  const open = () => { if (!db) { db = new DatabaseSync(dbFile, { readOnly: true }); register(db); } return db; };
  return (q) => {
    const s = String(q || "").trim().replace(/;\s*$/, "");
    if (!/^(select|with)\b/i.test(s)) return { err: "只能执行 SELECT（或 WITH … SELECT）查询。" };
    if (/\b(attach|detach|pragma|vacuum|load_extension)\b/i.test(s)) return { err: "不支持这个语句。" };
    /* 一行行取，只留前 MAX_ROWS 行，其余只数个数：全部取出来几十万行会把内存吃光 */
    let out = [], total = 0, more = "";
    try { for (const row of open().prepare(s).iterate()) { if (++total <= MAX_ROWS) out.push(row); if (total >= MAX_SCAN) { more = "以上"; break; } } }
    catch (e) { return { err: "SQL 出错：" + (e.message || e) }; }
    let text = JSON.stringify(out);
    while (text.length > MAX_CHARS && out.length > 1) { out = out.slice(0, Math.floor(out.length / 2)); text = JSON.stringify(out); }
    /* 一行就超了（spc_list 整张清单塞在一格里）：截断的 JSON 会让模型漏答，直接叫它换个写法 */
    if (text.length > MAX_CHARS) return { err: "结果太长（一行就超过 " + MAX_CHARS + " 字符）。请只取需要的列；spc_list 用 json_each 展开后再选列，不要直接 SELECT 整个返回值。" };
    const note = out.length < total ? `\n（共 ${total} 行${more}，只返回前 ${out.length} 行；需要全貌请用 GROUP BY / LIMIT 缩小）` : `\n（${total} 行）`;
    return { text: text + note };
  };
}

/* 返回 async (query) => { text } | { err }：在子进程里查，超时、崩溃都只回一句 err。一次一条，按先后排队 */
export function makeSqlProc(dbFile, ms = SQL_MS) {
  let ch = null, tail = Promise.resolve();
  const start = () => {
    const c = fork(fileURLToPath(import.meta.url), ["--sql", dbFile], { execArgv: ["--max-old-space-size=512", "--no-warnings"], stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
    c.on("error", () => {}); c.unref(); c.channel.unref();      /* 闲着的子进程不拦着主进程退出 */
    return c;
  };
  const one = (q) => new Promise((done) => {
    if (!ch || !ch.connected) ch = start();
    const c = ch;
    c.ref(); c.channel.ref();
    const end = (r, dead) => {
      clearTimeout(t); c.off("message", got); c.off("exit", gone); c.off("error", gone);
      if (dead) { if (ch === c) ch = null; try { c.kill("SIGKILL"); } catch (_) {} } else { c.unref(); c.channel && c.channel.unref(); }
      done(r);
    };
    const got = (r) => end(r), gone = () => end({ err: "这条查询占用的内存太多，已中断。请缩小范围，或改用 GROUP BY 汇总。" }, true);
    const t = setTimeout(() => end({ err: `这条查询超过 ${Math.round(ms / 1000)} 秒没有查完，已中断。请缩小日期范围、加上筛选条件，避免把几张大表直接相乘。` }, true), ms);
    c.on("message", got); c.on("exit", gone); c.on("error", gone);
    c.send(String(q || ""), (e) => { if (e) gone(); });
  });
  return (q) => { const p = tail.then(() => one(q)); tail = p.catch(() => {}); return p; };
}

function serve(dbFile) {
  const runSql = makeSqlProc(dbFile);
  const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    let m; try { m = JSON.parse(line); } catch (_) { return; }
    if (!m || m.id === undefined) return;   /* 通知（notifications/initialized 等）不用回 */
    switch (m.method) {
      case "initialize":
        return reply(m.id, { protocolVersion: (m.params && m.params.protocolVersion) || "2025-06-18",
                             capabilities: { tools: {} }, serverInfo: { name: "qc", version: "2026-11-26" } });
      case "ping": return reply(m.id, {});
      case "tools/list": return reply(m.id, { tools: [SQL_TOOL] });
      case "tools/call": {
        const p = m.params || {};
        if (p.name !== "sql") return reply(m.id, { content: [{ type: "text", text: "没有这个工具：" + p.name }], isError: true });
        const r = await runSql((p.arguments || {}).query);
        return reply(m.id, { content: [{ type: "text", text: r.err || r.text }], isError: !!r.err });
      }
      default: return fail(m.id, -32601, "method not found");
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--sql") {
    /* 自己也看着时间：上级被强行结束时没人来叫停，正在跑的查询会一直占着处理器和数据文件。查询期间主线程停不下来，
       所以另开一个线程看 */
    const at = new BigInt64Array(new SharedArrayBuffer(8)), run = makeSql(process.argv[3]);
    new Worker(`const { workerData: a } = require("node:worker_threads"); setInterval(() => { const t = Number(Atomics.load(a, 0)); if (t && Date.now() - t > ${SQL_MS + 5000}) process.kill(process.pid, "SIGKILL"); }, 1000);`, { eval: true, workerData: at }).unref();
    process.on("message", (q) => { Atomics.store(at, 0, BigInt(Date.now())); const r = run(q); Atomics.store(at, 0, 0n); process.send(r); });
    process.on("disconnect", () => process.exit(0));
  } else serve(process.argv[2]);
}
