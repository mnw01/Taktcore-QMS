#!/usr/bin/env node
/* 问答查询工具的测试：写得不好的查询只能自己超时，不能拖住画图和问答。node qa-mcp-test.mjs */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeSqlProc } from "./qa-mcp.mjs";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-mcp-")), file = path.join(dir, "m.db");
{ const d = new DatabaseSync(file); d.exec("CREATE TABLE a(x)"); const s = d.prepare("INSERT INTO a VALUES(?)"); d.exec("BEGIN"); for (let i = 0; i < 5000; i++) s.run(i); d.exec("COMMIT"); d.close(); }
let bad = 0; const ok = (n, c, x = "") => { console.log((c ? "PASS " : "FAIL ") + n, c ? "" : x); if (!c) bad++; };
const q = makeSqlProc(file, 1500); let tick = 0; const iv = setInterval(() => tick++, 20);
let r = await q("SELECT x FROM a LIMIT 2"); ok("普通查询", /^\[\{"x":0\},\{"x":1\}\]\n（2 行）$/.test(r.text), JSON.stringify(r));
r = await q("SELECT x FROM a"); ok("行数多：只回前 300 行，并说明共多少行", /共 5000 行，只返回前 300 行/.test(r.text));
r = await q("SELECT a.x FROM a, a b"); ok("行数极多：数到 10 万行为止", /共 100000 行以上/.test(r.text));
const t0 = tick; r = await q("SELECT COUNT(*) FROM a, a b, a c"); ok("查不完的：到时间中断，期间别的事照常进行", /超过 .* 秒没有查完/.test(r.err || "") && tick - t0 > 30, JSON.stringify([r, tick - t0]));
r = await q("SELECT 1 x"); ok("  之后的查询照常", /"x":1/.test(r.text), JSON.stringify(r));
r = await q("DELETE FROM a"); ok("只能查询", /只能执行 SELECT/.test(r.err)); r = await q("WITH t AS (SELECT 1) SELECT * FROM 没有的表"); ok("写错了把原因带回去", /SQL 出错/.test(r.err));
const all = await Promise.all([1, 2, 3].map((n) => q("SELECT " + n + " x"))); ok("同时来三条：各回各的", all.every((x, i) => x.text.includes('"x":' + (i + 1))));
clearInterval(iv); console.log(bad ? bad + " 条没过" : "全过"); process.exit(bad ? 1 : 0);
