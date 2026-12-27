/* ── 防火数据分析 ──────────────────────────────────────────────────
   围绕合格率 / PHRR / THR / 燃烧时间四件事。

   **全程只读 metaAll() 这份轻索引，不逐条 dbGet** —— 阻燃-板块规则 的 index
   已经把 phrr / thr / result / productType / sku / testDate / ftVerdict 都存进
   索引了，而记录本体带着照片 Blob，为了算个平均值把它们全拉进内存正是这个
   索引设计出来要避免的浪费。 */
const FT_PHRR_LIMIT=200, FT_THR_LIMIT=15;
function ftDashDefaultRange(){
  const sel=$("#ftd-range"); if(sel && !sel.value) sel.value="cur";
}
/* 燃烧时间是自由文本（「7min自然熄灭」「7 分钟」「7」都有人写），
   取头一个数字当分钟；读不出来的单独归一档，不猜也不丢。 */
function ftBurnMin(s){
  const t=String(s||"").trim(); if(!t) return null;
  const m=t.match(/(\d+(?:\.\d+)?)\s*(?:min|m|分)/i) || t.match(/^(\d+(?:\.\d+)?)$/);
  return m?Number(m[1]):null;
}
/* 落在哪一档：edges 是各档上界，超出最后一个上界就是最后一档 */
function ftBandOf(v, edges){
  for(let i=0;i<edges.length;i++) if(v<=edges[i]) return i;
  return edges.length;
}
const FT_PHRR_EDGES=[50,100,150,200], FT_PHRR_LABELS=["≤ 50","50–100","100–150","150–200","> 200"];
const FT_THR_EDGES=[5,10,15],        FT_THR_LABELS=["≤ 5","5–10","10–15","> 15"];
/* 燃烧时间分到 30 分钟：现场有烧十几二十分钟才自然熄灭的，原来 >15 一档
   把它们全糊在一起，看不出是 16 分钟还是半小时。
   10 分钟以上用 10 分钟一档而不是 5 分钟 —— 五分钟一档排出来七条太碎，
   看不出形状（用户 2026-09-03 反馈）。 */
const FT_BURN_EDGES=[5,10,20,30];
const FT_BURN_LABELS=["≤ 5 min","5–10 min","10–20 min","20–30 min","> 30 min"];

async function ftDashAgg(rangeO){
  /* 区间走共用的 labRangeOf，跟成品看板一模一样：当月 / 上个月 / 近 N 个月 /
     全部，都是完整自然月窗口（to 是本月 1 号，不含）。原来是两个手填的
     起止日期框，跟另外几个看板不是一套。 */
  const r=labRangeOf(rangeO||$("#ftd-range").value, dashAnchor("#ftd-date"));
  const pt=$("#ftd-prodtype").value, kd=$("#ftd-kind").value;
  const sku=$("#ftd-sku").value.trim().toLowerCase();
  /* 只算已提交的，见 fqcDashAgg 那条 */
  let rows=(await metaAll()).filter(x=>x.type==="cfr1633" && x.locked);
  if(r.from||r.to) rows=rows.filter(x=>{
    const d=parseDMY(x.testDate); if(!d) return false;
    if(r.from && d<r.from) return false;
    if(r.to   && d>=r.to)  return false;   /* to 不含 */
    return true;
  });
  if(pt)   rows=rows.filter(x=>(x.productType||"")===pt);
  if(kd)   rows=rows.filter(x=>x.ftKind===kd);
  if(sku)  rows=rows.filter(x=>String(x.sku||"").toLowerCase().includes(sku));

  const out={ n:0, pass:0, fail:0, unrated:0, months:new Map(),
              phrrOnly:0, thrOnly:0, bothOver:0,
              phrr:[], thr:[], burn:[], burnUnparsed:0,
              phrrBands:new Array(FT_PHRR_LABELS.length).fill(0),
              thrBands:new Array(FT_THR_LABELS.length).fill(0),
              burnBands:new Array(FT_BURN_LABELS.length).fill(0),
              from:null, to:null, byType:new Map(), bySku:new Map() };
  for(const m of rows){
    const phrr=lnum(m.phrr), thr=lnum(m.thr), v=m.ftVerdict||"";
    /* 新建了没填的空记录不算进来（跟制程看板同一个规矩） */
    if(phrr==null && thr==null && !String(m.sku||"").trim() && !String(m.result||"").trim()) continue;
    out.n++;
    if(v==="合格") out.pass++; else if(v==="不合格") out.fail++; else out.unrated++;

    const po=phrr!=null && phrr>FT_PHRR_LIMIT, to2=thr!=null && thr>FT_THR_LIMIT;
    if(po&&to2) out.bothOver++; else if(po) out.phrrOnly++; else if(to2) out.thrOnly++;

    if(phrr!=null){ out.phrr.push(phrr); out.phrrBands[ftBandOf(phrr,FT_PHRR_EDGES)]++; }
    if(thr!=null){  out.thr.push(thr);   out.thrBands[ftBandOf(thr,FT_THR_EDGES)]++; }
    const b=ftBurnMin(m.result);
    if(b!=null){ out.burn.push(b); out.burnBands[ftBandOf(b,FT_BURN_EDGES)]++; }
    else if(String(m.result||"").trim()) out.burnUnparsed++;

    const d=parseDMY(m.testDate);
    if(d && (!out.from||d<out.from)) out.from=d;
    if(d && (!out.to  ||d>out.to  )) out.to=d;
    /* 月度就在这个循环里攒，所以产品类型 / SKU / 判定三个筛选它都跟着走。
       口径跟上面那个合格率 KPI 一致：分母是**判过的**（pass+fail），未判定不算。 */
    if(d && (v==="合格"||v==="不合格")){
      const ym=ymOf(d);
      let mo=out.months.get(ym); if(!mo) out.months.set(ym,mo={ym,pass:0,fail:0});
      if(v==="合格") mo.pass++; else mo.fail++;
    }

    const tk=(m.productType||"").trim()||"（未填）";
    let ts=out.byType.get(tk);
    if(!ts) out.byType.set(tk,ts={k:tk,n:0,pass:0,fail:0,phrr:[],thr:[]});
    ts.n++; if(v==="合格") ts.pass++; else if(v==="不合格") ts.fail++;
    if(phrr!=null) ts.phrr.push(phrr);
    if(thr!=null)  ts.thr.push(thr);

    const sk=(m.sku||"").trim();
    if(sk){
      let ss=out.bySku.get(sk);
      if(!ss) out.bySku.set(sk,ss={k:sk,n:0,fail:0});
      ss.n++; if(v==="不合格") ss.fail++;
    }
  }
  out.months=[...out.months.values()].sort((a,b)=>a.ym<b.ym?-1:1);
  out.byType=[...out.byType.values()].sort((a,b)=>b.n-a.n);
  out.bySku=[...out.bySku.values()].sort((a,b)=>b.fail-a.fail||b.n-a.n);
  return out;
}
const ftAvg = a => a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;
const ftMax = a => a.length ? Math.max(...a) : null;
const ftNum = v => v==null ? "—" : nfmt(v);

async function ftdashRender(){
  qWait("#ftd-months");
  rangeToday("#ftd-date");
  $("#ftd-kpis").innerHTML='<div class="ftan-kpi"><div class="n">…</div><div class="t">'+esc(tr("读取中"))+'</div></div>';
  const a=await ftDashAgg();
  const kpi=(n,t,c)=>'<div class="ftan-kpi'+(c?" "+c:"")+'"><div class="n">'+n+'</div><div class="t">'+esc(tr(t))+'</div></div>';
  const rated=a.pass+a.fail;
  $("#ftd-kpis").innerHTML=
    kpi(a.n,"测试记录","")+
    kpi(rated?pctS(a.pass,rated)+"%":"—","合格率",a.fail?"bad":(a.pass?"good":""))+
    kpi(a.fail,"不合格",a.fail?"bad":"")+
    kpi(ftNum(ftAvg(a.phrr)),"PHRR 平均 (kW)","")+
    kpi(ftNum(ftAvg(a.thr)),"THR 平均 (MJ)","")+
    kpi(ftNum(ftAvg(a.burn)),"燃烧时间平均 (min)","");
  $("#ftd-scope").textContent = a.n
    ? (LANG==="en" ? "In this period: "+a.n+" submitted record"+(a.n===1?"":"s")+"; actual data from "+fmtD(a.from)+" ~ "+fmtD(a.to)
                    : tr("区间内")+" "+a.n+" "+tr("条已提交的记录，实际数据在")+" "+fmtD(a.from)+" ~ "+fmtD(a.to))
        + (a.unrated?(LATIN?" · ":"　·　")+a.unrated+" "+tr("条未判定（PHRR / THR 未填全）"):"")
    : tr("该区间没有已提交锁定的记录。");

  /* 分布条：分母一律用「有这项数值的记录数」，不是最大那一档 —— 用最大档当
     分母只能看出档与档的相对高低，看不出各档占多少。 */
  /* classes 逐项给，不用「第 N 档起全红」那种粗判据 —— 判定构成里最后一档是
     「未判定」，那是数据没填全，不是不合格，不能跟着标红。 */
  const bars=(sel, labels, counts, total, classes)=>{
    const el=$(sel);
    if(!total){ el.innerHTML='<div class="ftempty">'+esc(tr("没有数据。"))+'</div>'; return; }
    el.innerHTML=labels.map((lb,i)=>{
      const c=counts[i], cls=(classes&&classes[i])?" "+classes[i]:"";
      return '<div class="ftan-item'+cls+'"><span>'+esc(lb)+'</span>'+
        '<span class="track"><span class="fill" style="width:'+Math.round(c/total*100)+'%"></span></span>'+
        '<span class="num">'+c+P_SP+pctS(c,total)+'%</span></div>';
    }).join('');
  };
  /* PHRR / THR 的分档天然就是「在限值内 = 合格」，所以照全站那套语义上色：
     最后一档（超限）红，前面几档绿。燃烧时间没有限值，全中性。 */
  const inLimit=n=>Array.from({length:n},(_,i)=>i===n-1?"over":"ok");

  /* 判定构成：合格 / 只超 PHRR / 只超 THR / 两项都超 / 未判定 —— 直接解释合格率。
     未判定是「数据没填全」，既不是合格也不是不合格，中性。 */
  bars("#ftd-verdict",
    [tr("合格"),tr("仅 PHRR 超标"),tr("仅 THR 超标"),tr("两项都超标"),tr("未判定")],
    [a.pass,a.phrrOnly,a.thrOnly,a.bothOver,a.unrated],
    a.n, ["ok","over","over","over",""]);

  /* 条的总长按当月判过的条数占最大那个月的比例，绿红是这个月内部的构成 ——
     跟成品/制程/实验室那三张一个读法。 */
  const a12=await ftDashAgg("t12");
  qTrendDraw($("#ftd-months"), q12(a12.months, dashAnchor("#ftd-date"), m=>[m.pass+m.fail, m.fail]), "rate", tr("条"));

  bars("#ftd-phrr", FT_PHRR_LABELS, a.phrrBands, a.phrr.length, inLimit(FT_PHRR_LABELS.length));
  bars("#ftd-thr",  FT_THR_LABELS,  a.thrBands,  a.thr.length,  inLimit(FT_THR_LABELS.length));
  /* 燃烧时间没有限值，不套合格/不合格的语义 —— 不给 class，走默认的蓝 */
  bars("#ftd-burn", FT_BURN_LABELS, a.burnBands, a.burn.length, null);
  if(a.burnUnparsed && a.burn.length){
    $("#ftd-burn").insertAdjacentHTML("beforeend",
      '<div class="ftempty">'+a.burnUnparsed+' '+esc(tr("条的燃烧时间无法识别分钟数，未计入"))+'</div>');
  }

  $("#ftd-types").innerHTML = !a.byType.length
    ? '<tbody><tr><td class="frec-empty" colspan="6">'+esc(tr("没有数据。"))+'</td></tr></tbody>'
    : '<thead><tr><th>'+esc(tr("产品类型"))+'</th><th class="num">'+esc(tr("记录数"))+'</th>'+
      '<th class="num">'+esc(tr("合格率"))+'</th><th class="num">PHRR '+esc(tr("平均"))+'</th>'+
      '<th class="num">PHRR '+esc(tr("最大"))+'</th><th class="num">THR '+esc(tr("平均"))+'</th></tr></thead><tbody>'+
      a.byType.map(t=>{
        const r=t.pass+t.fail;
        const mx=ftMax(t.phrr);
        return '<tr><td>'+esc(tr(t.k))+'</td><td class="num">'+t.n+'</td>'+
          '<td class="num'+(t.fail?" warn":"")+'">'+(r?pctS(t.pass,r)+"%":"—")+'</td>'+
          '<td class="num">'+ftNum(ftAvg(t.phrr))+'</td>'+
          '<td class="num'+(mx!=null&&mx>FT_PHRR_LIMIT?" warn":"")+'">'+ftNum(mx)+'</td>'+
          '<td class="num">'+ftNum(ftAvg(t.thr))+'</td></tr>';
      }).join('')+'</tbody>';

  const ts=a.bySku.slice(0,15);
  $("#ftd-skus").innerHTML = !ts.length
    ? '<tbody><tr><td class="frec-empty" colspan="4">'+esc(tr("没有数据。"))+'</td></tr></tbody>'
    : '<thead><tr><th>'+esc(tr("型号"))+'</th><th class="num">'+esc(tr("记录数"))+'</th>'+
      '<th class="num">'+esc(tr("不合格"))+'</th><th class="num">'+esc(tr("合格率"))+'</th></tr></thead><tbody>'+
      ts.map(s=>'<tr><td>'+esc(s.k)+'</td><td class="num">'+s.n+'</td>'+
        '<td class="num'+(s.fail?" warn":"")+'">'+s.fail+'</td>'+
        '<td class="num">'+(s.n?pctS(s.n-s.fail,s.n)+"%":"—")+'</td></tr>').join('')+'</tbody>';
  ftSpcRender();
}
$("#ftdashbtn").addEventListener("click",()=>ftShow("dash"));
rangeWire("#ftd-range","#ftd-date",ftdashRender);
["ftd-prodtype","ftd-kind"].forEach(id=>$("#"+id).addEventListener("change",ftdashRender));
$("#ftd-sku").addEventListener("input",ftdashRender);   /* 文本框打一个字就重算 */
$("#ftd-clear").addEventListener("click",()=>{
  $("#ftd-range").value="cur"; $("#ftd-prodtype").value=""; $("#ftd-kind").value=""; $("#ftd-sku").value="";
  rangeToday("#ftd-date", true);
  ftdashRender();
});

/* ── 阻燃：SPC 控制图（2026-12-19）──────────────────────────────────
   PHRR / THR 各一张，海绵床垫、弹簧床垫分开。一条测试记录（一面）一个点，各自按 16 CFR 1633 的
   规格上限判（PHRR ≤ 200 kW、THR ≤ 15 MJ），跟检验报告 ftVerdict 同一个口径：一面不合格就是不合格。
   原来是同一张床垫两面配对取平均 —— 平均会把单面超标藏掉（实测 9 张），而且配对靠备注文字，
   空格、拼写不一样就配不上。用户 2026-12-19 定：「看记录就行了，一条记录一条数据去做」。
   研发样、试验样也全部计入（用户 2026-12-19 定：省得筛来筛去）。只读 meta 索引。 */
const ftSpcKasur = s => { const m=/kasur\s*(\d+)/i.exec(String(s||"")); return m ? +m[1] : 0; };
let FT_SPC_PG="";
async function ftSpcRender(){
  const host=$("#ftd-spc"); if(!host) return;
  host._spcRender=ftSpcRender;
  const seq=(host._seq=(host._seq||0)+1);
  let rows=[]; try{ rows=(await metaAll()).filter(m=>m.type==="cfr1633" && m.locked); }catch(e){}
  if(seq!==host._seq) return;
  const pt=$("#ftd-prodtype").value, kd=$("#ftd-kind").value;
  if(pt && pt!==FT_SPC_PG) spcSetSv("#ftd-spc-type", pt);
  FT_SPC_PG=pt;
  const it=spcSv("#ftd-spc-item")||"phrr", type=spcSv("#ftd-spc-type")||"海绵床垫";
  const usl = it==="phrr" ? FT_PHRR_LIMIT : FT_THR_LIMIT, un = it==="phrr" ? "kW" : "MJ";
  const w=labRangeOf($("#ftd-range").value, dashAnchor("#ftd-date"));
  const toT=w.to ? w.to.getTime() : Infinity;
  const sku=String($("#ftd-sku").value||"").trim().toLowerCase();
  /* 用户 2026-12-19 定：「看记录就行了，一条记录一条数据去做」—— 一条测试记录（一面）就是图上一个点，
     不再把同一张床垫的两面配对取平均（原来的配对靠备注文字，空格、拼写一不一样就配不上）。
     每个点各自跟规格上限比，超了就算超规格（oos，红圈）。只认数据（用户同日定「只认数据就行了，没有数据就不认」）：
     有数就按数画、按数判（现场烧穿时 PHRR 填的 201 也照 201 算）；这一项没填数的记录不在这张图上出点，不看备注文字。 */
  const all=[];
  rows.forEach(m=>{
    if((m.productType||"").trim()!==type) return;
    if(kd && m.ftKind!==kd) return;
    if(sku && !String(m.sku||"").toLowerCase().includes(sku)) return;
    const d=parseDMY(m.testDate); if(!d || d.getTime()>=toT) return;
    const x=lnum(m[it]); if(x==null) return;
    const rk=String(m.remark||"").trim();
    all.push({t:d.getTime(), d, sku:(m.sku||"").trim(), rk, craft:(m.craft||"").trim(), v:x, oos:x>usl, oosTxt:'&gt; '+usl+' '+un});
  });
  all.sort((a,b)=>a.t-b.t || ftSpcKasur(a.rk)-ftSpcKasur(b.rk) || a.rk.localeCompare(b.rk));
  const win=spcWindow(all, w.from), P=win.pts;
  const title=tr(type)+" · "+it.toUpperCase();
  if(P.length<SPC_FLOOR) return spcEmpty(host, title+P_COLON+spcFew());
  const v=P.map(p=>p.v), s=spcIMR(v, true), flags=spcRules(v, s.cl, s.ucl, s.lcl, false);
  const dec=spcDec(s.sigma), f=x=>x.toFixed(dec), cpk=spcCpk(s.cl, s.sigma, null, usl);
  const nBad=flags.filter(x=>x.length).length+s.mr.filter(x=>x!=null && x>s.mrUcl+1e-12).length;
  const nOos=P.filter(p=>p.oos).length;
  P.forEach(p=>{
    p.tip='<b>'+esc(spcTipDate(p.d))+'</b> · '+esc(p.sku||"—")+'<br>'+esc(p.rk||"")+(p.craft?'<br>'+esc(p.craft):'')+
      '<br><b>'+esc(f(p.v))+'</b> '+un;
  });
  spcDraw(host, {
    pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, usl, lsl:null, fmt:f, flags, floor0:true,
    mr:{v:s.mr, bar:s.mrBar, ucl:s.mrUcl},
    stats:spcStats([
      ["点数", P.length+" "+tr("条记录")],
      ["中心线", f(s.cl)+" "+un],
      ["控制限", f(s.lcl)+" ~ "+f(s.ucl)],
      ["标准上限", usl+" "+un],
      ["超标准", nOos+" "+tr("条记录"), nOos?"bad":"good"],
      ["Cpk", cpk==null?"—":cpk.toFixed(2), spcCpkCls(cpk)],
      ["异常点", String(nBad), nBad?"bad":"good"]
    ]),
    note:spcExtNote(win, tr("条记录"))+tr("各自按标准判，超过标准上限即算超标准，红圈标出；读数离标准上限较远时，Cpk 会很高，此时应主要关注异常点和走势。")
  });
}

