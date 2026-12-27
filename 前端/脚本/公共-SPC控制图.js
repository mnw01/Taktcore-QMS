/* ── SPC 控制图（2026-12-19）：实验室 / 制程 / 成品 / 阻燃四个数据分析共用 ──────────────
   这里只管算控制限、判异常、画图；挑点和提示文字由各板块自己写（labSpcRender / ipSpcRender /
   fqSpcRender / ftSpcRender）。口径（用户 2026-12-19 定方案）：
   · 控制限由图上这批点自己算（第一阶段分析）。规格线另画，跟控制限不是一回事，不混用；
   · 异常三条：超出控制限 / 连续 9 点在中心线同一侧 / 连续 6 点持续上升或下降。
     不良率、拒收比例这类「越低越好」的图只判变坏的方向（up）；
   · 区间跟页面顶部的筛选走；区间里不足 20 个点时向前补到最近 25 个点，说明里写明从哪天起；
     不足 8 个点不画。 */
const SPC_MIN=20, SPC_FILL=25, SPC_FLOOR=8;
const SPC_RULES={1:"超出控制限",2:"连续 9 点在中心线同一侧",3:"连续 6 点持续上升或下降"};
/* all：按时间排好、已经截到区间终点的点（每个点带 t = 毫秒）；from：区间起点（Date，可为空） */
function spcWindow(all, from){
  const inR = from ? all.filter(p=>p.t>=from.getTime()) : all;
  if(inR.length>=SPC_MIN || all.length===inR.length) return {pts:inR, ext:false, nIn:inR.length};
  return {pts:all.slice(-Math.max(SPC_FILL, inR.length)), ext:true, nIn:inR.length};
}
/* 补点时的说明：「所选区间只有 N 批，已向前补足到最近 25 批（自 dd/mm/yyyy 起）」 */
function spcExtNote(w, unit){
  if(!w.ext) return "";
  const d0=fmtD(new Date(w.pts[0].t));
  if(LANG==="en") return "The selected range has only "+w.nIn+" "+unit+"; extended back to the last "+w.pts.length+" "+unit+" (from "+d0+"). ";
  if(LANG==="id") return "Rentang terpilih hanya memiliki "+w.nIn+" "+unit+"; sudah dilengkapi mundur hingga "+w.pts.length+" "+unit+" terakhir (mulai "+d0+"). ";
  return "所选区间只有 "+w.nIn+" "+unit+"，已向前补足到最近 "+w.pts.length+" "+unit+"（自 "+d0+" 起）。";
}
const spcFew=()=>L3("点数不足 "+SPC_FLOOR+" 个，无法计算控制限。", "Jumlah titik kurang dari "+SPC_FLOOR+"; batas kendali tidak dapat dihitung.", "Fewer than "+SPC_FLOOR+" points; control limits cannot be calculated.");
const spcAt=(x,i)=>Array.isArray(x)?x[i]:x;
const spcMean=a=>a.length ? a.reduce((s,x)=>s+x,0)/a.length : 0;
/* 单值-移动极差：σ = MR̄ / 1.128（d2，n=2），MR 图上限 = 3.267 × MR̄（D4） */
function spcIMR(v, floor0){
  const cl=spcMean(v), mr=[null];
  for(let i=1;i<v.length;i++) mr.push(Math.abs(v[i]-v[i-1]));
  const mrBar=spcMean(mr.slice(1)), s=mrBar/1.128;
  let lcl=cl-3*s; if(floor0 && lcl<0) lcl=0;
  return {cl, ucl:cl+3*s, lcl, sigma:s, mr, mrBar, mrUcl:3.267*mrBar};
}
/* Laney p′：每个点的 σ 按自己的检查数量算，再乘 σz（标准化残差的移动极差 / 1.128）。
   检查数量上千件时普通 p 图的限极窄，班与班之间正常的波动就会被当成异常（实测几乎每班都报警），
   σz 把这部分波动算进来。σz≈1 时就是普通 p 图。 */
function spcLaney(x, n){
  const X=x.reduce((a,b)=>a+b,0), N=n.reduce((a,b)=>a+b,0), p=N?X/N:0;
  if(!(p>0 && p<1)) return {cl:p, ucl:x.map(()=>p), lcl:x.map(()=>p), sz:null};
  const sd=n.map(k=>Math.sqrt(p*(1-p)/k));
  const z=x.map((k,i)=>(k/n[i]-p)/sd[i]);
  let m=0; for(let i=1;i<z.length;i++) m+=Math.abs(z[i]-z[i-1]);
  const sz=z.length>1 ? m/(z.length-1)/1.128 : 1;
  return {cl:p, ucl:sd.map(s=>p+3*s*sz), lcl:sd.map(s=>Math.max(0,p-3*s*sz)), sz};
}
/* 拒收份数很少的 p 图（平均每周一两份）：±3σ 近似在这里偏得厉害（右偏，误报偏多），
   改按二项分布算：上限取「≥ k 份的概率不超过 0.135%」的最小 k，下限同理。
   画线画在 k − 0.5 处，落在线上方的点就是异常。 */
function spcPExact(x, n){
  const X=x.reduce((a,b)=>a+b,0), N=n.reduce((a,b)=>a+b,0), p=N?X/N:0;
  const A=0.00135;
  const lim=k=>{
    if(!(p>0 && p<1)) return {uk:Infinity, lk:-1};
    let pm=Math.pow(1-p,k), cdf=0, lk=-1, uk=k+1;
    for(let j=0;j<=k;j++){
      if(1-cdf<=A){ uk=j; break; }      /* 1 − P(X ≤ j−1) = P(X ≥ j) */
      cdf+=pm;
      if(cdf<=A) lk=j;
      pm=pm*(k-j)/(j+1)*p/(1-p);
    }
    return {uk, lk};
  };
  const L=n.map(lim);
  return { cl:p,
    ucl:L.map((l,i)=>Math.min(1,(l.uk-0.5)/n[i])),
    lcl:L.map((l,i)=>l.lk>=0 ? (l.lk+0.5)/n[i] : 0),
    uk:L.map(l=>l.uk) };
}
/* 三条判异规则；返回每个点违反了哪几条（[1,2,…]）。up = 只判变大的方向 */
function spcRules(v, cl, ucl, lcl, up){
  const f=v.map(()=>[]), e=1e-12;
  v.forEach((x,i)=>{ if(x>spcAt(ucl,i)+e || (!up && x<spcAt(lcl,i)-e)) f[i].push(1); });
  let run=0, side=0;
  v.forEach((x,i)=>{
    const c=spcAt(cl,i), s = x>c+e ? 1 : x<c-e ? -1 : 0;
    if(s && s===side) run++; else { side=s; run=s?1:0; }
    if(run>=9 && (!up || side>0)) f[i].push(2);
  });
  let inc=0, dec=0;
  for(let i=1;i<v.length;i++){
    if(v[i]>v[i-1]+e){ inc++; dec=0; } else if(v[i]<v[i-1]-e){ dec++; inc=0; } else { inc=0; dec=0; }
    if(inc>=5 || (!up && dec>=5)) f[i].push(3);
  }
  return f;
}
/* 过程能力：σ 用组内（移动极差）估计；单侧规格只算有的那一侧 */
function spcCpk(mu, s, lsl, usl){
  if(!(s>0)) return null;
  const a=[];
  if(usl!=null) a.push((usl-mu)/(3*s));
  if(lsl!=null) a.push((mu-lsl)/(3*s));
  return a.length ? Math.min(...a) : null;
}
/* 数字显示几位小数：按 σ 的量级，至少能看出控制限之间的差别 */
function spcDec(s){ return !(s>0) ? 2 : Math.max(0, Math.min(3, Math.ceil(-Math.log10(s))+1)); }
function spcTicks(lo,hi,k){
  const raw=(hi-lo)/k||1, mag=Math.pow(10,Math.floor(Math.log10(raw)));
  const st=[1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=raw-1e-12)||raw, out=[];
  for(let t=Math.ceil(lo/st-1e-9)*st; t<=hi+1e-9; t+=st) out.push(+t.toFixed(10));
  return out;
}
/* 统计条：[[名称, 值, "bad"|"good"|""]] */
const spcStats = a => '<div class="qs-stats">'+a.map(s=>'<span>'+esc(tr(s[0]))+'<b'+(s[2]?' class="qs-v-'+s[2]+'"':'')+'>'+esc(s[1])+'</b></span>').join("")+'</div>';
const spcCpkCls = c => c==null ? "" : c<1 ? "bad" : c>=1.33 ? "good" : "";
const spcEmpty = (host,msg) => { if(!host) return; host._spc=null; host.innerHTML='<div class="qs-empty">'+esc(msg)+'</div>'; };
/* 画图。c = { pts:[{v, d:Date, tip:已转义的 HTML}], cl, ucl, lcl（数或逐点数组）, usl, lsl,
   fmt(v), floor0, up, flags, mr:{v,bar,ucl}|null, mrFmt, stats:HTML, note }。
   点上可选 oos（2026-12-19 阻燃按单面判定加的）：超标准 —— 点外面套一个红圈（标准判定跟控制限判异是两回事，单独画）；
   oosTxt（已转义的 HTML）写超在哪、超多少。悬停提示里「超标准」跟判异的几条（超出控制限…）一起列，两种都超就两条都写
   （用户 2026-12-19：「超出了控制和标准的为什么只显示超出控制限？」）。
   宽度变了（窗口、侧边栏、从隐藏变显示）由 SPC_RO 重画 */
let SPC_RO=null;
function spcDraw(host, c){
  if(!host) return;
  host._spc=c;
  if(!SPC_RO && window.ResizeObserver){
    SPC_RO=new ResizeObserver(es=>es.forEach(en=>{ const h=en.target; if(h._spc && h.clientWidth && h.clientWidth!==h._spcW) spcDraw(h,h._spc); }));
  }
  if(SPC_RO) SPC_RO.observe(host);
  const W=host.clientWidth;
  host._spcW=W;
  if(!W) return;
  const P=c.pts, n=P.length, narrow=W<520;
  const L=narrow?40:52, R=narrow?62:86, T=10, B=22;
  const HI=narrow?190:236, HM=c.mr?(narrow?78:96):0, GAP=c.mr?28:0;
  const H=T+HI+GAP+HM+B, x0=L, x1=W-R;
  const x=i=> n>1 ? x0+i*(x1-x0)/(n-1) : (x0+x1)/2;
  const fmt=c.fmt||(v=>String(v));
  /* 上图的纵轴：点、中心线、控制限都要放得下；规格线离得太远（防火 PHRR 读数 30 上下、上限 200）
     就不硬塞进来 —— 塞进来整张图会被压成一条线 —— 改在右边写「USL 200 ↑」 */
  const lims=[]; ["cl","ucl","lcl"].forEach(k=>{ const a=c[k]; if(a==null) return; (Array.isArray(a)?a:[a]).forEach(q=>lims.push(q)); });
  let lo=Math.min(...P.map(p=>p.v),...lims), hi=Math.max(...P.map(p=>p.v),...lims);
  const span0=(hi-lo)||Math.abs(hi)*0.1||1;
  const specs=[], off=[];
  [["USL",c.usl],["LSL",c.lsl]].forEach(([k,v])=>{
    if(v==null) return;
    if(v>=lo-span0*0.6 && v<=hi+span0*0.6){ specs.push([k,v]); lo=Math.min(lo,v); hi=Math.max(hi,v); }
    else off.push([k,v]);
  });
  const pad=((hi-lo)||span0)*0.08; lo-=pad; hi+=pad;
  if(c.floor0 && lo<0) lo=0;
  const y=v=>T+(hi-v)*HI/(hi-lo);
  let s='<svg viewBox="0 0 '+W+' '+H+'" height="'+H+'" aria-hidden="true">';
  spcTicks(lo,hi,narrow?3:4).forEach(t=>{
    s+='<line class="qs-gl" x1="'+x0+'" x2="'+x1+'" y1="'+y(t).toFixed(1)+'" y2="'+y(t).toFixed(1)+'"/>'+
       '<text class="qs-ax" x="'+(x0-6)+'" y="'+(y(t)+4).toFixed(1)+'" text-anchor="end">'+esc(fmt(t))+'</text>';
  });
  /* 一条线：定值画直线，逐点的（制程、成品的控制限随检查数量变）画成台阶 */
  const line=(a,cls,yf)=>{
    if(a==null) return "";
    if(!Array.isArray(a)) return '<line class="'+cls+'" x1="'+x0+'" x2="'+x1+'" y1="'+yf(a).toFixed(1)+'" y2="'+yf(a).toFixed(1)+'"/>';
    let d="";
    a.forEach((q,i)=>{
      const xa = i ? (x(i-1)+x(i))/2 : x0, xb = i<n-1 ? (x(i)+x(i+1))/2 : x1;
      d += (i ? "V" : "M"+xa.toFixed(1)+" ")+yf(q).toFixed(1)+"H"+xb.toFixed(1);
    });
    return '<path class="'+cls+'" d="'+d+'"/>';
  };
  /* 右边的线名 + 数值，竖向至少隔 13px，免得挤在一起 */
  const labels=(arr,top,bot)=>{
    arr.sort((a,b)=>a[1]-b[1]);
    for(let i=0;i<arr.length;i++){ arr[i][1]=Math.max(top+4, i?Math.max(arr[i][1],arr[i-1][1]+13):arr[i][1]); }
    for(let i=arr.length-1;i>=0;i--){ arr[i][1]=Math.min(i<arr.length-1?arr[i+1][1]-13:bot-2, arr[i][1]); }
    return arr.map(a=>'<text class="qs-lb qs-lb-'+a[2]+'" x="'+(x1+6)+'" y="'+(a[1]+4).toFixed(1)+'">'+esc(a[0])+'</text>').join("");
  };
  const last=a=>Array.isArray(a)?a[a.length-1]:a;
  s+=line(c.ucl,"qs-lim",y)+(c.up?"":line(c.lcl,"qs-lim",y))+line(c.cl,"qs-cl",y);
  specs.forEach(([k,v])=>{ s+=line(v,"qs-spec",y); });
  const lb=[["UCL "+fmt(last(c.ucl)), y(last(c.ucl)), "lim"], ["CL "+fmt(last(c.cl)), y(last(c.cl)), "cl"]];
  if(!c.up || last(c.lcl)>0) lb.push(["LCL "+fmt(last(c.lcl)), y(last(c.lcl)), "lim"]);
  specs.forEach(([k,v])=>lb.push([k+" "+fmt(v), y(v), "spec"]));
  off.forEach(([k,v])=>lb.push([k+" "+fmt(v)+(v>hi?" ↑":" ↓"), v>hi?T:T+HI, "spec"]));
  s+=labels(lb,T,T+HI);
  s+='<path class="qs-ln" d="'+P.map((p,i)=>(i?"L":"M")+x(i).toFixed(1)+","+y(p.v).toFixed(1)).join("")+'"/>';
  if(n<=150) P.forEach((p,i)=>{ if(!c.flags[i].length) s+='<circle class="qs-dot" cx="'+x(i).toFixed(1)+'" cy="'+y(p.v).toFixed(1)+'" r="2.2"/>'; });
  P.forEach((p,i)=>{ if(c.flags[i].length) s+='<circle class="qs-bad" cx="'+x(i).toFixed(1)+'" cy="'+y(p.v).toFixed(1)+'" r="3.8"/>'; });
  P.forEach((p,i)=>{ if(p.oos) s+='<circle class="qs-oos" cx="'+x(i).toFixed(1)+'" cy="'+y(p.v).toFixed(1)+'" r="6.5"/>'; });
  /* 下图：移动极差 */
  let ym=null;
  if(c.mr){
    const t2=T+HI+GAP, mv=c.mr.v.filter(q=>q!=null), mhi=Math.max(c.mr.ucl, ...mv)*1.1||1;
    ym=v=>t2+(mhi-v)*HM/mhi;
    s+='<text class="qs-cap" x="'+x0+'" y="'+(t2-9)+'">'+esc(tr("移动极差 MR"))+'</text>';
    s+='<line class="qs-gl" x1="'+x0+'" x2="'+x1+'" y1="'+ym(0).toFixed(1)+'" y2="'+ym(0).toFixed(1)+'"/>';
    s+=line(c.mr.ucl,"qs-lim",ym)+line(c.mr.bar,"qs-cl",ym);
    s+=labels([["UCL "+(c.mrFmt||fmt)(c.mr.ucl), ym(c.mr.ucl), "lim"], ["MR̄ "+(c.mrFmt||fmt)(c.mr.bar), ym(c.mr.bar), "cl"]], t2, t2+HM);
    s+='<path class="qs-ln" d="'+c.mr.v.map((q,i)=>q==null?"":(i>1?"L":"M")+x(i).toFixed(1)+","+ym(q).toFixed(1)).join("")+'"/>';
    c.mr.v.forEach((q,i)=>{ if(q!=null && q>c.mr.ucl+1e-12) s+='<circle class="qs-bad" cx="'+x(i).toFixed(1)+'" cy="'+ym(q).toFixed(1)+'" r="3.2"/>'; });
  }
  /* 横轴：最多 6 个日期 */
  const k=Math.min(n, narrow?4:6), seen=new Set(), labs=new Set();
  for(let j=0;j<k;j++){
    const i=k>1?Math.round(j*(n-1)/(k-1)):0; if(seen.has(i)) continue; seen.add(i);
    const d=P[i].d, lab=d ? String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0") : "";
    if(labs.has(lab)) continue; labs.add(lab);   /* 同一天测了好几张床垫时，同一个日期只写一次 */
    s+='<text class="qs-ax" x="'+x(i).toFixed(1)+'" y="'+(H-6)+'" text-anchor="'+(i===0&&n>1?"start":i===n-1&&n>1?"end":"middle")+'">'+esc(lab)+'</text>';
  }
  s+='<line class="qs-cx" y1="'+T+'" y2="'+(T+HI+GAP+HM)+'" visibility="hidden"/><circle class="qs-hot" r="5" visibility="hidden"/></svg>';
  const leg='<div class="qs-leg"><span><i class="qs-k-cl"></i>'+esc(tr("中心线"))+'</span><span><i class="qs-k-lim"></i>'+esc(tr("控制限"))+'</span>'+
    ((c.usl!=null||c.lsl!=null)?'<span><i class="qs-k-spec"></i>'+esc(tr(c.usl!=null&&c.lsl!=null?"标准上下限":c.usl!=null?"标准上限":"标准下限"))+'</span>':'')+
    '<span><i class="qs-k-bad"></i>'+esc(tr("异常点"))+'</span>'+
    (P.some(p=>p.oos)?'<span><i class="qs-k-oos"></i>'+esc(tr("超标准"))+'</span>':'')+'</div>';
  host.innerHTML=(c.stats||"")+'<div class="qs-plot">'+s+'<div class="qs-tip" hidden></div></div>'+leg+
    (c.note?'<p class="qs-note">'+esc(c.note)+'</p>':'');
  const plot=host.querySelector(".qs-plot"), cx=plot.querySelector(".qs-cx"), hot=plot.querySelector(".qs-hot"), tp=plot.querySelector(".qs-tip");
  /* 跟月度折线一样：鼠标移上去显示、移开收起；手机点一下显示、留着，点图外面才收 */
  const show=ev=>{
    const r=plot.getBoundingClientRect(), px=(ev.clientX-r.left)*W/(r.width||W);
    const i=n>1 ? Math.max(0,Math.min(n-1,Math.round((px-x0)/((x1-x0)/(n-1))))) : 0;
    const X=x(i), Y=y(P[i].v);
    cx.setAttribute("x1",X); cx.setAttribute("x2",X); cx.setAttribute("visibility","visible");
    hot.setAttribute("cx",X); hot.setAttribute("cy",Y); hot.setAttribute("visibility","visible");
    const fl=(P[i].oos ? '<br><b>⚠ '+esc(tr("超标准"))+(P[i].oosTxt ? '：'+P[i].oosTxt : '')+'</b>' : '')+
      c.flags[i].map(q=>'<br><b>⚠ '+esc(tr(SPC_RULES[q]))+'</b>').join("")+
      (c.mr && c.mr.v[i]!=null && c.mr.v[i]>c.mr.ucl+1e-12 ? '<br><b>⚠ '+esc(tr("移动极差超出控制限"))+'</b>' : '');
    tp.innerHTML=P[i].tip+fl;
    tp.hidden=false;
    tp.classList.toggle("qs-below", Y<96);
    tp.style.left=Math.max(100,Math.min(W-100,X))*(r.width||W)/W+"px";
    tp.style.top=Y*(r.height||H)/H+"px";
  };
  const hide=()=>{ cx.setAttribute("visibility","hidden"); hot.setAttribute("visibility","hidden"); tp.hidden=true; };
  host._spcHide=hide;
  plot.onpointermove=show; plot.onpointerdown=show;
  plot.onpointerleave=ev=>{ if(ev.pointerType==="mouse") hide(); };
}
document.addEventListener("pointerdown",ev=>{
  document.querySelectorAll(".qspc").forEach(h=>{ if(h._spcHide && !h.contains(ev.target)) h._spcHide(); });
}, true);
/* 面板里的切换（测试项、图的种类…）和下拉：换了就让这个面板自己重算（各板块在 host._spcRender 上挂函数） */
function spcRerun(el){ const p=el.closest(".qpanel,.iqpanel"), h=p && p.querySelector(".qspc"); if(h && h._spcRender) h._spcRender(); }
document.addEventListener("click",e=>{
  const b=e.target.closest(".qspc-bar .qtm button[data-sv]"); if(!b || b.classList.contains("cur")) return;
  b.parentNode.querySelectorAll("button").forEach(x=>x.classList.toggle("cur",x===b));
  spcRerun(b);
});
document.addEventListener("change",e=>{ if(e.target.closest && e.target.closest(".qspc-bar")) spcRerun(e.target); });
const spcSv = sel => { const b=document.querySelector(sel+" button.cur"); return b ? b.dataset.sv : ""; };
/* 把某个切换组切到指定值（页面顶部的筛选指定了产品类型之类时用）；没有这个值就不动 */
function spcSetSv(sel, v){
  const g=document.querySelector(sel), b=g && g.querySelector('button[data-sv="'+CSS.escape(v)+'"]');
  if(b) g.querySelectorAll("button").forEach(x=>x.classList.toggle("cur",x===b));
}
const spcTipDate = d => d ? fmtD(d) : "";
