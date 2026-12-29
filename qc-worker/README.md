# 后端

本目录包含 Cloudflare Worker `qc` 的源代码、数据库迁移文件和服务端测试。系统概况见[项目 README](../README.md)，部署与故障处理见[运维手册](../docs/运维手册.md)。

## 目录

| 路径 | 说明 |
|---|---|
| `src/` | 后端源文件，入口为 `worker.js`。各文件的职责见[开发指南](../docs/开发指南.md#23-后端) |
| `migrations/` | D1 数据库迁移文件，表结构的唯一依据 |
| `load-schema.mjs` | 拼接迁移文件，供测试数据库与本地后端建表 |
| `test.mjs` | 服务端测试 |
| `serve-worker.mjs` | 本地后端，运行实际 Worker 代码，使用内存数据库与内存照片存储 |
| `probe.mjs`、`driver.js`、`inject-*.js` | 浏览器端到端测试的结果接收端与注入脚本，不参与部署 |
| `wrangler.toml` | Worker 配置 |
| `public/` | 静态资源，由构建脚本生成，不纳入版本库 |

## Cloudflare 资源

| 资源 | 名称 | 说明 |
|---|---|---|
| Worker | `qc` | 正式地址 `https://<your-domain>`，兼容地址 `https://qc.<your-subdomain>.workers.dev` |
| D1 | `<your-database>` | 亚太区域（APAC） |
| R2 | `<your-bucket>` | 亚太区域（APAC） |
| Durable Object | `Hub` | 通知通道 |

尖括号内为占位符，实际值见 `wrangler.toml`。

## 常用命令

以下命令均在本目录执行：

```bash
npm test                       # 服务端测试：源代码与打包产物各执行一次
npm run migrate:list           # 查看未应用的迁移
npm run migrate                # 将迁移应用至线上数据库
npm run migrate:new -- <名称>   # 新建迁移文件
npx wrangler tail              # 查看实时日志
```

执行 `npm run migrate` 将修改线上数据库，操作要求见[运维手册](../docs/运维手册.md#4-数据库迁移)。

## 跨设备同步测试

以两个独立的浏览器配置模拟两台设备：

1. 在仓库根目录执行 `node build-standalone.js`。
2. 在本目录执行 `node serve-worker.mjs 8801`，启动本地后端。
3. 在另一终端执行 `node probe.mjs 2`，接收两份测试结果。
4. 使用两个不同 `--user-data-dir` 的 Chrome 分别打开 `http://localhost:8801/?phase=A`（写入）与 `http://localhost:8801/?phase=B`（读取）。
