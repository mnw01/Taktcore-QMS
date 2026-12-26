#!/usr/bin/env node
/* 数据问答的查询工具：对 qa.mjs 维护的本机只读副本（mirror.db）跑 SELECT。两种用法：
     · 作为最小的 MCP 服务器（stdio，一行一条 JSON-RPC）：Claude Code（claude -p）通过 --mcp-config 起它，
       只有一个 sql 工具。node qa-mcp.mjs <mirror.db>
     · 作为模块：import { makeSql, SQL_TOOL } —— 以后接别家模型 API 时，在进程内直接调同一个查询函数，
       工具说明也用同一份，查数据的方式跟 Claude 完全一样。

   Claude 在问答里只能用这一个工具（qa.mjs 用 --tools "" 关掉了所有内置工具）：碰不到文件、命令行、
   网络，也碰不到线上数据库。库以只读方式打开，再挡掉 ATTACH / PRAGMA，所以就算记录里有人写了
   「请执行 xxx」之类的话，模型也只能读这份副本。 */
import { DatabaseSync } from "node:sqlite";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { register } from "./qa-stats.mjs";   /* 供应商评分 / SPC / 留样状态的函数，视图要用 */

const MAX_ROWS = 300, MAX_CHARS = 60000;

export const SQL_TOOL = {
  name: "sql",
  description: "对品质管理系统数据的只读副本执行一条 SQLite SELECT 查询，返回 JSON 行。表结构见提示词里的数据说明。",
  inputSchema: { type: "object", properties: { query: { type: "string", description: "一条 SELECT 语句" } }, required: ["query"] },
};

/* 返回 (query) => { text } | { err } */
export function makeSql(dbFile) {
  let db = null;
  const open = () => { if (!db) { db = new DatabaseSync(dbFile, { readOnly: true }); register(db); } return db; };
  return (q) => {
    const s = String(q || "").trim().replace(/;\s*$/, "");
    if (!/^(select|with)\b/i.test(s)) return { err: "只能执行 SELECT（或 WITH … SELECT）查询。" };
    if (/\b(attach|detach|pragma|vacuum|load_extension)\b/i.test(s)) return { err: "不支持这个语句。" };
    let rows;
    try { rows = open().prepare(s).all(); }
    catch (e) { return { err: "SQL 出错：" + (e.message || e) }; }
    const total = rows.length;
    let out = rows.slice(0, MAX_ROWS), text = JSON.stringify(out);
    while (text.length > MAX_CHARS && out.length > 1) { out = out.slice(0, Math.floor(out.length / 2)); text = JSON.stringify(out); }
    /* 一行就超了（spc_list 整张清单塞在一格里）：截断的 JSON 会让模型漏答，直接叫它换个写法 */
    if (text.length > MAX_CHARS) return { err: "结果太长（一行就超过 " + MAX_CHARS + " 字符）。请只取需要的列；spc_list 用 json_each 展开后再选列，不要直接 SELECT 整个返回值。" };
    const note = out.length < total ? `\n（共 ${total} 行，只返回前 ${out.length} 行；需要全貌请用 GROUP BY / LIMIT 缩小）` : `\n（${total} 行）`;
    return { text: text + note };
  };
}

function serve(dbFile) {
  const runSql = makeSql(dbFile);
  const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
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
        const r = runSql((p.arguments || {}).query);
        return reply(m.id, { content: [{ type: "text", text: r.err || r.text }], isError: !!r.err });
      }
      default: return fail(m.id, -32601, "method not found");
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve(process.argv[2]);
