/* ── 板块规则 ──────────────────────────────────────────────────────────
   建索引（metaOf）、判断空记录（isBlankReport / cleanupBlanks）、同步（pullAll）三处共用代码
   原来各写着一串「来料怎样、装柜怎样」，加板块要逐处补，漏一处就出事（2026-09-08 公告被当空记录删掉）。
   现在每个板块把自己的规则写在 xx-板块规则.js 里，共用代码只管读。加板块 = 加一个这样的文件，
   并在 frontend-source.js 里跟其他板块规则排在一起（排错位置构建会中断；服务端另要登记 SYNC_TYPES，见 README）。
   保存、上传照片、多标签页那几处还各自列着「现在开着的那条」（搜 [R,），加板块时也要补。

   boardRules({
     types:{ 记录类型:{
       index(m,r,f)  往索引行 m 上补本板块的字段（r 整条记录，f = r.fields）。改了要把 META_VER 加 1
       auto:[…]      建记录时自动填上的字段，有值证明不了人用过
       copyNo:true   itemNo / po 是别的字段抄过来的，有值证明不了人用过
       notReport:true 不是检验报告：不进首页统计、最近的报告，永远不当空记录清掉
       photos:true   照片满 7 天可以只留服务器那份（见 cleanupOldPhotos）
       hollow(m)     本机这份只剩空壳，要重新下载（m = 索引行）
     } },
     keys:[…]        数据存在记录的哪几个键里，随记录一起上传
     open:()=>…      现在开着的那条
     used(rec)       fields 以外，有没有人填过的内容
     pulled(rec,on,mark)  同步拉回一条之后：on(X) = 正开着的 X 就是这条、而且没有待写的改动；要重画的记在 mark 上
     redraw(mark)    这一轮拉完之后重画，只在 mark 有记号时动
   })
   这些文件排在最前面，里面用到的变量和函数大多在后面才定义 —— 只能写在函数里，不能当场取值。 */
const RULES=[], TYPE_RULE=Object.create(null);
function boardRules(b){ RULES.push(b); Object.assign(TYPE_RULE, b.types); }
/* 认不出的类型拿到空规则：没有自动字段 = 任何字段有值都保护住，宁可不清也不误删 */
const typeRule  = type => TYPE_RULE[type] || {};
const typesWith = key  => Object.keys(TYPE_RULE).filter(t=>TYPE_RULE[t][key]);
/* 各板块现在开着的那几条 */
const openRecs  = ()   => RULES.map(b=>b.open && b.open()).filter(Boolean);
