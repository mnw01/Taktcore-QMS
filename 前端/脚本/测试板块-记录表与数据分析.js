/* ── 记录表 ───────────────────────────────────────────────────────────── */
function rlrecDefaultRange(){ const s=$("#rlrec-range"); if(!s.value) s.value="month"; rangeToday("#rlrec-date"); }
/* 「存放条件」筛选的选项（记录表和数据分析共用） */
function crStoreFill(s){
  if(!s.options.length) s.innerHTML='<option value="">'+esc(tr("全部"))+'</option>'+CR_STORE.map(v=>'<option value="'+esc(v)+'">'+esc(tr(v))+'</option>').join("");
  return s;
}
async function rlrecRender(){
  let rows=[];
  try{ rows=(await metaAll()).filter(m=>m.type===RL_KIND); }catch(e){}
  rows=rangeFilter("#rlrec-range","#rlrec-date",rows,r=>r.testDate);
  const pu=$("#rlrec-purpose").value; if(pu) rows=rows.filter(r=>(r.purpose||"")===pu);
  const eu=RL_KIND==="rolleu", cr=RL_KIND==="comprec";
  const st=cr ? $("#rlrec-store").value : ""; if(st) rows=rows.filter(r=>((r.cr||{}).store||"")===st);
  const vf=$("#rlrec-verdict").value; if(vf) rows=rows.filter(r=>(r.rlVerdict||"")===vf);
  const q=$("#rlrec-sku").value.trim().toLowerCase();
  if(q) rows=rows.filter(r=>String(r.sku||"").toLowerCase().includes(q));
  recSort(rows, r=>r.testDate);
  const total=rows.length;
  rows=rangeCap(rows,"#rlrec-range");
  rangeNote("#rlrec-scope","#rlrec-range","#rlrec-date",rows.length,total);
  const tbl=$("#rlrec-table");
  tbl.innerHTML='<thead><tr><th class="seq">'+esc(tr("序号"))+'</th><th>'+esc(tr("品号 / SKU"))+'</th><th>'+esc(tr("床垫类型"))+'</th><th>'+
    esc(tr("规格（cm）"))+'</th><th>'+esc(tr("样品编号"))+'</th><th>'+esc(tr("测试目的"))+'</th><th>'+esc(tr("测试日期"))+'</th>'+(cr?'<th>'+esc(tr("存放条件"))+'</th>':'')+'<th class="num">'+
    esc(tr(cr?"72 小时恢复率 %":eu?"损失率 %":"高度变化率 %"))+'</th><th class="num">'+esc(tr(cr?"软硬度等级":eu?"硬度值变化率 %":"软硬度变化率 %"))+'</th><th>'+
    esc(tr("综合结论"))+'</th><th>'+esc(tr("状态"))+'</th></tr></thead>';
  const body=document.createElement("tbody");
  rows.forEach((r,i)=>{
    const row=document.createElement("tr");
    row.dataset.row=r.id;
    if(!r.locked) row.classList.add("draft");
    if(rowCur(RL_KIND,r.id,RL)) row.classList.add("cur");
    const v=r.rlVerdict||"";
    const badge=v ? '<span class="frec-badge '+(v==="合格"?"ok":v==="不合格"?"no":"na")+'">'+esc(tr(v))+'</span>' : "—";
    row.innerHTML='<td class="seq">'+(i+1)+'</td><td>'+esc(r.sku||"")+'</td><td>'+esc(r.mtype?tr(r.mtype):"")+'</td><td>'+esc(r.size||"")+'</td><td>'+
      esc(r.sampleNo||"")+'</td><td>'+esc(r.purpose?tr(r.purpose):"")+'</td><td>'+esc(recDateTxt(r.testDate))+'</td>'+(cr?'<td>'+esc((r.cr||{}).store?tr(r.cr.store):"")+'</td>':'')+'<td class="num">'+
      esc(r.hPct||"")+'</td><td class="num">'+esc(r.sPct||"")+'</td><td>'+badge+'</td>'+
      '<td>'+recStCell(r.id,r.locked,"data-rpt")+'</td>';
    $(".recst-b",row).addEventListener("click",async()=>{ if(!(await recHere(r.id, rlrecRender))) return; await rlLoad(r.id,true); rlShow("entry"); });
    body.appendChild(row);
  });
  tbl.appendChild(body);
  liveSee("#rlrec");
}
["rlrec-purpose","rlrec-store","rlrec-verdict"].forEach(id=>$("#"+id).addEventListener("change",rlrecRender));
rangeWire("#rlrec-range","#rlrec-date",rlrecRender);
$("#rlrec-sku").addEventListener("input",rlrecRender);
$("#rlrec-clear").addEventListener("click",()=>{
  $("#rlrec-range").value="month"; $("#rlrec-purpose").value=""; $("#rlrec-store").value=""; $("#rlrec-verdict").value=""; $("#rlrec-sku").value="";
  rangeToday("#rlrec-date", true); rlrecRender();
});

/* 索引行要的几个数（记录表一行一个，不开记录本体） */
function rlMeta(m, r){
  const f=r.fields||{};
  ["sku","mtype","size","sampleNo","purpose","testDate","inspector","retainId"].forEach(k=>{ m[k]=String(f[k]||"").trim(); });
  if(r.type==="comprec"){
    /* 记录表那两列：72 小时恢复率、软硬度等级 */
    const c=crCalc(r), q=r.roll||{};
    m.hPct=crPct(c.rate["72h"]);
    m.sPct=String(q.hs_1||"").trim();
    /* 数据分析用：四个阶段的恢复率、压陷比、存放条件、允许值 */
    m.cr={ r:CR_ST.slice(1).map(([s])=>c.rate[s]), sf:c.sf[1], store:String(q.store||"").trim(), lim:lnum(q.lim_rec) };
    m.rlVerdict=rlVerdict(r);
    return;
  }
  const h=rlGrid(r,"h"), eu=r.type==="rolleu";
  const hp = h && h.pctAvg!=null ? h.pctAvg : null;
  m.hPct = hp==null ? "" : rlTxt(hp, !eu);
  let sp=null;
  if(eu){ sp=rlHard(r).pH; } else { const s=rlGrid(r,"s"); sp = s && s.pctAvg!=null ? s.pctAvg : null; }
  m.sPct = sp==null ? "" : rlTxt(sp, true);
  m.rlVerdict=rlVerdict(r);
}
/* ── 压缩恢复：数据分析（用户 2026-12-26）──────────────────────────────
   照阻燃那一页的结构：筛选 + 指标、月度合格率 / 判定构成、恢复曲线 / 按存放条件、按型号、SPC。
   只算已提交的记录，只读 meta 索引（m.cr 见 rlMeta）。合格率的分母是判过合格 / 不合格的，「仅记录」不算。 */
/* anyType：控制图自己有「海绵 / 弹簧」切换，不再叠上面的床垫类型（叠了切到另一类就一个点都没有） */
function crDashRows(range, anyType){
  const w=labRangeOf(range||$("#rld-range").value, dashAnchor("#rld-date"));
  const mt=anyType ? "" : $("#rld-mtype").value, st=$("#rld-store").value, q=$("#rld-sku").value.trim().toLowerCase();
  return { w, pick:rows=>rows.filter(m=>m.type==="comprec" && m.locked && m.cr && (!mt || m.mtype===mt) && (!st || m.cr.store===st) &&
    (!q || String(m.sku||"").toLowerCase().includes(q)) && (m.sku || m.cr.r.some(x=>x!=null))), inW:m=>{
      const d=parseDMY(m.testDate); return w.from||w.to ? !!d && (!w.from || d>=w.from) && (!w.to || d<w.to) : true; } };
}
const crAvg=a=>rlAvg(a.map(x=>x!=null && isFinite(x) ? x : null));
const crMin=a=>{ const v=a.filter(x=>x!=null); return v.length ? Math.min(...v) : null; };
/* 最低的那条够不够允许值：跟它自己那条的允许值比（没填按 95%），不拿别条的比 */
const crMinBad=rows=>{ const mn=crMin(rows.map(m=>m.cr.r[3])); return mn!=null && rows.some(m=>m.cr.r[3]===mn && crLow(mn, m.cr.lim==null ? +CR_DEF_LIM : m.cr.lim)); };
const crTxt=v=>crPct(v)||"—";
const crDec=(v,n)=>v==null ? "—" : v.toFixed(n);
/* 压陷比：65% 力值没测出来（填 0）的不算进平均 */
const crSf=rows=>crAvg(rows.map(m=>m.cr.sf>0 ? m.cr.sf : null));
const crOk=rows=>{ const p=rows.filter(m=>m.rlVerdict==="合格").length, f=rows.filter(m=>m.rlVerdict==="不合格").length; return { p, f, t: p+f ? pctS(p,p+f)+"%" : "—" }; };
/* 允许值：图上画一条线，取这批里最近一条填了允许值的；都没填按内控 95% */
const crLim=rows=>{ let b=null; rows.forEach(m=>{ const d=parseDMY(m.testDate); if(m.cr.lim!=null && d && (!b || d>=b.d)) b={d,v:m.cr.lim}; }); return b ? b.v : +CR_DEF_LIM; };
async function rldashRender(){
  qWait("#rld-months"); rangeToday("#rld-date");
  crStoreFill($("#rld-store"));
  const host=$("#rld-kpis"), seq=(host._seq=(host._seq||0)+1);
  let metas=[]; try{ metas=await metaAll(); }catch(e){}
  if(seq!==host._seq) return;
  const D=crDashRows(), a=D.pick(metas).filter(D.inW), ok=crOk(a), r72=a.map(m=>m.cr.r[3]), mn=crMin(r72);
  const kpi=(n,t,c)=>'<div class="rlan-kpi'+(c?" "+c:"")+'"><div class="n">'+n+'</div><div class="t">'+esc(tr(t))+'</div></div>';
  host.innerHTML=kpi(a.length,"测试记录")+kpi(ok.t,"合格率",ok.f?"bad":ok.p?"good":"")+kpi(ok.f,"不合格",ok.f?"bad":"")+
    kpi(crTxt(crAvg(r72)),"72 小时恢复率平均 (%)")+kpi(crTxt(mn),"72 小时恢复率最低 (%)",crMinBad(a)?"bad":"")+kpi(crDec(crSf(a),2),"压陷比平均");
  const ds=a.map(m=>parseDMY(m.testDate)).filter(Boolean).sort((x,y)=>x-y);
  $("#rld-scope").textContent = !a.length ? tr("该区间没有已提交锁定的记录。") : !ds.length ? "" :
    LANG==="en" ? "In this period: "+a.length+" submitted record"+(a.length===1?"":"s")+"; actual data from "+fmtD(ds[0])+" ~ "+fmtD(ds[ds.length-1])
                : tr("区间内")+" "+a.length+" "+tr("条已提交的记录，实际数据在")+" "+fmtD(ds[0])+" ~ "+fmtD(ds[ds.length-1]);
  /* 月度：固定近 12 个月 */
  const T=crDashRows("t12"), by=new Map();
  T.pick(metas).filter(T.inW).forEach(m=>{ const d=parseDMY(m.testDate), k=ymOf(d), o=by.get(k)||{ym:k,pass:0,fail:0}; if(m.rlVerdict==="合格") o.pass++; else if(m.rlVerdict==="不合格") o.fail++; by.set(k,o); });
  qTrendDraw($("#rld-months"), q12([...by.values()], dashAnchor("#rld-date"), m=>[m.pass+m.fail, m.fail]), "rate", tr("条"));
  const nv=v=>a.filter(m=>(m.rlVerdict||"")===v).length;
  qMixDraw($("#rld-verdict"), [["合格",ok.p,"ok"],["不合格",ok.f,"no"],["仅记录",nv("仅记录"),"na"],["未判定",nv(""),"na",45]], tr("条"));
  /* 恢复曲线 */
  const cv=$("#rld-curve");
  cv._cr={ lim:crLim(a), s:RL_MTYPE.map((t,i)=>{ const r=a.filter(m=>m.mtype===t); return { t, i, n:r.length, v:[0,1,2,3].map(k=>crAvg(r.map(m=>m.cr.r[k]))) }; }).filter(x=>x.v.some(y=>y!=null)) };
  crCurveDraw(cv);
  const none=n=>'<tbody><tr><td class="frec-empty" colspan="'+n+'">'+esc(tr("没有数据。"))+'</td></tr></tbody>';
  const th=(t,num)=>'<th'+(num?' class="num"':'')+'>'+esc(tr(t))+'</th>', td=(t,bad)=>'<td class="num'+(bad?" warn":"")+'">'+t+'</td>';
  const grp=key=>{ const g=new Map(); a.forEach(m=>{ const k=key(m); if(g.has(k)) g.get(k).push(m); else g.set(k,[m]); }); return [...g]; };
  const so=k=>{ const i=CR_STORE.indexOf(k); return i<0 ? 99 : i; };
  $("#rld-stores").innerHTML = !a.length ? none(7) : '<thead><tr>'+th("存放条件")+th("记录数",1)+["1 h","24 h","48 h","72 h"].map(t=>th(t,1)).join("")+th("合格率",1)+'</tr></thead><tbody>'+
    grp(m=>m.cr.store).sort((x,y)=>so(x[0])-so(y[0])).map(([k,r])=>{ const o=crOk(r);
      return '<tr><td>'+esc(k?tr(k):tr("（未填）"))+'</td>'+td(r.length)+[0,1,2,3].map(i=>td(crTxt(crAvg(r.map(m=>m.cr.r[i]))))).join("")+td(o.t,o.f)+'</tr>'; }).join("")+'</tbody>';
  const sk=grp(m=>m.sku).filter(x=>x[0]).map(([k,r])=>({k,r,min:crMin(r.map(m=>m.cr.r[3]))})).sort((x,y)=>(x.min==null)-(y.min==null) || x.min-y.min || (x.k<y.k?-1:1)).slice(0,15);
  $("#rld-skus").innerHTML = !sk.length ? none(8) : '<thead><tr>'+th("品号 / SKU")+th("床垫类型")+th("记录数",1)+th("72 小时恢复率平均 (%)",1)+th("72 小时恢复率最低 (%)",1)+th("软硬度等级",1)+th("压陷比",1)+th("合格率",1)+'</tr></thead><tbody>'+
    sk.map(({k,r,min})=>{ const o=crOk(r), mt=(r.find(m=>m.mtype)||{}).mtype;
      return '<tr><td>'+esc(k)+'</td><td>'+esc(mt?tr(mt):"—")+'</td>'+td(r.length)+td(crTxt(crAvg(r.map(m=>m.cr.r[3]))))+td(crTxt(min), crMinBad(r))+
        td(crDec(crAvg(r.map(m=>lnum(m.sPct))),1))+td(crDec(crSf(r),2))+td(o.t,o.f)+'</tr>'; }).join("")+'</tbody>';
  crSpcRender();
  liveSee("#rldash");
}
/* 恢复曲线：压缩前 = 100%，拆包 1 / 24 / 48 / 72 小时的平均恢复率；横轴四个阶段等距 */
function crCurveDraw(host){
  const c=host._cr, leg=$("#rld-leg"); if(!c) return;
  if(!c.s.length){ host.innerHTML='<div class="qmix-empty">'+esc(tr("没有数据。"))+'</div>'; leg.innerHTML=""; host.onpointermove=host.onpointerdown=host.onpointerleave=null; return; }
  const W=host.clientWidth||520, H=host.clientHeight||250, L=44, R=52, two=LATIN&&W<480, T=16, B=two?40:26;
  const all=c.s.flatMap(x=>x.v).filter(v=>v!=null).concat(c.lim,100);
  const lo=Math.floor(Math.min(...all)-1), hi=Math.ceil(Math.max(...all)+1), xs=["压缩前","1 h","24 h","48 h","72 h"];
  const x=i=>L+i*(W-L-R)/4, y=v=>T+(hi-v)*(H-T-B)/(hi-lo);
  let s='<svg viewBox="0 0 '+W+' '+H+'" aria-hidden="true">';
  spcTicks(lo,hi,4).forEach(t=>{ s+='<line class="qt-gl" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(t)+'" y2="'+y(t)+'"/><text class="qt-ax" x="'+(L-8)+'" y="'+(y(t)+4)+'" text-anchor="end">'+t+'%</text>'; });
  xs.forEach((t,i)=>{ const w=i||!two ? [tr(t)] : tr(t).split(" ");
    w.forEach((q,k)=>{ s+='<text class="qt-ax" x="'+x(i)+'" y="'+(H-B+20+k*14)+'" text-anchor="middle">'+esc(q)+'</text>'; }); });
  s+='<line class="rlan-lim" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(c.lim)+'" y2="'+y(c.lim)+'"/>';
  const ends=[[W-R+9,y(c.lim)+4,"≥ "+c.lim+"%","rlan-lt"]];   /* 右端的数：两条线的 72 小时值 + 允许值，挨太近就往下错开 */
  c.s.forEach(q=>{
    const P=[100].concat(q.v).map((v,i)=>v==null?null:[x(i),y(v),v]).filter(Boolean);
    s+='<path class="qt-ln'+(q.i?" rlan-l2":"")+'" d="'+P.map((p,i)=>(i?"L":"M")+p[0].toFixed(1)+","+p[1].toFixed(1)).join("")+'"/>'+
      P.map(p=>'<circle class="rlan-d'+(q.i+1)+'" cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="3.5"/>').join("");
    const e=P[P.length-1]; ends.push([e[0]+9,e[1]+4,crPct(e[2]),"rlan-vt"]);
  });
  ends.sort((a,b)=>a[1]-b[1]); ends.forEach((e,i)=>{ if(i && e[0]===ends[i-1][0] && e[1]-ends[i-1][1]<14) e[1]=ends[i-1][1]+14; });
  ends.forEach(e=>{ s+='<text class="'+e[3]+'" x="'+e[0]+'" y="'+e[1]+'">'+e[2]+'</text>'; });
  s+='<line class="qt-cx" y1="'+T+'" y2="'+(H-B)+'" visibility="hidden"/></svg><div class="qt-tip" hidden></div>';
  host.innerHTML=s;
  leg.innerHTML=c.s.map(q=>'<span><i'+(q.i?' class="l2"':'')+'></i>'+esc(tr(q.t))+' · '+q.n+' '+esc(tr("条"))+'</span>').join("")+'<span><i class="lim"></i>'+esc(tr("允许值"))+'</span>';
  const cx=$(".qt-cx",host), tp=$(".qt-tip",host);
  const hide=()=>{ cx.setAttribute("visibility","hidden"); tp.hidden=true; };
  host._qhide=hide;
  host.onpointermove=host.onpointerdown=ev=>{
    const i=Math.max(0,Math.min(4,Math.round((ev.clientX-host.getBoundingClientRect().left-L)/((W-L-R)/4))));
    if(!i) return hide();
    cx.setAttribute("x1",x(i)); cx.setAttribute("x2",x(i)); cx.setAttribute("visibility","visible");
    const v=c.s.map(q=>q.v[i-1]).filter(q=>q!=null);
    tp.hidden=false; tp.style.left=Math.max(80,Math.min(W-80,x(i)))+"px"; tp.style.top=(v.length?y(Math.max(...v)):T+20)+"px";
    tp.innerHTML=esc(tr(CR_ST[i][1]))+c.s.map(q=>'<br>'+esc(tr(q.t))+' <b>'+(q.v[i-1]==null?"—":crPct(q.v[i-1])+"%")+'</b>').join("");
  };
  host.onpointerleave=ev=>{ if(ev.pointerType==="mouse") hide(); };
}
addEventListener("resize",()=>{ const h=$("#rld-curve"); if(h && h._cr && h.offsetWidth) crCurveDraw(h); });
/* SPC：72 小时恢复率，一条记录一个点；每个点跟自己那条的允许值比，低了算超标准 */
let CR_SPC_MT="";
async function crSpcRender(){
  const host=$("#rld-spc"); if(!host) return;
  host._spcRender=crSpcRender;
  const seq=(host._seq=(host._seq||0)+1);
  let rows=[]; try{ rows=await metaAll(); }catch(e){}
  if(seq!==host._seq) return;
  const mt=$("#rld-mtype").value;
  if(mt && mt!==CR_SPC_MT) spcSetSv("#rld-spc-type", mt);
  CR_SPC_MT=mt;
  const type=spcSv("#rld-spc-type")||"海绵床垫", D=crDashRows("", true), toT=D.w.to ? D.w.to.getTime() : Infinity;
  const all=D.pick(rows).filter(m=>m.mtype===type && m.cr.r[3]!=null).map(m=>{
    const d=parseDMY(m.testDate), l=m.cr.lim==null ? +CR_DEF_LIM : m.cr.lim, v=m.cr.r[3];
    return d && d.getTime()<toT ? { t:d.getTime(), d, v, l, no:m.sampleNo||"", sku:m.sku||"", store:m.cr.store, oos:crLow(v,l), oosTxt:'&lt; '+l+' %' } : null;
  }).filter(Boolean).sort((a,b)=>a.t-b.t || a.no.localeCompare(b.no));
  const win=spcWindow(all, D.w.from), P=win.pts;
  if(P.length<SPC_FLOOR) return spcEmpty(host, tr(type)+P_COLON+spcFew());
  const v=P.map(p=>p.v), s=spcIMR(v, false), flags=spcRules(v, s.cl, s.ucl, s.lcl, false), lsl=P[P.length-1].l;
  const dec=spcDec(s.sigma), f=x=>x.toFixed(dec), cpk=spcCpk(s.cl, s.sigma, lsl, null);
  const nBad=flags.filter(x=>x.length).length+s.mr.filter(x=>x!=null && x>s.mrUcl+1e-12).length, nOos=P.filter(p=>p.oos).length;
  P.forEach(p=>{ p.tip='<b>'+esc(spcTipDate(p.d))+'</b> · '+esc(p.sku||"—")+(p.no?'<br>'+esc(p.no):'')+(p.store?'<br>'+esc(tr(p.store)):'')+'<br><b>'+esc(f(p.v))+'</b> %'; });
  spcDraw(host, {
    pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, usl:null, lsl, fmt:f, flags,
    mr:{v:s.mr, bar:s.mrBar, ucl:s.mrUcl},
    stats:spcStats([
      ["点数", P.length+" "+tr("条记录")],
      ["中心线", f(s.cl)+" %"],
      ["控制限", f(s.lcl)+" ~ "+f(s.ucl)],
      ["标准下限", lsl+" %"],
      ["超标准", nOos+" "+tr("条记录"), nOos?"bad":"good"],
      ["Cpk", cpk==null?"—":cpk.toFixed(2), spcCpkCls(cpk)],
      ["异常点", String(nBad), nBad?"bad":"good"]
    ]),
    note:spcExtNote(win, tr("条记录"))
  });
}
$("#rldashbtn").addEventListener("click",()=>rlShow("dash"));
rangeWire("#rld-range","#rld-date",rldashRender);
["rld-mtype","rld-store"].forEach(id=>$("#"+id).addEventListener("change",rldashRender));
$("#rld-sku").addEventListener("input",rldashRender);
$("#rld-clear").addEventListener("click",()=>{
  $("#rld-range").value="cur"; $("#rld-mtype").value=""; $("#rld-store").value=""; $("#rld-sku").value="";
  rangeToday("#rld-date", true); rldashRender();
});

/* 空记录清理：rec.roll 里有任何一格填了值，就不是空壳 */
const rlHasData = rec => Object.entries((rec&&rec.roll)||{}).some(([k,v])=>
  !(k==="basis" && (v===ROLL_DEF_BASIS || (rec.type==="comprec" && v===CR_DEF_BASIS))) && !(k==="lim_rec" && v===CR_DEF_LIM) &&
  !(k==="store" && v===CR_STORE[0]) && String(v==null?"":v).trim());   /* 判定依据、允许值、存放条件的默认值不算人填的 */

