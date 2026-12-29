# Taktcore 品质管理系统

Taktcore 品质管理系统（Taktcore QMS）是面向床垫与家具制造企业的检验记录与不合格品管理平台。检验员通过手机在现场录入检验和测试记录，系统支持离线录入与联网自动同步；管理员和观察者可在任意设备上查看全厂数据、统计分析与报告。

| 项目 | 说明 |
|---|---|
| 前端 | 单个 HTML 文件，无框架、无第三方运行时依赖 |
| 后端 | Cloudflare Worker |
| 数据存储 | Cloudflare D1（记录与账号）、Cloudflare R2（照片与附件）、浏览器 IndexedDB（本机离线副本） |
| 发布方式 | `main` 分支更新后，由 Cloudflare Workers Builds 自动构建、测试并部署 |
| 界面语言 | 中文、印尼语、英语 |
| 许可 | PolyForm Noncommercial 1.0.0：允许非商业使用，商业使用须另行取得授权，见[许可证](#许可证) |

## 目录

- [主要功能](#主要功能)
- [快速开始](#快速开始)
- [系统架构](#系统架构)
- [仓库结构](#仓库结构)
- [开发流程](#开发流程)
- [测试](#测试)
- [部署](#部署)
- [安全](#安全)
- [文档](#文档)
- [许可证](#许可证)

## 主要功能

| 分组 | 功能 |
|---|---|
| 概览 | 首页看板、不合格日历、AI 智能问答 |
| 检验 | 实验室、来料检验、制程检验、成品检验、装柜检验、阻燃检验（16 CFR 1633，含留样清单）、不合格处理 |
| 测试 | 压缩恢复测试、美标滚压测试（ASTM F1566）、欧标滚压测试（EN 1957） |
| 工艺 | 结构示意图 |
| 系统 | 公告、用户管理、语言设置 |

各功能的业务规则与统计口径见[功能规格](docs/功能规格.md)，角色与操作权限见[账号与权限](docs/账号与权限.md)。

## 快速开始

### 环境要求

- Node.js 22.13 或更高版本。测试依赖内置模块 `node:sqlite`。
- 构建与测试仅使用 Node.js 内置模块，无需执行 `npm install`。
- Wrangler 仅用于打包测试、部署和数据库迁移，由相关命令通过 `npx` 调用。

### 获取代码

```bash
git clone https://github.com/mnw01/Taktcore-QMS.git
cd Taktcore-QMS
```

### 构建

```bash
node build-standalone.js
```

构建成功后生成 `index.html`、`qc-worker/public/index.html` 和 `qc-worker/public/app-build.txt`。

### 运行测试

```bash
node qc-worker/test.mjs
node test-client.mjs
```

### 本地运行

完成构建后，在 `qc-worker/` 目录启动本地后端：

```bash
cd qc-worker
node serve-worker.mjs 8801
```

在浏览器中访问 `http://localhost:8801`。本地后端运行实际的 Worker 代码，数据库与照片存储均为内存实现，进程退出后数据清空，不连接线上环境。启动时自动创建的本地测试账号见 `qc-worker/serve-worker.mjs`。页面自动以该账号登录；需要查看登录页时，访问 `http://localhost:8801/?manual`。

## 系统架构

```mermaid
flowchart LR
  subgraph 客户端
    P[前端页面] --- I[(IndexedDB)]
  end
  subgraph Cloudflare
    W[Worker qc] --- D[(D1)]
    W --- R[(R2)]
    W --- H[Durable Object Hub]
  end
  subgraph 管理员电脑
    A[画图服务与问答服务]
  end
  P <-->|HTTPS| W
  P <-->|WebSocket| H
  A <-->|HTTPS| W
  A <-->|WebSocket| H
```

| 组件 | 职责 |
|---|---|
| 前端页面 | 全部界面、统计计算、打印与 CSV 导出；离线存储与同步 |
| Worker `qc` | 登录与会话、记录与照片接口、权限校验、静态资源分发 |
| Durable Object `Hub` | 通过 WebSocket 推送数据变更通知 |
| 画图服务与问答服务 | 运行于管理员电脑，分别生成结构示意图和回答数据问题 |

接口、同步机制与数据库结构见[系统架构](docs/系统架构.md)。

## 仓库结构

```
前端/                   前端源文件，按板块分文件
  样式/                 CSS
  页面/                 HTML 结构
  脚本/                 JavaScript
frontend-source.js      前端源文件顺序表与拼接函数
build-standalone.js     构建脚本
check-isolation.js      板块样式隔离检查，由构建脚本调用
strip-comments.js       产物注释清理，由构建脚本调用
index.html              构建产物，须随源文件一并提交
test-client.mjs         客户端测试
test-verdict.mjs        合格判定测试
test-all.mjs            执行服务端以外的全部测试
qc-worker/              后端
  src/                  后端源文件，按功能分文件，入口为 worker.js
  migrations/           D1 数据库迁移文件
  test.mjs              服务端测试
  serve-worker.mjs      本地后端
  wrangler.toml         Worker 配置
tools/struct-agent/     画图服务与问答服务
assets/fonts/           内嵌字体及其许可证
参考资料/               开发辅助工具与样例
docs/                   项目文档
打印效果预览-空白表.pdf   A4 打印效果样张
```

各板块对应的源文件见[开发指南](docs/开发指南.md#2-源文件定位)。

## 开发流程

1. 从最新的 `main` 创建分支。
2. 修改源文件。前端仅修改 `前端/` 目录，不得直接编辑 `index.html`。
3. 执行 `node build-standalone.js`，并将更新后的 `index.html` 与源文件一并提交。
4. 运行[测试](#测试)中的全部适用命令。
5. 推送分支并创建草稿 Pull Request。非 `main` 分支的推送仅生成预览版本，不影响线上流量。
6. 经项目负责人明确批准后合并至 `main`。合并即触发线上部署。

预览版本与线上环境使用同一数据库和照片存储，不得用于写入测试。

编码与维护规范见[开发指南](docs/开发指南.md#4-编码与维护规范)。

## 测试

| 命令 | 覆盖范围 | 自动部署时执行 |
|---|---|:-:|
| `node qc-worker/test.mjs` | 服务端：路由、认证、角色、账号、版本冲突、锁定、照片、不合格处理 | 是 |
| `cd qc-worker && npm test` | 上述测试分别针对源代码和 Wrangler 打包产物执行，再执行其余全部测试 | 是 |
| `node test-verdict.mjs` | 各板块的合格判定：页面、问答服务与预期结果比对 | 是 |
| `node test-client.mjs` | 客户端：请求超时与错误分类、空记录判定、同步、自动开单、统计口径、配置合并 | 是 |
| `node tools/struct-agent/qa-stats-test.mjs` | 问答服务与前端统计算法的一致性 | 是 |
| `node tools/struct-agent/path-guard-test.mjs`、`qa-mcp-test.mjs` | 画图服务的目录与命令限制、问答查询限制 | 是 |
| `node tools/struct-agent/quota-test.mjs` | Claude 额度提示识别 | 是 |

测试范围与限制见[开发指南](docs/开发指南.md#5-测试)。

## 部署

`main` 分支的更新由 Cloudflare Workers Builds 自动部署。部署前依次执行构建、产物一致性检查和服务端测试，任一步骤失败即终止，线上继续运行原版本。部署失败不发送告警，须在 GitHub 提交检查或 Cloudflare 控制台中确认结果。

Worker、数据库、存储桶的名称与访问域名由 `qc-worker/wrangler.toml` 配置，与仓库名称相互独立。文档以 `<your-domain>` 等占位符表示实际值。

涉及数据库结构的变更须先执行迁移，再合并代码。部署、回滚、迁移与故障处理见[运维手册](docs/运维手册.md)。

## 安全

- 权限以服务端校验为准，前端按钮的显示状态不构成权限控制。
- 密码仅以散列值保存。密钥通过 Cloudflare Worker Secret 管理，不得写入版本库、文档或日志。
- 真实业务数据不得提交至版本库，排除范围见[开发指南](docs/开发指南.md#6-版本库管理)。

## 文档

| 文档 | 内容 |
|---|---|
| [功能规格](docs/功能规格.md) | 各板块功能、业务规则、统计口径 |
| [账号与权限](docs/账号与权限.md) | 登录方式、角色权限、导出限制 |
| [系统架构](docs/系统架构.md) | 接口、数据同步、数据库、外部数据源 |
| [开发指南](docs/开发指南.md) | 源文件定位、构建检查、编码规范、测试 |
| [运维手册](docs/运维手册.md) | 部署、回滚、迁移、配置、故障处理、容量 |
| [本机服务](docs/本机服务.md) | 画图服务与问答服务的安装、运行与安全边界 |
| [第三方组件](docs/第三方组件.md) | 第三方组件与外部服务的许可条件 |
| [后端说明](qc-worker/README.md) | 后端目录、资源与常用命令 |

## 许可证

Copyright © 2026 Jordan Ma

本项目采用 [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) 许可，全文见 [LICENSE](LICENSE)。主要条件如下：

- 允许出于非商业目的使用、复制、修改和分发本项目，包括个人学习、研究、试验和业余项目。
- 慈善机构、教育机构、公共研究机构、公共安全或卫生机构、环境保护组织和政府机构的使用，均属许可范围。
- 分发时，须随附许可证全文或其网址，以及 LICENSE 中以 `Required Notice:` 开头的声明。
- 商业使用不在许可范围内，须事先取得版权人的书面授权。
- 本项目按现状提供，不附带任何担保。

本节为摘要，与 LICENSE 不一致时，以 LICENSE 英文原文为准。

**公司使用授权：** 版权人授权 PT. Prestova Home Living Indonesia 在其自身业务中免费使用和修改本项目，不得转售。该授权独立于上述许可证。

> The copyright holder grants PT. Prestova Home Living Indonesia permission to use and modify this project free of charge in its own business. Resale is not permitted. This permission is separate from the license above.

第三方组件、公司名称、标志和产品图片不适用上述许可证，见[第三方组件](docs/第三方组件.md)。
