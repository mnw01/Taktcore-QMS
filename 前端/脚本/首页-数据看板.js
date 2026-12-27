/* ── 首页数据看板 ──────────────────────────────────────────────────────
   口径跟不合格日历一模一样：只算已提交锁定的；按检验日期落月（reportDayOf）；
   判定沿用各板块自己的（metaIsNg，实验室走 labNgOf —— 同一份缓存，不会多读）。
   范围固定近一年（DASH_MONTHS，含本月），跟日历的窗口宽度无关。 */
let DASH_SEQ=0, DASH_ROWS=null, DASH_TREND_W=0, DASH_DREW=false, DASH_TREND_SIG="", DASH_CARDS_SIG="";
/* 看板看哪个月："YYYY-M"；null = 本月。点「不合格日历」上方的月份标签时设（用户 2026-10-16：
   点了月份，上面的看板也要跟着那个月走）；点某一天不动它；进首页、点「回到本月」清掉 */
let DASH_YM=null;
const DASH_MONTHS=12;   /* 看板统计近几个月（含本月） */
async function renderDash(rows){
  DASH_ROWS=rows;
  const kh=$("#hdkpis"), mh=$("#hdmods"), th=$("#hdtrend"); if(!kh||!mh||!th) return;
  const seq=++DASH_SEQ;
  const now=new Date(), today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const ymOf=d=>d.getFullYear()+"-"+(d.getMonth()+1);
  const months=[];
  /* 近一年（含本月）。原来是近 6 个月，用户 2026-10-07 改成一年 */
  const N=DASH_MONTHS, LAST=N-1;
  for(let i=LAST;i>=0;i--){ const d=new Date(today.getFullYear(), today.getMonth()-i, 1); months.push({ym:ymOf(d), d}); }
  /* 选中的月（不在近一年里、或就是本月 = 看本月）。读数据的起点多往前一个月 —— 选的是最早
     那个月时，「较上月」要用到它的上一个月 */
  const selIdx = DASH_YM ? months.findIndex(x=>x.ym===DASH_YM) : -1;
  const isNow = selIdx<0 || selIdx===LAST;
  const selD = isNow ? months[LAST].d : months[selIdx].d;
  const curYm = ymOf(selD), prevYm = ymOf(new Date(selD.getFullYear(), selD.getMonth()-1, 1));
  const start = new Date(months[0].d.getFullYear(), months[0].d.getMonth()-1, 1);
  const selDays = new Date(selD.getFullYear(), selD.getMonth()+1, 0).getDate();
  const monName = d => LATIN ? monAbbr(d.getMonth()) : (d.getMonth()+1)+"月";
  /* 标题、回到本月 */
  const lede=$("#hdlede"), back=$("#hdback");
  if(lede) lede.textContent = isNow ? tr("本月质检概况")
    : LANG==="en" ? "QC overview · "+monName(selD)+" "+selD.getFullYear() : LANG==="id" ? "Ringkasan QC "+monName(selD)+" "+selD.getFullYear() : selD.getFullYear()+"年"+(selD.getMonth()+1)+"月质检概况";
  if(back) back.hidden = isNow;
  const modh=$("#hdmodsh");
  if(modh) modh.textContent = isNow ? tr("各板块本月") : LANG==="en" ? "By module · "+monName(selD) : LANG==="id" ? "Per modul "+monName(selD) : "各板块"+(selD.getMonth()+1)+"月";
  const pick=[];
  rows.forEach(m=>{
    if(CFG_TYPES.indexOf(m.type)>=0 || ROLL_TYPES.indexOf(m.type)>=0 || !m.locked) return;
    const d=reportDayOf(m); if(!d || d<start || d>today) return;
    pick.push({m,d});
  });
  const labNg=await labNgOf(pick.filter(x=>x.m.type==="lab").map(x=>x.m));
  if(seq!==DASH_SEQ) return;
  /* 这一次要不要播入场动画：进首页时（showHome 把 DASH_DREW 清掉）播一次，60 秒轮询不播。
     卡片上的小折线和下面的近一年曲线共用（原来只管下面那张，放在后面） */
  const anim = !DASH_DREW;
  DASH_DREW=true;
  /* 从这里到函数结束都是同步的，新图换上之前不会出帧，现在去掉不会露出旧图（见 showHome 的 hd-wait） */
  $("#home").classList.remove("hd-wait");
  /* agg["2026-10"] = {n, ng, by:{type:{n,ng}}} */
  const agg={}; months.forEach(x=>{ agg[x.ym]={n:0,ng:0,by:{}}; });
  /* 「较上月」比的是**上月同期**：本月才过了几天，拿去跟上月整月比，份数自然少一大截，
     看着像出了问题。而且两边都**只算到昨天**（本月 1 号~昨天 对 上月 1 号~同一天）——
     用户 2026-10-07：当天的记录大部分要第二天才审核提交，今天的份数总是不全，
     算进去等于拿半天跟整天比。上面三个大数字照旧是本月全部已提交的（含今天已交的），
     只有「较上月同期」这一行换口径。每月 1 号还没有完整的一天，就不比。 */
  const dom=today.getDate(), upto = isNow ? dom-1 : selDays, pCut = isNow ? upto : 31;
  const prevTD={n:0,ng:0}, curTD={n:0,ng:0};
  /* 本月按天、按板块：daily[type][日] = {n, ng}，画卡片上的小折线 */
  const daily={};
  /* 制程另攒检查数量 / 不良数量（qty / bad，件）：制程卡片的合格率按件算（见 modRate） */
  const ipQ=m=>parseFloat(String(m.qty||"").replace(",","."))||0;
  pick.forEach(({m,d})=>{
    const t=m.type||"fqc", ng = t==="lab" ? labNg.has(m.id) : metaIsNg(m), ym=ymOf(d);
    const q = t==="ipqc" ? ipQ(m) : 0, bd = t==="ipqc" ? (+m.bad||0) : 0;
    /* 合计的那几个（本月合格率、较上月、近一年走势）也把制程的件数记下，见 aRate */
    const iq=x=>{ if(t!=="ipqc") return; const y=x.iq||(x.iq={n:0,ng:0,qty:0,bad:0}); y.n++; if(ng) y.ng++; y.qty+=q; y.bad+=bd; };
    if(ym===prevYm && d.getDate()<=pCut){ prevTD.n++; if(ng) prevTD.ng++; iq(prevTD); }
    if(ym===curYm && d.getDate()<=upto){ curTD.n++; if(ng) curTD.ng++; iq(curTD); }
    if(ym===curYm){ const dd=(daily[t]||(daily[t]={}))[d.getDate()]||(daily[t][d.getDate()]={n:0,ng:0,qty:0,bad:0}); dd.n++; if(ng) dd.ng++; dd.qty+=q; dd.bad+=bd; }
    const a=agg[ym]; if(!a) return;
    const b=a.by[t]||(a.by[t]={n:0,ng:0,qty:0,bad:0});
    a.n++; b.n++; if(ng){ a.ng++; b.ng++; }
    b.qty+=q; b.bad+=bd; iq(a);
  });
  const rate=x=>x&&x.n ? (x.n-x.ng)/x.n*100 : null;
  /* 板块卡片的合格率。制程按**件**算 =（检查数量 − 不良数量）/ 检查数量，跟制程数据分析页
     「合格率」同一个算法（用户 2026-11-30：不合格份数可以按超 5% 的记录数，合格率不能按
     不合格份数 / 已提交份数算）。其余板块一份报告就是一个判定，仍按份。
     其余板块一份就是一个判定，仍按份（实验室按批，见 labNgOf）。 */
  /* 各板块合计的合格率（顶上「本月合格率」、较上月同期、它的每日折线、近一年走势）：
     仍按份加权，但制程那部分的「合格份数」= 制程份数 × 制程按件的合格率，不再按超 5% 的
     记录数扣（用户 2026-11-30：制程卡片改了，合计也要跟着重算）。没有制程的跟 rate 一样。
     「本月不合格 N 份」那张卡片照旧是记录份数。 */
  const aRate=x=>{
    if(!x||!x.n) return null;
    const q=x.iq; if(!q||!q.n) return rate(x);
    const ipNg = q.qty ? q.n*q.bad/q.qty : q.ng;
    return (x.n-(x.ng-q.ng+ipNg))/x.n*100;
  };
  const modRate=(t,x)=> t==="ipqc" ? (x&&x.qty ? (x.qty-x.bad)/x.qty*100 : null) : aRate(x);
  const monLab=d=> LATIN ? monAbbr(d.getMonth()) : (d.getMonth()+1)+"月";
  const f1=v=>v==null?"—":(Math.round(v*10)/10).toFixed(1);

  /* 1) 本月概况 */
  const cur=agg[curYm], prev=prevTD, rc=aRate(cur), rp=aRate(prev), rcTD=aRate(curTD);
  /* goodUp：true 升是好事、false 降是好事、null 不分好坏（检验份数多少不是好坏） */
  const diff=(a,b,unit,goodUp)=>{
    if(upto<1) return esc(tr("次日起与上月对比"));
    if(a==null||b==null||!prev.n) return esc(tr(isNow?"上月同期无数据":"上月无数据"));
    const d=Math.round((a-b)*10)/10;
    if(!d) return esc(tr(isNow?"与上月同期持平":"与上月持平"));
    const txt=(d>0?"▲ +":"▼ ")+(unit==="pt" ? d.toFixed(1)+"%" : Math.abs(d)+" "+tr("份"));
    const cls = goodUp==null ? "" : ((goodUp ? d>0 : d<0) ? "up" : "dn");
    return esc(tr(isNow?"较上月同期":"较上月"))+' <span class="'+cls+'">'+esc(txt)+'</span>';
  };
  /* 悬停写明比的是哪几天（上月比本月短时，上月那边截到月底） */
  const prevDays=new Date(today.getFullYear(), today.getMonth(), 0).getDate(), pUpto=Math.min(upto, prevDays);
  const prevD=new Date(selD.getFullYear(), selD.getMonth()-1, 1);
  const cmpTip = !isNow ? (LANG==="en" ? "Full "+monName(selD)+" vs full "+monName(prevD) : LANG==="id" ? "Bulan "+monName(selD)+" penuh vs bulan "+monName(prevD)+" penuh"
                                       : (selD.getMonth()+1)+"月整月 对比 "+(prevD.getMonth()+1)+"月整月")
    : upto<1 ? "" : (LANG==="en"
    ? "Days 1–"+upto+" this month vs days 1–"+pUpto+" last month (today's reports are usually submitted tomorrow, so not counted)"
    : LANG==="id"
    ? "Tgl 1–"+upto+" bulan ini vs tgl 1–"+pUpto+" bulan lalu (laporan hari ini belum dihitung, biasanya baru diserahkan besok)"
    : "本月 1–"+upto+" 日 对比 上月 1–"+pUpto+" 日（今天的报告多数次日才提交，不计入对比）");
  const cmpAttr = cmpTip ? ' title="'+esc(cmpTip)+'"' : '';
  const kT=x=> isNow ? tr("本月"+x) : LANG==="en" ? ({"已提交":"Submitted · ","不合格":"NG · ","合格率":"Pass rate · "})[x]+monName(selD) : LANG==="id" ? ({"已提交":"Terkirim ","不合格":"NG ","合格率":"Persen OK "})[x]+monName(selD) : (selD.getMonth()+1)+"月"+x;
  const kHtml=
    '<div class="hd-kpi k-sub"><span class="mwm">'+sideSvgThin("clip")+'</span><div class="kb"><div class="t">'+esc(kT("已提交"))+'</div><div class="n">'+cur.n+'<small> '+esc(tr("份"))+'</small></div><div class="d"'+cmpAttr+'>'+diff(curTD.n,prev.n,"n",null)+'</div></div></div>'+
    '<div class="hd-kpi k-ng"><span class="mwm">'+sideSvgThin("tri")+'</span><div class="kb"><div class="t">'+esc(kT("不合格"))+'</div><div class="n">'+cur.ng+'<small> '+esc(tr("份"))+'</small></div><div class="d"'+cmpAttr+'>'+diff(curTD.ng,prev.ng,"n",false)+'</div></div></div>'+
    '<div class="hd-kpi k-ok"><span class="mwm">'+sideSvgThin("gauge")+'</span><div class="kb"><div class="t">'+esc(kT("合格率"))+'</div><div class="n">'+f1(rc)+(rc==null?'':'<small>%</small>')+'</div><div class="d"'+cmpAttr+'>'+diff(rcTD,rp,"pt",true)+'</div></div></div>';

  /* 2) 各板块本月：大数字合格率 + 份数 + 近一年小折线 */
  /* 小折线：本月每一天的合格率（用户 2026-10-07 要的，原来是按月）。横轴是本月
     1 号到今天（不到月底：月初才几天的时候线会全挤在左边），没检验的日子不画点、
     前后有数的直接连起来；最后一个有数的点加粗。
     纵轴 0~100%，一个月里一天全合格、一天一半不合格，起伏一眼看得出。 */
  const daysIn = isNow ? Math.max(2, dom) : selDays;
  /* 平滑曲线 + 流式（用户 2026-11-29：「卡片上的不改吗」，跟下面近一年曲线一样）：an = 这次播动画，
     线 0.15s 起 0.9s 先加速后减速画完，最后一天的点在线画到时淡入 */
  let spAn=false;
  const sparkOf=(dd,t)=>{
    const pts=[];
    for(let d=1; d<=daysIn; d++){ const a=dd[d]; if(!a||!a.n) continue;
      const y=modRate(t,a); if(y==null) continue;
      pts.push([4+(d-1)*(132/Math.max(1,daysIn-1)), 34-Math.max(0,Math.min(100,y))/100*28, d, a.n, a.ng, Math.round(y*10)/10,
                ...(t==="ipqc" ? [a.qty, a.bad] : [])]); }
    const last=pts[pts.length-1];
    /* data-sp：每个点 [x, y, 日, 已提交, 不合格, 合格率(, 检查数量, 不良数量 —— 只有制程)]，
       悬停时找最近的那天（见 #hdmods 的 pointermove） */
    return '<svg class="spark" viewBox="0 0 140 38" aria-hidden="true" data-sp="'+esc(JSON.stringify(pts.map(p=>[+p[0].toFixed(1),+p[1].toFixed(1),...p.slice(2)])))+'">'+
      '<line x1="4" x2="136" y1="34" y2="34" stroke="var(--card-line)" stroke-width="1"/>'+
      (pts.length>1?'<path class="spl'+(spAn?' draw':'')+'" d="'+iqcSmooth(pts.map(p=>[+p[0].toFixed(1),+p[1].toFixed(1)]),6,34)+'" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>':'')+
      /* 中间各天不画点，只留最后一天的点（用户 2026-12-07：「像数据分析里的一样中间不显示点」）；
         悬停照样按最近的那天出提示 */
      (last?'<circle'+(spAn?' class="pop" style="animation-delay:'+(pts.length>1?'.95':'.15')+'s"':'')+' cx="'+last[0].toFixed(1)+'" cy="'+last[1].toFixed(1)+'" r="2.6" fill="currentColor"/>':'')+
      '<circle class="sp-hot" r="3.4" visibility="hidden"/>'+
    '</svg>';
  };
  const spark=t=>sparkOf(daily[t]||{}, t);
  const modsHtml=()=>MODULES.filter(m=>m.ready).map(m=>{
    const b=cur.by[m.id], r=modRate(m.id,b);
    return '<button type="button" class="hd-mod" data-mod="'+m.id+'" title="'+esc(tr(m.card||m.zh)+P_COLON+tr(m.desc))+'">'+
      '<span class="mwm">'+micon(m.id,1.1)+'</span>'+
      '<span class="nm">'+esc(tr(m.card||m.zh))+'</span>'+
      '<span class="ds">'+esc(tr(m.desc))+'</span>'+
      '<span class="rate'+(r==null?' na':'')+'">'+(r==null?'—':f1(r)+'<small>%</small>')+'</span>'+
      spark(m.id)+
      '<span class="cnt">'+(b&&b.n ? esc(tr("不合格"))+' <b>'+b.ng+'</b> / '+esc(tr("已提交"))+' '+b.n : esc(tr("本月暂无已提交")))+'</span>'+
    '</button>';
  }).join("");

  /* 「本月合格率」卡片的每日折线：各板块当天合计（2026-10-08 用户要的；另两张卡不加 ——
     每天提交份数受排班和次日审核影响是锯齿，不合格份数多是 0~5，画出来没信息量）。
     跟卡片上的大数字同一个范围。 */
  const allDaily={};
  Object.entries(daily).forEach(([t,dd])=>Object.entries(dd).forEach(([d,a])=>{
    const x=allDaily[d]||(allDaily[d]={n:0,ng:0}); x.n+=a.n; x.ng+=a.ng;
    if(t==="ipqc") x.iq={n:a.n,ng:a.ng,qty:a.qty,bad:a.bad}; }));
  /* 卡片内容没变就不重建：进首页时小折线正在流式画，紧跟着的同步刷新会把它换掉；60 秒轮询也不用每次重建。
     卡片上的点击 / 悬停都是挂在 #hdkpis / #hdmods 上的委托，不受影响 */
  const cardsSig=kHtml+"|"+modsHtml()+"|"+sparkOf(allDaily);
  if(anim || cardsSig!==DASH_CARDS_SIG){
    spAn=anim;
    kh.innerHTML=kHtml;
    mh.innerHTML=modsHtml();
    const kOk=kh.querySelector(".k-ok");
    if(kOk) kOk.insertAdjacentHTML("beforeend", sparkOf(allDaily));
    spAn=false;
    if(anim) [kh,mh].forEach(h=>h.querySelectorAll(".spark .spl.draw").forEach(p=>{ try{ p.style.setProperty("--len", Math.ceil(p.getTotalLength())); }catch(e){} }));
    DASH_CARDS_SIG=cardsSig;
  }

  /* 3) 近一年：上下两层、共用横轴（2026-10-07 重做，参考了 lieflat-charts 的几条
     设计原则 —— 只学原则没抄代码，那个仓库是 PolyForm 非商用许可）：
       · 上层：合格率折线，只给最高 / 最低 / 本月三个点标数，其余悬停看；
       · 下层：每月已提交份数，柱高按份数比例，上面红色那段按不合格份数的比例
         （原来是一格 = N 份的横档，四舍五入后份数少的月份只剩一格全红，2026-10-08 改掉）——
         一眼看得出每月份数和不合格占了多少；
       · 两种量各用各的刻度，**不叠在同一块上**（原来的「柱 + 线」双纵轴，柱子和
         折线挤在一起，用户嫌难看）；
       · 卡片里第一行写结论（本月合格率 + 较上月），第二行写读法，底下一行小字
         写口径 —— 图是给人扫一眼就懂的，不是让人去对轴；
       · 第一次出现时折线画出来、柱子一根根升起（只播一次，60 秒自动刷新不重播；
         系统开了「减少动态效果」就不播）。
     颜色：折线 --accent，合格档绿 --ok、不合格档红 --no（同数据分析页）。 */
  const tot=months.map(x=>agg[x.ym]);
  const vals=tot.map(a=>aRate(a));
  const have=vals.filter(v=>v!=null);
  if(!have.length){ DASH_TREND_SIG=""; th.innerHTML='<div class="hd-empty">'+esc(tr("近一年暂无已提交的报告"))+'</div>'; return; }
  const W=Math.max(300, th.clientWidth-40), narrow=th.clientWidth<520, L=narrow?30:36, R=narrow?12:20;
  DASH_TREND_W=th.clientWidth;
  /* 竖向分区：上层折线 T1~B1，下层柱子 T2~B2，最下一行月份 */
  const T1=22, B1=narrow?118:134, T2=B1+30, B2=T2+(narrow?78:92), H=B2+26;
  const slot=(W-L-R)/N, cx=i=>L+slot*(i+.5);
  /* 上层纵轴：按数据收紧到 5 的倍数（合格率都在 80~100，从 0 画起就是一条贴顶的直线） */
  const lo=Math.max(0, Math.floor((Math.min(...have)-2)/5)*5), hi=100;
  const yR=v=>T1+(hi-v)/(hi-lo)*(B1-T1);
  /* 刻度只标几档（原来每 5% 一条，下限低的时候挤成一团，用户 2026-10-07 要的是
     20 / 50 / 80 / 100 这种）：下限 + 几个整数档 + 100，离下限太近的档不标。
     下限在 60 以上（平时合格率都在 80~100）就用 80 / 90，免得只剩两条线。 */
  const guides=[lo, ...(lo>=60?[80,90]:[20,50,80]).filter(g=>g>lo+(hi-lo)*.2&&g<96), hi];
  /* 下层：柱高按份数**比例**画（原来是一格 = N 份四舍五入，再给不合格至少一格：
     份数少的月份只剩一格、而且那一格是红的，看着像整月不合格 —— 用户 2026-10-08 报的） */
  const maxN=Math.max(...tot.map(a=>a.n));
  const pxPer=(B2-T2)/Math.max(1,maxN);
  const bw=Math.min(narrow?16:32, slot*.5);
  const iMax=vals.reduce((b,v,i)=>v!=null&&(b<0||v>vals[b])?i:b,-1);
  const iMin=vals.reduce((b,v,i)=>v!=null&&(b<0||v<vals[b])?i:b,-1);
  /* 每个月都标数（用户要的）；最高 / 最低 / 本月三个点仍然画大一号 */
  const keyPts=new Set([iMax,iMin,LAST].filter(i=>i>=0&&vals[i]!=null));
  /* 折线：平滑曲线经过各月的点（跟数据分析的月度合格率同一个 iqcSmooth，控制点压在图框里，
     不会把 100% 画出顶）；没数据的月份断开 */
  const segs=[]; let seg=[];
  vals.forEach((v,i)=>{ if(v==null){ if(seg.length) segs.push(seg); seg=[]; } else seg.push([+cx(i).toFixed(1), +yR(v).toFixed(1)]); });
  if(seg.length) segs.push(seg);
  const path=segs.map(P=>iqcSmooth(P, yR(hi), yR(lo))).join(" ");
  /* 点和数字跟着线出现：线 0.15s 开始、1s 匀速画完，按横坐标算它什么时候画到 */
  const popAt=i=>anim ? ' pop" style="animation-delay:'+(0.15+((cx(i)-L)/Math.max(1,W-L-R))*1).toFixed(2)+'s' : '';
  const line =
    guides.map(g=>'<line class="gd" x1="'+L+'" x2="'+(W-R)+'" y1="'+yR(g).toFixed(1)+'" y2="'+yR(g).toFixed(1)+'"/>'+
      '<text class="ax" x="'+(L-6)+'" y="'+(yR(g)+3.5).toFixed(1)+'" text-anchor="end">'+g+'%</text>').join("")+
    '<path class="ln'+(anim?' draw':'')+'" d="'+path+'"/>'+
    vals.map((v,i)=>{
      if(v==null) return '';
      const k=keyPts.has(i), x=cx(i).toFixed(1), y=yR(v);
      return '<circle class="'+(k?'dot key':'dot')+popAt(i)+'" cx="'+x+'" cy="'+y.toFixed(1)+'" r="'+(k?4.5:2.6)+'"/>'+
        /* 手机上 12 个数挤不下：跟月份标签一样隔一个标一个，关键点照标 */
        (k || !narrow || i%2===LAST%2 ? '<text class="lab'+(k?'':' sm')+popAt(i)+'" x="'+x+'" y="'+(y-(k?10:8)).toFixed(1)+'" text-anchor="middle">'+f1(v)+'%</text>' : '');
    }).join("");
  /* 柱子：绿色在下（合格），红色在上（不合格），都按比例 */
  const bars = tot.map((a,i)=>{
    if(!a.n) return '<text class="ax" x="'+cx(i).toFixed(1)+'" y="'+(B2-4)+'" text-anchor="middle">—</text>';
    /* 份数再少也留 3px 看得见。红色那段按**这根柱子里**不合格的占比切（不按全局像素
       另算，柱子被抬到 3px 时比例也不变），只在不到 1px 时补到 1px —— 给它设个
       「至少 2px」会把一根 7px 的柱子里 14% 的不合格撑成 29%，又夸大了 */
    const hTot=Math.max(3, a.n*pxPer), hNg=a.ng ? Math.min(hTot, Math.max(1, hTot*a.ng/a.n)) : 0;
    const x0=(cx(i)-bw/2).toFixed(1), top=B2-hTot;
    let g='<g class="bar'+(anim?' rise':'')+'" style="animation-delay:'+(i*90)+'ms">';
    if(hTot-hNg>0) g+='<rect class="rg" x="'+x0+'" y="'+(top+hNg).toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+(hTot-hNg).toFixed(1)+'"/>';
    if(hNg) g+='<rect class="rg ng" x="'+x0+'" y="'+top.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+hNg.toFixed(1)+'"/>';
    g+='</g><text class="cnt" x="'+cx(i).toFixed(1)+'" y="'+(top-6).toFixed(1)+'" text-anchor="middle">'+a.n+'</text>';
    return g;
  }).join("");
  /* 结论行：本月合格率 + 近一年的区间。**不写「较上月」**：上面概况卡比的是
     「上月同期」，这里要是比整月，同一页会出现两个对不上的升降数。 */
  const rNow=vals[LAST];
  const best = iMax===LAST && have.length>1 ? P_COMMA+tr("近一年最高") : iMin===LAST && have.length>1 ? P_COMMA+tr("近一年最低") : '';
  const head = rNow==null ? tr("本月暂无已提交的报告")
    : tr("本月合格率")+' '+f1(rNow)+'%'+best;
  const range = have.length>1 ? tr("近一年")+' '+f1(vals[iMin])+'% – '+f1(vals[iMax])+'%' : '';
  /* 数据没变就不重画这张图：进首页时曲线正在流式画，紧跟着的同步刷新（refreshHomeIfVisible）会把它
     整张换掉，动画就看不到了；60 秒轮询也不用每次重建一遍。悬停照旧用原来那张图上的监听 */
  const tSig=[LANG,W,narrow,selIdx,isNow,months[0].ym,tot.map(a=>a.n+"/"+a.ng).join(","),vals.map(f1).join(",")].join("|");
  if(!anim && tSig===DASH_TREND_SIG && th.querySelector("svg")) return;
  DASH_TREND_SIG=tSig;
  th.innerHTML=
    '<div class="hd-th">'+esc(head)+(range?' <span class="vs">· '+esc(range)+'</span>':'')+'</div>'+
    '<svg viewBox="0 0 '+W+' '+H+'" style="height:'+H+'px" role="img" aria-label="'+esc(tr("近一年合格率"))+'">'+
      '<rect class="hot" id="hdhot" x="0" y="'+(T1-8)+'" width="0" height="'+(B2-T1+8)+'" rx="8" visibility="hidden"/>'+
      line+
      '<line class="base" x1="'+L+'" x2="'+(W-R)+'" y1="'+B2+'" y2="'+B2+'"/>'+
      bars+
      months.map((m,i)=>'<text class="mo'+(!isNow&&i===selIdx?' sel':'')+'" x="'+cx(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle">'+esc(i===LAST?tr("本月"):(narrow&&i%2!==LAST%2?"":monLab(m.d)))+'</text>').join("")+
    '</svg>'+
    '<div class="hd-tip" id="hdtip" hidden></div>';
  /* 折线画出来：先量路径长度，用 dash 偏移做描线 */
  if(anim){ const ln=$(".ln.draw",th); if(ln && ln.getTotalLength){ const len=ln.getTotalLength(); ln.style.setProperty("--len",len); } }
  /* 悬停：整列高亮 + 浮框（当月合格率、合格 / 不合格 / 已提交份数） */
  const svg=$("svg",th), tipEl=$("#hdtip"), hot=$("#hdhot");
  const showAt=i=>{
    const a=tot[i], v=vals[i], r=svg.getBoundingClientRect(), hr=th.getBoundingClientRect();
    hot.setAttribute("x",(cx(i)-slot/2+4).toFixed(1)); hot.setAttribute("width",(slot-8).toFixed(1)); hot.setAttribute("visibility","visible");
    tipEl.innerHTML='<b>'+esc(monLab(months[i].d))+(i===LAST?' '+esc(tr("（截至今天）")):'')+' · '+(v==null?"—":f1(v)+"%")+'</b><br>'+
      esc(tr("合格"))+' '+(a.n-a.ng)+' · '+esc(tr("不合格"))+' '+a.ng+' · '+esc(tr("已提交"))+' '+a.n;
    tipEl.style.left=(r.left-hr.left + cx(i)/W*r.width)+"px";
    tipEl.style.top=(r.top-hr.top + (v==null?T1:yR(v))/H*r.height - 22)+"px";
    tipEl.hidden=false;
  };
  svg.addEventListener("mousemove",e=>{
    const r=svg.getBoundingClientRect(), px=(e.clientX-r.left)/r.width*W;
    showAt(Math.max(0,Math.min(LAST,Math.floor((px-L)/slot))));
  });
  svg.addEventListener("mouseleave",()=>{ tipEl.hidden=true; hot.setAttribute("visibility","hidden"); });
}
if(window.ResizeObserver){
  let t=null;
  new ResizeObserver(()=>{
    const w=($("#hdtrend")||{}).clientWidth||0;
    if(!DASH_ROWS || !w || Math.abs(w-DASH_TREND_W)<24) return;
    clearTimeout(t); t=setTimeout(()=>renderDash(DASH_ROWS),120);
  }).observe($("#hdtrend"));
}
/* 小折线上看单日（2026-10-08，原来每天的数全塞在卡片的悬停提示里，月底二十多项）：
   鼠标在折线上左右移，离得最近的那天的点放大、旁边弹提示框；手机上点一下折线就显示，
   这一下不跳进板块（点卡片别的地方照旧跳）。提示框是 position:fixed 挂在 #home 上 ——
   卡片 overflow:hidden（水印），放卡片里面会被裁掉。 */
let SP_TOUCH=false;
function spHide(){ const t=$("#hdsptip"); if(t) t.hidden=true; document.querySelectorAll("#home .sp-hot").forEach(c=>c.setAttribute("visibility","hidden")); }
function spShow(svg, clientX){
  let pts=[]; try{ pts=JSON.parse(svg.dataset.sp||"[]"); }catch(e){}
  const ctm=svg.getScreenCTM(); if(!pts.length || !ctm) return spHide();
  const pt=svg.createSVGPoint(); pt.x=clientX; pt.y=0;
  const x=pt.matrixTransform(ctm.inverse()).x;
  const p=pts.reduce((b,q)=>Math.abs(q[0]-x)<Math.abs(b[0]-x)?q:b, pts[0]);
  const hot=svg.querySelector(".sp-hot");
  hot.setAttribute("cx",p[0]); hot.setAttribute("cy",p[1]); hot.setAttribute("visibility","visible");
  const tip=$("#hdsptip"); if(!tip) return;
  const day = L3(p[2]+"日", "Tgl "+p[2], "Day "+p[2]);
  const rate = p[5]!=null ? p[5] : (p[3]-p[4])/p[3]*100;
  /* 制程（点上带检查数量 / 不良数量）多一行件数 —— 合格率是按件算的 */
  tip.innerHTML='<b>'+esc(day)+' · '+esc(tr("合格率"))+' '+(Math.round(rate*10)/10).toFixed(1)+'%</b><br>'+
    esc(tr("不合格"))+' '+p[4]+' / '+esc(tr("已提交"))+' '+p[3]+
    (p.length>7 ? '<br>'+esc(tr("不良数量"))+' '+ipn(p[7])+' / '+esc(tr("检查数量"))+' '+ipn(p[6]) : '');
  tip.hidden=false;
  /* 点在屏幕上的位置：提示框在点的正上方，左右不出屏 */
  const sp=svg.createSVGPoint(); sp.x=p[0]; sp.y=p[1];
  const at=sp.matrixTransform(ctm);
  const half=tip.offsetWidth/2, vw=document.documentElement.clientWidth;
  tip.style.left=Math.max(half+8, Math.min(vw-half-8, at.x))+"px";
  tip.style.top=(at.y-10)+"px";
}
/* 「回到本月」：看板和日历都回到本月 */
$("#hdback").addEventListener("click",()=>{
  DASH_YM=null; HEAT_SEL=null;
  if(HEAT_LAST_ROWS) renderHeat(HEAT_LAST_ROWS);
  if(DASH_ROWS) renderDash(DASH_ROWS).catch(e=>console.error("renderDash", e));
});
/* 板块卡片和「本月合格率」卡片的小折线都走这一套 */
["#hdmods","#hdkpis"].forEach(sel=>{
  const box=$(sel); if(!box) return;
  box.addEventListener("pointerdown",e=>{ SP_TOUCH = e.pointerType!=="mouse"; });
  box.addEventListener("pointermove",e=>{
    if(e.pointerType!=="mouse") return;
    const svg=e.target.closest(".spark");
    if(svg) spShow(svg, e.clientX); else spHide();
  });
  box.addEventListener("pointerleave",spHide);
});
/* KPI 卡不是按钮、点了也不跳；手机上点折线照样看那一天 */
$("#hdkpis").addEventListener("click",e=>{
  const svg=e.target.closest(".spark");
  if(svg && SP_TOUCH) spShow(svg, e.clientX);
});
window.addEventListener("scroll",spHide,{passive:true});
$("#hdmods").addEventListener("click",e=>{
  /* 手机：点在折线上 = 看那一天，不进板块 */
  const svg=e.target.closest(".spark");
  if(svg && SP_TOUCH){ e.preventDefault(); spShow(svg, e.clientX); return; }
  spHide();
  const b=e.target.closest("[data-mod]"); if(b) location.hash="#/"+b.dataset.mod;
});
document.addEventListener("pointerdown",e=>{ if(!e.target.closest("#home .spark")) spHide(); });

