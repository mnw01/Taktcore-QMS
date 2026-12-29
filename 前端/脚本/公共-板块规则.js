/* ── 板块规则 ──────────────────────────────────────────────────────────
   建索引（metaOf）、判断空记录（isBlankReport / cleanupBlanks）、同步（pullAll）、上传照片、页面切换、
   首页统计、搜索、启动、切换淡入、记录表的高度和点选、从问答里打开记录、同步前后、多标签页这几处共用代码原来各写着一串「来料怎样、装柜怎样」，加板块要逐处补，漏一处就出事
   （2026-09-08 公告被当空记录删掉）。
   现在每个板块把自己的规则写在 xx-板块规则.js 里，共用代码只管读。加板块 = 加一个这样的文件，
   并在 frontend-source.js 里跟其他板块规则排在一起（排错位置构建会中断；服务端另要登记 SYNC_TYPES，见 docs/开发指南.md 4.7）。
   还没收进来、加板块时要另外补的：侧边栏、按角色藏的按钮（ADMIN_ONLY / VIEWER_HIDE）。

   boardRules({
     types:{ 记录类型:{
       index(m,r,f)  往索引行 m 上补本板块的字段（r 整条记录，f = r.fields）。改了要把 META_VER 加 1
       auto:[…]      建记录时自动填上的字段，有值证明不了人用过
       copyNo:true   itemNo / po 是别的字段抄过来的，有值证明不了人用过
       notReport:true 不是检验报告：不进首页统计、最近的报告，永远不当空记录清掉
       photos:true   照片满 7 天可以只留服务器那份（见 cleanupOldPhotos）
       hollow(m)     本机这份只剩空壳，要重新下载（m = 索引行）
       push(rec)     上传前后另有规矩的（处理单只发自己做的操作）。返回 null = 这一轮不传；不然返回：
                       waits(slot) 这一格先不传 · body(pay) 改要上传的内容，返回随记录另带的键 ·
                       saved(res) 服务端收下了，返回 false = 按普通记录处理 · done 服务端回来的已经接住 ·
                       apply(cur) 把服务端回来的写进本机这条 · edited 这次真有要传的 · refused() 没通过的原因
       adopt(rec,base)  整条换成服务端那份之后，还要从本机原来那份（base）留下什么
       ——首页、搜索（m = 索引行，f = 字段或索引行）——
       day:"…"       检验日期是哪个字段，不写就是 date
       ng(m)         这条合不合格，不写就看 verdict 是不是 reject
       ngOf(metas)   索引行里判不出、要读记录的：返回不合格的那几条的 id（Set）
       noStats:true  不进首页的检验统计和不合格日历（「最近的报告」照样有）
       pieces(m)     合格率按件算的：返回 { qty 检查数量, bad 不良数量 }
       name(t) icon(t,sw)  不在「公共-板块清单」里的，叫什么、用哪个图标
       label(f)      「最近的报告」里显示的名字，不写就是 itemNo · po
       title(m)      搜索结果的标题由哪几项拼成，不写就跟 label 一样
       rpt:{ of(r), base(r), next(no) }  报告编号存在哪、默认编号、重了的下一个；提交时先定编号再锁（见 rptNoLock）
       viewer:true   观察者的个人账号也能填、能传（别的类型观察者一条都不推，见 runSync）
       openRec(id,t) 从搜索、问答里打开这一条，不在「公共-板块清单」里的必写
       find(m)       搜索结果整条自己写：{ name, title, day, st 状态, extra 补充说明, vals, more 另外也能搜到的字 }
     } },
     keys:[…]        数据存在记录的哪几个键里，随记录一起上传
     open:()=>…      现在开着的那条
     box:"#…"        这个板块的页面
     slot(s)         重画照片格 s。写了它，才会往开着的那条里补照片
     photoList(rec)  服务器的照片清单到了之后，还要做什么
     screens:{ 地址:{      地址 = 网址 #/ 后面那一段，几个板块共用一个页面的各写一项
       view:"#…"     录入 / 明细屏；切走时它开着，回来就回到这一屏
       cur:()=>…     这一屏开着的那条，不写就是 open
       enter(id)     打开板块，id = 直接打开哪条（「公共-板块清单」里的板块）
       land(m)       打开网站时地址就是它：读库之前先露出哪一屏（跟 enter 落在同一屏，不然会闪）。m = 清单里那一项；清单里的必写
       go(地址,back) 同上，不在清单里的板块，自己收起别的页面。back = { view, id … }，见 snapView
       on:()=>…      几个板块共用页面时，现在画的是不是它
       snap:()=>…    离开时停在哪一屏，不写就看 view 开没开着；没有 view 的不记
       ready()       页面还没画过、不能直接露出来的返回 false
       alt:"#…"      snap 记的不是某一条记录时，看哪一屏开没开着
       keepCur:true  不改「当前板块」（CURRENT）
       resumed()     回到原来那一屏之后还要做什么
       tabs:true     它的标签页也能搜到
       bar()         标签还没画的先画出来
       noTab(x)      标签 x 现在用不上，不写就看它藏没藏起来
     } },
     badge:"#…"      顶栏的上传状态（云图标）
     reopen(rec)     开着的那条在本机库里换过了（另一个标签页存的、服务端盖下来的）：重读重画。不写就不跟
     synced(pushed)  每次同步、或收到通知拉完之后做一次。pushed = 这一轮也推过本机的改动
     clock(now)      读索引时服务器现在几点
     lost:{ 原因:"…" }  本机的改动没存上去的原因，接在记录名后面的那半句（原因由 push 的 refused 给出）
     boot(metas)     打开网站、索引读好之后做一次（metas = 全部索引行）
     list:"#…"       记录表那一屏；切到这个板块时等它画好再淡入
     drawn(v,ok)     算不算画好另有规矩的。v = 露着的记录表（没有是 null），ok = 有表身或没有表可等
     live:[{ view, on, types(), span(), note, draw(), once }]  直接读服务器的那几屏：on 用哪个开关、读哪几类、哪一段日期、
                     在哪个标题旁边写说明、读完怎么重画；once = 打开时换一次，之后不自己跳（数据分析）。见「同步-直接读取」
     fit:[…]         要按屏幕高度收住的表格框，见「公共-记录表高度」
     row:{ table, lock, load(id), key() }   记录表点一行就载入：哪张表、哪个提交按钮、怎么载入、记在哪个板块名下，见 wireRowMark
     used(rec)       fields 以外，有没有人填过的内容
     pulled(rec,on,mark)  同步拉回一条之后：on(X) = 正开着的 X 就是这条、而且没有待写的改动；要重画的记在 mark 上
     redraw(mark)    这一轮拉完之后重画，只在 mark 有记号时动
   })
   这些文件排在最前面，里面用到的变量和函数大多在后面才定义 —— 只能写在函数里，不能当场取值。 */
const RULES=[], TYPE_RULE=Object.create(null), SCREENS=Object.create(null);
function boardRules(b){
  RULES.push(b); Object.assign(TYPE_RULE, b.types);
  for(const k in b.screens||{}) SCREENS[k]=Object.assign({ box:b.box, cur:b.open }, b.screens[k]);
}
/* 认不出的类型拿到空规则：没有自动字段 = 任何字段有值都保护住，宁可不清也不误删 */
const typeRule  = type => TYPE_RULE[type] || {};
const typesWith = key  => Object.keys(TYPE_RULE).filter(t=>TYPE_RULE[t][key]);
/* 各板块现在开着的那几条 */
const openRecs  = ()   => RULES.map(b=>b.open && b.open()).filter(Boolean);
/* 人正在看这个板块的录入页 */
const inEntry   = b    => !!b.box && !$(b.box).hidden && Object.values(b.screens||{}).some(s=>s.view && !$(s.view).hidden);
/* 有照片格的板块里，正开着这条记录的：[板块规则, 记录] */
const photoOpen = id   => RULES.filter(b=>b.slot).map(b=>[b,b.open()]).filter(([,o])=>o && o.id===id);
/* 这类记录叫什么（没译的中文；认不出是空的）、用哪个图标 */
const typeName  = t    => { const n=typeRule(t).name; return n ? n(t) : (moduleById(t)||{}).zh||""; };
const typeIcon  = (t,sw) => { const i=typeRule(t).icon; return i ? i(t,sw) : micon(t,sw); };
