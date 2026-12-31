/* ── 来料检验：数据分析 ───────────────────────────────────────────────
   跟实验室的看板 (labAgg/labRenderDash) 是同一个思路，但两处不一样：
   - 时间区间是自选起止日期，不是预设的"近 N 个月"档位——用户明确要这个。
   - 类别/供应商是真正的筛选条件（缩小样本），不是像实验室"按品号"那样把全量
     数据摊开成一张对照表；这里额外按类别、按供应商各出一张排行表，回答"哪个
     类别/供应商问题多"，不需要先手动选中某一个类别才能看出它有没有问题。
   批次数/合格率按"批次"算（=一条来料检验记录），不合格项分析按"排"算
   （=一次实测，跟录入页的可增行是同一个单位）——这两个单位天然不同，混在一起
   算会不知道分母是什么。 */
async function iqcDashAgg(){
  const from=$("#id-from").value, to=$("#id-to").value;
  const cat=$("#id-cat").value, place=$("#id-place").value;
  /* 只算已提交的，见 fqcDashAgg 那条 */
  const all=(await metaAll()).filter(r=>r.type==="iqc"), supOk=iqSupMatch(all,$("#id-supplier").value);
  let rows=all.filter(r=>r.locked);
  if(from) rows=rows.filter(r=>toDateInput(r.date)>=from);
  if(to)   rows=rows.filter(r=>toDateInput(r.date)<=to);
  if(cat)  rows=rows.filter(r=>(r.cat||"")===cat);
  if(place) rows=rows.filter(r=>r.place===place);
  IQ_SUPS["iqsup-dash"]=iqSupList(rows);
  rows=rows.filter(r=>supOk(r.po));

  const out={ batches:0, bad:0, pending:0, from:null, to:null, months:new Map(),
              inQty:0, inspQty:0, badQty:0,
              byCat:new Map(), bySupplier:new Map(), items:new Map() };
  IQC_ITEMS.forEach(it=>out.items.set(it.k,{k:it.k,zh:it.zh,n:0,bad:0}));

  /* 一次读完（dbGetMany），不逐条 await */
  const full=await dbGetMany(rows.map(m=>m.id)).catch(()=>[]);
  for(const [i,m] of rows.entries()){
    const rec=full[i];
    if(!rec || isBlankReport(rec)) continue;     /* skip untouched "+ 新批次" leftovers */
    out.batches++;
    const d=parseDMY(m.date);
    if(d && (!out.from||d<out.from)) out.from=d;
    if(d && (!out.to  ||d>out.to  )) out.to=d;
    /* 这里整条记录已经读出来了，判定就当场算，不用索引里那个派生值 ——
       索引虽然有 META_VER 兜底，但能直接算的地方没必要多一层依赖。 */
    const v=iqcVerdict(rec);
    if(v==="reject") out.bad++; else if(!v) out.pending++;
    /* 月度就在这个循环里攒，所以类别 / 供应商两个筛选它都跟着走。口径跟上面那个
       「合格率（按批次）」KPI 一致：分母是**判过的**批次，待检查的不算。 */
    if(d && v){
      const ym=ymOf(d);
      let mo=out.months.get(ym); if(!mo) out.months.set(ym,mo={ym,judged:0,bad:0});
      mo.judged++; if(v==="reject") mo.bad++;
    }
    /* 来料数量 = 每张表「进料数量」相加 */
    out.inQty += lnum(rec.fields.qty)||0;

    const ck=m.cat||"（未填类别）";
    let cs=out.byCat.get(ck); if(!cs) out.byCat.set(ck,cs={k:ck,n:0,judged:0,bad:0});
    cs.n++; if(v) cs.judged++; if(v==="reject") cs.bad++;      /* 合格率的分母是判过的批次，待检查的不算（同上面月度，2026-12-29） */

    const sk=m.po||"（未填供应商）";
    let ss=out.bySupplier.get(sk); if(!ss) out.bySupplier.set(sk,ss={k:sk,n:0,judged:0,bad:0,ng:new Map()});
    ss.n++; if(v) ss.judged++; if(v==="reject") ss.bad++;

    IQC_ITEMS.forEach(it=>{
      const d2=iqcNormItem((rec.iqc||{}).items&&rec.iqc.items[it.k]);
      if(!d2.on) return;
      const ag=out.items.get(it.k);
      d2.rows.forEach(r=>{
        ag.n++; if(r.result==="reject") ag.bad++;
        /* 按供应商那张表的「主要问题」：这家哪些检查项判过不合格 */
        if(r.result==="reject") ss.ng.set(it.zh,(ss.ng.get(it.zh)||0)+1);
        /* 检验数量 = 检查项里每一排的「数量」相加；不合格数量只算 result=不合格 的排 */
        const q=lnum(r.qty)||0;
        out.inspQty += q;
        if(r.result==="reject") out.badQty += q;
      });
    });
  }
  out.months=[...out.months.values()].sort((a,b)=>a.ym<b.ym?-1:1);
  out.items=[...out.items.values()].filter(i=>i.n);
  out.byCat=[...out.byCat.values()].sort((a,b)=>b.bad-a.bad || b.n-a.n);
  /* 供应商按合格率从低到高（最该盯的在最上面），一样的批次多的在前 */
  out.bySupplier=[...out.bySupplier.values()].sort((a,b)=>b.bad/(b.judged||1)-a.bad/(a.judged||1) || b.n-a.n);
  return out;
}
/* 「近 12 个月」折线只用轻量索引（已提交的那几条的判定 / 日期 / 类别 / 供应商），
   不读整条记录。类别、发生位置、供应商三个筛选照样跟着走。 */
async function iqcDashMeta(){
  const cat=$("#id-cat").value, place=$("#id-place").value;
  const all=(await metaAll()).filter(r=>r.type==="iqc"), supOk=iqSupMatch(all,$("#id-supplier").value);
  let rows=all.filter(r=>r.locked && supOk(r.po));
  if(cat) rows=rows.filter(r=>(r.cat||"")===cat);
  if(place) rows=rows.filter(r=>r.place===place);
  return rows;
}
/* 近 12 个月（截到「结束日期」那个月）的月度合格率，按批次 */
function iqcTrendMonths(rows,to){
  const end=to?new Date(to+"T00:00:00"):new Date();
  const ms=[];
  for(let i=11;i>=0;i--){ const d=new Date(end.getFullYear(),end.getMonth()-i,1); ms.push({ym:ymOf(d),d,judged:0,bad:0}); }
  const by=new Map(ms.map(m=>[m.ym,m]));
  rows.forEach(r=>{ if(!r.verdict) return; const d=parseDMY(r.date); if(!d) return;
    const m=by.get(ymOf(d)); if(!m) return; m.judged++; if(r.verdict==="reject") m.bad++; });
  return ms;
}
/* 经过各点的平滑曲线（Catmull-Rom 换成三次贝塞尔），只用来画线，数值点位不变 */
function iqcSmooth(P,yMin,yMax){
  if(P.length<3) return "M"+P.map(p=>p[0]+","+p[1]).join("L");
  /* 控制点压在图框里：平滑不能把 100% 画出顶、把 0 画到底下 */
  const cy=v=>yMin==null?v:Math.max(yMin,Math.min(yMax,v));
  let d="M"+P[0][0]+","+P[0][1];
  for(let i=0;i<P.length-1;i++){
    const p0=P[i-1]||P[i], p1=P[i], p2=P[i+1], p3=P[i+2]||p2;
    const c1=[p1[0]+(p2[0]-p0[0])/6, cy(p1[1]+(p2[1]-p0[1])/6)], c2=[p2[0]-(p3[0]-p1[0])/6, cy(p2[1]-(p3[1]-p1[1])/6)];
    d+="C"+c1[0].toFixed(1)+","+c1[1].toFixed(1)+" "+c2[0].toFixed(1)+","+c2[1].toFixed(1)+" "+p2[0]+","+p2[1];
  }
  return d;
}
let IQ_TMODE="rate";   /* rate = 月度合格率；n = 每月批次 */
