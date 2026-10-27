#!/usr/bin/env node
/* 画图服务的密钥：生成一把，写进本机配置文件和 Cloudflare Worker secret（QC_AGENT_TOKEN）。
   要管理员自己跑（往线上写密钥，不让自动化代劳）：
     node tools/struct-agent/set-token.mjs
   密钥不打印。本机配置里已经有就沿用，重跑只是把同一把再设一次。
   换电脑：在新电脑上跑一次就行（会生成新的一把，旧电脑那把随即失效）—— 先删掉新电脑上
   %LOCALAPPDATA%\prestova-struct-agent\config.json 里的 token 再跑。 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOME = path.join(process.env.LOCALAPPDATA || process.env.HOME, "prestova-struct-agent");
const CFG = path.join(HOME, "config.json");
const TOML = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../qc-worker/wrangler.toml");
fs.mkdirSync(HOME, { recursive: true });
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CFG, "utf8")); } catch (_) {}
if (!cfg.token) cfg.token = crypto.randomBytes(32).toString("base64url");
cfg.server = cfg.server || "https://qc.prestova.workers.dev";
fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
console.log("本机配置已写：" + CFG);
const out = execSync(`npx --yes wrangler@4 secret put QC_AGENT_TOKEN --config "${TOML}"`,
  { input: cfg.token + "\n", cwd: process.env.TEMP || process.cwd(), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
console.log(out.split(cfg.token).join("***").trim().split("\n").slice(-2).join("\n"));
console.log("完成。画图服务会在下一轮（30 秒内）连上。");
