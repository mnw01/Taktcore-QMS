/* ── 记录表 ─────────────────────────────────────────────────────────── */
async function iprecRows(strict){
  /* 区间跟数据分析一样是自选起止；两头都留空 = 全部 */
  const from=$("#iprec-from").value, to=$("#iprec-to").value;
  const shift=$("#iprec-shift").value;
  const ws=$("#iprec-ws").value, proc=$("#iprec-proc").value;
  let rows=[];
  try{ rows=(await metaAll()).filter(r=>r.type==="ipqc"); }catch(e){ return null; }
  /* 记录表上没日期的不被起止日期筛掉，见 rangeFilter 上面那段。
     **「导出明细」传 strict，照旧严格按起止筛**：那份 CSV 是按月贴进累计工作簿再求和的，
     没日期的要是每个区间都带上，同一条的检查数量和不良就按月重复计入。
     两头都留空（= 全部）时跟原来一样会导出它们。 */
  const keepND = r => !strict && !parseDMY(r.date);
  if(from) rows=rows.filter(r=>keepND(r) || toDateInput(r.date)>=from);
  if(to)   rows=rows.filter(r=>keepND(r) || toDateInput(r.date)<=to);
  if(shift) rows=rows.filter(r=>nShift(r.shift||"")===shift);
  if(ws) rows=rows.filter(r=>(r.ws||"")===ws);
  if(proc) rows=rows.filter(r=>(r.proc||"")===proc);
  recSort(rows, r=>r.date);
  return rows;
}
async function iprecRender(){
  /* 截止日期跟着今天（人自己选过的不动）：页面从昨天开到今天，别的设备今天新建的会全被「到昨天为止」挡在外面（2026-12-29） */
  if(!["iprec-from","iprec-to"].includes((document.activeElement||{}).id)) iprecDefaultRange();
  let rows=await iprecRows(); if(!rows) return;
  const total=rows.length;
  /* 制程用的是明确的起止框（#iprec-from ~ #iprec-to），没有「全部」这一档 ——
     人自己划的窗口，一条都不截。不传范围下拉就是这个意思。 */
  rows=rangeCap(rows);
  const note=$("#iprec-scope");
  if(note) note.textContent=$("#iprec-from").value+" ~ "+$("#iprec-to").value+
    " · "+rows.length+" "+tr("条")+(total>rows.length?P_LP+tr("共")+" "+total+" "+tr("条")+P_RP:"");
  $("#iprec-table").innerHTML = !rows.length
    ? '<tbody><tr><td class="iprec-empty" colspan="11">没有记录。</td></tr></tbody>'
    : '<thead><tr><th class="seq">序号</th><th>日期</th><th>班次</th><th>车间</th><th>工序</th><th class="num">检查数量</th><th class="num">不良数量</th><th class="num">不良率</th><th>检验员</th><th>状态</th>'+recHdTh()+'</tr></thead>'+
      '<tbody>'+rows.map((r,i)=>{
        const q=lnum(r.qty)||0, b=lnum(r.bad)||0, rate=q?pct(b,q):null;
        const cls=(rowCur("ipqc",r.id,PR)?"cur ":"")+(r.locked?"":"draft");
        return '<tr data-row="'+esc(r.id)+'"'+(cls.trim()?' class="'+cls.trim()+'"':'')+
          '><td class="seq">'+(i+1)+'</td>'+
          '<td>'+esc(recDateTxt(r.date))+'</td>'+
          '<td>'+esc(r.shift?tShift(r.shift):"—")+'</td>'+
          '<td>'+esc(r.ws?tr(r.ws):"—")+'</td><td>'+esc(r.proc?tProc(r.ws,r.proc):"—")+'</td>'+
          '<td class="num">'+(q?ipn(q):"—")+'</td>'+
          '<td class="num">'+ipn(b)+'</td>'+
          '<td class="num'+(rate!=null&&rate>5?' warn':'')+'">'+(rate!=null?rate.toFixed(1)+"%":"—")+'</td>'+
          '<td>'+esc(r.inspector||"—")+'</td>'+
          /* 制程没有「判定」列，开了处理单的「处理」列就有内容 */
          '<td>'+recStCell(r.id,r.locked,"data-iprpt")+'</td><td>'+recHdCell(r.id,true)+'</td></tr>';
      }).join('')+'</tbody>';
  liveSee("#iprec");
}
$("#precbtn").addEventListener("click",()=>ipqcShow("rec"));
$("#ipe-close").addEventListener("click",()=>ipqcShow("rec"));
["#iprec-from","#iprec-to"].forEach(id=>$(id).addEventListener("change",()=>{ RANGE_TOUCHED[id]= id!=="#iprec-to" || $(id).value!==toDateInput(today()); iprecRender(); }));
["#iprec-shift","#iprec-ws","#iprec-proc"].forEach(id=>$(id).addEventListener("change",iprecRender));
$("#iprec-clear").addEventListener("click",()=>{
  $("#iprec-shift").value="";
  $("#iprec-ws").value=""; $("#iprec-proc").value="";
  rollMonthRange("#iprec-from","#iprec-to", true);   /* 回到默认窗口，不是清空 */
  iprecRender();
});
/* ── 导出明细 —— 列照他们现在那张累计报告的表头 ──────────────────────
   一条不良一行。「检查数量」只写在每条记录的第一行、同组其余行补 0，跟他们
   原表的写法一致（原表就是这么排的，再靠 N 列「统计出现次数」防止求和时把
   同一个数加好几遍），这样导出来能直接往现有工作簿里贴。
   没有不良的记录也要出一行，不然那天那道工序的检查数量在导出件里就没了，
   分母会凭空少一截。 */
/* 班次接在**最后一列**，不是插在日期后面 —— 前十列是照他们那张累计报告的表头
   排的，中间插一列会把后面所有列错位，粘回原模板就全乱了。追加在末尾对旧模板
   无害。 */
const IPQC_CSV_HEAD=["日期","型号","规格","单位","检查数量","不良数量","车间","工序","不良描述","检验员","班次"];
const ipqcCsvDate = d => toDateInput(d) || (d||"");
async function ipqcCsv(metas){
  if(!canExportIpqc()) return { text:"", lines:0, used:0 };
  const out=[IPQC_CSV_HEAD];
  let lines=0, used=0;
  const full=await dbGetMany(metas.map(m=>m.id)).catch(()=>[]);
  for(const rec of full){
    if(!rec) continue;
    ipqcNorm(rec);
    const f=rec.fields||{}, qty=lnum(f.qty)||0, ds=rec.ipqc.defects;
    if(!qty && !ds.length) continue;                 /* 建了没填的空记录不导 */
    used++;
    const dt=ipqcCsvDate(f.date);
    if(!ds.length){
      out.push([dt,"","","个",qty,0,f.ws||"",f.proc||"","",f.inspector||"",nShift(f.shift||"")]);
      lines++; continue;
    }
    ds.forEach((d,i)=>{
      out.push([dt, d.model||"", d.spec||"", "个",
                i===0?qty:0, lnum(d.n)||0,
                f.ws||"", f.proc||"", d.desc||"", f.inspector||"", nShift(f.shift||"")]);
      lines++;
    });
  }
  const csv=out.map(r=>r.map(c=>{
    const v=String(c==null?"":c);
    return /[",\r\n]/.test(v) ? '"'+v.replace(/"/g,'""')+'"' : v;
  }).join(",")).join("\r\n");
  return { text:"\uFEFF"+csv, lines, used };      /* BOM，Excel 才认 UTF-8 */
}
$("#iprec-csv").addEventListener("click",async()=>{
  if(!canExportIpqc()) return;
  await liveExport("#iprec", ipqcExport);
});
async function ipqcExport(local){
  const metas=await iprecRows(true);
  if(!metas || !metas.length){ toast(tr("当前筛选下没有记录")+(local?local.say:""), local?9000:0); return; }
  toast(tr("正在生成…"));
  const { text, lines, used } = await ipqcCsv(metas);
  if(!lines){ toast(tr("当前筛选下没有可导出的明细")+(local?local.say:""), local?9000:0); return; }
  /* 文件名带上筛选条件，导好几份放一个文件夹里也分得清 */
  const from=$("#iprec-from").value, to=$("#iprec-to").value;
  const tag=[(from||to) ? (from||"最早")+"至"+(to||"最新") : "",
             $("#iprec-shift").value,
             $("#iprec-ws").value, $("#iprec-proc").value].filter(Boolean).join("-") || "全部";
  const a=el("a");
  a.href=URL.createObjectURL(new Blob([text],{type:"text/csv;charset=utf-8"}));
  a.download="制程检验明细-"+tag+(local?local.name:"")+".csv";
  document.body.appendChild(a); a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1500);
  toast(used+" "+tr("条记录")+" · "+lines+" "+tr("行明细已导出")+(local?local.say:""), local?9000:0);
}

$("#iprec-table").addEventListener("click",async e=>{
  const b=e.target.closest("[data-iprpt]"); if(!b) return;
  if(!(await recHere(b.dataset.iprpt, iprecRender))) return;
  await ipqcLoad(b.dataset.iprpt);
  ipqcShow("entry");
});

/* ── 数据分析 ────────────────────────────────────────────────────────
   区间按用户要求做成「自选起止日期」（跟来料检验一样），不是实验室/成品检验
   那种预设档位。口径照他们周报：车间×工序的检查/不良/不良率/占比，
   不良描述排行，型号排行。 */
/* 起止两个框：默认「最近一个月」，而且**跟着今天往前滚** —— 原来是"空的时候
   填一次"，跨过零点、或者页面开着过夜，窗口就锚死在旧日期上了。
   用户自己动过就不再覆盖（RANGE_TOUCHED 记着）。 */
function rollMonthRange(fromSel, toSel, force){
  const f=$(fromSel), t=$(toSel); if(!f||!t) return;
  if(force){ RANGE_TOUCHED[fromSel]=false; RANGE_TOUCHED[toSel]=false; }
  const p=n=>String(n).padStart(2,"0");
  if(!RANGE_TOUCHED[toSel]) t.value=toDateInput(today());
  if(!RANGE_TOUCHED[fromSel]){
    /* 起 = 当月 1 号，止 = 今天（上面那行），所以默认就是「这个月到今天为止」，
       每天自己往后滚，月初自动翻页。原来是「今天减 30 天」—— 那会跨月，月初打开
       看到的大半是上个月的数据，跟「本月做得怎么样」对不上。
       制程的记录表和数据分析都走这个函数，两块一起变，同板块内部一致。 */
    const d=new Date();
    f.value=d.getFullYear()+"-"+p(d.getMonth()+1)+"-01";
  }
}
function ipqcDashDefaultRange(){ rollMonthRange("#ipd-from","#ipd-to"); }
function iprecDefaultRange(){ rollMonthRange("#iprec-from","#iprec-to"); }
async function ipqcDashAgg(fromO,toO){
  /* 区间是自选起止日期，不是预设的「近 N 个月」档位 —— 制程按班次/车间/工序看，
     常要框任意一段，用户明确要这个；跟同板块的记录表也一致。
     月度合格率**不需要**下拉档位：它只看窗口里有哪些记录，窗口跨几个月就出几条，
     跟窗口怎么框出来的无关（来料也是起止框，一样按月分条）。 */
  const from=fromO||$("#ipd-from").value, to=toO||$("#ipd-to").value;
  const shift=$("#ipd-shift").value;
  const ws=$("#ipd-ws").value, proc=$("#ipd-proc").value;
  /* 只算已提交的，见 fqcDashAgg 那条 */
  let rows=(await metaAll()).filter(r=>r.type==="ipqc" && r.locked);
  if(from) rows=rows.filter(r=>toDateInput(r.date)>=from);
  if(to)   rows=rows.filter(r=>toDateInput(r.date)<=to);
  if(shift) rows=rows.filter(r=>nShift(r.shift||"")===shift);
  if(ws)   rows=rows.filter(r=>(r.ws||"")===ws);
  if(proc) rows=rows.filter(r=>(r.proc||"")===proc);

  const out={ n:0, qty:0, bad:0, from:null, to:null, months:new Map(),
              byProc:new Map(), byDesc:new Map(), byModel:new Map() };
  /* 一次读完（dbGetMany），不逐条 await */
  const full=await dbGetMany(rows.map(m=>m.id)).catch(()=>[]);
  for(const [i,m] of rows.entries()){
    const rec=full[i];
    if(!rec) continue;
    ipqcNorm(rec);
    const q=lnum(rec.fields.qty)||0, b=ipqcBad(rec);
    /* 一条检查数量和不良都为 0 的空记录（新建了没填）不算进来 */
    if(!q && !b && !rec.ipqc.defects.length) continue;
    out.n++; out.qty+=q; out.bad+=b;
    const d=parseDMY(rec.fields.date);
    if(d && (!out.from||d<out.from)) out.from=d;
    if(d && (!out.to  ||d>out.to  )) out.to=d;
    /* 月度就在这个循环里攒 —— 班次/车间/工序都已经筛过了，所以月度合格率天然
       跟着上面那几个筛选走，不用另开一条路。 */
    if(d){
      const ym=ymOf(d);
      let mo=out.months.get(ym); if(!mo) out.months.set(ym,mo={ym,qty:0,bad:0});
      mo.qty+=q; mo.bad+=b;
    }

    const pk=(rec.fields.ws||"")+" · "+(rec.fields.proc||"");
    let ps=out.byProc.get(pk);
    if(!ps) out.byProc.set(pk,ps={k:pk,ws:rec.fields.ws,proc:rec.fields.proc,qty:0,bad:0,
                                  label:tr(rec.fields.ws||"")+" · "+tProc(rec.fields.ws,rec.fields.proc)});
    ps.qty+=q; ps.bad+=b;

    rec.ipqc.defects.forEach(x=>{
      const n=lnum(x.n)||0;
      if(x.desc){ out.byDesc.set(x.desc,(out.byDesc.get(x.desc)||0)+n); }
      if(x.model){ out.byModel.set(x.model,(out.byModel.get(x.model)||0)+n); }
    });
  }
  out.months=[...out.months.values()].sort((a,b)=>a.ym<b.ym?-1:1);
  out.byProc=[...out.byProc.values()].sort((a,b)=>b.bad-a.bad||b.qty-a.qty);
  out.byDesc=[...out.byDesc.entries()].sort((a,b)=>b[1]-a[1]);
  out.byModel=[...out.byModel.entries()].sort((a,b)=>b[1]-a[1]);
  return out;
}
/* 连着改两次筛选，先开始的那次后读完：只画最后一次的（同来料 IQ_DASH_SEQ，2026-12-29） */
let IP_DASH_SEQ=0;
async function ipdashRender(){
  const seq=++IP_DASH_SEQ;
  qWait("#ipd-months");
  $("#ipd-kpis").innerHTML='<div class="ipan-kpi"><div class="n">…</div><div class="t">读取中</div></div>';
  const a=await ipqcDashAgg();
  if(seq!==IP_DASH_SEQ) return;
  const kpi=(n,t,c)=>'<div class="ipan-kpi'+(c?" "+c:"")+'"><div class="n">'+n+'</div><div class="t">'+esc(t)+'</div></div>';
  $("#ipd-kpis").innerHTML=
    kpi(a.n,"检验记录","")+
    kpi(ipn(a.qty),"检查数量","")+
    kpi(ipn(a.bad),"不良数量",a.bad?"bad":"")+
    kpi(a.qty?pctS(a.bad,a.qty)+"%":"—","不良率",a.bad?"bad":"")+
    kpi(a.qty?pctS(a.qty-a.bad,a.qty)+"%":"—","合格率",a.bad?"":"good");
  $("#ipd-scope").textContent = a.n
    ? (LANG==="en" ? "In this period: "+a.n+" submitted record"+(a.n===1?"":"s")+"; actual data from "+fmtD(a.from)+" ~ "+fmtD(a.to)
                    : tr("区间内")+" "+a.n+" "+tr("条已提交的记录，实际数据在")+" "+fmtD(a.from)+" ~ "+fmtD(a.to))
    : tr("该区间没有已提交锁定的记录。");

  /* 条的总长按当月检查数量占最大那个月的比例，绿红是这个月内部的构成 ——
     跟成品/实验室那两张一个读法，不用换脑子。 */
  const ipEnd=parseDMY(fromDateInput($("#ipd-to").value))||new Date();
  const ipFrom=new Date(ipEnd.getFullYear(), ipEnd.getMonth()-11, 1), ipTo=new Date(ipEnd.getFullYear(), ipEnd.getMonth()+1, 0);
  const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  const a12=await ipqcDashAgg(ymd(ipFrom), ymd(ipTo));
  if(seq!==IP_DASH_SEQ) return;
  qTrendDraw($("#ipd-months"), q12(a12.months, ipEnd, m=>[m.qty, m.bad]), "rate", tr("件"));
  qMixDraw($("#ipd-mix"), [["良品", Math.max(0,(a.qty||0)-(a.bad||0)), "ok"], ["不良", a.bad||0, "no"]], tr("件"));

  $("#ipd-procs").innerHTML = !a.byProc.length
    ? '<tbody><tr><td class="iprec-empty" colspan="5">没有数据。</td></tr></tbody>'
    : '<thead><tr><th>车间 · 工序</th><th class="num">检查数量</th><th class="num">不良数量</th><th class="num">不良率</th><th class="num">占总不良</th></tr></thead>'+
      '<tbody>'+a.byProc.map(p=>{
        const rate=p.qty?pct(p.bad,p.qty):null;
        return '<tr><td>'+esc(p.label||p.k)+'</td>'+
          '<td class="num">'+(p.qty?ipn(p.qty):"—")+'</td>'+
          '<td class="num">'+ipn(p.bad)+'</td>'+
          '<td class="num'+(rate!=null&&rate>5?' warn':'')+'">'+(rate!=null?rate.toFixed(1)+"%":"—")+'</td>'+
          '<td class="num">'+(a.bad?pctS(p.bad,a.bad)+"%":"—")+'</td></tr>';
      }).join('')+'</tbody>';

  const top=a.byDesc.slice(0,15), maxd=top.length?top[0][1]:1;
  $("#ipd-defects").innerHTML = top.length
    ? top.map(([d,n])=>'<div class="ipan-item"><span>'+esc(d)+'</span>'+
        '<span class="track"><span class="fill" style="width:'+(maxd?Math.round(n/maxd*100):0)+'%"></span></span>'+
        '<span class="num">'+ipn(n)+'　'+(a.bad?pctS(n,a.bad)+"%":"—")+'</span></div>').join('')
    : '<div class="ipempty">没有数据。</div>';

  const tm=a.byModel.slice(0,15);
  $("#ipd-models").innerHTML = !tm.length
    ? '<tbody><tr><td class="iprec-empty" colspan="3">没有数据。</td></tr></tbody>'
    : '<thead><tr><th>型号</th><th class="num">不良数量</th><th class="num">占总不良</th></tr></thead><tbody>'+
      tm.map(([m,n])=>'<tr><td>'+esc(m)+'</td><td class="num">'+ipn(n)+'</td>'+
        '<td class="num">'+(a.bad?pctS(n,a.bad)+"%":"—")+'</td></tr>').join('')+'</tbody>';
  ipSpcRender();
  liveSee("#ipdash");
}
$("#pdashbtn").addEventListener("click",()=>ipqcShow("dash"));
["#ipd-from","#ipd-to","#ipd-shift","#ipd-ws","#ipd-proc"].forEach(id=>$(id).addEventListener("change",ipdashRender));
/* 人自己动过起止框就别再拿默认值覆盖 —— rollMonthRange 靠这个标记 */
["#ipd-from","#ipd-to"].forEach(id=>$(id).addEventListener("change",()=>{ RANGE_TOUCHED[id]=true; }));
$("#ipd-clear").addEventListener("click",()=>{
  $("#ipd-shift").value=""; $("#ipd-ws").value=""; $("#ipd-proc").value="";
  /* force：用户手改过起止日期之后 RANGE_TOUCHED 会一直挡着自动回默认窗口，
     点了这个按钮就该连那个标记一起复位 */
  rollMonthRange("#ipd-from","#ipd-to", true);   /* 回到默认窗口，不是清空 */
  ipdashRender();
});

/* ── 制程：SPC 控制图（2026-12-19）──────────────────────────────────
   Laney p′ 图：一条记录（车间 × 工序 × 日期 × 班次）一个点，不良率 = 不良数量 / 检查数量。
   一个车间 × 工序一张：各工序的不良率差一个数量级（围边约 7.7%、海绵套装约 0.15%），合在一起没有意义；
   海绵车间几道工序的检查数量还是同一个数，也不能相加。不能按型号分：检查数量只记在表头，不分型号。
   页面顶部选了车间和工序就跟它走；选了班次就只看那个班。只读 meta 索引（qty / bad 都在里面）。 */
let IP_SPC_PG="";
const ipSpcShift = s => { const v=nShift(s||""); return v==="早班"?0:v==="晚班"?1:2; };
async function ipSpcRender(){
  const host=$("#ipd-spc"); if(!host) return;
  host._spcRender=ipSpcRender;
  const seq=(host._seq=(host._seq||0)+1);
  let rows=[]; try{ rows=(await metaAll()).filter(r=>r.type==="ipqc" && r.locked); }catch(e){}
  if(seq!==host._seq) return;
  const from=$("#ipd-from").value, to=$("#ipd-to").value, shift=$("#ipd-shift").value;
  const sel=$("#ipd-spc-grp");
  const ipWsT = w => { const x=ipqcWsOf(w); return ipPair([w,x.id,x.en]); };
  const keep=sel.value;   /* 每次重画选项，切换语言后跟着变 */
  sel.innerHTML=IPQC_WS.map(ws=>ws.procs.map(p=>'<option value="'+esc(ws.zh+"|"+p[0])+'">'+esc(ipWsT(ws.zh)+" · "+tProc(ws.zh,p[0]))+'</option>').join("")).join("");
  sel.value=keep;
  rows=rows.filter(r=>{
    const d=toDateInput(r.date); if(!d || (to && d>to)) return false;
    if(shift && nShift(r.shift||"")!==shift) return false;
    return (lnum(r.qty)||0)>0;
  });
  const pws=$("#ipd-ws").value, pproc=$("#ipd-proc").value, pg=pws&&pproc ? pws+"|"+pproc : "";
  let cur=sel.value;
  if(pg && pg!==IP_SPC_PG) cur=pg;
  IP_SPC_PG=pg;
  if(!cur){
    /* 第一次打开：默认区间里不良数量最多的那道工序 */
    const tot=new Map();
    rows.forEach(r=>{ if(from && toDateInput(r.date)<from) return; const k=(r.ws||"")+"|"+(r.proc||""); tot.set(k,(tot.get(k)||0)+(+r.bad||0)); });
    cur=([...tot.entries()].sort((a,b)=>b[1]-a[1])[0]||[])[0] || sel.options[0].value;
  }
  sel.value=cur;
  const [ws,proc]=cur.split("|");
  const all=rows.filter(r=>(r.ws||"")===ws && (r.proc||"")===proc).map(r=>{
    const d=parseDMY(r.date), q=lnum(r.qty)||0, b=+r.bad||0;
    return {t:d?d.getTime():0, d, v:b/q, x:b, n:q, sh:ipSpcShift(r.shift), shift:nShift(r.shift||"")};
  }).filter(p=>p.d).sort((a,b)=>a.t-b.t||a.sh-b.sh);
  const win=spcWindow(all, from?parseDMY(fromDateInput(from)):null), P=win.pts;
  const title=ipWsT(ws)+" · "+tProc(ws,proc);
  if(P.length<SPC_FLOOR) return spcEmpty(host, title+P_COLON+spcFew());
  const s=spcLaney(P.map(p=>p.x), P.map(p=>p.n));
  const v=P.map(p=>p.v), flags=spcRules(v, s.cl, s.ucl, s.lcl, true);
  const f=q=>(q*100).toFixed(2)+"%";
  const nBar=spcMean(P.map(p=>p.n)), sdBar=Math.sqrt(s.cl*(1-s.cl)/nBar)*(s.sz||0);
  const nBad=flags.filter(x=>x.length).length;
  P.forEach((p,i)=>{
    p.tip='<b>'+esc(spcTipDate(p.d))+'</b> · '+esc(tShift(p.shift)||"—")+'<br>'+
      esc(tr("检查数量"))+' '+ipn(p.n)+P_COMMA+esc(tr("不良"))+' '+ipn(p.x)+'<br>'+
      esc(tr("不良率"))+' <b>'+esc(f(p.v))+'</b>　'+esc(tr("控制上限"))+' '+esc(f(s.ucl[i]));
  });
  spcDraw(host, {
    pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, fmt:f, flags, up:true, floor0:true,
    stats:spcStats([
      ["点数", P.length+" "+tr("个班次")],
      ["平均不良率", f(s.cl)],
      ["控制限（按平均检查数量）", f(Math.max(0,s.cl-3*sdBar))+" ~ "+f(s.cl+3*sdBar)],
      ["σz", s.sz==null?"—":s.sz.toFixed(2)],
      ["异常点", String(nBad), nBad?"bad":"good"]
    ]),
    note:spcExtNote(win, tr("个班次"))+tr("控制限随每班检查数量变化，并按班与班之间的实际波动修正（σz）；检查数量上千件时，普通 p 图的控制限过窄，几乎每班都会报警。只判不良率升高的方向。")
  });
}


