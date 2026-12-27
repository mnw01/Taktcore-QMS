function fqcShow(view){
  if(view==="form" && isGhost(R)) return;   /* 还没有可打开的报告（见 GHOST） */
  if(view==="form") rowSeen("fqc");
  $(".wrap").hidden = view!=="form";
  $("#frec").hidden = view!=="rec";
  $("#fdash").hidden = view!=="dash";
  $("#frecbtn").classList.toggle("cur", view==="rec"||view==="form");   /* 录入页算在「记录表」底下，各板块一样 */
  $("#fdashbtn").classList.toggle("cur", view==="dash");
  /* 提交是针对"当前打开的那份"，记录表/数据分析这两屏跟屏幕内容对不上。
     打印按钮不用管 —— 它已经挪进 .wrap 里，跟着 .wrap 一起显示/隐藏。 */
  $("#lockbtn").hidden = view!=="form" || isViewer();
  qActsPlace("#facts", view==="rec", view==="form", "#new", "#fe-close");
  backLevel("#back", view==="rec");
  if(view==="rec"){ rangeToday("#frec-date"); frecRender(); }
  if(view==="dash"){ fqcDashDefaultRange(); fqcDashRender(); }
  /* 补拉照片：记录表里点一行是 load(id,true)，跳过了照片。要是接着从这里切回
     录入页（而不是走「查看」），格子会一直空着 —— 这里补上。
     hydratePhotos 自己会先看有没有缺的，不缺就一次 dbGet 直接返回，白调不亏。 */
  if(view==="form" && R && R.id) hydratePhotos(R.id);
}
function frecShow(open){ fqcShow(open?"rec":"form"); }
/* text filters match anywhere in the field, case-insensitive — an exact match
   would make "PO-9001" fail to find itself once you've typed "po-90" */
const frecHas = (v,q) => !q || String(v||"").toLowerCase().includes(q);
async function frecRender(){
  const itemNo=$("#frec-itemNo").value.trim().toLowerCase();
  const desc=$("#frec-desc").value.trim().toLowerCase();
  const mattress=$("#frec-mattress").value;
  const verdict=$("#frec-verdict").value;
  let rows = (await metaAll()).filter(r=>r.type==="fqc");
  /* 先按范围切掉大头，再走其它筛选 —— 日期框是这个窗口的锚点，不是独立条件 */
  rows = rangeFilter("#frec-range","#frec-date",rows,r=>r.inspDate);
  if(verdict) rows = rows.filter(r=>(r.verdict||"accept")===verdict);
  if(itemNo) rows = rows.filter(r=>frecHas(r.itemNo,itemNo));
  if(desc) rows = rows.filter(r=>frecHas(r.desc,desc));
  if(mattress) rows = rows.filter(r=>(r.mattress||"")===mattress);
  /* slashDate() 把 DD/MM/YYYY 转成 YYYY/MM/DD，直接当字符串比就是正确的日期序 */
  recSort(rows, r=>r.inspDate);
  const total = rows.length;          /* 筛完、截断前 —— 小字要报的是这个 */
  rows = rangeCap(rows,"#frec-range");
  rangeNote("#frec-scope","#frec-range","#frec-date",rows.length,total);
  $("#frec-table").innerHTML = !rows.length
    ? '<tbody><tr><td class="frec-empty" colspan="10">没有记录。</td></tr></tbody>'
    : '<thead><tr><th class="seq">序号</th><th>项目编号</th><th>型号</th><th>床垫类型</th><th>PO</th><th>检查日期</th><th>检验员</th><th>判定</th><th>状态</th>'+recHdTh()+'</tr></thead>'+
      '<tbody>'+rows.map((r,i)=>{
        const bad = r.verdict==="reject";
        /* 未提交的是草稿，压暗；已提交的正常。r.locked 来自轻量索引，
           不用为了上个色去读全量记录。 */
        const cls=(rowCur("fqc",r.id,R)?"cur ":"")+(r.locked?"":"draft");
        return '<tr data-row="'+esc(r.id)+'"'+(cls.trim()?' class="'+cls.trim()+'"':'')+
          '><td class="seq">'+(i+1)+'</td>'+
          '<td>'+esc(r.itemNo||"（未填）")+'</td>'+
          '<td>'+esc(r.desc||"—")+'</td>'+
          '<td>'+esc(r.mattress||"—")+'</td>'+
          '<td>'+esc(r.po||"—")+'</td>'+
          '<td>'+esc(recDateTxt(r.inspDate))+'</td>'+
          '<td>'+esc(r.inspector||"—")+'</td>'+
          '<td><span class="frec-badge '+(bad?"no":"ok")+'">'+(bad?"不合格":"合格")+'</span></td>'+
          '<td>'+recStCell(r.id,r.locked,"data-rpt")+'</td><td>'+recHdCell(r.id,bad)+'</td></tr>';
      }).join('')+'</tbody>';
}
$("#frecbtn").addEventListener("click",()=>fqcShow("rec"));
/* 录入页右上角的 ✕：回记录表（2026-10-08 用户要的：记录表 / 数据分析页的 ✕ 去掉，改放在录入页） */
$("#fe-close").addEventListener("click",()=>frecShow(true));
["#frec-itemNo","#frec-desc"].forEach(id=>$(id).addEventListener("input",frecRender));
["#frec-verdict","#frec-mattress"].forEach(id=>$(id).addEventListener("change",frecRender));
rangeWire("#frec-range","#frec-date",frecRender);
$("#frec-clear").addEventListener("click",()=>{
  ["#frec-itemNo","#frec-desc"].forEach(id=>$(id).value="");
  $("#frec-verdict").value=""; $("#frec-mattress").value="";
  /* 「清除筛选」回到默认窗口（当月 + 今天），不是清成空 —— 清成空就又是全量了 */
  $("#frec-range").value="month"; rangeToday("#frec-date", true);
  frecRender();
});
$("#frec-table").addEventListener("click",async e=>{
  const b=e.target.closest("[data-rpt]"); if(!b) return;
  await load(b.dataset.rpt);
  frecShow(false);
});

/* ── 成品检验：数据分析 ───────────────────────────────────────────────
   跟来料检验的数据分析（iqcDashAgg）是同一天加的，但这边按用户的意思做得
   简单很多：区间是预设档位、筛选是品名下拉——跟实验室看板（labRangeOf/
   #ld-range/#ld-model）同一套，不是来料检验那种自选起止日期；也没有按
   类别/供应商的排行表，fqc 没有这两个维度。**筛选用的是品名（data-f="desc"），
   不是项目编号（itemNo）**——同一个项目编号可能对应好几个品名，按品名筛
   才是"这一款东西历史上合格率怎么样"，按项目编号筛出来的是"这一柜"。
   **「检查数量」「不合格数量」= 数报告份数，不是加总 inspQty 字段**——第一版
   把「检查数量」做成了加总每条记录的 Inspection Qty 字段，用户否了："不需要
   批次+检查数量，一张报告就是1个数量，一张不合格报告就是一个不合格数量"，
   即数量单位就是"份"，一份报告=1，不合格的那份也是1，不看报告里的实际件数。
   改完之后不用再逐条 `dbGet()` 读全量了（原来是为了拿 inspQty 字段）——判断
   "是不是真报告、不是+新建 建了没填的空白" 改用跟 `cleanupBlanks()` 同一条
   已有的轻量判据（itemNo/po 任一个有值），meta 里就有，纯读 meta 一次搞定，
   比来料检验那边简单快得多。 */
/* 区间是预设下拉（默认「当月」写在 option 的 selected 上），没有"留空"这回事，
   不用像来料检验那样补默认值。
   2026-08-15 试过改成起止日期两个输入框，用户要求退回下拉。 */
function fqcDashDefaultRange(){}
/* 软硬度分布的档位：**超过**下限才进这一档，等于上限的留在这一档 ——
   6 算 5~6，6.1 才算 6~7（用户 2026-10-03 定的）。两头例外：
   「<5」就是严格小于 5；5 本身没有「超过」谁，归 5~6。
   即 <5 | [5,6] | (6,7] | (7,8] | (8,9] | (9,10]。 */
const FQC_HARD_BINS=[
  {k:"<5",  hi:5}, {k:"5~6", hi:6}, {k:"6~7", hi:7},
  {k:"7~8", hi:8}, {k:"8~9", hi:9}, {k:"9~10",hi:10}
];
/* 返回档位下标；没填 → null；填了但不是数、或者大于 10 / 小于 0 → -1
   （不硬塞进哪一档，单独报个数，免得笔误把分布带歪）。逗号当小数点收，
   印尼那边键盘习惯写 6,5。 */
function fqcHardBin(raw){
  const t=String(raw==null?"":raw).trim().replace(",",".");
  if(!t) return null;
  const v=Number(t);
  if(!isFinite(v) || v<0 || v>10) return -1;
  if(v<5) return 0;
  return FQC_HARD_BINS.findIndex((b,i)=>i>0 && v<=b.hi);
}
async function fqcDashAgg(range,item,mattress){
  const r=labRangeOf(range, dashAnchor("#fd-date"));
  const cutoff=r.from?r.from.getTime():0;
  const upto  =r.to  ?r.to.getTime()  :Infinity;
  /* 品名按**包含**匹配，不是全等 —— 这是个筛选框，打 "K01" 应该把
     所有 K01 开头/含 K01 的型号都算进来 */
  const q=String(item||"").trim().toLowerCase();
  /* 只算已提交（锁定）的 —— 跟首页看板、不合格日历、装柜数据分析同一个口径（用户 2026-10-08
     要求全部统一）。原来草稿也算：当天的记录次日才审核提交，没审的草稿判定还会改，
     成品新建时判定默认「接受」，草稿一多合格率就虚高。草稿照旧在记录表里（置灰）。 */
  let rows=(await metaAll()).filter(m=>m.type==="fqc" && m.locked);
  /* 床垫类型和品名本来就在筛选栏里，但那只能回答"我盯着的这一类怎么样"，
     回答不了"哪一类问题最多" —— 得先猜一个再选一个，猜错了就看不见。
     所以另外按这两个维度各出一张排行表，跟来料的「按类别 / 按供应商」、
     制程的「按工序 / 按型号」一个思路。
     两张表都跟着上面的筛选走（是在筛完的样本里排名，不是全量），否则
     "筛了海绵床垫，下面的表还把弹簧的排进来"会让人以为筛选坏了。 */
  const out={ n:0, badN:0, months:new Map(), byMattress:new Map(), byDesc:new Map(),
              hard:FQC_HARD_BINS.map(b=>({k:b.k,n:0,bad:0})), hardNone:0, hardOut:0,
              items:new Map(), from:null, to:null };
  const bump=(map,key,bad)=>{
    let e=map.get(key); if(!e) map.set(key,e={k:key,n:0,bad:0});
    e.n++; if(bad) e.bad++;
  };
  for(const m of rows){
    const d=parseDMY(m.inspDate);
    if(!d || d.getTime()<cutoff || d.getTime()>=upto) continue;
    if(q && !(m.desc||"").toLowerCase().includes(q)) continue;
    if(mattress && (m.mattress||"")!==mattress) continue;
    if(!(m.itemNo||"").trim() && !(m.po||"").trim()) continue;   /* 空白的"+New"留底，跳过 */
    out.n++;
    if(!out.from||d<out.from) out.from=d;
    if(!out.to  ||d>out.to  ) out.to=d;
    const bad=m.verdict==="reject";
    if(bad) out.badN++;
    const ym=ymOf(d);
    let mo=out.months.get(ym); if(!mo) out.months.set(ym,mo={ym,n:0,bad:0});
    mo.n++; if(bad) mo.bad++;
    bump(out.byMattress,(m.mattress||"").trim()||"（未填）",bad);
    bump(out.byDesc,(m.desc||"").trim()||"（未填）",bad);
    (m.ngItems||[]).forEach(k=>out.items.set(k,(out.items.get(k)||0)+1));
    const hb=fqcHardBin(m.hard);
    if(hb===null) out.hardNone++;
    else if(hb<0) out.hardOut++;
    else { out.hard[hb].n++; if(bad) out.hard[hb].bad++; }
  }
  out.months=[...out.months.values()].sort((a,b)=>a.ym<b.ym?-1:1);
  /* 床垫类型就两三个值，全给；品名可能上百个，只给不良最多的前 15 —— 跟制程
     「按型号」一个口径。并列时用检查数量兜底，不然同为 0 不良的一堆品名顺序
     每次刷新都在变。 */
  const rank=(map)=>[...map.values()].sort((a,b)=>(b.bad-a.bad)||(b.n-a.n)||a.k.localeCompare(b.k,"zh"));
  out.byMattress=[...out.byMattress.values()].sort((a,b)=>(b.n-a.n)||a.k.localeCompare(b.k,"zh"));
  out.byDesc=rank(out.byDesc).slice(0,15);
  /* 不合格项：出现次数多的在前，同次数按检查表里的顺序 */
  out.items=[...out.items.entries()].sort((a,b)=>(b[1]-a[1])||(FQC_ITEM_KEYS.indexOf(a[0])-FQC_ITEM_KEYS.indexOf(b[0])));
  return out;
}
async function fqcDashRender(){
  qWait("#fd-months");
  rangeToday("#fd-date");
  /* 候选来自**已有记录里出现过的品名**，不是整份产品基础资料 —— 基础资料里
     一千多个型号，绝大多数根本没做过成品检验，摆进筛选框只会添乱。 */
  /* 选项也只从已提交的里取，跟下面的统计同一个范围：只在草稿里出现过的品名选了也是空的 */
  FQC_DESCS=[...new Set((await metaAll()).filter(m=>m.type==="fqc" && m.locked)
    .map(m=>(m.desc||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh"));

  $("#fd-kpis").innerHTML='<div class="fd-kpi"><div class="n">…</div><div class="t">读取中</div></div>';
  const a=await fqcDashAgg($("#fd-range").value,$("#fd-item").value,$("#fd-mattress").value);
  const pass=a.n-a.badN;
  $("#fd-kpis").innerHTML=
    '<div class="fd-kpi"><div class="n">'+a.n+'</div><div class="t">检查数量</div></div>'+
    '<div class="fd-kpi'+(a.badN?" bad":"")+'"><div class="n">'+a.badN+'</div><div class="t">不合格数量</div></div>'+
    '<div class="fd-kpi'+(a.badN?"":" good")+'"><div class="n">'+(a.n?pctS(pass,a.n)+"%":"—")+'</div><div class="t">合格率</div></div>';
  $("#fd-scope").textContent = a.n
    ? tr("区间内")+" "+a.n+" "+tr("份已提交的报告，实际数据在")+" "+fmtD(a.from)+" ~ "+fmtD(a.to)
    : tr("该区间没有已提交锁定的记录。");
  const a12=await fqcDashAgg("t12",$("#fd-item").value,$("#fd-mattress").value);
  qTrendDraw($("#fd-months"), q12(a12.months, dashAnchor("#fd-date"), m=>[m.n, m.bad]), "rate", tr("份"));
  qMixDraw($("#fd-mix"), [["合格", a.n-a.badN, "ok"], ["不合格", a.badN, "no"]], tr("份"));

  /* 按床垫类型用条形图而不是表格：只有两三个值，柱子比一张三行的表好读，
     而且跟上面的月度用同一套视觉（绿=合格 红=不合格，右边是数字）。
     柱子的**总长**按检查数量占最大那一类的比例，绿红是这一类内部的构成 ——
     跟月度那张的读法完全一致，不用换脑子。 */
  const maxM=Math.max(1,...a.byMattress.map(x=>x.n));
  $("#fd-mattresses").innerHTML=a.byMattress.map(x=>{
    const j=x.n, okN=j-x.bad, w=j/maxM*100;
    return '<div class="qc-bar"><span class="lab">'+esc(tr(x.k))+'</span>'+
      '<span class="track" style="width:'+w.toFixed(1)+'%">'+
        '<i class="ok" style="width:'+pct(okN,j||1)+'%"></i>'+
        '<i class="no" style="flex:1"></i></span>'+
      '<span class="num">'+okN+' / '+j+'　'+(j?pctS(okN,j)+"%":"—")+'</span></div>';
  }).join("")||'<div class="frec-empty">没有数据。</div>';

  /* 软硬度分布：跟防火「燃烧时间分布」一个画法 —— 灰底细条、蓝色填充，
     条长 = 这一档占**填了软硬度**的份数的比例（没填的不进分母，单独在下面报）。
     右边是份数和占比，数字后面不带「份」字（跟燃烧时间一样，用户 2026-10-05 要求）。六档全列，0 份的也留着，分布图缺档会看错形状。 */
  const hardN=a.hard.reduce((s,x)=>s+x.n,0);
  /* 不合格项分析：只列出现过的项（跟装柜那页一样）。数字 = 判了这一项拒收的报告份数，
     百分比 = 占区间内全部已提交报告的比例；条长按最多的那项比。一份报告可以有好几项，
     所以各项加起来会超过「不合格数量」，而且整体判接受的报告里也可能有个别项拒收 */
  const maxI=a.items.length?a.items[0][1]:1;
  const grp=k=>tr(k.startsWith("pk")?"包装":"外观");
  const full=k=>{ for(const c of CHECKS) for(const r of c[2]) if(r[0]===k) return LANG==="en" ? tr(r[2]) : LATIN ? r[1] : r[2]; return k; };
  $("#fd-items").innerHTML = !a.items.length
    ? '<div class="frec-empty">'+esc(tr("没有不合格项。"))+'</div>'
    : a.items.map(([k,n])=>
        '<div class="fd-dist-item" title="'+esc(full(k))+'"><span>'+esc(grp(k)+" · "+tr(FQC_ITEM_SHORT[k]||k))+'</span>'+
          '<span class="track"><span class="fill ng" style="width:'+Math.round(n/maxI*100)+'%"></span></span>'+
          '<span class="num">'+n+' '+esc(tr("份"))+'　'+(a.n?pctS(n,a.n)+"%":"—")+'</span></div>'
      ).join("");
  $("#fd-hard").innerHTML = !hardN
    ? '<div class="frec-empty">'+esc(tr("没有数据。"))+'</div>'
    : a.hard.map(x=>
        '<div class="fd-dist-item"><span>'+esc(x.k)+'</span>'+
          '<span class="track"><span class="fill" style="width:'+Math.round(x.n/hardN*100)+'%"></span></span>'+
          '<span class="num">'+x.n+'　'+pctS(x.n,hardN)+'%</span></div>'
      ).join("");
  const hn=[];
  if(a.hardNone) hn.push(a.hardNone+" "+tr("份未填软硬度"));
  if(a.hardOut)  hn.push(a.hardOut+" "+tr("份填写的数值不在 0~10 范围内，未计入"));
  $("#fd-hardnote").textContent=hn.join("　·　");
  $("#fd-hardnote").hidden=!hn.length;

  /* 品名可能上百个，条形图铺不下，仍旧用表 */
  $("#fd-descs").innerHTML = !a.byDesc.length
    ? '<tbody><tr><td class="frec-empty" colspan="4">没有数据。</td></tr></tbody>'
    : '<thead><tr><th>型号</th><th class="num">检查数量</th>'+
      '<th class="num">不合格</th><th class="num">不良率</th></tr></thead><tbody>'+
      a.byDesc.map(x=>{
        const rate=x.n?pct(x.bad,x.n):null;
        return '<tr><td>'+esc(x.k)+'</td>'+
          '<td class="num">'+x.n+'</td>'+
          '<td class="num">'+x.bad+'</td>'+
          '<td class="num'+(rate!=null&&rate>5?" warn":"")+'">'+(rate!=null?rate.toFixed(1)+"%":"—")+'</td></tr>';
      }).join('')+'</tbody>';
  fqSpcRender();
}
$("#fdashbtn").addEventListener("click",()=>fqcShow("dash"));
rangeWire("#fd-range","#fd-date",fqcDashRender);
$("#fd-mattress").addEventListener("change",fqcDashRender);
/* ── 数据分析的「清除筛选」：四个板块各一个 ──────────────────────────
   口径跟记录表那几个一致 —— **回到打开这一屏时的默认状态，不是清空**。
   区间清空了等于"全部"，几万条一次摊开，那不是用户点这个按钮想要的。
   各板块的默认不一样，所以没法抽成一个公共函数：成品/实验室是「当月」
   （下拉的 selected 项），来料/制程是「最近 30 天」的起止日期。 */
$("#fd-clear").addEventListener("click",()=>{
  $("#fd-range").value="cur"; $("#fd-item").value=""; $("#fd-mattress").value="";
  rangeToday("#fd-date", true);
  fqcDashRender();
});
/* 品名是输入框了：边打边筛。防抖 250ms，不然一千条记录每敲一下都要重算一遍。
   pmpick 是从建议里选中，那一下要立刻算。 */
let fdItemTimer=null;
$("#fd-item").addEventListener("input",()=>{
  clearTimeout(fdItemTimer); fdItemTimer=setTimeout(fqcDashRender,250);
});
$("#fd-item").addEventListener("pmpick",()=>{ clearTimeout(fdItemTimer); fqcDashRender(); });

/* ── 成品：SPC 控制图（2026-12-19）──────────────────────────────────
   两张，面板里切换：
   · 每周拒收比例（p 图）：一周（周一至周日）一个点 = 拒收份数 / 已提交份数。平均每周只有一两份拒收，
     控制限按二项分布精确算（spcPExact），只判变坏的方向；跟着页面顶部的型号、床垫类型筛选走；
   · 单件净重（I-MR）：每份报告抽检那一件的净重，一个型号一张；没有规格限，只看过程稳不稳。
     净重在 meta 索引里（META_VER 9），不用逐条读记录。 */
const fqWeekOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()-((d.getDay()+6)%7));
async function fqSpcRender(){
  const host=$("#fd-spc"); if(!host) return;
  host._spcRender=fqSpcRender;
  const seq=(host._seq=(host._seq||0)+1);
  let rows=[]; try{ rows=(await metaAll()).filter(m=>m.type==="fqc" && m.locked); }catch(e){}
  if(seq!==host._seq) return;
  const w=labRangeOf($("#fd-range").value, dashAnchor("#fd-date"));
  const toT=w.to ? w.to.getTime() : Infinity;
  const q=String($("#fd-item").value||"").trim().toLowerCase(), mat=$("#fd-mattress").value;
  rows=rows.filter(m=>{
    if(!(m.itemNo||"").trim() && !(m.po||"").trim()) return false;
    const d=parseDMY(m.inspDate); if(!d || d.getTime()>=toT) return false;
    if(q && !(m.desc||"").toLowerCase().includes(q)) return false;
    if(mat && (m.mattress||"")!==mat) return false;
    m._d=d; return true;
  });
  const kind=spcSv("#fd-spc-kind")||"p";
  $("#fd-spc-descw").hidden = kind!=="nw";

  if(kind==="p"){
    const wk=new Map();
    rows.forEach(m=>{
      const mo=fqWeekOf(m._d), k=mo.getTime();
      let e=wk.get(k); if(!e) wk.set(k, e={mo, n:0, x:0});
      e.n++; if(m.verdict==="reject") e.x++;
    });
    /* 窗口按「这一周的周日」比：跨区间起点的那一周算在区间里 */
    const all=[...wk.values()].sort((a,b)=>a.mo-b.mo).map(e=>({t:e.mo.getTime()+6*864e5, d:e.mo, mo:e.mo, n:e.n, x:e.x, v:e.x/e.n}));
    const win=spcWindow(all, w.from), P=win.pts;
    if(P.length<SPC_FLOOR) return spcEmpty(host, spcFew());
    const s=spcPExact(P.map(p=>p.x), P.map(p=>p.n));
    const v=P.map(p=>p.v), flags=spcRules(v, s.cl, s.ucl, s.lcl, true);
    const f=x=>(x*100).toFixed(1)+"%";
    const X=P.reduce((a,p)=>a+p.x,0), N=P.reduce((a,p)=>a+p.n,0), nBad=flags.filter(x=>x.length).length;
    P.forEach((p,i)=>{
      const su=new Date(p.mo.getFullYear(), p.mo.getMonth(), p.mo.getDate()+6);
      p.tip='<b>'+esc(fmtD(p.mo))+' ~ '+esc(fmtD(su))+'</b><br>'+
        esc(tr("已提交"))+' '+p.n+' '+esc(tr("份"))+P_COMMA+esc(tr("拒收"))+' '+p.x+' '+esc(tr("份"))+'<br>'+
        esc(tr("拒收比例"))+' <b>'+esc(f(p.v))+'</b>'+(LANG==="en" ? '<br>'+esc("Out of control if ≥ "+s.uk[i]+" rejected reports this week") : '　'+esc(tr("本周达到"))+' '+s.uk[i]+' '+esc(tr("份即为异常")));
    });
    return spcDraw(host, {
      pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, fmt:f, flags, up:true, floor0:true,
      stats:spcStats([
        ["点数", P.length+" "+tr("周")],
        ["平均拒收比例", f(s.cl)],
        ["合计", X+" / "+N+" "+tr("份")],
        ["异常点", String(nBad), nBad?"bad":"good"]
      ]),
      note:spcExtNote(win, tr("周"))+tr("每周拒收份数较少，控制限按二项分布精确计算，不采用 ±3σ 近似；只判拒收比例升高的方向。拒收比例很低时控制下限为 0，图上只能看出变差。")
    });
  }

  /* 单件净重：型号候选 = 截止日之前有 8 份以上净重的型号，按份数从多到少 */
  const cnt=new Map();
  rows.forEach(m=>{ if(lnum(m.nw)>0){ const k=(m.desc||"").trim(); if(k) cnt.set(k,(cnt.get(k)||0)+1); } });
  const descs=[...cnt.entries()].filter(e=>e[1]>=SPC_FLOOR).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(e=>e[0]);
  const sel=$("#fd-spc-desc");
  let cur=sel.value; if(!cnt.has(cur) || cnt.get(cur)<SPC_FLOOR) cur=descs[0]||"";
  sel.innerHTML=descs.map(k=>'<option value="'+esc(k)+'">'+esc(k)+P_LP+cnt.get(k)+P_RP+'</option>').join("")||'<option value="">—</option>';
  sel.value=cur;
  if(!cur) return spcEmpty(host, tr("没有净重记录达到")+" "+SPC_FLOOR+" "+tr("份的型号。"));
  const all=rows.filter(m=>(m.desc||"").trim()===cur && lnum(m.nw)>0)
    .map(m=>({t:m._d.getTime(), d:m._d, v:lnum(m.nw), po:m.po||"", u:m.updatedAt||0}))
    .sort((a,b)=>a.t-b.t||a.u-b.u);
  const win=spcWindow(all, w.from), P=win.pts;
  if(P.length<SPC_FLOOR) return spcEmpty(host, cur+P_COLON+spcFew());
  const v=P.map(p=>p.v), s=spcIMR(v, true), flags=spcRules(v, s.cl, s.ucl, s.lcl, false);
  const dec=spcDec(s.sigma), f=x=>x.toFixed(dec);
  const nBad=flags.filter(x=>x.length).length+s.mr.filter(x=>x!=null && x>s.mrUcl+1e-12).length;
  P.forEach(p=>{
    p.tip='<b>'+esc(spcTipDate(p.d))+'</b>'+(p.po?' · PO '+esc(p.po):'')+'<br>'+esc(tr("净重"))+' <b>'+esc(f(p.v))+'</b> kg';
  });
  spcDraw(host, {
    pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, fmt:f, flags, floor0:true,
    mr:{v:s.mr, bar:s.mrBar, ucl:s.mrUcl},
    stats:spcStats([
      ["点数", P.length+" "+tr("份")],
      ["中心线", f(s.cl)+" kg"],
      ["控制限", f(s.lcl)+" ~ "+f(s.ucl)],
      ["σ", f(s.sigma)],
      ["异常点", String(nBad), nBad?"bad":"good"]
    ]),
    note:spcExtNote(win, tr("份"))+tr("净重没有标准要求，此图只判断过程是否稳定；出现异常点时，请先复秤确认。")
  });
}

/* Export / Import (single-report JSON with base64 photos) lived here until
   2026-08-01. They were written for the Claude artifact host, whose
   window.claude.downloads saved the file; the self-hosted page has no such API,
   so Export fell back to dumping several MB of base64 into the clipboard —
   useless on the phones this runs on. Moving a report between devices is the
   sync backend's job now, and the server holds the copy of record. */
/* 两个板块各有一份 objectURL 表（成品 urls / 装柜 OQ_URLS），一起收。
   原来只收了成品那份。OQ_URLS 在这行下面才声明，但回调是卸载时才跑的，
   那会儿早初始化完了。 */
window.addEventListener("beforeunload",()=>{
  [urls,OQ_URLS].forEach(m=>Object.keys(m).forEach(k=>{ if(m[k]) URL.revokeObjectURL(m[k]); }));
});

