/* ── 一级：模块首页 + 路由 ────────────────────────────────────────── */
function resetToBlank(){
  Object.keys(urls).forEach(k=>setURL(k,null));
  R=blank(); paintAll();
}
/* 本机这个板块一份报告都没有：垫一份不入库的空白，停在记录表（见 GHOST） */
function fqcNone(){
  resetToBlank(); ghost(R);
  frecShow(true);
}
function renderCards(rows){
  const host=$("#modcards"); host.innerHTML="";
  MODULES.forEach(m=>{
    const n=ofModule(rows,m.id).length;
    const b=el("button","mcard"+(m.ready?"":" off"));
    b.type="button";
    /* 文字包一层 .mtx —— 它要 z-index 才能压在水印上面（见样式表里那段注释） */
    b.innerHTML='<span class="mtx">'+
      '<span class="zh">'+esc(m.zh)+'</span>'+
      '<span class="en">'+esc(m.en)+'</span>'+
      /* 说明只占一行，放不下的显示「…」，完整内容放在悬停提示里 */
      '<span class="desc" title="'+esc(m.desc)+'">'+esc(m.desc)+'</span>'+
      '<span class="foot"><span class="cnt">'+
        (!m.ready ? tr("尚未配置") : n+" "+tr("份记录"))+'</span>'+
      '<span class="go">'+(m.ready?tr("进入 →"):tr("待添加"))+'</span></span></span>'+
      '<span class="mwm">'+micon(m.id,1.1)+'</span>';
    b.addEventListener("click",()=>{
      if(m.ready) location.hash="#/"+m.id;
      else toast("「"+m.zh+"」"+tr("尚未开放"));
    });
    host.appendChild(b);
  });
}
/* ── 首页：不合格日历 ──────────────────────────────────────────────
   只回答一件事：**哪天出了问题**。不体现「哪天忙」—— 评审明确不要。
   所以格子只按当天的**不合格报告份数**上色，没问题的日子（不管查了多少份）
   一律是底色。

   口径：
   · 按**检验日期**落格，不按 updatedAt —— 改一下旧报告不该让它在今天那格亮起来。
     各板块字段名不同（成品 inspDate / 实验室·防火 testDate / 其余 date），都是
     DD/MM/YYYY；没填日期的退回 updatedAt。
   · 只算**已提交锁定**的 —— 没锁的还在改，判定随时会变。
   · 什么叫不合格，全部沿用各板块自己的判定（含人工改判）：
       成品 / 来料 / 装柜  meta.verdict === "reject"
       防火               meta.ftVerdict === "不合格"
       制程               不良率 bad / qty > 5%，跟记录表变红同一条线（用户 2026-10-06
                          定的；原来是 bad > 0，一件不良就算，日历会红一大片）。
                          没填检查数量的不算 —— 算不出不良率。
       实验室             labVerdict(记录) === "不合格"
   · 实验室**不走索引**：它的判定要用标准表（LAB_STD），而标准表开机时是空的、
     进实验室板块才加载。把判定塞进 metaOf 的话，开机重建索引那一刻会全部判成
     「未判定」，不合格就漏了。所以这里只取窗口内、已锁的实验室记录，先确保
     标准表加载，再用 labVerdict 现判；结果按 id+updatedAt 缓存，60 秒一次的
     刷新不会每次都重读。
   · 2026-12-18 起所有角色都同步全部板块，看到的都是全厂。 */
/* 显示多少周：按卡片宽度算，让每格的间距稳定在 ~17px（格子 ~14px）。
   日历是整行的，电脑上宽到能放满一年（52 周），越窄周数越少，最少一个季度。
   写死周数的话，整行宽度下格子会被撑到 30 多 px，手机上又挤成 5px。
   放满一年以后还更宽（浏览器缩小、超宽屏）：格子封顶 22px（见 .hh-grid），不再变大，
   改成往前多显示几周把卡片铺满（用户 2026-12-09 选的，原来格子会越缩越大），最多三年。
   27 寸 1920 宽、缩放 100% 时算出来不到 52 周，照旧是一年。 */
const HEAT_PITCH=17, HEAT_MIN_WEEKS=13, HEAT_MAX_WEEKS=52;
const HEAT_CELL_MAX=22, HEAT_GAP=3, HEAT_WIDE_MAX_WEEKS=156;
function heatWeeks(host){
  const narrow=matchMedia("(max-width:760px)").matches;
  /* 卡片左右内边距 36；宽屏时右边还有板块分布那一栏（250 + 间距 24 + 内衬 22）；
     网格自己还有 20px 的星期列 */
  const gridW=(host.clientWidth||600) - 36 - (narrow?0:296) - 20;
  const base=Math.max(HEAT_MIN_WEEKS, Math.min(HEAT_MAX_WEEKS, Math.floor(gridW/HEAT_PITCH)));
  return Math.max(base, Math.min(HEAT_WIDE_MAX_WEEKS, Math.floor(gridW/(HEAT_CELL_MAX+HEAT_GAP))));
}
/* 日历第一格是哪天：最后一列是本周，周一在上；往回数 weeks 列（按宽度算出来的） */
function heatStart(weeks){ const d=new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()-((d.getDay()+6)%7)-(weeks-1)*7); return d; }
/* 选中的月份 "YYYY-M"（月从 1 起）或某一天 "YYYY-M-D"；null = 当月。
   点月份标签选整月，点格子选那一天（用户 2026-10-04 要的：原来点格子也是选整月）。
   只在停留在首页时保持（60 秒的自动刷新不会冲掉它）；进板块再回来、或者刷新
   页面，都回到当月 —— showHome() 里清掉（评审要的）。 */
let HEAT_SEL=null;
let HEAT_LAST_ROWS=null;
const LAB_NG_CACHE=new Map();   /* id -> {u:updatedAt, bad:boolean} */
let HEAT_SEQ=0;
let HEAT_DREW=false;   /* 进首页时日历流式出现一次；showHome 清掉，见 .hh-anim */
const reportDate=m=>parseDMY(m[typeRule(m.type).day||"date"]);      /* 表上填的日期，没填是 null */
function reportDayOf(m){
  const d = reportDate(m) || (m.updatedAt ? new Date(m.updatedAt) : null);
  return d && !isNaN(d) ? d : null;
}
/* 进不进首页的检验统计：配置记录、滚压 / 压缩恢复测试不进 */
const inStats=m=>{ const r=typeRule(m.type); return !r.notReport && !r.noStats; };
/* 看索引行判合不合格；实验室要读记录才判得出，走 ngIdsOf */
function metaIsNg(m){ const ng=typeRule(m.type).ng; return ng ? ng(m) : m.verdict==="reject"; }
/* 这些记录里不合格的 id。各板块怎么判见各自的规则 */
async function ngIdsOf(metas){
  const out=new Set();
  for(const t of typesWith("ngOf")) (await typeRule(t).ngOf(metas.filter(m=>m.type===t))).forEach(id=>out.add(id));
  metas.forEach(m=>{ if(!typeRule(m.type).ngOf && metaIsNg(m)) out.add(m.id); });
  return out;
}
/* 实验室判定缓存存到本机（2026-10-07）。原来只在内存里，刷新一次就空了：首页的
   日历、近一年合格率得把窗口里上千条实验室记录逐条从本机数据库读出来重判，
   慢电脑上要好几秒，侧边栏的不合格角标就跟着等（用户报「刷新后角标要等很久」）。
   缓存挂在标准表的指纹上：标准表一变（改了标准、同步拉下来新的），整份作废重判；
   单条记录改过（updatedAt 变了）就只重判那一条。没有标准表时照旧不进缓存。 */
const LAB_NG_KEY="qc-lab-ng2";      /* 判定规则改过就换个名字，不然沿用旧规则判出来的缓存 */
let LAB_NG_SIG=null, LAB_NG_SAVE=0;
/* 同一时刻几路都要同一条的判定（日历、近一年走势、同步后又重画一遍）时只读一次 */
const LAB_NG_FLIGHT=new Map();
/* 指纹每次都重算，不能只比数组引用：标准表编辑器是原地改 LAB_STD 的
   （push / splice / LAB_STD[i][k]=…）。标准表就几十行，算一次可以忽略 */
function labNgSync(){
  const sig=LAB_STD.length ? hash36(JSON.stringify(LAB_STD)) : "";
  if(sig===LAB_NG_SIG) return;
  LAB_NG_CACHE.clear(); LAB_NG_SIG=sig;
  if(!sig) return;
  try{
    const p=JSON.parse(localStorage.getItem(LAB_NG_KEY)||"null");
    if(p && p.sig===sig && p.m) for(const id in p.m) LAB_NG_CACHE.set(id,{u:p.m[id][0],bad:!!p.m[id][1]});
  }catch(e){}
}
function labNgPersist(){
  clearTimeout(LAB_NG_SAVE);
  LAB_NG_SAVE=setTimeout(()=>{
    try{
      /* 只增不减的话几年下来会越攒越大：超过 6000 条就只留最近改过的 6000 条
         （首页最多看一年，一年的实验室记录远到不了这个数），被挤掉的下次用到再判 */
      if(LAB_NG_CACHE.size>6000){
        const keep=[...LAB_NG_CACHE].sort((a,b)=>b[1].u-a[1].u).slice(0,6000);
        LAB_NG_CACHE.clear(); keep.forEach(([id,v])=>LAB_NG_CACHE.set(id,v));
      }
      const m={}; LAB_NG_CACHE.forEach((v,id)=>{ m[id]=[v.u, v.bad?1:0]; });
      localStorage.setItem(LAB_NG_KEY, JSON.stringify({sig:LAB_NG_SIG, m}));
    }catch(e){}
  },500);
}
async function labNgOf(metas){
  /* ⚠ **不要调 loadLabStd()**。本机没有标准表时它会把内置种子写进去、时间戳是
     「现在」、再排一次同步 —— 同步是后写的赢，等于拿出厂默认值覆盖服务器上
     真正的标准表。进实验室板块时调它没事（那时同步早跑过了），首页却是开机
     第一屏，标准表多半还没拉下来。所以这里只读：有就用，没有就只认人工改判，
     而且**不进缓存**，等同步把标准表带下来，下一轮刷新再判。 */
  if(!LAB_STD.length){
    try{ const s=await dbGet(LAB_STD_ID); if(s && Array.isArray(s.std) && s.std.length){ LAB_STD=s.std; LAB_STD_SEEDED=false; } }catch(e){}
  }
  labNgSync();
  const haveStd=LAB_STD.length>0, sig=LAB_NG_SIG;
  /* 命中的直接用；没命中（或记录改过）的才去读。原来 out 是拿缓存里所有 bad 先填，
     记录改过、现在合格了的那条也会留在 out 里 —— 一并改掉 */
  const out=new Set(), miss=[];
  for(const m of metas){
    const c=LAB_NG_CACHE.get(m.id);
    if(c && c.u===m.updatedAt){ if(c.bad) out.add(m.id); }
    else miss.push(m);
  }
  if(!miss.length) return out;
  let added=0;
  await withPool(miss, 8, async m=>{
    const k=m.id+"|"+m.updatedAt+"|"+sig;
    let p=LAB_NG_FLIGHT.get(k);
    if(!p){
      p=(async()=>{ try{ const r=await dbGet(m.id); return !!(r && r.lab && labVerdict(r)==="不合格"); }catch(e){ return false; } })();
      LAB_NG_FLIGHT.set(k,p); p.then(()=>LAB_NG_FLIGHT.delete(k));
    }
    const bad=await p;
    if(bad) out.add(m.id);
    if(haveStd && LAB_NG_SIG===sig){ LAB_NG_CACHE.set(m.id,{u:m.updatedAt,bad}); added++; }
  });
  if(added) labNgPersist();
  return out;
}
/* 侧边栏的不合格角标（「不合格日历」+ 各板块）= 前一天的不合格份数（用户 2026-10-07：
   每天一看就知道昨天有几份要处理；原来是本月累计，越到月底越大、看不出新增）。
   前一天一条记录都没有（周日、放假，草稿也算记录）就再往前找，最多 7 天 —— 不然周一
   看到的永远是周日的 0，周六的不合格就漏过去了。口径跟日历一样：已提交、按检验日期。
   **单独成一个函数**：原来是日历（renderHeat）顺带算的，刷新时停在记录表 / 数据分析，
   首页那段根本不跑，角标要点一下首页才出来（用户报的）。现在开机算一次、每次同步完
   算一次、首页画日历时也走这里。只看那一天，实验室记录也只读那天的几条，很轻。 */
let SIDE_NG_SEQ=0;
async function sideNgRefresh(rows){
  const seq=++SIDE_NG_SEQ;
  if(!rows){ try{ rows=await metaAll(); }catch(e){ return; } }
  const key=d=>d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate();
  const now=new Date(), today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  /* 「那天上没上班」看**有没有记录**（草稿也算），数不合格只数**已提交**的。
     2026-10-08 改：原来上没上班也按已提交的看 —— 可当天的记录要第二天才审核提交，
     8 号早上 7 号一份都还没交，就被当成休息日、退回去显示 6 号（用户报的）。
     现在 8 号一打开就是 7 号，7 号的报告交一份算一份；周日连草稿都没有，照样跳到周六。 */
  const byDay=new Map(), worked=new Set();
  rows.forEach(m=>{
    if(!inStats(m)) return;
    const d=reportDayOf(m); if(!d || d>=today) return;
    const k=key(d); worked.add(k);
    if(!m.locked) return;
    if(!byDay.has(k)) byDay.set(k,[]); byDay.get(k).push(m);
  });
  let day=null;
  for(let b=1;b<=7;b++){ const d=new Date(today); d.setDate(today.getDate()-b); if(worked.has(key(d))){ day=d; break; } }
  if(!day){ day=new Date(today); day.setDate(today.getDate()-1); }
  const list=byDay.get(key(day))||[];
  const ngs=await ngIdsOf(list);
  if(seq!==SIDE_NG_SEQ) return;
  const by={}; let n=0;
  list.forEach(m=>{
    const t=m.type||"fqc";
    if(ngs.has(m.id)){ by[t]=(by[t]||0)+1; n++; }
  });
  sideSetNg(n, key(day), by);
}
async function renderHeat(rows, opt){
  const host=$("#hheat"); if(!host) return;
  HEAT_LAST_ROWS=rows; HEAT_LAST_W=host.clientWidth;
  const HEAT_WEEKS=heatWeeks(host);
  const seq=++HEAT_SEQ;   /* 60 秒轮询、进首页、点月份可能叠着调，只认最后一次 */
  const key=d=>d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate();
  const ymOf=d=>d.getFullYear()+"-"+(d.getMonth()+1);
  const now=new Date(), today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const start=heatStart(HEAT_WEEKS);
  const curYm=ymOf(today);
  /* 选中的月份要在窗口里还看得到才算数；拖窄窗口把它挤出去了就退回当月 */
  const selP = HEAT_SEL ? HEAT_SEL.split("-").map(Number) : [];
  const selOk =
    selP.length===2 ? new Date(selP[0], selP[1], 0) >= start :
    selP.length===3 ? (()=>{ const d=new Date(selP[0], selP[1]-1, selP[2]); return d>=start && d<=today; })() :
    false;
  const sel = selOk ? HEAT_SEL : curYm;
  const selDay = sel.split("-").length===3;
  /* 框和蓝色标签只在**点过**之后才出现；默认（当月）右边照样显示当月分布，
     但格子不加框 —— 评审要的。 */
  const mark = HEAT_SEL && sel===HEAT_SEL ? sel : "";

  /* 窗口内、已锁的报告，各带上落格日期 */
  const inWin=[];
  rows.forEach(m=>{
    if(!inStats(m) || !m.locked) return;
    const d=reportDayOf(m); if(!d || d<start || d>today) return;
    inWin.push({m,d});
  });
  const ngs=await ngIdsOf(inWin.map(x=>x.m));
  if(seq!==HEAT_SEQ || !$("#hheat")) return;

  const day=new Map();                 /* 日 -> {n, by:{type:n}} */
  /* 月 / 日 -> Map(type -> 份数)：右边分布用。月和日的键形状不同
     （"2026-10" / "2026-10-3"），放在同一张表里不会撞。 */
  const mAll=new Map(), mNg=new Map();
  const bump=(map,ym,t)=>{ const x=map.get(ym)||new Map(); x.set(t,(x.get(t)||0)+1); map.set(ym,x); };
  inWin.forEach(({m,d})=>{
    const t=m.type||"fqc", ym=ymOf(d), dk=key(d);
    bump(mAll,ym,t); bump(mAll,dk,t);
    if(!ngs.has(m.id)) return;
    bump(mNg,ym,t); bump(mNg,dk,t);
    const k=key(d), e=day.get(k)||{n:0,by:{}};
    e.n++; e.by[t]=(e.by[t]||0)+1; day.set(k,e);
  });
  sideNgRefresh(rows);   /* 侧边栏角标，见 sideNgRefresh */
  let peak=0;
  day.forEach(e=>{ if(e.n>peak) peak=e.n; });

  const ID=LATIN;
  const lvl=n=> !n ? "" : "l"+Math.min(5,Math.ceil(n/peak*5));
  const monName=mo=> ID ? monAbbr(mo) : (mo+1)+"月";
  const ngUnit=n=> L3(n+" 份不合格", n+" NG", n+" NG");
  const wk = L3(["周一","","周三","","周五","",""], ["Sen","","Rab","","Jum","",""], ["Mon","","Wed","","Fri","",""]);
  const modName=t=>{ const m=moduleById(t); return m ? tr(m.zh) : t; };

  /* 月份标签：标在「这一列里出现了 1 号」的那列，最左一列另外标上它所在的月份
     （不然开头那段没有名字）。两个标签不足 3 列就会叠字 —— 这时**丢最左那个**，
     留真正月初那个。原来是反过来，丢后一个：最左列标了「12月」，1 号又只隔一两列，
     「1月」就被吃掉了，12 月后面直接跳到 2 月（评审发现的）。 */
  const colLab=new Array(HEAT_WEEKS).fill(null);
  for(let c=0;c<HEAT_WEEKS;c++){
    const mon=new Date(start); mon.setDate(start.getDate()+c*7);
    for(let r=0;r<7;r++){ const d=new Date(mon); d.setDate(mon.getDate()+r);
      if(d.getDate()===1){ colLab[c]={t:monName(d.getMonth()), ym:ymOf(d)}; break; } }
  }
  /* 超过一年时同一个月份会出现两次，1 月的标签带上年份，分得清是哪一年 */
  if(HEAT_WEEKS>53) colLab.forEach(x=>{ if(x && x.ym.endsWith("-1")) x.t = ID ? x.t+" "+x.ym.split("-")[0] : x.ym.split("-")[0]+"年"+x.t; });
  if(!colLab[0]){
    const next=colLab.findIndex(x=>x);
    if(next<0 || next>=3) colLab[0]={t:monName(start.getMonth()), ym:ymOf(start)};
  }
  let html="";
  /* 入场动画的延迟：一列（一周）一档，同一列往下每行再晚半档，整片约 0.7 秒扫完 */
  const step=Math.min(28, 700/HEAT_WEEKS), dl=(c,r)=>';--d:'+Math.round((c+r*.5)*step)+'ms';
  for(let c=0;c<HEAT_WEEKS;c++){
    const mon=new Date(start); mon.setDate(start.getDate()+c*7);
    const label=colLab[c]?colLab[c].t:"", labelYm=colLab[c]?colLab[c].ym:"";
    html+= label
      ? '<span class="m'+(labelYm===mark||(selDay&&mark.startsWith(labelYm+"-"))?' on':'')+'" data-ym="'+labelYm+'" style="grid-row:1;grid-column:'+(c+2)+dl(c,0)+'">'+label+'</span>'
      : '<span class="m" style="grid-row:1;grid-column:'+(c+2)+'"></span>';
    for(let r=0;r<7;r++){
      const d=new Date(mon); d.setDate(mon.getDate()+r);
      const pos='grid-row:'+(r+2)+';grid-column:'+(c+2)+dl(c,r);
      if(d>today){ html+='<i class="fut" style="'+pos+'"></i>'; continue; }
      const e=day.get(key(d)), ym=ymOf(d), dk=key(d);
      /* 悬停写清楚是哪几个板块出的问题 —— 「3 份不合格」不如「成品 2、装柜 1」能直接去查 */
      const tip = d.getDate()+'/'+(d.getMonth()+1)+'/'+d.getFullYear()+
        (e ? ' · '+ngUnit(e.n)+P_LP+Object.keys(e.by).map(t=>modName(t)+' '+e.by[t]).join(P_LIST)+P_RP : '');
      /* 选的是整月就框整月，选的是一天就只框那一格 */
      const cls=[e?lvl(e.n):'', (selDay?dk:ym)===mark?'on':''].filter(Boolean).join(' ');
      html+='<i'+(cls?' class="'+cls+'"':'')+' data-ym="'+dk+'" style="'+pos+'" title="'+esc(tip)+'"></i>';
    }
  }
  for(let r=0;r<7;r++) html+='<span class="w" style="grid-row:'+(r+2)+';grid-column:1">'+wk[r]+'</span>';

  /* 右边：选中那个月的板块分布 —— 不合格份数 / 该板块那个月已提交份数。
     条长按不合格份数，最多的那个板块归一。六个板块固定顺序全列 ——
     0 份不合格也是要看到的信息。底下一行小字只说是哪个月 —— 原来后面还跟着
     「· 不合格 / 已提交」解释数字，用户 2026-10-04 要求删掉。 */
  const aSel=mAll.get(sel)||new Map(), gSel=mNg.get(sel)||new Map();
  const selMo=(+sel.split("-")[1])-1, selD=+sel.split("-")[2];
  const cap = selDay ? (sel===key(today) ? L3("今日分布","Sebaran hari ini","Today's distribution")
                        : L3(monName(selMo)+selD+"日分布", "Sebaran "+selD+" "+monName(selMo), "Distribution, "+selD+" "+monName(selMo)))
            : sel===curYm ? tr("当月分布")
            : L3(monName(selMo)+"分布", "Sebaran "+monName(selMo), "Distribution, "+monName(selMo));
  const maxM=Math.max(1,...MODULES.map(m=>gSel.get(m.id)||0));
  const mods='<div class="hh-mods">'+MODULES.map((m,mi)=>{
    const ng=gSel.get(m.id)||0, all=aSel.get(m.id)||0;
    return '<div class="hh-mod"><span class="nm">'+micon(m.id)+esc(tr(m.zh))+'</span>'+
      '<span class="tk"><i style="width:'+(ng/maxM*100).toFixed(1)+'%;--d:'+(250+mi*60)+'ms"></i></span>'+
      '<span class="n">'+ng+' / '+all+'</span></div>';
  }).join("")+'<p class="hh-cap">'+esc(cap)+'</p></div>';

  const out=
    '<div class="hh-grid" style="--wk:'+HEAT_WEEKS+'">'+html+'</div>'+
    mods+
    '<div class="hh-foot">'+
      '<div class="hh-leg"><span class="t">'+esc(tr("少"))+'</span>'+
        '<i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><i class="l5"></i><span class="t">'+esc(tr("多"))+'</span></div>'+
    '</div>';
  /* 进首页这一次播入场；紧跟着的同步刷新、60 秒轮询内容没变就不重建，免得把正在播的动画打断 */
  /* 启动时那张空日历（preRoute 先铺版面，skel）不算入场：格子先藏着，等 showHome 带数据那次再播。
     原来它也播了一遍，播到一半被真正那次重来，最左几个月闪一下重画（用户 2026-11-30） */
  const skel=!!(opt&&opt.skel), anim=!HEAT_DREW && !skel;
  if(!skel) HEAT_DREW=true;
  if(!anim && !skel && host._hsig===out) return;
  host._hsig=skel?"":out;
  host.innerHTML=out;
  host.classList.toggle("hh-anim", anim);
  host.classList.toggle("hh-wait", skel);
}
let HEAT_RESIZE_T=0, HEAT_LAST_W=0;
function heatWidthChanged(){
  clearTimeout(HEAT_RESIZE_T);
  HEAT_RESIZE_T=setTimeout(heatFit,150);
}
function heatFit(){
  const host=$("#hheat");
  if(!host || $("#home").hidden || !HEAT_LAST_ROWS) return;
  const w=host.clientWidth; if(!w || w===HEAT_LAST_W) return;
  HEAT_LAST_W=w; renderHeat(HEAT_LAST_ROWS); liveSee("#home");      /* 拉宽了多显示几周，那几周的也要去问 */
}
/* 两路都听：卡片尺寸（滚动条出现 / 消失这类窗口没变的情况）+ 窗口 resize（横竖屏、
   拖窗口；跨过 760 断点时右边那一栏会挪到下面，可用宽度会跳）。heatWidthChanged
   自带去抖和「宽度没变就不画」，两路同时触发也只画一次。 */
if(typeof ResizeObserver==="function" && $("#hheat")) new ResizeObserver(heatWidthChanged).observe($("#hheat"));
window.addEventListener("resize",heatWidthChanged);
/* 点月份标签选整月，点格子选那一天，右边分布跟着换。格子的 data-ym 存的是
   "YYYY-M-D"，标签的是 "YYYY-M"，renderHeat 按段数分辨。挂在卡片上做委托 ——
   卡片内容每次都整块重画，挂在每个格子上的话每画一次就得重挂一次。 */
if($("#hheat")) $("#hheat").addEventListener("click",e=>{
  const b=e.target.closest(".hh-grid [data-ym]"); if(!b || !HEAT_LAST_ROWS) return;
  HEAT_SEL=b.dataset.ym; renderHeat(HEAT_LAST_ROWS);
  /* 点的是月份标签（"YYYY-M" 两段）才让看板跟着走；点某一天看板不动 */
  if(b.dataset.ym.split("-").length===2 && DASH_ROWS){ DASH_YM=b.dataset.ym; renderDash(DASH_ROWS).catch(e=>console.error("renderDash", e)); }
});
function renderRecent(rows){
  const host=$("#recentlist"); host.innerHTML="";
  /* 配置记录不是报告，别混进来。用 CFG_TYPES 而不是把类型名再抄一遍 ——
     原来这里硬写着 labstd/iqcmat/ipqcmat 三个，加公告时就漏了：__notice 混进
     列表，点下去还会调 enterModule("notice")，找不到板块，是一行死的。 */
  const list=rows.filter(r=>CFG_TYPES.indexOf(r.type)<0)
    .slice().sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).slice(0,8);
  if(!list.length){ host.innerHTML='<div class="rempty">暂无报告，请选择板块开始。</div>'; return; }
  const p=n=>String(n).padStart(2,"0");
  list.forEach(r=>{
    const d=new Date(r.updatedAt||Date.now());
    const b=el("button","rrow"); b.type="button";
    b.innerHTML='<span class="tag">'+typeIcon(r.type||"fqc",1.6)+esc(typeName(r.type||"fqc")||"?")+'</span>'+
      '<span class="nm">'+esc(pickLabel(r))+'</span>'+
      '<span class="dt">'+(LATIN ? d.getDate()+"/"+(d.getMonth()+1) : (d.getMonth()+1)+"/"+d.getDate())+" "+p(d.getHours())+":"+p(d.getMinutes())+'</span>';
    b.addEventListener("click",async()=>{
      const t=r.type||"fqc";
      history.replaceState(null,"","#/"+t);
      if(SCREENS[t] && SCREENS[t].go) return SCREENS[t].go(t,{ view:"entry", id:r.id });
      await enterModule(t,r.id);
    });
    host.appendChild(b);
  });
}
$("#langsw").addEventListener("click",e=>{
  const b=e.target.closest("[data-lang]"); if(!b) return;
  if(b.dataset.lang===LANG) return;
  setLang(b.dataset.lang);
});
function paintLangSw(){
  $("#langsw").querySelectorAll("[data-lang]").forEach(b=>
    b.classList.toggle("on", b.dataset.lang===LANG));
  $("#rolename").textContent = isAdmin() ? tr("管理员") : isViewer() ? tr("观察者") : tr("检验员 QC");
}
$("#logout").addEventListener("click",async()=>{
  if(!(await uiConfirm(tr("确定退出登录？"),{ok:tr("退出登录")}))) return;
  /* 换个人登录以后，处理单上没传完的操作只有本人能传：先传完再退，传不完就说清楚 */
  const left=()=>metaAll().then(rs=>rs.filter(m=>maySend(m) && unsent(m)).length, ()=>0), dels=()=>delRows().filter(m=>m.who===delMe()).length;
  if(SYNC.enabled && (await left() || dels())){
    toast(ncT("outSync"),4000);
    if(navigator.onLine) await Promise.race([syncNow().then(()=>left()).then(n=>(n || dels()) && syncNow()).catch(()=>{}), new Promise(r=>setTimeout(r,15000))]);
    const n=await left(), k=dels();
    if((n || k) && !(await uiConfirm([n && ncT("outLeft",{n}), k && ncT("outDel",{n:k})].filter(Boolean).join("\n"),{ok:ncT("outGo"),danger:true}))) return;
  }
  /* 会话在服务器发的 cookie 里，网页自己删不掉：请求没到服务器就是没退出，直接说，不装作退了（2026-12-29） */
  let out=null;
  toast(ncT("outBusy"),60000);
  try{ const r=await fetchFor("/api/logout",{method:"POST"}); if(!r.ok) out=r; }catch(e){ out=e||new Error("net"); }
  if(out){ toast(netFail(ncT("outOff"),out),8000); return; }
  /* 存着的页面一起删，不然断网时不用口令就能打开 */
  try{ if(window.caches) await caches.delete(SHELL_CACHE); }catch(e){}
  location.reload();
});

