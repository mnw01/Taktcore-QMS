let IQ_TREND=null;
/* 跟制程用同一个 rollMonthRange：起 = 当月 1 号、止 = 今天，每天往后滚、月初自动
   翻页。原来是自己写的一份「今天减 30 天」—— 会跨月，月初打开大半是上个月的数据，
   跟「本月做得怎么样」对不上；而且判「要不要补默认值」用的是「框是不是空的」，
   跟另一份用 RANGE_TOUCHED 的口径不一样，清除筛选那儿还得先手动清空才生效。
   现在两个板块同一套。 */
function iqcDashDefaultRange(){ rollMonthRange("#id-from","#id-to"); }
const iqcRankTable=list=>!list.length
  ? '<tbody><tr><td class="irec-empty" colspan="4">没有数据。</td></tr></tbody>'
  : '<tbody>'+list.map(x=>{
      const rate=pct(x.bad,x.n);
      return '<tr><td>'+esc(x.k)+'</td><td>'+x.n+'</td>'+
        '<td'+(rate>20?' class="warn"':'')+'>'+rate.toFixed(1)+'%</td><td>'+x.bad+'</td></tr>';
    }).join('')+'</tbody>';
/* 固定两位小数（100 显示成 100.00，不是原来那种整数就不带小数点的变长显示）—
   用户点名问过"检查数量和不合格数量没有算小数点后两位吗"，其实一直有算
   （Math.round(n*100)/100 早就四舍五入到最多两位），只是 toLocaleString 默认
   不会给整数补零，看着像没算。这里显式给 minimumFractionDigits 钉死两位。 */
const nfmt=n=>(Math.round(n*100)/100).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2});
/* 不能直接用 lab 那个共用的 kpi()——它写死 class="lkpi"，样式是 #lab 作用域的，
   搬到 #iqc 底下没有对应的 CSS，会渲染成没有底色/没有 bad/good 变色的裸卡片 */
const iqcKpi=(n,t,c)=>'<div class="iqan-kpi'+(c?" "+c:"")+'"><div class="n'+(String(n).length>6?' long" style="--len:'+String(n).length:'')+'">'+n+'</div><div class="t">'+esc(t)+'</div></div>';
/* 排行列表的一行：名称 + 右边的数 + 下面一条细条 */
const iqRow=(name,right,w,tone,sub)=>'<div class="iqrow"><div class="iqrow-t"><span class="iqrow-n">'+esc(name)+'</span><span class="iqrow-v">'+right+'</span></div>'+
  '<span class="iqrbar'+(tone?" "+tone:"")+'"><i style="width:'+Math.max(0,Math.min(100,w)).toFixed(1)+'%"></i></span>'+(sub?'<span class="iqrow-s">'+sub+'</span>':'')+'</div>';
let IQ_DASH_SEQ=0;
async function idashRender(){
  const seq=++IQ_DASH_SEQ;      /* 只认最后一次：打字后马上点选，前一次读得慢、后到，会把几块盖回旧的供应商 */
  qWait("#id-months");
  $("#id-kpis").innerHTML='<div class="iqan-kpi"><div class="n">…</div><div class="t">读取中</div></div>';
  const a=await iqcDashAgg();
  const judged=a.batches-a.pending;
  const mrows=await iqcDashMeta();   /* 近 12 个月的折线要它 */
  if(seq!==IQ_DASH_SEQ) return;
  /* 指标块照原来的 7 块（用户 2026-11-29：「恢复原样」，跟另外五个板块一致） */
  $("#id-kpis").innerHTML=
    iqcKpi(a.batches,"批次","")+
    iqcKpi(nfmt(a.inQty),"来料数量","")+
    iqcKpi(nfmt(a.inspQty),"检验数量","")+
    iqcKpi(nfmt(a.badQty),"不合格数量",a.badQty?"bad":"")+
    iqcKpi(judged?pctS(judged-a.bad,judged)+"%":"—","合格率（按批次）",a.bad?"":"good")+
    iqcKpi(a.bad,"不合格批次",a.bad?"bad":"")+
    iqcKpi(a.pending,"待检查","");
  $("#id-scope").textContent = a.batches
    ? tr("区间内")+" "+a.batches+" "+tr("批已提交的记录，实际数据在")+" "+fmtD(a.from)+" ~ "+fmtD(a.to)
    : tr("该区间没有已提交锁定的记录。");

  IQ_TREND=iqcTrendMonths(mrows,$("#id-to").value);
  iqcTrendDraw($("#id-months"),IQ_TREND);

  /* 判定分布：一根分段条 + 三行图例 */
  const okN=a.batches-a.bad-a.pending;
  const mix=[["合格",okN,"iqok"],["不合格",a.bad,"iqno"],["待检查",a.pending,"iqna"]];
  $("#id-mix").innerHTML = !a.batches ? '<div class="iqan-empty">'+esc(tr("没有数据。"))+'</div>' :
    '<div class="iqmix-big"><b>'+a.batches+'</b>'+esc(tr("批"))+'</div>'+
    '<div class="iqmix">'+mix.filter(m=>m[1]).map(m=>'<i class="'+m[2]+'" style="flex:'+m[1]+'"></i>').join("")+'</div>'+
    '<div class="iqmix-leg">'+mix.map(m=>'<div><span class="iqmix-d '+m[2]+'"></span><span class="iqmix-n">'+esc(tr(m[0]))+'</span><b>'+m[1]+'</b><em>'+pctS(m[1],a.batches)+'%</em></div>').join("")+'</div>';

  /* 不合格项：条长 = 这一项自己的不合格率，跟右边的数同一个口径 */
  const its=a.items.filter(i=>i.bad).sort((x,y)=>y.bad/y.n-x.bad/x.n);
  $("#id-items").innerHTML=its.map(i=>iqRow(i.zh,'<b>'+pctS(i.bad,i.n)+'%</b><em>'+i.bad+' / '+i.n+'</em>',pct(i.bad,i.n),"iqno")).join("")
    ||'<div class="iqan-empty">'+esc(tr(a.items.length?"没有不合格的检查项。":"没有数据。"))+'</div>';
  /* 按类别：条长 = 占全部批次的比例；右边写批次和合格率 */
  $("#id-cats").innerHTML=a.byCat.slice().sort((x,y)=>y.n-x.n).map(c=>iqRow(c.k,'<b>'+c.n+'</b><em>'+pctS(c.n,a.batches)+'%</em>',pct(c.n,a.batches),"",
      esc(tr("合格率"))+' '+pctS(c.n-c.bad,c.n)+'%')).join("")
    ||'<div class="iqan-empty">'+esc(tr("没有数据。"))+'</div>';
  /* 按供应商：条长 = 合格率；有问题的写出主要问题 */
  $("#id-suppliers").innerHTML=a.bySupplier.map(sp=>{
      const ng=[...sp.ng.entries()].sort((x,y)=>y[1]-x[1]).slice(0,3).map(e=>tr(e[0])).join(P_LIST);
      return iqRow(sp.k,'<b>'+pctS(sp.n-sp.bad,sp.n)+'%</b><em>'+sp.n+' '+esc(tr("批"))+'</em>',pct(sp.n-sp.bad,sp.n),sp.bad?"iqwarn":"",
        sp.bad ? esc(tr("不合格"))+' '+sp.bad+' '+esc(tr("批"))+(ng?' · '+esc(ng):'') : '');
    }).join("")
    ||'<div class="iqan-empty">'+esc(tr("没有数据。"))+'</div>';
  iqScoreRender();
  iqSpcRender();
}
/* 供应商评分（算法见 ncSupScores）：2026-12-23 从「不合格处理」移过来，跟「按供应商」放在一起看。
   固定按近 3 个月算，不跟起止日期、类别走，只跟供应商筛选走；退货、8D、重复问题从处理单取 */
async function iqScoreRender(){
  const host=$("#id-score"); if(!host) return;
  $("#id-sc-t").textContent=ncT("a_sup"); $("#id-sc-s").textContent=ncT("sc_rng"); $("#id-sc-g").textContent=ncT("sc_grade");
  const seq=(host._seq=(host._seq||0)+1);
  let lots=[]; try{ await ncLoadAll(); lots=(await metaAll()).filter(m=>m.type==="iqc"); }catch(e){}
  if(seq!==host._seq) return;
  const supOk=iqSupMatch(lots,$("#id-supplier").value), n1=v=>Math.round(v*10)/10;
  const rows=ncSupScores(NC_ALL.map(r=>r.ncr), Date.now(), lots).filter(s=>supOk(s.w));
  if(!rows.length){ host.innerHTML='<div class="iqan-empty">'+esc(tr("没有数据。"))+'</div>'; return; }
  const cell=(main,pts,max)=>'<td class="iqsc-n">'+main+'<small>'+n1(pts)+' / '+max+'</small></td>', x=' '+esc(ncT("sc_x"));
  const old=host.querySelector(".iqsc-w"), top=old?old.scrollTop:0, left=old?old.scrollLeft:0;      /* 同步重画时停在原处 */
  host.innerHTML='<div class="iqsc-w"><table class="iqsc"><thead><tr><th>'+esc(ncT("f_sup"))+'</th>'+["sc_tot","sc_gr","sc_lots","sc_ret","sc_8d","sc_rep","sc_amt"].map(k=>'<th'+(k==="sc_gr"?'':' class="iqsc-n"')+'>'+esc(ncT(k))+'</th>').join("")+'</tr></thead><tbody>'+
    rows.map(s=>'<tr><td>'+esc(s.w)+'</td><td class="iqsc-n iqsc-tot">'+s.tot+'<span class="iqsc-bar"><i class="iqsc-m'+(s.gr||"")+'" style="width:'+s.tot+'%"></i></span></td>'+
      '<td>'+(s.gr?'<span class="iqsc-gr iqsc-g'+s.gr+'">'+s.gr+'</span>':'<span class="iqsc-gr" title="'+esc(ncT("sc_naT"))+'">'+esc(ncT("sc_na"))+'</span>')+'</td>'+
      cell(s.lots?s.pass+'/'+s.lots:'0',s.q,50)+cell(s.ret+x,s.r,20)+cell(s.d8?s.d8ok+'/'+s.d8:'—',s.e,15)+cell(s.repN+x,s.p,15)+
      '<td class="iqsc-n">'+(s.amt?esc(ncUsd(s.amt)):'—')+'</td></tr>').join("")+'</tbody></table></div>';
  const box=host.querySelector(".iqsc-w"); box.scrollTop=top; box.scrollLeft=left;
}
/* 来料 SPC 控制图（2026-12-19）。范围跟上面的起止日期、类别、供应商走；起始日期只决定
   「区间内」从哪天算，不足 20 个点时照共用规则向前补到 25 个（spcWindow）。
   - 每周不合格比例：一周的已判定批次为一组，待检查的不算；精确二项 p 图（同成品）。
   - 量测项：按「物料编码 + 量测项」，一批一个点（批内各次实测的平均，见 iqcSpcSum），I-MR。
     标准由检验员逐批填写、不一定有公差，所以不画规格线，统计栏写最近一批的标准；
     湿度的标准是上限，画 USL、算 Cpk。 */
async function iqSpcRender(){
  const host=$("#id-spc"); if(!host) return;
  host._spcRender=iqSpcRender;
  const seq=(host._seq=(host._seq||0)+1);
  let rows=[]; try{ rows=(await metaAll()).filter(m=>m.type==="iqc"); }catch(e){}
  if(seq!==host._seq) return;
  const supOk=iqSupMatch(rows,$("#id-supplier").value); rows=rows.filter(m=>m.locked);
  const from=$("#id-from").value, to=$("#id-to").value;
  const cat=$("#id-cat").value;
  const fromD=from ? new Date(from+"T00:00:00") : null;
  rows=rows.filter(m=>{
    const d=parseDMY(m.date); if(!d) return false;
    if(to && toDateInput(m.date)>to) return false;
    if(cat && (m.cat||"")!==cat) return false;
    if(!supOk(m.po)) return false;
    m._d=d; return true;
  });
  const kind=spcSv("#id-spc-kind")||"p";
  $("#id-spc-itw").hidden = $("#id-spc-matw").hidden = kind!=="m";

  if(kind==="p"){
    const wk=new Map();
    rows.forEach(m=>{
      if(!m.verdict) return;      /* 待检查的不算 */
      const mo=fqWeekOf(m._d), k=mo.getTime();
      let e=wk.get(k); if(!e) wk.set(k, e={mo, n:0, x:0});
      e.n++; if(m.verdict==="reject") e.x++;
    });
    const all=[...wk.values()].sort((a,b)=>a.mo-b.mo).map(e=>({t:e.mo.getTime()+6*864e5, d:e.mo, mo:e.mo, n:e.n, x:e.x, v:e.x/e.n}));
    const win=spcWindow(all, fromD), P=win.pts;
    if(P.length<SPC_FLOOR) return spcEmpty(host, spcFew());
    const s=spcPExact(P.map(p=>p.x), P.map(p=>p.n));
    const v=P.map(p=>p.v), flags=spcRules(v, s.cl, s.ucl, s.lcl, true);
    const f=x=>(x*100).toFixed(1)+"%";
    const X=P.reduce((a,p)=>a+p.x,0), N=P.reduce((a,p)=>a+p.n,0), nBad=flags.filter(x=>x.length).length;
    P.forEach((p,i)=>{
      const su=new Date(p.mo.getFullYear(), p.mo.getMonth(), p.mo.getDate()+6);
      p.tip='<b>'+esc(fmtD(p.mo))+' ~ '+esc(fmtD(su))+'</b><br>'+
        esc(tr("已判定"))+' '+p.n+' '+esc(tr("批"))+P_COMMA+esc(tr("不合格"))+' '+p.x+' '+esc(tr("批"))+'<br>'+
        esc(tr("不合格比例"))+' <b>'+esc(f(p.v))+'</b>'+(LANG==="en" ? '<br>'+esc("Out of control if ≥ "+s.uk[i]+" NG batches this week") : '　'+esc(tr("本周达到"))+' '+s.uk[i]+' '+esc(tr("批即为异常")));
    });
    return spcDraw(host, {
      pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, fmt:f, flags, up:true, floor0:true,
      stats:spcStats([
        ["点数", P.length+" "+tr("周")],
        ["平均不合格比例", f(s.cl)],
        ["合计", X+" / "+N+" "+tr("批")],
        ["异常点", String(nBad), nBad?"bad":"good"]
      ]),
      note:spcExtNote(win, tr("周"))+tr("按批次统计，待检查的批次不计入。每周批次数较少，控制限按二项分布精确计算，不采用 ±3σ 近似；只判不合格比例升高的方向。不合格比例很低时控制下限为 0，图上只能看出变差。")
    });
  }

  /* 量测项：先数每个「量测项|物料编码」有几批，至少 8 批才列出来 */
  const cnt=new Map(), nameOf=new Map();
  rows.forEach(m=>{
    const sp=m.spc, code=(m.itemNo||"").trim(); if(!sp || !code) return;
    if(m.name) nameOf.set(code, m.name);
    for(const k in sp){ const key=k+"|"+code; cnt.set(key,(cnt.get(key)||0)+1); }
  });
  const itSel=$("#id-spc-item"), matSel=$("#id-spc-mat");
  const its=IQC_SPC.filter(it=>[...cnt].some(([key,n])=>n>=SPC_FLOOR && key.startsWith(it.k+"|")));
  let ik=itSel.value; if(!its.some(it=>it.k===ik)) ik=its.length ? its[0].k : "";
  itSel.innerHTML=its.map(it=>'<option value="'+it.k+'">'+esc(tr(it.zh))+'</option>').join("")||'<option value="">—</option>';
  itSel.value=ik;
  if(!ik){ matSel.innerHTML='<option value="">—</option>';
    return spcEmpty(host, L3("没有物料的量测记录达到 "+SPC_FLOOR+" 批。", "Tidak ada material dengan hasil ukur mencapai "+SPC_FLOOR+" batch.", "No material has measurements for "+SPC_FLOOR+" batches yet.")); }
  const it=IQC_SPC.find(x=>x.k===ik);
  const codes=[...cnt].filter(([key,n])=>n>=SPC_FLOOR && key.startsWith(ik+"|")).map(([key,n])=>[key.slice(ik.length+1),n])
    .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  /* 物料名称常写成「防火喷棉|幅宽2.15m|克重260g/㎡|…」：只取第一段（过长才截） */
  const short=t=>{ t=String(t).split("|")[0].trim(); return t.length>40 ? t.slice(0,39)+"…" : t; };
  let code=matSel.value; if(!codes.some(c=>c[0]===code)) code=codes[0][0];
  matSel.innerHTML=codes.map(c=>'<option value="'+esc(c[0])+'">'+esc(c[0]+(nameOf.get(c[0])?" "+short(nameOf.get(c[0])):"")+P_LP+c[1]+P_RP)+'</option>').join("");
  matSel.value=code;
  const all=rows.filter(m=>(m.itemNo||"").trim()===code && m.spc && m.spc[ik])
    .map(m=>{ const a=m.spc[ik]; return {t:m._d.getTime(), d:m._d, v:a[0], k:a[1], sd:a[2], u:a[3]||"", sup:m.po||"", vd:m.verdict||"", w:m.updatedAt||0,
      /* 有上限标准的量测项（湿度）：这一批的平均跟这一批自己的标准比 */
      oos:!!it.usl && a[2]!=null && a[0]>a[2], oosTxt:a[2]!=null ? '&gt; '+esc(String(a[2])) : ''}; })
    .sort((a,b)=>a.t-b.t||a.w-b.w);
  const win=spcWindow(all, fromD), P=win.pts;
  const title=tr(it.zh)+" · "+code;
  if(P.length<SPC_FLOOR) return spcEmpty(host, title+P_COLON+spcFew());
  const v=P.map(p=>p.v), s=spcIMR(v, !it.dev), flags=spcRules(v, s.cl, s.ucl, s.lcl, false);
  const dec=spcDec(s.sigma), f=x=>(it.dev && x>0 ? "+" : "")+x.toFixed(dec);
  const lastStd=[...P].reverse().find(p=>p.sd!=null);
  const un=it.dev ? "%" : ((lastStd&&lastStd.u)||P[P.length-1].u||"");
  const usl=it.usl && lastStd ? lastStd.sd : null;
  const cpk=usl!=null ? spcCpk(s.cl, s.sigma, null, usl) : null;
  const nBad=flags.filter(x=>x.length).length+s.mr.filter(x=>x!=null && x>s.mrUcl+1e-12).length;
  const sp=un==="%" ? "" : " ";   /* 「0.4%」不空格，「47 mm」空一格 */
  P.forEach(p=>{
    p.tip='<b>'+esc(spcTipDate(p.d))+'</b> · '+esc(p.sup||"—")+'<br>'+
      (it.dev ? esc(tr("实测与标注平均相差"))+' <b>'+esc(f(p.v))+'%</b>'+P_LP+p.k+' '+esc(tr("个"))+P_RP
              : esc(tr("实测"))+' '+p.k+' '+esc(tr("个"))+P_COMMA+esc(tr("平均"))+' <b>'+esc(f(p.v))+'</b>'+esc(sp+(p.u||un))+
                (p.sd!=null ? '<br>'+esc(tr("标准"))+' '+esc(String(p.sd)+sp+(p.u||un)) : ''))+
      (p.vd==="reject" ? '<br>'+esc(tr("本批判定"))+P_COLON+esc(tr("不合格")) : '');
  });
  const st=[["点数", P.length+" "+tr("批")], ["中心线", f(s.cl)+sp+un], ["控制限", f(s.lcl)+" ~ "+f(s.ucl)]];
  if(it.usl){ const no=P.filter(p=>p.oos).length;
    st.push(["标准上限", usl!=null ? String(usl)+sp+un : "—"]); st.push(["超标准", no+" "+tr("批"), no?"bad":"good"]); st.push(["Cpk", cpk==null?"—":cpk.toFixed(2), spcCpkCls(cpk)]); }
  else if(!it.dev) st.push([LANG==="en"?"Spec":"标准", lastStd ? String(lastStd.sd)+sp+un : "—"]);
  st.push(["异常点", String(nBad), nBad?"bad":"good"]);
  spcDraw(host, {
    pts:P, cl:s.cl, ucl:s.ucl, lcl:s.lcl, usl, lsl:null, fmt:f, flags, floor0:!it.dev,
    mrFmt:x=>x.toFixed(dec),   /* 移动极差是差值的绝对值，不带「+」 */
    mr:{v:s.mr, bar:s.mrBar, ucl:s.mrUcl},
    stats:spcStats(st),
    note:spcExtNote(win, tr("批"))+(it.dev
      ? tr("每批取各卷（包）实测值与标注值之差的百分比，再取平均为一个点；0% 表示与标注相符，负值表示实测少于标注。")
      : tr("每批取各次实测的平均值为一个点。")+(it.usl
        ? tr("湿度标准为上限，按最近一批的标准画标准线、计算 Cpk。")
        : tr("标准由检验员逐批填写，没有公差，统计栏显示最近一批的标准，仅供对照。")))+
      tr("同一物料有多家供应商时，可用上方「供应商」筛选分开查看。")
  });
}
/* 合格率 / 数量 切换（每张月度折线标题右边那个）：换了就按当前数据重画 */
document.addEventListener("click",e=>{
  const b=e.target.closest(".qtm button[data-m]"); if(!b || b.classList.contains("cur")) return;
  b.parentNode.querySelectorAll("button").forEach(x=>x.classList.toggle("cur",x===b));
  if(b.closest("#id-tmode")) IQ_TMODE=b.dataset.m;
  const h=b.closest(".qpanel,.iqpanel"), host=h && h.querySelector(".qtrend");
  if(host && host._q) qTrendDraw(host, host._q.ms, b.dataset.m, host._q.unit);
});
$("#idashbtn").addEventListener("click",()=>iqcShow("dash"));   /* 标签：点了就到数据分析 */
["#id-from","#id-to","#id-cat"].forEach(id=>$(id).addEventListener("change",idashRender));
/* 人自己动过起止框就别再拿默认值覆盖 —— rollMonthRange 靠这个标记 */
["#id-from","#id-to"].forEach(id=>$(id).addEventListener("change",()=>{ RANGE_TOUCHED[id]=true; }));
$("#id-supplier").addEventListener("input",idashRender);
$("#id-clear").addEventListener("click",()=>{
  $("#id-cat").value=""; $("#id-supplier").value="";
  rollMonthRange("#id-from","#id-to", true);   /* 回到默认窗口，不是清空 */
  idashRender();
});

