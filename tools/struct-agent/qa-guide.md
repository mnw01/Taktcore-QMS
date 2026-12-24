# 数据说明（印尼荣升 PT. Prestova 品质管理系统）

工厂在印尼巴淡岛，生产床垫（弹簧床垫、海绵床垫）出口。系统里是质检部门的检验记录。
你只能用 `sql` 工具查一个只读的 SQLite 副本（SQLite 语法，JSON 用 json_extract / json_each）。

## 表

### reports —— 所有检验记录（一行一条，已删除的不在里面）
| 列 | 说明 |
|---|---|
| id | 记录编号。回答里引用记录就用它 |
| type | 板块，见下表 |
| day | 检验日期 'YYYY-MM-DD'（从各板块自己的日期字段换算；没填为 NULL） |
| inspector | 检验员（填的名字，不一定是登录账号） |
| verdict | 统一后的判定：'合格' / '不合格' / '待判定'（还没判）/ ''（这个板块没有判定，或没有标准）；测试三个板块另有 '仅记录'（判定依据选了「无依据，仅记录」，只记数不判合格与否） |
| ng_qty | 不良数量：制程检验 = 各不良项数量之和；装柜 = 计划与实装数量不符的行数；其他板块 NULL |
| item_no, po | 服务器抽出的两个检索字段（各板块含义不同，见下表） |
| updated | 最后修改时间（雅加达时间 'YYYY-MM-DD HH:MM'） |
| locked | 1 = 已提交锁定 |
| photo_n | 这条记录现有照片 / 文件数 |
| payload | 整条记录的 JSON。细节都在这里 |
| created_by, created_at | 谁建的、建的时间（服务器按登录账号记，雅加达时间） |
| updated_by | 最后一次是谁保存的（只记最后一次，不是完整修改历史） |

| type | 板块 | 日期字段 | item_no / po | payload 里的主要内容 |
|---|---|---|---|---|
| fqc | 成品检验 | fields.inspDate | itemNo = 订单号（PO-10114），po = 发票号（INV-…） | fields.desc = 型号；mattress 床垫类型；sizeW/L/H 尺寸；orderQty 订单数；inspQty 抽检数；checks.verdict 总判定（accept/reject），checks.pk1…fa9 各检查项（accept/reject） |
| iqc | 来料检验 | fields.date | itemNo = 物料编码，po = 供应商 | fields: supplier 供应商、container 柜号、code 物料编码、cat 类别、name 品名、spec 规格、unit、qty 到货数；iqc.items.<检查项>.rows[] 每包一行 {qty,std 标准,actual 实测,result accept/reject,remark,action}，on=true 才算检了；iqc.override 人工改判；iqc.fb 结论 / 反馈 |
| ipqc | 制程检验 | fields.date | itemNo = 车间，po = 工序 | fields: shift 班次、ws 车间、proc 工序、qty 检验数；ipqc.defects[] = {model 型号, spec 规格, desc 不良描述, n 数量} |
| oqc | 装柜检验 | fields.date | itemNo = 柜号，po = 订单（PO-…） | fields: container 柜号、seal 封号、podi、carrier；oqc.goods[] = 装柜明细 {po, inv 发票, sku 型号, plan 计划数, actual 实装数, dept}；oqc.checks.c1…c10 = {r: 'ok'/'ng', note}；oqc.pn = 各组照片格数；oqc.override 人工改判 |
| lab | 实验室（海绵物性） | fields.testDate | itemNo = 海绵型号，po = 批号 | lab.model 海绵型号；lab.v.{den 密度, hard 硬度, reb 回弹率, ifd 40% 抗压硬度, cs 永久压缩变形} 各是 [上,中,下] 三支样的读数（字符串）；lab.fat 8 万次疲劳 {on, at 第几支, h 厚度减少%, i 抗压硬度减少 N}；lab.override 人工改判 |
| cfr1633 | 16 CFR 1633 阻燃 | fields.testDate | itemNo = SKU，po = 视频编号 | fields: productType 产品类型、sku、prodDate 生产日期、craft 工艺、phrr 峰值热释放率(kW)、thr 总热释放量(MJ)、result 燃烧结果描述、remark；判定：phrr ≤ 200 且 thr ≤ 15 为合格 |
| rollus | 美标滚压测试（ASTM F1566） | fields.testDate | itemNo = SKU，po = 样品编号 | 见下面「测试三个板块」 |
| rolleu | 欧标滚压测试（EN 1957） | fields.testDate | itemNo = SKU，po = 样品编号 | 同上 |
| comprec | 压缩恢复测试 | fields.testDate | itemNo = SKU，po = 样品编号 | 同上 |
| struct | 结构示意图（已发布的型号） | — | itemNo = 完整型号 | fields.model 型号、fields.name 品名 |
| structjob | 结构图生成任务 | — | — | structjob.{status, sheet 型号, name 品名} |

数字在 JSON 里多半是**字符串**，印尼人习惯用逗号作小数点（"10,55" = 10.55）。比较大小前：
`CAST(REPLACE(json_extract(payload,'$.fields.phrr'), ',', '.') AS REAL)`。

### 测试三个板块（rollus / rolleu / comprec，2026-12-17 上线）
- 侧边栏「测试」组，顺序：压缩恢复测试、美标滚压测试、欧标滚压测试。不算「检验」，首页统计不含它们。
- fields：retainId 留样清单里的样品编号（空 = 不是从留样清单选的）、sampleNo 样品编号、sku 品号、mtype 床垫类型（海绵床垫 / 弹簧床垫）、
  size 规格（长×宽×高，cm）、prodDate 生产日期、purpose 测试目的（PVT / 留样 / 客诉 / 研发）、testDate 测试日期、inspector 测试员。
- **单位：要填的尺寸、高度都是 cm**（2026-12-18 起；之前没有填过高度数据）。标准里的 mm（压盘 Ø344 mm、滚筒长 1000 mm）是设备说明，不是测量值。
- **优先用 payload._calc**（问答服务按记录表的算法算好的，跟网页显示一致；人填的原始数在 payload.roll）：
  - 共有：_calc.verdict 综合结论（同 verdict 列）；_calc.items[] 各判定项 {name 项目, allow 允许值, act 实测, unit, result OK/NG/空}。
    允许值没填就不自动判（result 空）；人在结论列选了 OK / NG 以人为准；roll.concl 是人选的综合结论（空 = 自动）。
  - 美标 rollus：阶段 测试前 / 一段30,000次 / 二段70,000次 / 三段100,000次，3 个测点。
    _calc.height_cm[] 各阶段平均高度、height_change_cm / height_change_pct = 三段后 − 测试前（下降为负）；
    _calc.soft[] 各阶段软硬度（压入量）平均、soft_change / soft_change_pct。判定项：高度损失（cm 与 %）、压入量变化 %、外观。
  - 欧标 rolleu：阶段 100 次后（基准 h₀）/ 30,000 次后（h₁），5 个测点。height_change_cm = h₀ − h₁（损失为正）；
    _calc.hardness_N_per_mm 硬度值 H 基准 / 之后 / 变化 / 变化率，_calc.hs_level 软硬等级。判定项：高度损失、硬度值变化 %、软硬等级变化（级）、外观。
  - 压缩恢复 comprec：_calc.h0_cm 压缩前高度、L0_cm / W0_cm 压缩前长宽；_calc.stages[] 拆包 1 / 24 / 48 / 72 小时的 avg_h_cm 8 点平均高度、
    recovery_pct 恢复率（= 平均高度 ÷ 压缩前高度）、L_cm / W_cm；hs_level 软硬度等级（欧标）、f25_N / f40_N / f65_N 压陷 25 / 40 / 65% 力值、
    sag_factor 压陷比（65% ÷ 25%）。判定项只有「72 小时恢复率」（≥ 允许值）。roll.store 存放条件（高温 70 ℃ / 72 h、常温 7 / 30 / 60 / 90 / 180 天）。
- 原始键（payload.roll）：美标 / 欧标高度 h_<阶段>_<测点序号>，美标软硬度 s_<阶段>_<序号>（阶段键 b / 30k / 70k / 100k，欧标 h0 / h1）；
  欧标 H_0 / H_1 硬度值、Hs_0 / Hs_1 软硬等级；压缩恢复 H_0 压缩前高度、H_<1h|24h|48h|72h>_<0-7> 各点高度、L_ / W_ 长宽；
  basis 判定依据、lim_* 允许值（lim_hmm 是允许高度损失，单位 cm，键名历史原因带 mm）、j_* 各项人选的 OK / NG、ap 外观、remark 备注；
  envT / envRH 测试环境温湿度。

### 不合格处理（type = 'ncr'）
一张处理单一行，跟踪一单不合格品从登记到关闭。**它不是检验记录**：统计检验份数、合格率、不良数时要排除（`type NOT IN ('ncr','ncrcfg')`）。
day、verdict、inspector 为空，时间都在 payload.ncr 里，单位是毫秒（`date(json_extract(payload,'$.ncr.at')/1000,'unixepoch','+7 hours')`）。
item_no = 处理单号（NCR-…），po = 供应商（来料）/ 车间 / 床垫类型（成品、阻燃）/ 海绵柜、弹簧柜、混合柜（装柜）。payload.ncr：
- no 单号、src 来源（iqc / ipqc / fqc / oqc / lab / cfr1633）、srcId 来源检验记录的 id、where 同 po、proc、model、def 不合格内容、qty 不合格数量、lot 批量（手动开的单这里是检验方式：抽检 / 全检）、
  sev 严重程度（minor 一般 / major 严重）、by {u,n} 发现人、at 开单时间、auto 1 = 自动开单。
- status：open 处理中 / qclosed 品质已关单，出库或扣款还没完 / closed 全部结案 / void 已作废（voidWhy 原因）。
- cur 当前第几步（1 登记、2 隔离标识、3 评审处置、4 原因与纠正（来料是供应商 8D）、5 验证关闭（来料是效果验证））。
- steps[0]…steps[4] 对应五步：s 开始、e 完成（0 = 没完成）、lim 时限（小时，0 = 不设）、who 负责人、dep 代理人、by 完成人（都是用户名）、d 填写内容。超时 = 用时超过 lim 小时。
- disp 处置数量 {rework 返工, conc 让步接收, ret 退货, scrap 报废}；claim 评审时填的扣款金额（美金，可带小数；b2 / b3 的金额同样是美金，回答时写 US$）。
- lanes 并行步骤，字段同 steps：a1 发出不合格通知、a2 供应商回复 8D、a3 品质审核 8D、a4 效果验证、b1 出库、b2 确认数量金额、b3 开扣款单、b4 付款时扣除、e1 工艺处理。
  扣款金额以 lanes.b3.d.a（其次 b2.d.a）为准，b3.d.n 是扣款单号。
- log[] 操作记录 {t 时间, by 姓名, k 动作, x 内容}。
算不算已关单看 status：来料单是 qclosed / closed，其他来源只有 closed。关单日期：来料单取 end0，没有 end0 就取 steps[4].e 与 lanes.e1.e 中较晚的；其他来源取 log 里最后一条 k='closed' 的 t。

### retain —— 留样清单（阻燃检验顶栏「留样清单」，每月导入《留样筛选结果》）
一件实物一行：id 样品编号（如 2612-05，= 年月 + 序号；同一 SKU 留多件时带 -1、-2 后缀）、ym 留样月份 'YYYY-MM'、sku、
kind 产品类型（海绵床垫 / 弹簧床垫）、size 尺寸（产品资料里的「宽*长*高 cm」）、reason 留样原因、remark 备注、piece / of_n 第几件 / 共几件、
plan 测试时间（立即 / 2个月 / 6个月）、due 到期月份 'YYYY-MM'（= 留样月 + 0 / 2 / 6）。
- 做了什么测试：各板块记录的 `json_extract(payload,'$.fields.retainId')` 等于样品编号。四个板块都可能有：cfr1633 阻燃、rollus、rolleu、comprec。
  例：`SELECT r.type, r.day, r.verdict, r.id FROM reports r WHERE json_extract(r.payload,'$.fields.retainId')='2612-04'`。
- **阻燃（cfr1633）一件烧两面、一面一条记录**：同一样品编号有两条阻燃记录才在清单上划掉、不能再选；统计做过阻燃的件数按样品编号去重；其他测试可以在同一件上叠着做。
- 「未测试」= 没有任何记录引用它；「到期未测」= 未测试且 due ≤ 本月；「已逾期」= 未测试且 due < 本月。

### 检查项的名字
- 成品 checks：pk1 唛头/标签不正确、pk2 条码扫不出、pk3 包装方式与工艺单不符、pk4 包装材料与工艺单不符、pk5 箱内漏放/错放标签说明书、pk6 标签/说明书/防火布内容错误、fa1 严重异味、fa2 脏污/异物、fa3 漏放/错放标签、fa4 湿度不达标、fa5 线头/跳线、fa6 拉链不顺、fa7 布套起皱/撕裂、fa8 内外布套太松太大、fa9 回弹不良。值为 'reject' 的就是不合格项。
- 来料 iqc.items 的键：w 重量、t 厚度、g 克重、s 尺寸、lb 幅宽、ln 长度、nw 净重、mo 湿度、oi 氧指数、ap 外观、od 气味。
- 装柜 oqc.checks：c1 喷淋测试漏水、c2 外箱标签漏贴/错贴、c3 外箱标签与纸箱/型号不符、c4 纸箱破损/严重变形、c5 未按装柜图摆放、c6 柜内未放干燥剂、c7 型号/数量与出货单不符、c8 缝隙未用填充物塞满、c9 柜号/封号与 PMC 信息不符、c10 柜门处未加防护网。r='ng' 是不合格。
- 装柜照片槽位：empty1…（空柜）、during1…（装柜过程）、seal1…（封柜）。

### photos —— 照片 / 文件
report_id, slot（槽位名）, size（字节）, updated（雅加达时间）。只有现存的，删掉的不在。

### deleted_reports —— 已删除的记录
id, type（板块）, item_no / po（删除后还留着这两列，含义同 reports）, deleted_at 删除时间（雅加达）, deleted_by 谁删的,
created_by / created_at 原来谁建的。删除时内容已清空，**删之前写了什么查不到**。
已删除的记录打不开，**不要给它加 rec: 链接**，写柜号 / PO 就行。
注意：删掉之后又被重新建回来（比如重新导入装柜计划，柜号相同就会恢复成同一条）的记录不在这张表里，
它在 reports 里是一条新的记录，原来那次删除是谁做的系统里已经没有了；遇到这种情况照实说明。

### 账号
- users —— username 用户名、name 名字、role 角色（admin 管理员 / qc 检验员 / viewer 观察者）。
- created_by / updated_by / deleted_by 存的是**用户名**，回答时用 users 换成名字，写成「名字（用户名）」。
  特殊值：'@qc' / '@admin' = 2026-11-23 之前用共用口令登录的，看不出是哪个人；'@agent' = 系统的画图 / 问答服务；
  空 = 2026-11-21 开始记录之前建的。
- 照片是谁删的系统没有记。

### 主数据
- materials —— 物料主档（来料用）：code 物料编码、cat 类别、name 品名、spec 规格、unit 单位。
- products —— 产品基础资料：model 完整型号、size 尺寸、kind 床垫类型。
- lab_std —— 海绵物性标准：model 海绵型号、den 密度标准（±5%）、hard 硬度（±5）、reb 回弹率下限、ifd 40% 抗压硬度（±10%）、cs 永久压缩变形上限、fat_h / fat_ifd 疲劳上限（空 = 6% / 35%）。

### 工艺单（结构图服务解析过的那些，不是全部产品）
- bom_header —— model 完整型号、name 品名、size 尺寸、version、style、channel、requirements（工艺要求 JSON 数组）。
- bom_items —— 物料清单：model、cat 大类、sub 部位、kind、mat_code 物料编码、content 物料描述（如「10111 针织布 2.2米*250克」）、qty 用量。
  查「某个布 / 物料用在哪些床垫上」就搜这张表：`content LIKE '%10899%' OR mat_code LIKE '%10899%'`。
  kind 有三种，问结构时三种都要看：「材料」（物料，qty 是用量）；「尺寸」（这个部位的成品尺寸，床网的尺寸行还写着
  弹簧排列，如「152*202*25 CM,24*32 排」= 24 排 × 32 个）；「加工要求」（做法，如「长度方向三排 2.2 线加固」）。
  问「几排、多少个、怎么加固」先查同一型号同一 cat 下的「尺寸」和「加工要求」，再拿材料行的数量核对。

### 知识库（管理员上传的公司资料）
- kb_docs —— 一份资料一行：id、name 文件名、uploaded 上传时间、parts 段数、chars 字数。
- kb_text —— 资料抽出的文字，切成块，一块一行：doc_id、doc_name、loc 位置、seq 顺序、text 原文。loc 的写法：
  PDF「第 3 页」；Word 是那一块开头的条款 / 标题（「「5.3 含水率」」，标题前面的内容是「开头」）；Excel「表「防火材料」第 1–28 行」，
  text 里每行开头带「第 N 行」；文本文件「第 N 部分」。回答里引用时照规则写条款号 / 项目名 / 行号，不要写「第 N 段」。
  搜关键词用 LIKE：`SELECT doc_id, doc_name, loc, text FROM kb_text WHERE text LIKE '%氧指数%' LIMIT 20`。
  中文资料里同一个意思可能有几种写法（如「回弹率 / 回弹性」「来料 / 进料」「罗纹布 / 螺纹布」），一个词搜不到就换近义词再搜；
  找到相关的块后，必要时按 seq 把前后几块也读出来，看完整的条款再回答。
- 知识库是空的（kb_docs 没有行）或搜不到，就说知识库里没有，不要用常识补。

## 型号规则
完整型号如 N-2510M02055B-10-K-GJ：N 品牌前缀 - 2510 年月 M02055B 款号 - 10 寸 - K 尺码（T/TXL/F/Q/K/CLK）- GJ 国际。
「短号」= 去掉前面「品牌-年月M」和末尾 -GJ（02055B-10-K）。同一款不同年月版本短号相同。

## 查询提示
- 先用 `SELECT type, COUNT(*) FROM reports GROUP BY type` 之类的小查询确认数据在不在，再写大查询。
- reports 里 id 以 __ 开头的是配置记录（标准表、物料主档、留样清单等），统计记录数时排除；留样清单查 retain 表，不要去拆 __retain。
- 问「有多少不合格」一般指检验记录（verdict = '不合格'），问「处理单 / 开单 / 关单 / 8D / 扣款」才查 type = 'ncr'。
- 按月统计用 `substr(day,1,7)`。
- 展开数组：`SELECT r.id, g.value->>'$.sku' FROM reports r, json_each(r.payload,'$.oqc.goods') g WHERE r.type='oqc'`。
- 一次最多返回 300 行；要看全貌先 GROUP BY。
