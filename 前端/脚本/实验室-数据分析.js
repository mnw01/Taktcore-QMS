/* ── 看板：汇总 ────────────────────────────────────────────────────
   Kept as a pure function of an array of records so it can be exercised without
   a browser or a database. Everything is counted per sample (支), because that
   is the unit the record sheet judges. */
function parseDMY(s){
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s||"").trim());
  if(!m) return null;
  const d=new Date(+m[3],+m[2]-1,+m[1]);
  return isNaN(d) ? null : d;
}
const ymOf = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");

/* 「近 N 个月」 means the N whole calendar months BEFORE this one — on 1 Aug,
   近1个月 is 7/1–7/31 and 近3个月 is 5/1–7/31. Counting back from today instead
   would fold in a part-month and make the window drift day by day, which is not
   how a monthly record sheet is read. 当月 is the separate, running one. */
/* 看板的基准日期：跟记录表的日期框同一套 —— 默认今天（rangeToday），人挪了就
   跟着挪。没有这个框的话，过去某个月的数据根本没法单独看。 */
const dashAnchor = sel => parseDMY(fromDateInput(($(sel)||{}).value||"")) || null;
function labRangeOf(v, anchor){
  /* anchor = 这个窗口从哪一天往回算。记录表传日期框选的那天 —— 日期框默认就是今天
     （rangeToday），所以不传和传「今天」结果一样，默认行为一个字都不变；但人一挪
     日期框，「上个月」「近 N 个月」就真的跟着挪了。
     原来这里写死 new Date()，于是日期框停在三月、选「上个月」拿到的却是八月，而小字
     只写「上个月」，界面上没有任何地方能让人看出来。
     六个看板没有日期框，照旧不传、以今天为准。 */
  const n=anchor||new Date(), y=n.getFullYear(), m=n.getMonth(), dd=n.getDate();
  if(v==="all") return {from:null,to:null,months:0};
  /* 「当天」= 锚点那一天。制程按班次/车间看产量，天维度是有意义的，所以它的看板
     单独有这一档；另外三个看板是月维度的图，没加。 */
  if(v==="day") return {from:new Date(y,m,dd), to:new Date(y,m,dd+1), months:0};
  /* 「当月」= 锚点那个月的一整月。原来 to 是 null（不封顶）—— 没有锚点时那等于
     「本月 1 号至今」，看着没问题；一旦能把锚点挪到过去，不封顶就会把那个月之后
     的数据全带进来。收成下月 1 号（不含），跟上面那几档一个写法。 */
  if(v==="cur") return {from:new Date(y,m,1), to:new Date(y,m+1,1), months:0};
  /* 「t12」= 锚点那个月往前数 12 个月（含锚点那个月）。只给各看板的月度折线用（用户 2026-11-29：
     折线固定看近 12 个月，不随上面选的区间变），下拉里没有这一档 */
  if(v==="t12") return {from:new Date(y,m-11,1), to:new Date(y,m+1,1), months:12};
  const k=+v||0;
  return { from:new Date(y,m-k,1), to:new Date(y,m,1), months:k };  /* to 为本月 1 号，不含 */
}
function labAgg(recs,range,onlyModel){
  const r=labRangeOf(range, dashAnchor("#ld-date"));
  const cutoff=r.from?r.from.getTime():0;
  const upto  =r.to  ?r.to.getTime()  :Infinity;
  const out={ batches:0, samples:0, pass:0, fail:0, unjudged:0, noStd:0, bPass:0, bFail:0,
              months:new Map(), items:new Map(), models:new Map(), from:null, to:null };
  LAB_ITEMS.forEach(it=>out.items.set(it.k,{k:it.k,zh:it.zh,n:0,bad:0}));
  out.items.set("fat",{k:"fat",zh:"疲劳测试",n:0,bad:0});

  for(const r of recs){
    if(!r||r.type!=="lab"||!r.lab) continue;
    const d=parseDMY((r.fields||{}).testDate);
    if(!d || d.getTime()<cutoff || d.getTime()>=upto) continue;
    const model=r.lab.model||"";
    if(onlyModel && model!==onlyModel) continue;
    /* an untouched batch — the blank one that "+ 新批次" leaves open — would
       otherwise add an empty month row and an empty model row to the board */
    const measured=LAB_POS.some((p,i)=>LAB_ITEMS.some(it=>lnum((r.lab.v[it.k]||[])[i])!=null));
    if(!measured) continue;
    const b=labBounds(model);
    out.batches++;
    if(!out.from||d<out.from) out.from=d;
    if(!out.to  ||d>out.to  ) out.to=d;

    const ym=ymOf(d);
    let mo=out.months.get(ym);
    if(!mo) out.months.set(ym,mo={ym,samples:0,pass:0,fail:0,bPass:0,bFail:0});
    /* 月度合格率按**批**算（用户 2026-11-30：「按批不能按支」）：批判定跟首页 / 不合格日历同一个
       labVerdict（含人工改判），未判定的批不进分母。上面的 pass / fail 仍是按支，KPI 用 */
    const bv=labVerdict(r);
    if(bv==="合格"){ mo.bPass++; out.bPass++; } else if(bv==="不合格"){ mo.bFail++; out.bFail++; }
    let md=out.models.get(model);
    if(!md){
      md={m:model,samples:0,pass:0,fail:0,hasStd:!!b,items:{}};
      LAB_ITEMS.forEach(it=>md.items[it.k]={n:0,bad:0,sum:0,nOff:0});
      out.models.set(model,md);
    }

    LAB_POS.forEach((p,i)=>{
      /* a sample only counts if something was actually measured on it */
      const any=LAB_ITEMS.some(it=>lnum((r.lab.v[it.k]||[])[i])!=null);
      if(!any) return;
      out.samples++; mo.samples++; md.samples++;
      const v=labSampleVerdict(r,i);
      if(v==="合格"){ out.pass++; mo.pass++; md.pass++; }
      else if(v==="不合格"){ out.fail++; mo.fail++; md.fail++; }
      else { out.unjudged++; if(!b) out.noStd++; }

      LAB_ITEMS.forEach(it=>{
        const x=lnum((r.lab.v[it.k]||[])[i]);
        if(x==null) return;
        const bd=b?b[it.k]:null;
        const ag=out.items.get(it.k), mi=md.items[it.k];
        ag.n++; mi.n++;
        if(judgeVal(bd,x)==="no"){ ag.bad++; mi.bad++; }
        /* 偏移 only means anything where the spec is a band around a centre */
        if(bd && bd.lo!=null && bd.hi!=null){
          mi.sum += (x-bd.std)/((bd.hi-bd.lo)/2);
          mi.nOff++;
        }
      });
      const f=r.lab.fat||{};
      if(f.on && f.at===i && (lnum(f.h)!=null||lnum(f.i)!=null)){
        const ag=out.items.get("fat"); ag.n++;
        const ifdPct=fatIfdPct(f.i,(r.lab.v.ifd||[])[i]);
        if((lnum(f.h)!=null&&lnum(f.h)>fatHMaxOf(r.lab.model))||(ifdPct!=null&&ifdPct>fatIfdMaxOf(r.lab.model))) ag.bad++;
      }
    });
  }
  out.months=[...out.months.values()].sort((a,b)=>a.ym<b.ym?-1:1);
  out.items =[...out.items.values()].filter(i=>i.n);
  out.models=[...out.models.values()].sort((a,b)=>b.samples-a.samples);
  out.models.forEach(m=>LAB_ITEMS.forEach(it=>{
    const mi=m.items[it.k];
    mi.off = mi.nOff ? mi.sum/mi.nOff : null;
    mi.rate= mi.n ? mi.bad/mi.n : null;
  }));
  return out;
}

/* ── 看板：渲染 ───────────────────────────────────────────────────── */
let LAB_CACHE=null;              /* 看板用的完整记录：只有所选区间里已提交的那几批 */
const pct = (a,b) => b ? Math.round(a/b*1000)/10 : 0;
/* 显示用：固定 1 位小数。pct 返回数字（参与比大小、算条宽），整数时会显示成「2%」「100%」，
   跟旁边的「39.3%」、首页的「100.0%」不齐（用户 2026-11-14：统一 1 位小数）。
   凡是「数字 + %」给人看的地方用这个；style 里的条宽照旧用 pct。 */
const pctS = (a,b) => pct(a,b).toFixed(1);

/* 看板只读**所选区间里已提交的批**，按索引里的测试日期挑（labAgg 也是按测试日期
   算区间），默认当月一百来批 —— 原来每次打开都把全部实验室记录（线上 1800 批）
   读一遍。区间 / 基准日期一变就重读；品号只在读来的里面筛，不用重读。
   不先把 KPI 清成「读取中」：上一次的留着直到新的画好，只有第一次打开才写一句。
   连着改两次区间时，先发的那次后回来不能盖掉后发的 —— 用序号认最后一次。 */
let LAB_DASH_SEQ=0;
async function labDashLoad(){
  const seq=++LAB_DASH_SEQ;
  qWait("#ld-months");
  rangeToday("#ld-date");          /* 跟 labRenderDash 用同一个基准日期算窗口 */
  if(!LAB_CACHE) $("#ld-kpis").innerHTML='<div class="lkpi"><div class="n">…</div><div class="t">读取中</div></div>';
  let metas=[]; try{ metas=(await metaAll()).filter(m=>m.type==="lab" && m.locked); }catch(e){}
  const w=labRangeOf($("#ld-range").value, dashAnchor("#ld-date"));
  /* 月度曲线固定画近 12 个月（2026-11-29）：读的范围要把这 12 个月也包进来，
     否则默认「本月」时只读到本月，曲线只剩一个点（用户：「明明有数据」） */
  const w12=labRangeOf("t12", dashAnchor("#ld-date"));
  const lo=Math.min(w.from?w.from.getTime():0, w12.from?w12.from.getTime():0),
        hi=Math.max(w.to?w.to.getTime():Infinity, w12.to?w12.to.getTime():Infinity);
  const want=metas.filter(m=>{ const d=parseDMY(m.testDate); return d && d.getTime()>=lo && d.getTime()<hi; });
  let recs=[]; try{ recs=(await dbGetMany(want.map(m=>m.id))).filter(Boolean); }catch(e){}
  if(seq!==LAB_DASH_SEQ) return;
  LAB_CACHE=recs;
  /* 品号下拉列**全部**已提交批次里出现过的（索引里有品号），换区间不用重选 ——
     跟 labRenderDash 的「只算已提交」一致 */
  const models=[...new Set(metas.map(m=>m.model).concat(recs.map(r=>(r.lab||{}).model)).filter(Boolean))].sort();
  const cur=$("#ld-model").value;
  $("#ld-model").innerHTML='<option value="">全部品号</option>'+
    models.map(m=>'<option value="'+esc(m)+'">'+esc(m)+'</option>').join("");
  $("#ld-model").value=models.includes(cur)?cur:"";
  labRenderDash();
  liveSee("#ldash");
}
function labRenderDash(){
  rangeToday("#ld-date");
  /* 只算已提交的，见 fqcDashAgg 那条 */
  const recs=(LAB_CACHE||[]).filter(r=>r.locked);
  const range=$("#ld-range").value, model=$("#ld-model").value;
  const want=labRangeOf(range).months;
  const a=labAgg(recs,range,model);
  /* KPI 的「合格率」按批（用户 2026-11-30）；样本支数、不合格支数和下面的分项分析仍按支 */
  const bJudged=a.bPass+a.bFail;

  $("#ld-kpis").innerHTML=
    kpi(a.batches,"批次","")+
    kpi(a.samples,"样本支数","")+
    kpi(bJudged?pctS(a.bPass,bJudged)+"%":"—","合格率",a.bFail?"":"good")+
    kpi(a.fail,"不合格支数",a.fail?"bad":"")+
    kpi(a.unjudged,"未判定"+(a.noStd?"（含无标准）":""),"");
  /* Say how much of the chosen window actually holds records. Picking 近6个月
     over a database that only has today looks identical to 近12个月, and that
     reads as a broken filter rather than as thin data. */
  /* 句式跟另外四个看板对齐：「区间内 N 批，实际数据在 D ~ D」。原来是
     「区间 D ~ D　N 个月有记录」—— 语序和内容都自成一套，而且整句没过 tr()，
     印尼语下这一行一直是中文。「几个月有记录」那层信息没丢，挪到后面的补充里。 */
  $("#ld-scope").textContent = a.batches
    ? tr("区间内")+" "+a.batches+" "+tr("批已提交的记录，实际数据在")+" "+fmtD(a.from)+" ~ "+fmtD(a.to)
      +(want && a.months.length<want
          ? P_LP+tr("所选为近")+" "+want+" "+tr("个月，其中")+" "+a.months.length+" "+tr("个月有记录")+P_RP
          : "")
      +(model?"　"+tr("品号")+" "+model:"")
    : "该区间没有数据。如旧记录保存在 Excel 中，请在「记录表」页使用「导入数据」导入。";

  const a12=labAgg(recs,"t12",model);
  qTrendDraw($("#ld-months"), q12(a12.months, dashAnchor("#ld-date"), m=>[m.bPass+m.bFail, m.bFail]), "rate", tr("批"));

  /* Bar width has been through two other scales — i.bad / (largest bad count
     among the 6 items), then i.bad / 总不合格支数 (contribution to the total
     fail count) — and both put the bar and the "x/n pct%" text right next to
     it on different scales, which reads as a mismatch: a bar that isn't as
     long as its own percentage looks wrong even when the math behind it is
     defensible. Width is now just i.bad/i.n, the exact same rate the text
     already shows — the bar is a plain visualisation of that one number,
     nothing cross-item to reconcile. */
  $("#ld-items").innerHTML=a.items.map(i=>
    '<div class="litem"><span>'+esc(i.zh)+'</span>'+
    '<span class="track"><span class="fill" style="width:'+(i.n?pct(i.bad,i.n):0)+'%"></span></span>'+
    '<span class="num">'+i.bad+' / '+i.n+'　'+pctS(i.bad,i.n)+'%</span></div>').join("")
    ||'<div class="lempty">没有数据。</div>';

  $("#ld-models").innerHTML=
    '<thead><tr><th>品号</th><th>支数</th><th>合格率</th>'+
    LAB_ITEMS.map(it=>'<th>'+esc(it.zh)+'<br>超差 / 偏移</th>').join("")+
    '</tr></thead><tbody>'+
    a.models.map(m=>{
      const j=m.pass+m.fail;
      return '<tr><td>'+esc(m.m||"（未填）")+(m.hasStd?"":' <small>无标准</small>')+'</td>'+
        '<td>'+m.samples+'</td>'+
        '<td'+(j&&m.fail/j>0.2?' class="warn"':'')+'>'+(j?pctS(m.pass,j)+"%":"—")+'</td>'+
        LAB_ITEMS.map(it=>{
          const mi=m.items[it.k];
          if(!mi.n) return '<td>—</td>';
          const rate=pct(mi.bad,mi.n);
          return '<td'+(rate>20?' class="warn"':'')+'><span class="lrate">'+rate.toFixed(1)+'%</span>'+offBar(mi.off)+'</td>';
        }).join("")+'</tr>';
    }).join("")+'</tbody>';
  labSpcRender();
}
const kpi=(n,t,c)=>'<div class="lkpi'+(c?" "+c:"")+'"><div class="n">'+n+'</div><div class="t">'+esc(t)+'</div></div>';
const fmtD=d=>d?String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0")+"/"+d.getFullYear():"—";
/* ±2 of tolerance maps to the full bar width; anything past ±1 is outside spec */
function offBar(off){
  if(off==null) return '<span class="ldoffv">—</span>';
  const c=Math.max(-2,Math.min(2,off)), half=Math.abs(c)/2*50;
  const left=c<0 ? 50-half : 50;
  return '<span class="ldoff"><i class="'+(Math.abs(off)>1?"out":"")+'" style="left:'+left.toFixed(1)+
    '%;width:'+half.toFixed(1)+'%"></i><u></u></span>'+
    '<span class="ldoffv">'+(off>0?"+":"")+off.toFixed(2)+'</span>';
}
async function labOpenDash(){
  labShow("dash");
  liveOpen("#ldash");
  await labDashLoad();
}
$("#ldashbtn").addEventListener("click",labToggle("dash",labOpenDash));
rangeWire("#ld-range","#ld-date",labDashLoad);
$("#ld-model").addEventListener("change",labRenderDash);
$("#ld-clear").addEventListener("click",()=>{
  $("#ld-range").value="cur"; $("#ld-model").value="";
  rangeToday("#ld-date", true);
  labDashLoad();
});

/* ── 实验室：SPC 控制图（2026-12-19）────────────────────────────────
   单值-移动极差图：每批取上 / 中 / 下三支的平均值为一个点，按品号 × 测试项分别算。
   不用 X̄-R（三支当一个子组）：上中下之间有固定的差别（GSMF3020 硬度 上 14.5 / 中 16.3 / 下 17.1），
   极差里混进这个位置差，控制限会被撑宽，批与批之间的波动反而报不出来。
   品号：页面顶部选了品号就跟它走，否则用面板自己的下拉（默认读进来的批次里批数最多的那个）。 */
let LAB_SPC_PG="";
function labSpcRender(){
  const host=$("#ld-spc"); if(!host) return;
  host._spcRender=labSpcRender;
  const recs=(LAB_CACHE||[]).filter(r=>r && r.type==="lab" && r.locked && r.lab);
  const w=labRangeOf($("#ld-range").value, dashAnchor("#ld-date"));
  const toT=w.to ? w.to.getTime() : Infinity;
  const cnt=new Map();
  recs.forEach(r=>{
    const d=parseDMY((r.fields||{}).testDate); if(!d || d.getTime()>=toT) return;
    const m=r.lab.model||""; if(m) cnt.set(m,(cnt.get(m)||0)+1);
  });
  const models=[...cnt.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(e=>e[0]);
  const sel=$("#ld-spc-model"), page=$("#ld-model").value;
  let cur=sel.value;
  if(page && page!==LAB_SPC_PG) cur=page;
  LAB_SPC_PG=page;
  if(!cnt.has(cur)) cur=models[0]||"";
  sel.innerHTML=models.map(m=>'<option value="'+esc(m)+'">'+esc(m)+'</option>').join("")||'<option value="">—</option>';
  sel.value=cur;
  if(!cur) return spcEmpty(host, tr("没有数据。"));

  const it=spcSv("#ld-spc-item")||"den", IT=LAB_ITEMS.find(x=>x.k===it)||LAB_ITEMS[0];
  const b=labBounds(cur), bd=b ? b[it] : null;
  const all=[];
  recs.forEach(r=>{
    if((r.lab.model||"")!==cur) return;
    const d=parseDMY((r.fields||{}).testDate); if(!d || d.getTime()>=toT) return;
    const xs=LAB_POS.map((p,i)=>lnum((r.lab.v[it]||[])[i]));
    const ok=xs.filter(q=>q!=null); if(!ok.length) return;
    /* 标准按单支判（跟记录表的判定一样）：三支里有一支超出标准，这一批就算超标准 */
    const lo=bd?bd.lo:null, hi=bd?bd.hi:null, bad=[];
    xs.forEach((q,i)=>{ if(q==null) return;
      if(hi!=null && q>hi) bad.push(esc(tr(LAB_POS[i]))+' '+esc(String(q))+' &gt; '+esc(String(hi)));
      else if(lo!=null && q<lo) bad.push(esc(tr(LAB_POS[i]))+' '+esc(String(q))+' &lt; '+esc(String(lo))); });
    all.push({t:d.getTime(), d, v:spcMean(ok), xs, no:labBatchNo(r.lab), oos:bad.length>0, oosTxt:bad.join(P_COMMA)});
  });
  all.sort((a,b)=>a.t-b.t || String(a.no).localeCompare(String(b.no)));
  const win=spcWindow(all, w.from), P=win.pts;
  if(P.length<SPC_FLOOR) return spcEmpty(host, cur+" · "+tr(IT.zh)+P_COLON+spcFew());
  const v=P.map(p=>p.v), s=spcIMR(v);
  const flags=spcRules(v, s.cl, s.ucl, s.lcl, false);
  const dec=spcDec(s.sigma), f=q=>q==null?"—":q.toFixed(dec);
  const lsl=bd?bd.lo:null, usl=bd?bd.hi:null, cpk=spcCpk(s.cl, s.sigma, lsl, usl);
  const nBad=flags.filter(x=>x.length).length+s.mr.filter(q=>q!=null && q>s.mrUcl+1e-12).length;
  const spec = !bd ? tr("无标准") : lsl!=null && usl!=null ? f(lsl)+" ~ "+f(usl) : lsl!=null ? "≥ "+f(lsl) : "≤ "+f(usl);
  P.forEach(p=>{
    p.tip='<b>'+esc(p.no||"—")+'</b> · '+esc(spcTipDate(p.d))+'<br>'+
      LAB_POS.map((q,i)=>esc(tr(q))+" "+(p.xs[i]==null?"—":esc(String(p.xs[i])))).join(" / ")+
      '<br>'+esc(tr("平均"))+' <b>'+esc(f(p.v))+'</b> '+esc(IT.un);
  });
  spcDraw(host, {
    pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, usl, lsl, fmt:f, flags,
    mr:{v:s.mr, bar:s.mrBar, ucl:s.mrUcl},
    stats:spcStats([
      ["点数", P.length+" "+tr("批")],
      ["中心线", f(s.cl)+" "+IT.un],
      ["控制限", f(s.lcl)+" ~ "+f(s.ucl)],
      ["标准", spec],
      ...(bd ? [["超标准", P.filter(p=>p.oos).length+" "+tr("批"), P.some(p=>p.oos)?"bad":"good"]] : []),
      ["Cpk", cpk==null?"—":cpk.toFixed(2), spcCpkCls(cpk)],
      ["异常点", String(nBad), nBad?"bad":"good"]
    ]),
    note:spcExtNote(win, tr("批"))+tr("标准线按单支的标准画出，仅供对照；Cpk 按批均值和移动极差估计的组内波动计算。")
  });
}

