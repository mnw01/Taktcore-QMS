/* 月度趋势折线（2026-11-29 来料检验先做，随后六个板块共用）。ms = [{d:当月1号, judged, bad}]；
   mode "rate" 画合格率、"n" 画数量；unit 是提示框里数量的单位（批 / 份 / 件 / 柜 / 条 / 支） */
/* 切回数据分析时，上次画的曲线还在、一露出来就从头重播，等带数据那次重画又再播一遍（看着是画到一半
   闪一下重来，用户 2026-11-30）。各板块的看板渲染一开头（读数据之前）先把它藏起来，qTrendDraw 换上新图时再露出 */
function qWait(sel){ const h=$(sel); if(h && h.querySelector("svg")) h.classList.add("qt-wait"); }
function qTrendDraw(host,ms,mode,unit,still){
  if(!host) return;
  host.classList.remove("qt-wait");
  const pnl=host.closest(".qpanel,.iqpanel"), tm=pnl && pnl.querySelector(".qtm .cur");
  if(tm){ mode=tm.dataset.m;
    /* 切换控件开机时可能藏着、滑块量不到宽度：显示出来画图时补一次定位 */
    tm.classList.remove("cur"); tm.classList.add("cur"); }
  host._q={ms,mode,unit};
  const rateMode=mode!=="n";
  const pts=ms.map((m,i)=>({i,m,v:rateMode?(m.judged?(m.judged-m.bad)/m.judged*100:null):m.judged}));
  const has=pts.filter(p=>p.v!=null);
  if(!has.length || (!rateMode && !has.some(p=>p.v))){ host.innerHTML='<div class="iqan-empty">'+esc(tr("没有数据。"))+'</div>'; host.onpointermove=host.onpointerleave=null; return; }
  const W=host.clientWidth||600, H=host.clientHeight||220, L=44, R=44, T=18, B=26;
  let lo, hi;
  if(rateMode){ const mn=Math.min(...has.map(p=>p.v)); lo=Math.max(0,Math.min(90,Math.floor((mn-2)/5)*5)); hi=100; }
  else { lo=0; const mx=Math.max(...has.map(p=>p.v)); hi=Math.max(4,Math.ceil(mx/4)*4); }
  const x=i=>L+i*(W-L-R)/(ms.length-1), y=v=>T+(hi-v)*(H-T-B)/(hi-lo);
  const narrow=W<520, fmt=v=>rateMode?(+v.toFixed(1))+"%":String(Math.round(v));
  const mlab=m=>{ const mo=m.d.getMonth()+1; return LATIN ? monAbbr(mo-1) : (mo===1?String(m.d.getFullYear()).slice(2)+"年1月":mo+"月"); };
  const gid="iqg"+(++Q_GRAD_N);
  let s='<svg viewBox="0 0 '+W+' '+H+'" aria-hidden="true"><defs><linearGradient id="'+gid+'" x1="0" y1="0" x2="0" y2="1">'+
    '<stop offset="0" class="qt-g0"/><stop offset="1" class="qt-g1"/></linearGradient></defs>';
  [lo,(lo+hi)/2,hi].forEach(v=>{ s+='<line class="qt-gl" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text class="qt-ax" x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+fmt(v)+'</text>'; });
  ms.forEach((m,i)=>{ if(narrow && (ms.length-1-i)%2) return; s+='<text class="qt-ax" x="'+x(i)+'" y="'+(H-6)+'" text-anchor="middle">'+esc(mlab(m))+'</text>'; });
  /* 没数据的月份断开，不硬连过去 */
  const segs=[]; let cur=[];
  pts.forEach(p=>{ if(p.v==null){ if(cur.length) segs.push(cur); cur=[]; } else cur.push(p); });
  if(cur.length) segs.push(cur);
  segs.forEach(sg=>{
    const P=sg.map(p=>[+x(p.i).toFixed(1),+y(p.v).toFixed(1)]);
    if(sg.length>1){
      const line=iqcSmooth(P,y(hi),y(lo));
      s+='<path class="qt-ar" fill="url(#'+gid+')" d="'+line+'L'+P[P.length-1][0]+','+y(lo)+'L'+P[0][0]+','+y(lo)+'Z"/><path class="qt-ln" d="'+line+'"/>';
    } else s+='<circle class="qt-dot" cx="'+P[0][0]+'" cy="'+P[0][1]+'" r="3"/>';
  });
  const e=has[has.length-1];
  s+='<circle class="qt-end" cx="'+x(e.i)+'" cy="'+y(e.v)+'" r="4.5"/><text class="qt-endv" x="'+(x(e.i)+8)+'" y="'+(y(e.v)-9)+'">'+fmt(e.v)+'</text>';
  s+='<line class="qt-cx" y1="'+T+'" y2="'+(H-B)+'" visibility="hidden"/><circle class="qt-cd" r="4" visibility="hidden"/></svg><div class="qt-tip" hidden></div>';
  host.innerHTML=s;
  /* 流式出现（用户 2026-11-29）：曲线从左往右画出来，面积随后淡入，最后一点和数字最后出。
     窗口缩放引起的重画不播（still），系统设了「减少动态效果」也不播（见样式） */
  if(!still){
    const svg=host.querySelector("svg");
    host.querySelectorAll(".qt-ln").forEach(pth=>{ try{ pth.style.setProperty("--qtlen", Math.ceil(pth.getTotalLength())); }catch(e){} });
    if(svg) svg.classList.add("qt-anim");
  }
  const cx=host.querySelector(".qt-cx"), cd=host.querySelector(".qt-cd"), tp=host.querySelector(".qt-tip");
  /* 手机（用户 2026-11-29：「想点上去看每个月的情况很难」）：原来只跟 pointermove，手指一抬起就触发
     pointerleave，提示框立刻没了。现在点一下就显示最近那个月、留着不收；手指左右划逐月看；
     点曲线外面才收起（下面那个全局 pointerdown）。鼠标照旧：移上去显示、移开收起 */
  const show=ev=>{
    const r=host.getBoundingClientRect();
    const i=Math.max(0,Math.min(ms.length-1,Math.round((ev.clientX-r.left-L)/((W-L-R)/(ms.length-1)))));
    const p=pts[i], X=x(i);
    cx.setAttribute("x1",X); cx.setAttribute("x2",X); cx.setAttribute("visibility","visible");
    if(p.v!=null){ cd.setAttribute("cx",X); cd.setAttribute("cy",y(p.v)); cd.setAttribute("visibility","visible"); }
    else cd.setAttribute("visibility","hidden");
    tp.hidden=false; tp.style.left=Math.max(70,Math.min(W-70,X))+"px"; tp.style.top=(p.v!=null?y(p.v):T+20)+"px";
    tp.innerHTML=esc(p.m.d.getFullYear()+"/"+(p.m.d.getMonth()+1))+'<br>'+(!p.m.judged ? esc(tr("没有已提交的批次"))
      : '<b>'+pctS(p.m.judged-p.m.bad,p.m.judged)+'%</b> · '+p.m.judged+' '+esc(unit||tr("批"))+(p.m.bad?P_COMMA+esc(tr("不合格"))+' '+p.m.bad:''));
  };
  const hide=()=>{ cx.setAttribute("visibility","hidden"); cd.setAttribute("visibility","hidden"); tp.hidden=true; };
  host._qhide=hide;
  host.onpointermove=show;
  host.onpointerdown=show;
  host.onpointerleave=ev=>{ if(ev.pointerType!=="mouse") return; hide(); };
}
/* 点在曲线外面：收起开着的提示框（手机上提示框点出来以后不会自己收） */
document.addEventListener("pointerdown",ev=>{
  document.querySelectorAll(".qtrend,.qring").forEach(h=>{ if(h._qhide && !h.contains(ev.target)) h._qhide(); });
}, true);
let Q_GRAD_N=0;
/* 月度折线的 12 个格子：截到 anchor 那个月，往前 12 个月；months 是看板算出来的按月统计（带 ym），
   get(m) 返回 [判过的数, 不合格数] */
function q12(months, anchor, get){
  const end=anchor||new Date(), by=new Map((months||[]).map(m=>[m.ym,m])), out=[];
  for(let i=11;i>=0;i--){
    const d=new Date(end.getFullYear(), end.getMonth()-i, 1), m=by.get(ymOf(d)), jb=m?get(m):[0,0];
    out.push({d, judged:jb[0]||0, bad:jb[1]||0});
  }
  return out;
}
/* 判定分布（2026-12-28 由分段条改环形图）：合格绿、不合格红、其余灰。items = [[名称, 数, "ok"|"no"|"na", 浓淡 %（默认 100）]] */
function qMixDraw(host, items, unit){ qRingDraw(host, items.map(([t,n,c,p])=>[tr(t),n||0,c,p]), unit); }
/* 分档占比：环形图 + 图例（用户 2026-12-28：阻燃「燃烧时间分布」、成品「软硬度分布」）。items = [[档位, 数]]，
   按从小到大排；这些档没有合格 / 不合格的意思，不用红绿，由浅到深一种蓝。带颜色的见 qMixDraw。
   鼠标移到（手机点）某一段或右边那一行：两边一起突出，中间换成这一档的数和名称。
   打开时从 12 点顺时针展开、数字淡入，快慢跟月度曲线一样（用户 2027-01-02）；排在下面的，滚到看得见才开始。
   播完就把标记去掉，不然切走再切回来会自己重播。still = 不播 */
const Q_RING_IO=window.IntersectionObserver && new IntersectionObserver(es=>es.forEach(e=>{
  if(e.isIntersecting || !e.target.isConnected){ e.target.classList.add("go"); Q_RING_IO.unobserve(e.target); } }),{threshold:.4});
function qRingDraw(host, items, unit, still){
  if(!host) return;
  host.classList.remove("qt-wait");
  const total=items.reduce((t,i)=>t+i[1],0);
  if(!total){ host.innerHTML='<div class="qmix-empty">'+esc(tr("没有数据。"))+'</div>'; return; }
  const C=2*Math.PI*50, gap=items.filter(i=>i[1]).length>1?1.5:0; let a=0, s="";
  const sh=i=>'style="'+(items[i][2]?'--c:var(--q'+items[i][2]+');--p:'+(items[i][3]||100):'--p:'+Math.round(28+72*i/(items.length-1)))+'%"', nf=n=>n.toLocaleString("en-US");
  items.forEach(([,n],i)=>{ if(!n) return; const k=n/total*C;
    s+='<circle data-i="'+i+'" '+sh(i)+' cx="68" cy="68" r="50" stroke-dasharray="'+Math.max(.8,k-gap).toFixed(2)+' '+C.toFixed(2)+'" stroke-dashoffset="'+(-a).toFixed(2)+'" transform="rotate(-90 68 68)"/>'; a+=k; });
  host.innerHTML='<div class="qring"><svg viewBox="0 0 136 136" aria-hidden="true">'+s+'<text class="qring-n" x="68" y="70">'+nf(total)+'</text><text class="qring-u" x="68" y="86">'+esc(unit||"")+'</text></svg>'+
    '<div class="qmix-leg">'+items.map(([l,n],i)=>'<div><span class="qmix-d" '+sh(i)+'></span><span>'+esc(l)+'</span><b>'+nf(n)+'</b><em>'+pctS(n,total)+'%</em></div>').join("")+'</div></div>';
  const box=host.firstChild, svg=box.firstChild, rows=[...box.lastChild.children], num=svg.querySelector(".qring-n"), cap=svg.querySelector(".qring-u");
  const pick=ev=>{
    const row=ev.target.closest(".qmix-leg > div"); if(row) return rows.indexOf(row);
    /* 按角度算落在哪一段，不靠虚线圆自己的命中范围（各浏览器算法不一样） */
    const r=svg.getBoundingClientRect(), k=136/r.width, x=(ev.clientX-r.left)*k-68, y=(ev.clientY-r.top)*k-68, q=Math.hypot(x,y);
    if(q<36||q>66) return -1;
    let t=(Math.atan2(x,-y)/(2*Math.PI)+1)%1*total; return items.findIndex(i=>(t-=i[1])<0);
  };
  const mark=i=>{
    box.classList.toggle("on",i>=0);
    svg.querySelectorAll("circle").forEach(c=>c.classList.toggle("on",+c.dataset.i===i)); rows.forEach((r,j)=>r.classList.toggle("on",j===i));
    num.textContent=nf(i<0?total:items[i][1]); num.style.fontSize=Math.min(24,118/num.textContent.length)+"px";   /* 六七位数缩小，不顶到环上 */
    cap.textContent=i<0?(unit||""):items[i][0];
    if(i>=0 && cap.getComputedTextLength()>70) cap.textContent=pctS(items[i][1],total)+"%";   /* 名称太长放不下（外语），改写占比 */
  };
  mark(-1);
  if(!still && Q_RING_IO){
    box.classList.add("qr-anim"); Q_RING_IO.observe(box);
    box.onanimationend=ev=>{ if(ev.animationName==="qrdraw") box.classList.remove("qr-anim","go"); };
  }
  box._qhide=()=>mark(-1); box.onpointermove=box.onpointerdown=ev=>mark(pick(ev));
  box.onpointerleave=ev=>{ if(ev.pointerType==="mouse") mark(-1); };
}
function iqcTrendDraw(host,ms){ qTrendDraw(host,ms,IQ_TMODE,tr("批")); }
/* 窗口宽度变了：所有显示着的折线按新宽度重画 */
addEventListener("resize",()=>{ document.querySelectorAll(".qtrend").forEach(h=>{ if(h._q && h.offsetWidth) qTrendDraw(h,h._q.ms,h._q.mode,h._q.unit,true); }); });
