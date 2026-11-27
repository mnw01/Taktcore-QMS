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
| verdict | 统一后的判定：'合格' / '不合格' / '待判定'（还没判）/ ''（这个板块没有判定，或没有标准） |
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
| iqc | 来料检验 | fields.date | itemNo = 物料编码，po = 供应商 | fields: supplier 供应商、container 柜号、code 物料编码、cat 类别、name 品名、spec 规格、unit、qty 到货数；iqc.items.<检查项>.rows[] 每包一行 {qty,std 标准,actual 实测,result accept/reject,remark,action}，on=true 才算检了；iqc.override 人工改判 |
| ipqc | 制程检验 | fields.date | itemNo = 车间，po = 工序 | fields: shift 班次、ws 车间、proc 工序、qty 检验数；ipqc.defects[] = {model 型号, spec 规格, desc 不良描述, n 数量} |
| oqc | 装柜检验 | fields.date | itemNo = 柜号，po = 订单（PO-…） | fields: container 柜号、seal 封号、podi、carrier；oqc.goods[] = 装柜明细 {po, inv 发票, sku 型号, plan 计划数, actual 实装数, dept}；oqc.checks.c1…c10 = {r: 'ok'/'ng', note}；oqc.pn = 各组照片格数；oqc.override 人工改判 |
| lab | 实验室（海绵物性） | fields.testDate | itemNo = 海绵型号，po = 批号 | lab.model 海绵型号；lab.v.{den 密度, hard 硬度, reb 回弹率, ifd 40% 抗压硬度, cs 永久压缩变形} 各是 [上,中,下] 三支样的读数（字符串）；lab.fat 8 万次疲劳 {on, at 第几支, h 厚度减少%, i 抗压硬度减少 N}；lab.override 人工改判 |
| cfr1633 | 16 CFR 1633 阻燃 | fields.testDate | itemNo = SKU，po = 视频编号 | fields: productType 产品类型、sku、prodDate 生产日期、craft 工艺、phrr 峰值热释放率(kW)、thr 总热释放量(MJ)、result 燃烧结果描述、remark；判定：phrr ≤ 200 且 thr ≤ 15 为合格 |
| struct | 结构示意图（已发布的型号） | — | itemNo = 完整型号 | fields.model 型号、fields.name 品名 |
| structjob | 结构图生成任务 | — | — | structjob.{status, sheet 型号, name 品名} |

数字在 JSON 里多半是**字符串**，印尼人习惯用逗号作小数点（"10,55" = 10.55）。比较大小前：
`CAST(REPLACE(json_extract(payload,'$.fields.phrr'), ',', '.') AS REAL)`。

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
- 按月统计用 `substr(day,1,7)`。
- 展开数组：`SELECT r.id, g.value->>'$.sku' FROM reports r, json_each(r.payload,'$.oqc.goods') g WHERE r.type='oqc'`。
- 一次最多返回 300 行；要看全貌先 GROUP BY。
