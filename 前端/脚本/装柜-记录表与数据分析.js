/* ── 装柜检验：记录表 ─────────────────────────────────────────────── */
const orecHas=(v,q)=>!q||String(v||"").toLowerCase().includes(q);
async function orecRender(){
  const podi=$("#orec-podi").value.trim().toLowerCase();
  const container=$("#orec-container").value.trim().toLowerCase();
  const verdict=$("#orec-verdict").value;
  let rows=(await metaAll()).filter(r=>r.type==="oqc");
  /* 先按范围切掉大头，再走其它筛选 —— 日期框是这个窗口的锚点，不是独立条件 */
  rows = rangeFilter("#orec-range","#orec-date",rows,r=>r.date);
  if(verdict) rows=rows.filter(r=>(r.verdict||"")===verdict);
  if(podi) rows=rows.filter(r=>orecHas(r.podi,podi));
  if(container) rows=rows.filter(r=>orecHas(r.container,container));
  recSort(rows, r=>r.date);
  const total = rows.length;          /* 筛完、截断前 —— 小字要报的是这个 */
  rows = rangeCap(rows,"#orec-range");
  rangeNote("#orec-scope","#orec-range","#orec-date",rows.length,total);
  $("#orec-table").innerHTML = !rows.length
    ? '<tbody><tr><td class="orec-empty" colspan="9">没有记录。</td></tr></tbody>'
    : '<thead><tr><th class="seq">序号</th><th>PO/DI</th><th>柜号</th><th>封条号</th><th>装柜日期</th><th>检验员</th><th>判定</th><th>状态</th>'+recHdTh()+'</tr></thead>'+
      '<tbody>'+rows.map((r,i)=>{
        const bad=r.verdict==="reject", pend=!r.verdict;
        const cls=(rowCur("oqc",r.id,OR)?"cur ":"")+(r.locked?"":"draft");
        return '<tr data-row="'+esc(r.id)+'"'+(cls.trim()?' class="'+cls.trim()+'"':'')+
          '><td class="seq">'+(i+1)+'</td>'+
          '<td>'+esc(r.podi||"—")+'</td>'+
          '<td>'+esc(r.container||"（未填）")+'</td>'+
          '<td>'+esc(r.seal||"—")+'</td>'+
          '<td>'+esc(recDateTxt(r.date))+'</td>'+
          '<td>'+esc(r.inspector||"—")+'</td>'+
          '<td><span class="orec-badge '+(pend?"na":bad?"no":"ok")+'">'+(pend?"待检查":bad?"不合格":"合格")+'</span>'+
            (r.override?'<span class="recmark">人工改判</span>':'')+'</td>'+
          '<td>'+recStCell(r.id,r.locked,"data-orpt")+'</td><td>'+recHdCell(r.id,bad)+'</td></tr>';
      }).join('')+'</tbody>';
  liveSee("#orec");
}
$("#orecbtn").addEventListener("click",()=>oqcShow("rec"));
$("#oqe-close").addEventListener("click",()=>oqcShow("rec"));

/* ── 数据分析 ──────────────────────────────────────────────────────────
   全部只算**已提交锁定**的柜（meta 行上的 locked）。没锁的还在改，
   算进来数字会跳，评审明确要求按已锁的算。 */

/* 床垫类型归一化。明细「类型」那一列是人手填的，同一种东西写法很多：
   海绵垫 / 海绵床垫 / 海绵 / N-海绵床垫 …… 全站规范的类型只有两个
   （弹簧床垫 / 海绵床垫，见成品报告和各板块筛选器），所以按关键字归。
   类型优先取明细里填的，填了空就退回产品基础资料 PMAT 的第三列。 */
function oqTypeOf(g){
  const raw = String(g.dept||"").trim()
           || ((PMAT_BY_M[g.sku]||[])[2]||"");
  const t = String(raw).replace(/\s+/g,"");
  if(!t) return "";
  if(/弹簧|spring/i.test(t)) return "弹簧床垫";
  if(/海绵|泡棉|foam/i.test(t)) return "海绵床垫";
  return "";
}

async function oqcDashAgg(rangeO){
  const range=rangeO||$("#oqd-range").value||"cur", type=$("#oqd-type").value;
  let rows=(await metaAll()).filter(r=>r.type==="oqc" && r.locked);
  /* 区间换算走共用的 labRangeOf —— 成品和实验室的「近 3 个月」用的也是它，
     三个板块同一个说法就得是同一个窗口。
     「全部」不按日期筛：没填装柜日期的柜也该出现，不然它在任何区间里都消失。 */
  if(range!=="all"){
    const w=labRangeOf(range, dashAnchor("#oqd-date"));
    const lo=w.from?w.from.getTime():0, hi=w.to?w.to.getTime():Infinity;
    rows=rows.filter(r=>{ const d=parseDMY(r.date); return d && d.getTime()>=lo && d.getTime()<hi; });
  }

  const out={ n:0, qty:0, ok:0, no:0, from:null, to:null,
              checks:new Map(), skus:new Map(), months:new Map(), days:new Map() };
  /* 用现成的 withPool 限流并发拉，别一条条串着 await —— 那个 helper 就是为
     「几百条记录逐条 await 把耗时拖成分钟级」写的（见它自己的注释）。

     ⚠ 汇总必须写在 worker **里面**，不能先收集再遍历：dbGet 返回的是整条记录，
     **照片 Blob 也在里面**。几百个已锁柜 × 每柜十几张图，先收集就等于把它们
     同时钉在内存里；写在里面则每条汇总完就能回收。
     并发改同一个 out 是安全的：JS 单线程，而这一段里没有 await，
     对别的 worker 来说它是原子的。
     withPool 是 allSettled 语义，单条抛错不打断其余。 */
  await withPool(rows, 8, async m=>{
    let rec; try{ rec=await dbGet(m.id); }catch(e){ return; }
    if(!rec) return;
    oqcNorm(rec);
    /* 筛了类型就只留该类型的货物行；这个柜一行都不剩，整柜不计 */
    const goods=(rec.oqc.goods||[]).filter(g=>!type || oqTypeOf(g)===type);
    if(type && !goods.length) return;

    out.n++;
    let rq=0;
    goods.forEach(g=>{
      const a=lnum(g.actual)||0;
      out.qty+=a; rq+=a;
      const sku=String(g.sku||"").trim();
      if(sku && a){
        /* 每个 SKU 记「数量 + 出现过的类型集合」。同一个 SKU 在不同柜里
           理论上是同一类，但明细是人手填的，收成集合才能把不一致暴露出来
           （渲染时显示「混合」），而不是随便取一个。 */
        let e=out.skus.get(sku);
        if(!e) out.skus.set(sku,e={q:0,types:new Set()});
        e.q+=a;
        const t=oqTypeOf(g); if(t) e.types.add(t);
      }
    });

    const v=oqcVerdict(rec);
    if(v==="reject") out.no++; else if(v==="accept") out.ok++;

    OQC_CHECKS.forEach(([k])=>{
      /* 检验项目存的是 "ok" / "ng"，不是 √ / ×（见 oqcAutoVerdict）。
         第一版按 × 数，对真实数据一条都数不出来。 */
      if(((rec.oqc.checks||{})[k]||{}).r==="ng") out.checks.set(k,(out.checks.get(k)||0)+1);
    });

    /* (rec.fields||{})：oqcNorm 只规范 rec.oqc，不保证 fields 存在；
       这里抛一次就是整屏卡在「读取中」。 */
    const d=parseDMY((rec.fields||{}).date);
    if(d){
      if(!out.from||d<out.from) out.from=d;
      if(!out.to  ||d>out.to  ) out.to=d;
      const ym=ymOf(d);
      let mo=out.months.get(ym);
      if(!mo) out.months.set(ym,mo={ym,n:0,pass:0,fail:0});
      mo.n++;
      if(v==="reject") mo.fail++; else if(v==="accept") mo.pass++;
      /* 每日出货：一天一格（柜数、件数、不合格柜） */
      const dk=d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate();
      let dy=out.days.get(dk);
      if(!dy) out.days.set(dk,dy={n:0,q:0,bad:0});
      dy.n++; dy.q+=rq; if(v==="reject") dy.bad++;
    }
  });
  out.byMonth=[...out.months.values()].sort((a,b)=>a.ym.localeCompare(b.ym));
  out.byCheck=[...out.checks.entries()].sort((a,b)=>b[1]-a[1]);
  out.bySku  =[...out.skus.entries()].sort((a,b)=>b[1].q-a[1].q);
  return out;
}

/* 连着改两次筛选，先开始的那次后读完：只画最后一次的（同来料 IQ_DASH_SEQ，2026-12-29） */
let OQ_DASH_SEQ=0;
async function oqdashRender(){
  const seq=++OQ_DASH_SEQ;
  qWait("#oqd-months");
  rangeToday("#oqd-date");
  $("#oqd-kpis").innerHTML='<div class="oqan-kpi"><div class="n">…</div><div class="t">读取中</div></div>';
  const a=await oqcDashAgg();
  if(seq!==OQ_DASH_SEQ) return;
  const judged=a.ok+a.no;
  const kpi=(n,t,c)=>'<div class="oqan-kpi'+(c?" "+c:"")+'"><div class="n">'+n+'</div><div class="t">'+esc(tr(t))+'</div></div>';
  $("#oqd-kpis").innerHTML=
    kpi(ipn(a.n),"装柜数量","")+
    kpi(ipn(a.qty),"出货数量","")+
    kpi(judged?pctS(a.ok,judged)+"%":"—","合格率",a.no?"bad":"good")+
    kpi(ipn(a.no),"不合格柜",a.no?"bad":"");
  $("#oqd-scope").textContent = a.n
    ? tr("区间内")+" "+a.n+" "+tr("个已锁定的柜，实际数据在")+" "+fmtD(a.from)+" ~ "+fmtD(a.to)
    : tr("该区间没有已提交锁定的记录。");

  /* 月度合格率：条的**总宽**按当月柜数占最大月的比例，条**内部**按合格/不合格
     分段 —— 跟实验室那张一个读法，不然两个板块的同名图表读法不一样。 */
  const a12=await oqcDashAgg("t12");
  if(seq!==OQ_DASH_SEQ) return;
  qTrendDraw($("#oqd-months"), q12(a12.byMonth, dashAnchor("#oqd-date"), m=>[m.pass+m.fail, m.fail]), "rate", tr("柜"));
  qMixDraw($("#oqd-mix"), [["合格", a.ok, "ok"], ["不合格", a.no, "no"], ["未判定", Math.max(0,a.n-a.ok-a.no), "na"]], tr("柜"));
  oqDayDraw($("#oqd-day"), a);

  /* 不合格项：只列出现过的（评审：有才显示没有就不显示） */
  const maxc=a.byCheck.length?a.byCheck[0][1]:1;
  const full=k=>{ const it=OQC_CHECKS.find(x=>x[0]===k); return it?tr(it[1]):k; };
  const label=k=>OQC_ITEM_SHORT[k] ? tr(OQC_ITEM_SHORT[k]) : full(k);
  $("#oqd-checks").innerHTML = a.byCheck.length
    ? a.byCheck.map(([k,n])=>'<div class="oqan-item" title="'+esc(full(k))+'"><span>'+esc(label(k))+'</span>'+
        '<span class="track"><span class="fill" style="width:'+(maxc?Math.round(n/maxc*100):0)+'%"></span></span>'+
        '<span class="num">'+ipn(n)+' '+esc(tr("柜"))+'　'+(a.n?pctS(n,a.n)+"%":"—")+'</span></div>').join('')
    : '<div class="oqan-empty">'+esc(tr("没有不合格项。"))+'</div>';

  const top=a.bySku.slice(0,15);
  /* 一个 SKU 只该属于一类；真收到两类说明明细填岔了，显示「混合」而不是
     随便挑一个 —— 挑一个会把数据问题藏起来。 */
  const skuType=e=> e.types.size===1 ? tr([...e.types][0])
                  : e.types.size     ? tr("混合") : "—";
  $("#oqd-skus").innerHTML = !top.length
    ? '<tbody><tr><td class="orec-empty" colspan="5">'+esc(tr("没有数据。"))+'</td></tr></tbody>'
    : '<thead><tr><th class="seq">'+esc(tr("序号"))+'</th><th>'+esc(tr("型号"))+'</th>'+
      '<th>'+esc(tr("床垫类型"))+'</th>'+
      '<th class="num">'+esc(tr("出货数量"))+'</th><th class="num">'+esc(tr("占比"))+'</th></tr></thead><tbody>'+
      top.map(([sku,e],i)=>'<tr><td class="seq">'+(i+1)+'</td><td>'+esc(sku)+'</td>'+
        '<td>'+esc(skuType(e))+'</td>'+
        '<td class="num">'+ipn(e.q)+'</td>'+
        '<td class="num">'+(a.qty?pctS(e.q,a.qty)+"%":"—")+'</td></tr>').join('')+'</tbody>';
  liveSee("#oqdash");
}

/* 每日出货（用户 2026-12-20）：上下两张图对齐 —— 装柜数（柜）、出货数量（件）。不做双纵轴，两个数差两个数量级。
   横轴是区间里的每一天（「当月」只画到基准日期那天，不画还没到的日子）；3 个月以内每天一根柱，
   超过 92 天改成按天的折线（用户：「三个月也按天…范围再大的话就换成线了」）。
   折线上没出货的天不画点，连续 3 天以上没出货就断开，不硬连（线上 8/22 只有一柜、下一柜在 9/1，硬连是一条长斜线）。
   虚线 = 有出货的天的平均，只作参考，不是控制限。 */
function oqDayRange(a){
  const range=$("#oqd-range").value||"cur";
  const anc=dashAnchor("#oqd-date")||new Date(), ad=new Date(anc.getFullYear(),anc.getMonth(),anc.getDate());
  if(range==="all") return a.from ? {from:a.from, to:a.to} : null;
  const w=labRangeOf(range, anc);
  let to=new Date(w.to.getFullYear(), w.to.getMonth(), w.to.getDate()-1);
  if(to>ad) to=ad;
  return to<w.from ? null : {from:w.from, to};
}
function oqDayDraw(host, a, still){
  if(!host) return;
  host._od=a;
  const rg=oqDayRange(a), days=[];
  if(rg) for(let d=new Date(rg.from.getFullYear(),rg.from.getMonth(),rg.from.getDate()); d<=rg.to; d=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1)) days.push(d);
  const pts=days.map(d=>Object.assign({d}, a.days.get(d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate())||{n:0,q:0,bad:0}));
  const ship=pts.filter(p=>p.n);
  if(!ship.length){ host.innerHTML='<div class="od-empty">'+esc(tr("没有数据。"))+'</div>'; host._odHide=null; return; }
  const asLine=pts.length>92, N=pts.length;
  const totN=ship.reduce((s,p)=>s+p.n,0), totQ=ship.reduce((s,p)=>s+p.q,0);
  const avg={n:totN/ship.length, q:totQ/ship.length};
  const top=ship.reduce((b,p)=>p.n>b.n?p:b, ship[0]);
  const f0=v=>Math.round(v).toLocaleString("en-US"), f1=v=>(+v.toFixed(1)).toLocaleString("en-US");
  const md=d=>LANG==="en" ? d.getDate()+" "+monAbbr(d.getMonth()) : (d.getMonth()+1)+"/"+d.getDate();
  const wd=d=>L3("周"+"日一二三四五六"[d.getDay()], ["Min","Sen","Sel","Rab","Kam","Jum","Sab"][d.getDay()], ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()]);
  const U=" "+tr("柜"), UQ=" "+tr("件");
  host.innerHTML='<div class="od-stats">'+
    '<span>'+esc(tr("装柜"))+'<b>'+f0(totN)+esc(U)+'</b></span>'+
    '<span>'+esc(tr("出货"))+'<b>'+f0(totQ)+esc(UQ)+'</b></span>'+
    '<span>'+esc(tr("有出货的天"))+'<b>'+ship.length+' '+esc(tr("天"))+'</b></span>'+
    '<span>'+esc(tr("日均"))+'<b>'+f1(avg.n)+esc(U)+' · '+f0(avg.q)+esc(UQ)+'</b></span>'+
    '<span>'+esc(tr("最多"))+'<b>'+md(top.d)+P_COLON+top.n+esc(U)+'</b></span></div>'+
    '<div class="od-plot" data-k="n"></div><div class="od-plot" data-k="q"></div>'+
    '<p class="od-note">'+esc((asLine?tr("区间超过 3 个月，改为折线；没有出货的天不画点，连续 3 天以上没有出货时折线断开。"):"")+
      tr("日均只算有出货的天。虚线为日均，仅作参考，不是控制限。"))+'</p>';
  const nice=v=>{ const p=Math.pow(10,Math.floor(Math.log10(v))), m=v/p; return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*p; };
  const plots=[...host.querySelectorAll(".od-plot")].map(pl=>{
    const k=pl.dataset.k, W=pl.clientWidth||600, H=pl.clientHeight||190, L=48, R=LATIN?92:64, T=22, B=24;
    const vmax=Math.max(1,...pts.map(p=>p[k]));
    const step=Math.max(1,nice(vmax*1.08/4)), hi=Math.ceil(vmax*1.08/step)*step;
    const slot=(W-L-R)/N, bw=slot>6?Math.min(26,slot-2):Math.max(1,slot*0.7);
    const cx=i=>L+i*slot+slot/2, y=v=>T+(hi-v)*(H-T-B)/hi;
    let s='<svg viewBox="0 0 '+W+' '+H+'" aria-hidden="true">'+
      '<text class="od-cap" x="'+L+'" y="11">'+esc(tr(k==="n"?"装柜数（柜）":"出货数量（件）"))+'</text>';
    for(let v=0; v<=hi+1e-9; v+=step) s+='<line class="od-gl" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v).toFixed(1)+'" y2="'+y(v).toFixed(1)+'"/><text class="od-ax" x="'+(L-8)+'" y="'+(y(v)+4).toFixed(1)+'" text-anchor="end">'+f0(v)+'</text>';
    /* 横轴日期：一个月以内每天都是候选，柱子更多时只标周一，折线标每月 1 号；再按宽度隔几个取一个 */
    const cand=pts.map((p,i)=>i).filter(i=> N<=31 ? true : asLine ? pts[i].d.getDate()===1 : pts[i].d.getDay()===1);
    const every=Math.max(1,Math.ceil(cand.length/Math.max(2,Math.floor((W-L-R)/(asLine?44:40)))));
    const mlab=d=>LATIN ? monAbbr(d.getMonth()) : (d.getMonth()===0?String(d.getFullYear()).slice(2)+"年1月":(d.getMonth()+1)+"月");
    cand.forEach((i,j)=>{ if(j%every) return; s+='<text class="od-ax" x="'+cx(i).toFixed(1)+'" y="'+(H-6)+'" text-anchor="middle">'+esc(asLine?mlab(pts[i].d):md(pts[i].d))+'</text>'; });
    if(!asLine){
      pts.forEach((p,i)=>{ if(!p[k]) return;
        const x0=cx(i)-bw/2, y0=y(p[k]), h=y(0)-y0, r=Math.min(bw>8?4:2, bw/2, h);
        s+='<path class="od-bar" data-i="'+i+'" d="M'+x0.toFixed(1)+','+y(0).toFixed(1)+'V'+(y0+r).toFixed(1)+'Q'+x0.toFixed(1)+','+y0.toFixed(1)+' '+(x0+r).toFixed(1)+','+y0.toFixed(1)+
          'H'+(x0+bw-r).toFixed(1)+'Q'+(x0+bw).toFixed(1)+','+y0.toFixed(1)+' '+(x0+bw).toFixed(1)+','+(y0+r).toFixed(1)+'V'+y(0).toFixed(1)+'Z"/>'; });
    } else {
      const P=pts.map((p,i)=>({i,p})).filter(o=>o.p.n), segs=[]; let cur=[];
      P.forEach((o,j)=>{ if(j && (o.p.d-P[j-1].p.d)/864e5>3){ segs.push(cur); cur=[]; } cur.push(o); });
      if(cur.length) segs.push(cur);
      segs.forEach(sg=>{ s+= sg.length===1
        ? '<circle class="od-pt" cx="'+cx(sg[0].i).toFixed(1)+'" cy="'+y(sg[0].p[k]).toFixed(1)+'" r="2.5"/>'
        : '<path class="od-ln" d="'+sg.map((o,j)=>(j?"L":"M")+cx(o.i).toFixed(1)+","+y(o.p[k]).toFixed(1)).join("")+'"/>'; });
    }
    const av=avg[k];
    s+='<line class="od-avg" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(av).toFixed(1)+'" y2="'+y(av).toFixed(1)+'"/>'+
       '<text class="od-avgl" x="'+(W-R+6)+'" y="'+(y(av)+4).toFixed(1)+'">'+esc(tr("日均"))+' '+(k==="n"?f1(av):f0(av))+'</text>';
    s+='<line class="od-cx" y1="'+T+'" y2="'+y(0).toFixed(1)+'" visibility="hidden"/><circle class="od-hot" r="4" visibility="hidden"/></svg><div class="od-tip" hidden></div>';
    pl.innerHTML=s;
    return {pl,k,W,L,R,slot,cx,y};
  });
  /* 两张图同一天一起高亮；提示框只出在手指 / 鼠标所在的那张。跟月度折线一样：
     鼠标移上去显示、移开收起；手机点一下显示、留着，点图外面才收 */
  const hide=()=>plots.forEach(o=>{
    o.pl.querySelectorAll(".od-bar.on").forEach(b=>b.classList.remove("on"));
    o.pl.querySelector(".od-cx").setAttribute("visibility","hidden");
    o.pl.querySelector(".od-hot").setAttribute("visibility","hidden");
    o.pl.querySelector(".od-tip").hidden=true;
  });
  host._odHide=hide;
  plots.forEach(o=>{
    const show=ev=>{
      const r=o.pl.getBoundingClientRect(), px=(ev.clientX-r.left)*o.W/(r.width||o.W);
      const i=Math.max(0,Math.min(N-1,Math.floor((px-o.L)/o.slot))), p=pts[i];
      hide();
      plots.forEach(q=>{
        if(!asLine){ const b=q.pl.querySelector('.od-bar[data-i="'+i+'"]'); if(b) b.classList.add("on"); return; }
        const c=q.pl.querySelector(".od-cx"), h=q.pl.querySelector(".od-hot"), X=q.cx(i);
        c.setAttribute("x1",X); c.setAttribute("x2",X); c.setAttribute("visibility","visible");
        if(p.n){ h.setAttribute("cx",X); h.setAttribute("cy",q.y(p[q.k])); h.setAttribute("visibility","visible"); }
      });
      const tp=o.pl.querySelector(".od-tip"), Y=o.y(p[o.k]||0);
      tp.innerHTML=esc(LANG==="en" ? wd(p.d)+", "+md(p.d)+" "+p.d.getFullYear() : p.d.getFullYear()+"/"+md(p.d)+"（"+wd(p.d)+"）")+'<br>'+(!p.n ? esc(tr("没有出货"))
        : '<b>'+p.n+esc(U)+'</b> · '+f0(p.q)+esc(UQ)+(p.bad?P_COMMA+esc(tr("不合格"))+' '+p.bad+esc(U):''));
      tp.hidden=false;
      tp.classList.toggle("od-below", Y<70);
      tp.style.left=Math.max(90,Math.min(o.W-90,o.cx(i)))*(r.width||o.W)/o.W+"px";
      tp.style.top=Y+"px";
    };
    o.pl.onpointermove=show; o.pl.onpointerdown=show;
    o.pl.onpointerleave=ev=>{ if(ev.pointerType==="mouse") hide(); };
  });
}
document.addEventListener("pointerdown",ev=>{ const h=$("#oqd-day"); if(h && h._odHide && !h.contains(ev.target)) h._odHide(); }, true);
addEventListener("resize",()=>{ const h=$("#oqd-day"); if(h && h._od && h.offsetWidth) oqDayDraw(h, h._od, true); });

$("#odashbtn").addEventListener("click",()=>oqcShow("dash"));
rangeWire("#oqd-range","#oqd-date",oqdashRender);
$("#oqd-type").addEventListener("change",oqdashRender);
$("#oqd-clear").addEventListener("click",()=>{
  $("#oqd-range").value="cur"; $("#oqd-type").value="";
  rangeToday("#oqd-date", true);
  oqdashRender();
});
["#orec-podi","#orec-container"].forEach(id=>$(id).addEventListener("input",orecRender));
$("#orec-verdict").addEventListener("change",orecRender);
rangeWire("#orec-range","#orec-date",orecRender);
$("#orec-clear").addEventListener("click",()=>{
  ["#orec-podi","#orec-container"].forEach(id=>$(id).value="");
  $("#orec-verdict").value="";
  $("#orec-range").value="month"; rangeToday("#orec-date", true);
  orecRender();
});
$("#orec-table").addEventListener("click",async e=>{
  const b=e.target.closest("[data-orpt]"); if(!b) return;
  if(!(await recHere(b.dataset.orpt, orecRender))) return;
  await oqcLoad(b.dataset.orpt);
  oqcShow("entry");
});

