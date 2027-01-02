/* ── 数据分析 ── */
/* 同类不合格归成一条：阻燃去掉实测数（PHRR 250 kW（≤ 200）→ PHRR > 200 kW），装柜去掉检查项后面的备注 */
/* 没有具体内容的（只有「来料检验 NG」这种）回空：不算同类、不算重复问题。来料按检查项归类，只有外观、气味这两个定性项连反馈一起比 */
const NC_DEF_NONE=/^(来料检验|成品检验|装柜检验|阻燃测试|实验室测试) NG$/;
const ncDefKey=t=>{
  const k=(t.def||"").split("；")[0].replace(/ ×\d+$/,"").trim();
  if(NC_DEF_NONE.test(k)) return "";
  if(t.src==="iqc") return /^(外观|气味)$/.test(k) ? k+((/（.*）$/.exec(t.def)||[""])[0]) : /^(外观|气味)/.test(k) ? k : k.replace(/(.)（.*$/,"$1");
  return t.src==="cfr1633" ? k.replace(/^(PHRR|THR) .* (kW|MJ)（≤ (\d+)）$/,"$1 > $3 $2") : t.src==="oqc" ? k.replace(/(.)（.*$/,"$1") : k;
};
/* 面板：图标 + 标题 + 里面一层框，跟各板块数据分析同一套（.qpanel） */
const ncPanel=(ic,title,body,extra,sub)=>'<section class="nc-card qpanel"><div class="qph"><span class="qph-ic">'+ncSvg(ic,1.8)+'</span><div class="qph-t"><h3>'+esc(title)+'</h3>'+(sub?'<p>'+esc(sub)+'</p>':'')+'</div>'+(extra||"")+'</div>'+body+'</section>';
/* 各步用时：每一格跟自己当时的时限比，没有时限的（来料效果验证要等 3 批到货）不算超时、不进图。
   来料第 4 步是供应商 8D、时限另算，单独一行，不跟车间的「原因与纠正」混着平均。
   正在超时、还没做完的也算超时（od），出库和扣款各步一起算（用户 2026-12-22）：原来只看做完的，拖着不做反而显示 0%。
   平均用时只算做完的；超时率 = late ÷（n + od），还没到时限的不进分母 */
function ncStepStats(all, now){
  now=now||Date.now();
  const R=["s2","s3","s4","s4i","s5","e1","b1","b2","b3"].map(k=>({k,n:0,od:0,ms:0,ratio:0,late:0,lims:[]}));
  all.forEach(t=>{
    const L=t.lanes||{}, live=t.status==="open"||t.status==="qclosed";
    [["s2",t.steps[1]],["s3",t.steps[2]],[ncIsIqc(t)?"s4i":"s4",t.steps[3]],["s5",t.steps[4]],["e1",L.e1],["b1",L.b1],["b2",L.b2],["b3",L.b3]].forEach(([k,c])=>{
      if(!c || !c.s || !c.lim) return;
      const r=R.find(x=>x.k===k), lim=c.lim*NC_H;
      if(!c.e){ if(live && now-c.s>lim){ r.od++; r.late++; r.lims.push(c.lim); } return; }
      const ms=c.e-c.s; r.n++; r.ms+=ms; r.ratio+=ms/lim; if(ms>lim) r.late++; r.lims.push(c.lim);
    });
  });
  return R;
}
/* 每月开单 / 关单：固定近 12 个月，跟其他板块的月度趋势一样 */
function ncMonStats(all, now){
  const d0=new Date(now||Date.now()), idx=x=>{ const d=new Date(x); return d.getFullYear()*12+d.getMonth(); }, end=idx(d0);
  const n=12;
  const M=Array.from({length:n},(_,i)=>({ d:new Date(d0.getFullYear(),d0.getMonth()-n+1+i,1), o:0, c:0 }));
  const at=x=>M[n-1-(end-idx(x))];
  all.forEach(t=>{ const a=at(t.at); if(a) a.o++; const e=ncClosedAt(t), b=e && at(e); if(b) b.c++; });
  return M;
}
let NC_MON=[];
let NC_MONSIG="";      /* 上次画的数据：同步重画、数没变时不重播动画 */
/* 每月开单 / 关单：两条曲线，画法、动画、提示框跟其他板块的月度趋势（qTrendDraw）一样（用户 2026-12-22） */
function ncMonDraw(still){
  const host=$("#ncmon"); if(!host) return;
  const M=NC_MON, sig=JSON.stringify(M.map(m=>[m.o,m.c])); if(sig===NC_MONSIG) still=true; NC_MONSIG=sig;
  if(!M.some(m=>m.o||m.c)){ host.innerHTML='<div class="qmix-empty">'+esc(ncT("a_none"))+'</div>'; host.onpointermove=host.onpointerdown=host.onpointerleave=null; return; }
  const W=host.clientWidth||600, H=host.clientHeight||250, L=44, R=44, T=18, B=26, n=M.length-1;
  const hi=Math.max(4,Math.ceil(Math.max(...M.map(m=>Math.max(m.o,m.c)))/4)*4);
  const y=v=>T+(hi-v)*(H-T-B)/hi, x=i=>L+i*(W-L-R)/n, narrow=W<520, gid="iqg"+(++Q_GRAD_N);
  const mlab=d=>{ const mo=d.getMonth()+1; return LATIN ? monAbbr(mo-1) : (mo===1?String(d.getFullYear()).slice(2)+"年1月":mo+"月"); };
  let h='<svg viewBox="0 0 '+W+' '+H+'" aria-hidden="true"><defs><linearGradient id="'+gid+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="qt-g0"/><stop offset="1" class="qt-g1"/></linearGradient></defs>';
  [0,hi/2,hi].forEach(v=>{ h+='<line class="qt-gl" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text class="qt-ax" x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>'; });
  M.forEach((m,i)=>{ if(!(narrow && (n-i)%2)) h+='<text class="qt-ax" x="'+x(i)+'" y="'+(H-6)+'" text-anchor="middle">'+esc(mlab(m.d))+'</text>'; });
  const line=k=>iqcSmooth(M.map((m,i)=>[+x(i).toFixed(1),+y(m[k]).toFixed(1)]),y(hi),y(0)), lo=line("o");
  h+='<path class="qt-ar" fill="url(#'+gid+')" d="'+lo+'L'+x(n)+','+y(0)+'L'+x(0)+','+y(0)+'Z"/><path class="qt-ln nc-ln2" d="'+line("c")+'"/><path class="qt-ln" d="'+lo+'"/>';
  /* 末尾两个数：靠得太近就上下错开 */
  const e=M[n], yo=y(e.o), yc=y(e.c), near=Math.abs(yo-yc)<16, up=e.o>=e.c;
  h+='<circle class="qt-end nc-ln2" cx="'+x(n)+'" cy="'+yc+'" r="4.5"/><circle class="qt-end" cx="'+x(n)+'" cy="'+yo+'" r="4.5"/>';
  if(e.o===e.c) h+='<text class="qt-endv" x="'+(x(n)+9)+'" y="'+(yo+4)+'">'+e.o+'</text>';
  else h+='<text class="qt-endv" x="'+(x(n)+9)+'" y="'+(yo+4+(near?(up?-6:8):0))+'">'+e.o+'</text><text class="qt-endv" x="'+(x(n)+9)+'" y="'+(yc+4+(near?(up?8:-6):0))+'">'+e.c+'</text>';
  h+='<line class="qt-cx" y1="'+T+'" y2="'+(H-B)+'" visibility="hidden"/><circle class="qt-cd nc-ln2" r="4" visibility="hidden"/><circle class="qt-cd" r="4" visibility="hidden"/></svg><div class="qt-tip" hidden></div>';
  host.innerHTML=h;
  if(!still){ host.querySelectorAll(".qt-ln").forEach(p=>{ try{ p.style.setProperty("--qtlen",Math.ceil(p.getTotalLength())); }catch(err){} }); host.querySelector("svg").classList.add("qt-anim"); }
  const cx=host.querySelector(".qt-cx"), cd=[...host.querySelectorAll(".qt-cd")], tp=host.querySelector(".qt-tip");
  const show=ev=>{ const b=host.getBoundingClientRect(), i=Math.max(0,Math.min(n,Math.round((ev.clientX-b.left-L)/((W-L-R)/n)))), m=M[i], X=x(i);
    cx.setAttribute("x1",X); cx.setAttribute("x2",X); cx.setAttribute("visibility","visible");
    [m.c,m.o].forEach((v,k)=>{ cd[k].setAttribute("cx",X); cd[k].setAttribute("cy",y(v)); cd[k].setAttribute("visibility","visible"); });
    tp.hidden=false; tp.style.left=Math.max(70,Math.min(W-70,X))+"px"; tp.style.top=Math.max(T+44,y(Math.max(m.o,m.c)))+"px";
    tp.innerHTML=m.d.getFullYear()+"/"+(m.d.getMonth()+1)+'<br>'+esc(ncT("a_o"))+' <b>'+m.o+'</b> · '+esc(ncT("a_c"))+' <b>'+m.c+'</b>'; };
  const hide=()=>{ [cx,...cd].forEach(q=>q.setAttribute("visibility","hidden")); tp.hidden=true; };
  host._qhide=hide; host.onpointermove=host.onpointerdown=show;
  host.onpointerleave=ev=>{ if(ev.pointerType==="mouse") hide(); };
}
addEventListener("resize",()=>{ if(!$("#ncr").hidden && NC_VIEW==="dash") ncMonDraw(true); });
/* 类别 → 环形图的颜色和浓淡：来源用主色由深到浅，「其他」灰；处置方式见样式里的「图表配色」 */
const NC_SRC_C={iqc:["ac",100],ipqc:["ac",82],fqc:["ac",65],lab:["ac",49],oqc:["ac",34],cfr1633:["ac",20],other:["na",50]};
const NC_DISP_R={rework:["ac",100],conc:["am",100],ret:["no",60],scrap:["no",100]}, NC_DISP_C={rework:"b",conc:"a",ret:"r2",scrap:"r"};
const ncSrcOf=t=>t.src in NC_SRC_C ? t.src : "other";
/* 「车间 / 供应商」下拉（用户 2026-12-23）：只列所选区间（和来源）里出现过的 —— 开单或关单落在区间里，跟页面上的张数一个口径。
   成品、阻燃（床垫类型）和装柜（柜型）各自一组。已经选中的那一项区间里没有了也留着，不然换区间会悄悄变回「全部」 */
/* 选项的值带上组名：成品和阻燃都有「海绵床垫」，只比名字会把两种单混在一起 */
const ncWhereKey=t=>(t.src==="iqc" ? "f_sup" : NC_KIND[t.src] ? "src_"+t.src : "f_ws")+"|"+(t.where||"").trim();
function ncDashWhere(every, inD){
  const G={f_ws:new Set(),f_sup:new Set(),src_fqc:new Set(),src_oqc:new Set(),src_cfr1633:new Set()}, cur=NC_D.where;
  let seen=!cur;
  every.forEach(t=>{ const w=(t.where||"").trim(); if(!w || (NC_D.src && ncSrcOf(t)!==NC_D.src)) return;
    const c=ncClosedAt(t); if(inD(t.at||0) || (c && inD(c))){ const k=ncWhereKey(t); G[k.split("|")[0]].add(w); if(k===cur) seen=true; } });
  const opt=v=>'<option value="'+esc(v)+'"'+(v===cur?' selected':'')+'>'+esc(tr(v.slice(v.indexOf("|")+1)))+'</option>';
  return '<option value="">'+esc(ncT("all"))+'</option>'+(seen?'':opt(cur))+Object.keys(G).map(k=>{
    const a=[...G[k]].sort((x,y)=>x.localeCompare(y,"zh",{numeric:true}));
    return a.length ? '<optgroup label="'+esc(ncT(k))+'">'+a.map(w=>opt(k+"|"+w)).join("")+'</optgroup>' : ""; }).join("");
}
function ncDashHtml(){
  const every=NC_ALL.map(r=>r.ncr).filter(t=>t.status!=="void"), wq=NC_D.where;
  /* 来源、车间 / 供应商：全页都跟着变；区间：每月开单 / 关单固定看到基准日期为止的近 12 个月，供应商评分固定近 3 个月，其余跟着变（同其他板块） */
  const base=every.filter(t=>(!NC_D.src||ncSrcOf(t)===NC_D.src) && (!wq||ncWhereKey(t)===wq));
  const [from,to]=ncRangeWin(NC_D.range,NC_D.date), inD=x=>x>=from&&x<to;
  const all=base.filter(t=>inD(t.at||0));
  const closed=base.filter(t=>{ const x=ncClosedAt(t); return x && inD(x); });
  const avg=closed.length ? closed.reduce((a,t)=>a+(ncClosedAt(t)-t.at),0)/closed.length : 0;
  const steps=ncStepStats(all).filter(r=>r.k[0]!=="b"||r.n||r.od), nDone=steps.reduce((a,r)=>a+r.n+r.od,0), nLate=steps.reduce((a,r)=>a+r.late,0);
  NC_MON=ncMonStats(base, NC_D.date?ncDay(NC_D.date):0);
  const kpi=(k,v)=>'<div class="nc-kpi"><div class="nc-kn">'+v+'</div><div class="nc-kt">'+esc(ncT(k))+'</div></div>';
  const box=(h,c)=>'<div class="qbox'+(c?' '+c:'')+'">'+h+'</div>', none='<div class="qmix-empty">'+esc(ncT("a_none"))+'</div>';
  const pct=(v,sum)=>sum?Math.round(v/sum*100)+"%":"—", big=(n,u)=>'<div class="qmix-big"><b>'+n.toLocaleString("en-US")+'</b>'+esc(u)+'</div>';
  /* 横条：长度按最大的那项，右边写数量和占全部的比例；名称单独一行，长的不截断 */
  const bars=(rows,sum)=>{ const max=Math.max(1,...rows.map(r=>r[1])); return '<div class="nc-hb">'+rows.map(([k,v,c])=>'<div class="nc-hbr'+(v?'':' nc-z')+'"><span class="nc-hbk">'+esc(k)+'</span><b>'+v.toLocaleString("en-US")+'</b><em>'+pct(v,sum)+'</em><span class="nc-btr"><i class="nc-v'+c+'" style="width:'+(v?Math.max(1.5,v/max*100):0)+'%"></i>'+'</span></div>').join("")+'</div>'; };
  const cnt=(arr,f)=>{ const m=new Map(); arr.forEach(t=>{ const k=f(t); if(k) m.set(k,(m.get(k)||0)+1); }); return [...m.entries()].sort((a,b)=>b[1]-a[1]); };
  /* 平均用掉时限不到 70% 绿、70% 起黄、超过时限红 */
  /* 各步用时：横条是「用掉了时限的百分之几」，时限固定画在 2/3 处，几小时的步骤和几天的步骤才能放在一起看 */
  const limTx=a=>{ const lo=Math.min(...a), up=Math.max(...a); return ncLimTx(lo)+(up>lo?"–"+ncLimTx(up):""); };
  const stepHtml='<div class="nc-stp"><div class="nc-stph"><span></span><span class="nc-stpl"><i>'+esc(ncT("a_limc"))+'</i></span><span>'+esc(ncT("a_avg"))+' / '+esc(ncT("a_limc"))+'</span><span>'+esc(ncT("a_ov"))+'</span></div>'+
    steps.map(r=>{ const q=r.n?r.ratio/r.n:0; return '<div class="nc-stpr"><span class="nc-stpk">'+esc(ncT(r.k))+'</span><span class="nc-btr nc-rel"><i class="'+(q>1?"nc-no":q>=.7?"nc-am":"nc-gn")+'" style="width:'+Math.min(100,q/1.5*100).toFixed(1)+'%"></i><b class="nc-limk"></b></span>'+
      '<span class="nc-stpv">'+(r.n||r.od?'<b>'+esc(r.n?ncDurS(r.ms/r.n):"—")+'</b> / '+esc(limTx(r.lims)):"—")+'</span><span class="nc-stpo'+(r.late?' nc-late':'')+'">'+(r.n||r.od?r.late+'/'+(r.n+r.od):"—")+'</span></div>'; }).join("")+'</div>';
  const srcK=NC_SRC_ALL, src=srcK.map(k=>[ncT("src_"+k),all.filter(t=>ncSrcOf(t)===k).length,...NC_SRC_C[k]]).filter((x,i)=>i<NC_SRC_TYPES.length||x[1]);
  const disp=["rework","conc","ret","scrap"].map(k=>[ncT("d_"+k),all.reduce((a,t)=>a+((t.disp||{})[k]||0),0),...NC_DISP_R[k]]), dSum=disp.reduce((a,r)=>a+r[1],0);
  NC_RINGS=[["#ncsrc",src,ncT("zhang")],["#ncdisp",disp,ncT("pcs")]];
  /* 一张单可以有几个原因：每个原因各算一次，比例按张数，加起来可以超过 100% */
  const cause=all.map(t=>ncCats((t.steps[3].d||{}).cat||((t.log||[]).filter(l=>l.k==="cause").pop()||{x:{}}).x.c)).filter(a=>a.length);
  const cRows=NC_CAUSES.map(c=>[ncCauseName(c),cause.filter(a=>a.includes(c)).length,"b"]).sort((a,b)=>b[1]-a[1]);
  const top=cnt(all,ncDefKey).slice(0,5).map(([k,v])=>[ncDefTr(k),v,"r"]);
  const lg='<span class="nc-lg"><i class="nc-lo"></i>'+esc(ncT("a_o"))+'<i class="nc-lc"></i>'+esc(ncT("a_c"))+'</span>';
  const bar='<h2 class="nc-dh">'+esc(ncT("ncr"))+'</h2><div class="nc-bar"><label class="nc-f"><span>'+esc(tr("区间"))+'</span><select id="ncdrange">'+NC_DRANGES.map(o=>'<option value="'+o[0]+'"'+(NC_D.range===o[0]?' selected':'')+'>'+esc(tr(o[1]))+'</option>').join("")+'</select></label><label class="nc-f"><span>'+esc(tr("基准日期"))+'</span><input type="date" id="ncddate" value="'+esc(NC_D.date||toDateInput(today()))+'"></label>'+
    '<label class="nc-f"><span>'+esc(ncT("f_src"))+'</span><select id="ncdsrc"><option value="">'+esc(ncT("all"))+'</option>'+NC_SRC_ALL.map(k=>'<option value="'+k+'"'+(NC_D.src===k?' selected':'')+'>'+esc(ncT("src_"+k))+'</option>').join("")+'</select></label>'+
    '<label class="nc-f"><span>'+esc(ncT("f_where"))+'</span><select id="ncdwhere">'+ncDashWhere(every, inD)+'</select></label><button type="button" class="recbtn" data-ncact="dclr">'+esc(tr("清除筛选"))+'</button></div>';
  return '<div class="nc-wrap"><section class="nc-card">'+bar+'<div class="nc-kpis">'+kpi("a_avgClose",closed.length?esc(ncDurS(avg)):"—")+kpi("a_lateRate",nDone?Math.round(nLate/nDone*100)+"%":"—")+
    kpi("a_opened",all.length)+kpi("a_closed",closed.length)+'</div></section>'+
    '<div class="qgrid qgrid-21">'+ncPanel("trend",ncT("a_mon"),box('<div class="qtrend" id="ncmon"></div>'),lg,tr("近 12 个月"))+ncPanel("pie",ncT("a_srcT"),box(all.length?'<div id="ncsrc"></div>':none,"qringbox"))+'</div>'+
    '<div class="qgrid qgrid-2">'+ncPanel("clock",ncT("a_step"),box(stepHtml))+ncPanel("rank",ncT("a_top5"),box(top.length?bars(top,all.length):none))+'</div>'+
    '<div class="qgrid qgrid-2">'+ncPanel("gavel",ncT("a_dispT"),box(dSum?'<div id="ncdisp"></div>':none,"qringbox"))+ncPanel("search",ncT("a_causeT"),box(cause.length?big(cause.length,ncT("zhang"))+bars(cRows,cause.length):none))+'</div>'+
    '</div>';
}
/* 「来源」「处置方式」两个环形图（用户 2026-12-28）：网页写进去之后再画，ncRender 里跟 ncMonDraw 一起叫 */
let NC_RINGS=[], NC_RINGSIG="";      /* 同步重画、数没变时不重播动画，同 NC_MONSIG */
function ncRingDraw(){ const sig=JSON.stringify(NC_RINGS), still=sig===NC_RINGSIG; NC_RINGSIG=sig; NC_RINGS.forEach(([id,items,unit])=>qRingDraw($(id),items,unit,still)); }
let NC_IQC_METAS=[];      /* 来料记录的索引：手动开单提示用过的供应商（ncSupNames） */
/* ── 供应商评分，显示在来料检验的数据分析里（iqScoreRender）（2026-12-21 用户定：纯质量 100 分，近 3 个月；等级线 90/70/60（用户 2026-12-21 定 A 改 90；B/C/D 跟体系文件 FM-15）） ──
   合格率 50 = 50 × 来料批次合格率（来料检验已提交的批次，按检验日期落在近 3 个月里）
   退货 20   = 20 − 5 × 处置里有退货的不合格单张数，扣完为止
   8D 15     = 15 × 首次按时交的 8D ÷ 应交的 8D（已交的 + 还没交但已超时的）；一张都没有给满分
   重复 15   = 15 − 5 × 同一不良再次出现的次数（同一种不良第 2 张起每张扣 5），扣完为止
   扣款金额只列出来作参考，不计分。近 3 个月来料不到 5 批的照算分数，但不评级。 */
function ncSupScores(all, now, lots){
  now=now||Date.now();
  const from=new Date(now), day=from.getDate(); from.setMonth(from.getMonth()-3); if(from.getDate()!==day) from.setDate(0); from.setHours(0,0,0,0);      /* 5 月 31 日往前三个月没有 31 日：算到 2 月底，不是 3 月初 */
  const fromT=+from;
  const S=new Map(), get=w=>{ if(!S.has(w)) S.set(w,{w,lots:0,pass:0,ret:0,d8:0,d8ok:0,rep:new Map(),amt:0}); return S.get(w); };
  (lots||[]).forEach(m=>{
    const w=(m.po||"").trim(); if(!w||!m.locked||!m.verdict) return;      /* 一项都没检的（没有判定）不算批次 */
    /* 检验日期存的是 日/月/年，要换成真的日期再比（2026-12-22 修：原来按文字比，只有每月 21 号以后的批次算进来） */
    const d=parseDMY(m.date); if((d ? +d : (m.updatedAt||0))<fromT) return;
    const s=get(w); s.lots++; if(!metaIsNg(m)) s.pass++;
  });
  all.forEach(t=>{
    if(t.src!=="iqc"||!t.where||t.status==="void"||(t.at||0)<fromT) return;
    const s=get(t.where.trim());
    if(t.disp&&t.disp.ret) s.ret++;
    /* 以首次回复是否按时为准（用户 2026-12-22）：每次通知（发出、验证无效后重新要）只看第一次交；
       退回重写再交的不重算 —— 不然首次迟交、被退回的反而得满分 */
    const a2=t.lanes&&t.lanes.a2;
    if(a2&&a2.lim){ const lim=a2.lim*NC_H; let st=0;
      (t.log||[]).forEach(l=>{ if(l.k==="a1"||l.k==="a4n") st=l.t; else if(l.k==="a2"&&st){ s.d8++; if(l.t-st<=lim) s.d8ok++; st=0; } });
      if(st && now-st>lim) s.d8++; }
    const k=ncDefKey(t);
    if(k) s.rep.set(k,(s.rep.get(k)||0)+1);
    s.amt+=((t.lanes&&t.lanes.b3&&t.lanes.b3.d||{}).a)||t.claim||0;
  });
  return [...S.values()].map(s=>{
    const repN=[...s.rep.values()].reduce((a,n)=>a+Math.max(0,n-1),0);
    const q=s.lots?50*s.pass/s.lots:0, r=Math.max(0,20-5*s.ret), e=s.d8?15*s.d8ok/s.d8:15, p=Math.max(0,15-5*repN);
    const tot=Math.round(q+r+e+p), ok=s.lots>=5;
    return Object.assign(s,{repN,q,r,e,p,tot,gr: !ok?"":tot>=90?"A":tot>=70?"B":tot>=60?"C":"D"});
  }).sort((a,b)=>(!a.gr)-(!b.gr) || a.tot-b.tot || b.lots-a.lots);
}
