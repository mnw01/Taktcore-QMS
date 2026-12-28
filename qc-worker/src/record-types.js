/* 有哪些记录类型、哪些只有管理员能写、问答记录谁能看。**加新板块先来这里登记**（SYNC_TYPES）。 */

/* 客户端能要求的类型。白名单挡住乱传的值 —— 不是为了防注入（参数是 bind
   的），是为了避免一个拼错的类型让某台设备静默地少同步一整个板块。

   ⚠ **加新板块时必须在这里登记，否则它的记录永远拉不下来。**
   2026-09-02 就是这么坏的：cfr1633 上线了却没登记，parseTypes 把它静默过滤掉，
   而客户端总会附带 CFG_TYPES（labstd/iqcmat/ipqcmat），过滤后永远非空，
   所以 reports.js parseTypes 那条「一个合法值都没有就回退全量」的保险从来不触发 —— QC 的手机
   只看得见自己本地建的那几条，互相不同步，管理员（不带 types，走全量）
   反而正常，表现为「每台设备数据都不一样」。PUT 那条路没有白名单，所以数据
   上得去、下不来。test.mjs 里有一条针对这个的回归。 */
export const SYNC_TYPES = new Set(["fqc", "lab", "iqc", "ipqc", "oqc", "cfr1633",
                            "labstd", "iqcmat", "ipqcmat", "notice", "struct",
                            "structjob", "structagent", "ask", "kdoc",
                            /* 测试 · 美标 / 欧标滚压测试（2026-12-17） */
                            "rollus", "rolleu", "comprec",
                            /* 阻燃检验 · 留样清单（2026-12-17，配置记录 __retain） */
                            "retain",
                            /* 不合格处理（2026-12-21）：处理单 ncr，流程设置是配置记录 __ncrcfg（ncrcfg） */
                            "ncr", "ncrcfg",
                            /* 制程检验 · 工序设置（2026-12-28）：车间 / 工序 / 不良描述目录，配置记录 __ipqccat */
                            "ipqccat"]);

/* ── 数据问答（ask）──────────────────────────────────────────────────────
   管理员在侧边栏「数据问答」里提问 → 一条 ask 记录（问题排在 payload.ask.turns 末尾，
   st "queued"）→ 管理员电脑上的问答服务（tools/struct-agent/qa.mjs，role "agent"）领走、
   用本机 Claude 查系统数据、把回答写回同一条记录。走的是用户本人的 Claude 订阅，所以
   只给管理员（用户 2026-11-26 定）：
     · 读写都只限管理员和问答服务。QC / 观察者 GET 不到（索引里也滤掉），写一律 403；
     · 问答服务只能改已有的 ask 记录（不能新建），照片一张都不能传；
     · 不带 ?types= 的全量索引**不含** ask：管理员设备的同步因此完全不碰问答记录，
       问答面板自己直接跟服务器读写，各板块的本地数据、空白清理、首页列表都不受影响。
   知识库（kdoc，用户 2026-11-26）：管理员在问答面板「资料」里上传的公司文件，问答只认系统数据和
   这些文件。一份文件一条 kdoc 记录，文件本身在它的 "src" 槽位（跟工艺单同一个 30MB 上限）。规矩跟
   ask 完全一样（读写只限管理员和问答服务、不进全量索引）；问答服务只回写抽字结果，不传文件。
   **2026-11-27 起开放给所有角色**（用户：「开放给所有角色，除了管理员其他的不能选 opus」）：
     · 问答记录**各看各的**：QC / 观察者只读写自己建的（created_by = 本人；观察者共用口令登录的都是
       "@viewer"，共用一份），管理员和问答服务看全部。观察者「只读」那道闸给问答单独开了口子（见 worker.js 路由）。
     · 资料（kdoc）所有人能读、能打开原文件；上传 / 删除仍只限管理员，问答服务只回写抽字结果。
     · 哪些模型谁能用（Opus 只给管理员）由问答服务按提问人的角色把关，见 qa.mjs。 */
export const ASK_TYPE = "ask", KDOC_TYPE = "kdoc";
export const PRIVATE_TYPES = new Set([ASK_TYPE, KDOC_TYPE]);
/* 看得到全部问答记录的：管理员和问答服务 */
export const canAsk = (role) => role === "admin" || role === "agent";
/* 这条问答记录这个人能不能读：管理员 / 问答服务全部，别人只能读自己建的 */
export const askVisible = (row, role, who) => row.type !== ASK_TYPE || canAsk(role) || (!!who && row.created_by === who);

/* 基础资料 / 标准表这类"配置记录"：一改就影响所有人、覆盖式导入还会整份换掉，
   所以只有管理员能写。判据用 type 和 id 两条，任意一条命中就算。 */
/* notice（公告）也在内：公告是「管理层发的」，QC 和观察者都不能写。
   走的是跟基础资料同一道闸，不用另写权限判断。 */
/* struct（结构示意图）同理：工艺资料由管理员上传，其余角色只看、只下载。
   删除不受影响 —— DELETE 那道闸只按 id 认配置记录，结构图的 id 是随机串。 */
/* retain（留样清单，2026-12-17）同理：每月的留样表由管理员导入，QC 只按编号选样。 */
/* ipqccat（制程检验的工序设置，2026-12-28）同理：改一处，全厂手机上的选项都跟着变。 */
const ADMIN_TYPES = new Set(["labstd", "iqcmat", "ipqcmat", "notice", "struct", "retain", "ncrcfg", "ipqccat"]);
export const isConfigRecord = (id, type) => ADMIN_TYPES.has(type) || /^__/.test(id);

/* 结构图生成任务、画图服务心跳（规则见 write-gates.js）；不合格处理单（规则见 ncr.js） */
export const JOB_TYPE = "structjob", AGENT_TYPE = "structagent";
export const NCR_TYPE = "ncr";
