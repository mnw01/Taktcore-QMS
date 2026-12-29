/* ── 制程检验：一条记录 = 某天 + 某车间 + 某道工序 ─────────────────────
   这是这个板块最关键的结构决定。原来的 Excel 把「检查数量」和「不良数量」
   塞在同一张平表里，但两者粒度根本不同：检查数量是"这天这道工序过了多少件"，
   一个数；不良是若干条明细。平表只能把那一个数重复写在每行不良上，再靠一个
   「统计出现次数=1」的辅助列防止求和时重复计算（他们源表 N 列就是干这个的）。
   实测 2514 个 (日期,车间,工序) 分组里 2481 组的检查数量只有一个值，证实了
   这一点。这里把检查数量放回它该在的层级，辅助列和重复计算的风险一起消失。 */
/* 班次。做成固定词表而不是自由输入框：它是拿来筛选和分组的字段，一旦能手打，
   「早班 / 早 / A班」迟早同时存在。来料检验的「物料类别」就是自由输入，2026-08-26
   实测下拉里出现了两个肉眼一模一样的「防火螺纹布(KainUlir)」—— 一个半角括号一个
   全角括号，记录表筛不全、数据分析还拆成两行。
   跟 IPQC_WS 一样 [中文, 印尼语]：存进记录的永远是中文 value，印尼语只是渲染层。 */
const IPQC_SHIFTS=[["早班","Shift Pagi"],["晚班","Shift Malam"]];
const _shiftLegacy={"白班":"早班","夜班":"晚班"};
function nShift(v){ return _shiftLegacy[v]||v; }
function tShift(v){
  const nv=nShift(v);
  if(LANG==="en") return nv ? tr(nv) : "";
  if(LANG!=="id") return nv||"";
  const hit=IPQC_SHIFTS.find(s=>s[0]===nv);
  return (hit && hit[1]) || nv || "";
}
function ipqcBlankDefect(){ return {model:"",spec:"",desc:"",n:"1"}; }
function ipqcBlank(){
  return {
    /* 新记录**只带今天的日期**，班次/车间/工序/检验员一律留空（2026-08-30 改）。

       原来这几格取词表第一项（早班 / 弹簧床垫车间 / 围边）。两个毛病：
         · 晚班的人点「+新记录」拿到的是早班，漏改一次就静默记成早班 ——
           跟"旧记录不补默认值"那条理由是同一个：默认值会凭空造数据。
         · 有默认值就没法用"这几格填了没"判断这条记录有没有人在用，
           空记录自动清理因此对制程完全失效（实测攒到 17 条空壳）。
       留空之后两个问题一起没了：屏幕上是「—」，填了就是人填的。
       三个下拉在当前值为空时各自补一个空选项，见 ipqcFillShift / ipqcFillWsProc。 */
    id:uid(), type:"ipqc", updatedAt:Date.now(), syncedAt:0,
    fields:{ date:today(), shift:"", ws:"", proc:"", qty:"", inspector:"",
             itemNo:"", po:"" },
    ipqc:{ defects:[] },
    caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}
  };
}
function ipqcNorm(rec){
  if(!rec.ipqc) rec.ipqc={};
  if(!Array.isArray(rec.ipqc.defects)) rec.ipqc.defects=[];
  rec.ipqc.defects=rec.ipqc.defects.map(d=>Object.assign(ipqcBlankDefect(),d||{}));
  rec.fields=rec.fields||{};
  return rec;
}
const ipn = n => Number.isInteger(n) ? n.toLocaleString("zh-CN") : nfmt(n);
const ipqcBad = rec => ((rec.ipqc||{}).defects||[]).reduce((s,d)=>s+(lnum(d.n)||0),0);
/* 没给车间时按第一个算；给了但目录里没有（设置还没同步到这台）就是一个没有工序的车间，不能拿别的车间的工序顶上 */
function ipqcWsOf(wsName){ return IPQC_WS.find(x=>x.zh===wsName) || (wsName ? { zh:wsName, id:"", en:"", procs:[] } : IPQC_WS[0]); }
/* [[中文, 印尼语], …] */
const ipqcProcsOf = wsName => ipqcWsOf(wsName).procs;
/* 目录里的一项 [中文, 印尼语, 英语] 在下拉里显示成什么：英语用它自己那条的译文，没填才查词典。
   同名的工序、不良在别的车间可以有别的译文，不能都去查同一张词典（2026-12-28 审查） */
const ipPair = r => LANG==="en" ? (r[2]||tr(r[0])) : tPair(r[0],r[1]);
/* 工序的印尼语跟车间有关（缝纫在弹簧叫 Sewing Spring、在海绵叫 Sewing Foam），
   所以不能丢进那张扁平词典，得带着车间一起查。查不到就原样显示中文。 */
function tProc(wsName,proc){
  if(LANG==="en"){ const e=proc && wsName && ipqcWsOf(wsName).procs.find(p=>p[0]===proc); return (e && e[2]) || (proc ? tr(proc) : ""); }
  if(LANG!=="id") return proc||"";
  const hit=ipqcWsOf(wsName).procs.find(p=>p[0]===proc);
  return (hit && hit[1]) || proc || "";
}
/* 所有工序去重后的完整列表（记录表/数据分析的工序筛选用，不分车间）。
   这里只能给中文 —— 跨车间的筛选框没有车间上下文，缝纫/包装两种译法选不出
   哪一个，所以印尼语显示成 "Sewing Spring / Sewing Foam" 这种并列。 */
const IPQC_ALL_PROCS=(()=>{
  const out=[]; IPQC_WS.forEach(w=>w.procs.forEach(p=>{ if(out.indexOf(p[0])<0) out.push(p[0]); }));
  return out;
})();
function tProcAny(proc){
  if(LANG!=="id" && LANG!=="en") return proc;
  const out=[];
  IPQC_WS.forEach(w=>w.procs.forEach(p=>{ const t=p[0]===proc && (LANG==="en" ? p[2]||tr(proc) : p[1]); if(t && out.indexOf(t)<0) out.push(t); }));
  return out.length ? out.join(" / ") : LANG==="en" ? tr(proc) : proc;
}
/* 不良描述目录：key 是 车间|工序 —— 缝纫和包装两个车间根本不是一套清单 */
const ipqcDefectsOf = (ws,proc) => IPQC_DEFECTS[ws+"|"+proc] || [];

let PR=null;                 /* 当前打开的记录 */
function ipqcSave(){
  if(!PR) return;
  /* 首页「最近的报告」和通用清理逻辑都读 itemNo/po，这里映射成 车间 · 工序 */
  PR.fields.itemNo=PR.fields.ws||"";
  PR.fields.po=PR.fields.proc||"";
  PR.updatedAt=recStamp(PR);
  return saveSoon(PR, 400, async()=>{
    ipqcRelabel(); scheduleSync();
    if(!$("#iprec").hidden) await iprecRender();
  });
}
function ipqcPickLabel(m){
  const f=m.fields||m;
  const d=(f.date||"").trim();
  return (d?d+" ":"")+tr(f.ws||"")+" · "+tProc(f.ws,f.proc);
}
function ipqcRelabel(){
  const lb=$("#pacts-sel"); if(lb) lb.textContent=ipqcPickLabel(PR);
}

/* ── 画界面 ─────────────────────────────────────────────────────────── */
function ipqcFillWsProc(){
  /* option 的 value 永远是中文原值，显示文字才跟着语言走 —— 存进记录的是
     value，所以换语言不会让同一道工序变成两个不同的值 */
  /* 空选项跟班次那边同一个道理（见 ipqcFillShift）：新记录这两格是空的，
     不补空选项的话 <select> 会自动落在第一项上，屏幕写着「弹簧床垫车间」而
     记录里其实是空的，看着像已经填了。空选项只在当前值为空时出现。
     **而且原来还会把那个落点写回 PR.fields.proc** —— 等于替人做了选择。 */
  const ws=$("#ip-ws"), curWs=PR.fields.ws||"";
  /* 停用的不给选，这条记录已经用着的照样列出来。目录里找不到的（别的设备用了新加的工序，设置还没同步到这台）
     也补一项：不补的话下面会把它清空，再一存就丢了 */
  const wss=IPQC_WS.filter(w=>!w.off && w.procs.some(p=>!p[3]) || w.zh===curWs);      /* 工序全停用的车间选了也没工序可选，不列 */
  if(curWs && !wss.some(w=>w.zh===curWs)) wss.push({zh:curWs,id:"",procs:[]});
  ws.innerHTML=(curWs?"":'<option value="">—</option>')+
    wss.map(w=>
      '<option value="'+esc(w.zh)+'">'+esc(ipPair([w.zh,w.id,w.en]))+'</option>').join('');
  ws.value=curWs;
  /* 车间还没选，工序就无从谈起 —— 只给一个空选项，等选了车间再级联出来 */
  const cur=PR.fields.proc||"";
  const procs=curWs?ipqcProcsOf(curWs).filter(p=>!p[3]||p[0]===cur):[];
  if(curWs && cur && !procs.some(p=>p[0]===cur)) procs.push([cur,""]);
  $("#ip-proc").innerHTML=(cur&&procs.some(p=>p[0]===cur)?"":'<option value="">—</option>')+
    procs.map(p=>
      '<option value="'+esc(p[0])+'">'+esc(ipPair(p))+'</option>').join('');
  $("#ip-proc").value=procs.some(p=>p[0]===cur)?cur:"";
  PR.fields.proc=$("#ip-proc").value;
  ipqcPaintSip();
}
/* 班次下拉。旧记录（8-26 之前）没有这个字段，给它们额外补一个空选项 ——
   不补的话 <select> 会自动落在第一项上，屏幕上写着「早班」而记录里其实是空的，
   看着像已经填了。空选项只在当前值为空时出现，正常填过的记录看不到它。 */
function ipqcFillShift(){
  const s=$("#ip-shift"); if(!s) return;
  const cur=nShift(PR.fields.shift||"");
  s.innerHTML=(cur?"":'<option value="">—</option>')+
    IPQC_SHIFTS.map(x=>'<option value="'+esc(x[0])+'">'+
      esc(tPair(x[0],x[1]))+'</option>').join('');
  s.value=cur;
}
/* 检验要求与标准：跟着 车间+工序 换。同一工序两次重画之间内容不变就不动 DOM，
   免得把用户刚展开 / 收起的状态冲掉。展开与否记在本机（默认展开）。 */
/* 文件编号 · 版本 · 对应 CTQ 文件（CMIM-xx 版本），表头和多份时的小标题共用 */
function ipqcSipRef(s){
  return esc(s.doc)+' · Rev '+esc(s.rev)+(s.cmim?' · CTQ '+esc(s.cmim):'');
}
/* 表格下方的 记录表单 / 检验目的 / 检验范围（IPQC_SIP_INFO），跟检验工具同一种小字 */
function ipqcSipInfoHtml(code){
  const x=IPQC_SIP_INFO[code]; if(!x) return "";
  const recs=IPQC_SIP_RECS0.concat(x.recs||[]).map(r=>tPair(r[0],r[1])).join(LATIN?", ":"、");
  return '<p class="ipsipx"><b>'+L3('记录表单','Formulir catatan','Record forms')+'</b> '+esc(recs)+'</p>'+
    '<p class="ipsipx"><b>'+L3('检验目的','Tujuan','Purpose')+'</b> '+esc(tPair(x.goal[0],x.goal[1]))+'</p>'+
    '<p class="ipsipx"><b>'+L3('检验范围','Lingkup','Scope')+'</b> '+esc(tPair(x.scope[0],x.scope[1]))+'</p>';
}
function ipqcSipHtml(s,multi){
  /* 跟界面语言走：中文界面只显示中文，印尼语界面只显示印尼语原文（用户 2026-12-16）。
     切语言是整页重载（setLang），所以这里按当时的 LANG 画一次就够。 */
  /* 英语：中文原文查英文词典（tPair）；表头直接写在这里 */
  const S=(a,i)=>tPair(a[i],a[i+1]);
  const H=[["项目","Item","Item"],["检验方法","Cara Pemeriksaan","Method"],["合格标准","Kriteria OK","Acceptance criteria"],
           ["检验时机","Waktu Pemeriksaan","When"],["不合格处理","Tindakan jika NG","If NG"]].map(h=>L3(h[0],h[1],h[2]));
  const rows=s.items.map((r,i)=>'<tr>'+
    '<td class="n">'+(i+1)+'</td>'+
    '<td class="ctq">'+esc((s.ctq&&s.ctq[i])||"")+'</td>'+
    '<td class="it" data-n="'+esc((s.ctq&&s.ctq[i])||(i+1))+'">'+esc(S(r,0))+'</td>'+
    '<td data-h="'+esc(H[1])+'">'+esc(S(r,2))+'</td>'+
    '<td class="ok" data-h="'+esc(H[2])+'">'+esc(S(r,4))+'</td>'+
    '<td data-h="'+esc(H[3])+'">'+esc(S(r,6))+'</td>'+
    '<td data-h="'+esc(H[4])+'">'+esc(S(r,8))+'</td></tr>').join('');
  return (multi?'<div class="ipsiph">SIP '+esc(s.code)+' '+esc(tPair(s.zh,s.id))+
      '<small>'+ipqcSipRef(s)+'</small></div>':'')+
    '<div class="ipsipw"><table>'+
    '<colgroup><col class="c-n"><col class="c-ctq"><col class="c-it"><col class="c-how"><col class="c-ok"><col class="c-when"><col class="c-ng"></colgroup>'+
    '<thead><tr><th class="n">No</th><th>CTQ</th>'+H.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead>'+
    '<tbody>'+rows+'</tbody></table></div>'+
    '<p class="ipsipx"><b>'+L3('检验工具','Alat bantu','Tools')+'</b> '+esc(S(s.tools,0))+'</p>'+
    ipqcSipInfoHtml(s.code);
}
function ipqcPaintSip(){
  const host=$("#ip-sip"); if(!host) return;
  const ws=PR.fields.ws||"", proc=PR.fields.proc||"";
  const key=ws+"|"+proc;
  if(!ws||!proc){ host.hidden=true; host.innerHTML=""; host.dataset.k=""; return; }
  host.hidden=false;
  if(host.dataset.k===key) return;
  host.dataset.k=key;
  const sips=(IPQC_SIP_OF[key]||[]).map(c=>IPQC_SIP[c]).filter(Boolean);
  if(!sips.length){
    host.innerHTML='<p class="ipsipnone">'+L3('该工序暂无检验标准（SIP）','Belum ada SIP untuk proses ini','No SIP for this process yet')+'</p>';
    return;
  }
  const name=x=>esc(tPair(x.zh,x.id));
  const meta=sips.length>1
    ? sips.map(x=>'SIP '+esc(x.code)+' '+name(x)).join(' + ')
    : 'SIP '+esc(sips[0].code)+' '+name(sips[0])+'<i>'+ipqcSipRef(sips[0])+'</i>';
  const open=localStorage.getItem("ipsip-open")!=="0";
  host.innerHTML='<details'+(open?' open':'')+'><summary>'+
      '<span class="ipsipt">'+L3('检验要求与标准','Standar Pemeriksaan','Inspection standard')+'</span>'+
      '<span class="ipsipm">'+meta+'</span></summary>'+
    '<div class="ipsipb">'+sips.map(x=>ipqcSipHtml(x,sips.length>1)).join('')+'</div></details>';
}
function ipqcPaintHead(){
  $("#ip-date").value=toDateInput(PR.fields.date);
  ipqcFillShift();
  ipqcFillWsProc();
  $("#ip-qty").value=PR.fields.qty||"";
  $("#ip-inspector").value=PR.fields.inspector||"";
}
/* 不良描述下拉按当前工序过滤；末尾留一个「其它…」走自由输入，
   已经填过但不在目录里的词也会被补进选项，不然打开旧记录会被下拉清空。 */
function ipqcDescOptions(ws,proc,cur){
  const list=ipqcDefectsOf(ws,proc).filter(d=>!d[3]||d[0]===cur);      /* 停用的不给选，已经填着的留着 */
  /* 已经填过、但目录里没有的词（手动输入的、或者换了工序之后留下的）补进选项，
     不然打开旧记录会被下拉悄悄清空 */
  if(cur && !list.some(d=>d[0]===cur)) list.unshift([cur,""]);
  return '<option value=""></option>'+
    list.map(d=>'<option value="'+esc(d[0])+'"'+(d[0]===cur?' selected':'')+'>'+
      esc(ipPair(d))+'</option>').join('')+
    '<option value="__other">'+esc(tr("其它…（手动输入）"))+'</option>';
}
function ipqcDefectHtml(i,d,ws,proc){
  return '<div class="ipd" data-di="'+i+'"><span class="ipdn">#'+(i+1)+'</span>'+
    '<div class="ipdg">'+
      '<label class="ipfield"><span>型号</span>'+
        '<input data-ipf="model" data-pm="model" data-di="'+i+'" value="'+esc(d.model||"")+'" autocomplete="off">'+
        '</label>'+
      '<label class="ipfield"><span>规格</span>'+
        '<input data-ipf="spec" data-di="'+i+'" value="'+esc(d.spec||"")+'"></label>'+
      '<label class="ipfield"><span>不良描述</span>'+
        '<select data-ipsel="'+i+'">'+ipqcDescOptions(ws,proc,d.desc)+'</select></label>'+
      /* 数量两边一个 − 一个 ＋（用户 2026-10-26：现场一般就是一件件数，点按钮比调出键盘快）。
         外层用 div 不用 label：label 会把点击转给它里面第一个可聚焦的控件，那是「−」按钮
         —— 点一下「数量」两个字就会减 1。 */
      '<div class="ipfield"><span>数量</span><div class="ipstep">'+
        '<button type="button" class="ipsb" data-istep="-1" data-di="'+i+'" aria-label="减 1">−</button>'+
        '<input data-ipf="n" data-di="'+i+'" inputmode="numeric" value="'+esc(d.n||"")+'">'+
        '<button type="button" class="ipsb" data-istep="1" data-di="'+i+'" aria-label="加 1">＋</button>'+
      '</div></div>'+
    '</div>'+
    '<button type="button" class="ipdx" data-idel="'+i+'" title="删除该条">✕</button></div>';
}
function ipqcPaintDefects(){
  const ds=PR.ipqc.defects, ws=PR.fields.ws, proc=PR.fields.proc;
  $("#ip-defects").innerHTML = ds.length
    ? ds.map((d,i)=>ipqcDefectHtml(i,d,ws,proc)).join('')
    : '<div class="ipdempty">暂无不良记录，请点击下方「＋ 记一条不良」添加。</div>';
  $("#ip-dcount").textContent = ds.length ? ds.length+" "+tr("条") : "";
  ipqcPaintSum();
}
function ipqcPaintSum(){
  const bad=ipqcBad(PR), qty=lnum(PR.fields.qty)||0;
  $("#ip-bad").textContent=ipn(bad);
  $("#ip-rate").textContent = qty ? pctS(bad,qty)+"%" : "—";
  $("#ip-pass").textContent = qty ? pctS(qty-bad,qty)+"%" : "—";
}
function ipqcPaintAll(){
  ipqcPaintHead(); ipqcPaintDefects(); ipqcRelabel();
  paintLockUI(PR, "#ipqcv", "#plockbtn", "#plockbar");
}
lockGate("#ipqcv", ()=>!!(PR && PR.locked));
$("#plockbtn").addEventListener("click",async()=>{
  if(PR && !PR.locked){
    /* 不良数合计比检查数还多，合格率会变负数：拦住（2026-12-29） */
    const bad=ipqcBad(PR), qty=lnum(PR.fields.qty);
    if(qty!=null && bad>qty){
      toast(L3("不良数量合计 "+ipn(bad)+"，超过检查数量 "+ipn(qty)+"，请核对后再提交。","Jumlah NG "+ipn(bad)+" melebihi jumlah periksa "+ipn(qty)+". Periksa dulu sebelum submit.",
        "Defect total "+ipn(bad)+" exceeds the inspected quantity "+ipn(qty)+". Please check before submitting."), 8000);
      return;
    }
  }
  if(!(await lockAsk(PR, PR && !PR.locked ? lockMissing([[PR.fields.date,"日期","Tanggal","Date"],[PR.fields.ws,"车间","Bengkel","Workshop"],[PR.fields.proc,"工序","Proses","Process"],
      [PR.fields.qty,"检查数量","Jumlah periksa","Inspected qty"],[PR.fields.inspector,"检验员","Inspektor","Inspector"]]) : "", ()=>PR))) return;
  ipqcSave();
  paintLockUI(PR, "#ipqcv", "#plockbtn", "#plockbar");
});
async function ipqcLoad(id){
  const rec=await recRead(id);
  PR=ipqcNorm(rec||ipqcBlank());
  ipqcPaintAll();
}
function ipqcShow(view){
  if(view==="entry" && isGhost(PR)) return;   /* 还没有可打开的记录（见 GHOST） */
  if(view==="entry") rowSeen("ipqc");
  $("#ipqcv").hidden = view!=="entry";
  $("#iprec").hidden = view!=="rec";
  $("#ipdash").hidden = view!=="dash";
  $("#ipmat").hidden = view!=="mat";
  $("#ipset").hidden = view!=="set";
  $("#psettab").classList.toggle("cur", view==="set");
  $("#pmattab").classList.toggle("cur", view==="mat");
  pmatCount();
  $("#precbtn").classList.toggle("cur", view==="rec"||view==="entry");
  $("#pdashbtn").classList.toggle("cur", view==="dash");
  /* 导航一律维持改版前的行为（两级返回、按钮可开可关），这次只换视觉。 */
  backLevel("#pback", view==="rec");
  $("#plockbtn").hidden = view!=="entry" || isViewer();
  qActsPlace("#pacts", view==="rec", view==="entry", "#pnew", "#ipe-close");
  if(view==="rec"){ iprecDefaultRange(); iprecRender(); }
  if(view==="dash"){ ipqcDashDefaultRange(); ipdashRender(); }
  if(view==="mat") pmatRender();
  if(view==="set"){ if(CATD.dirty) ipqcSetRender(); else ipqcSetReset().catch(()=>{}); }      /* 没存的改动切走再回来还在 */
}
/* 本机一条制程记录都没有：垫一份不入库的空白，停在记录表（见 GHOST） */
function ipqcNone(){
  PR=ghost(ipqcBlank());
  ipqcPaintAll(); ipqcShow("rec");
}
async function enterIpqc(recordId){
  CURRENT="ipqc";
  showBox("#ipqc");
  if(recordId) unghost(PR);
  ipqcShow(recordId?"entry":"rec");
  document.title=tr("荣升家居 · 制程检验");
  await ipqcCatLoad();
  ipqcFillFilters();
  await pmLoad();
  try{
    if(recordId){ await ipqcLoad(recordId); }
    else{
      const mine=(await metaAll()).filter(m=>m.type==="ipqc")
        .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
      if(mine.length) await ipqcLoad(rowNext("ipqc",mine));
      else ipqcNone();
    }
  }catch(e){ ipqcNone(); }
  if(!$("#iprec").hidden) await iprecRender();
  paintSync(); scheduleSync(300);
}

/* ── wiring ─────────────────────────────────────────────────────────── */
$("#pback").addEventListener("click",()=>{
  if($("#iprec").hidden) ipqcShow("rec");          /* 先退回记录表 */
  else location.hash="#/";                 /* 已经在记录表了，才回首页 */
});
$("#psync").addEventListener("click",()=>{ SYNC.err=null; syncNow(); });
$("#pnew").addEventListener("click",async()=>{
  /* 新记录**只带今天的日期**，别的什么都不带 —— 不从上一条抄，也不取词表
     默认值（2026-08-31 改）。班次/车间/工序/检验员全是空的，见 ipqcBlank()。

     原来抄日期/班次/车间/检验员，是为了「同一个 QC 一天录好几道工序，只改工序」。
     代价是上一条要是没日期，空值会被照抄过来，而空日期的记录在记录表里筛不出来
     （"" >= from 恒为 false），只在选择器里按最后改动时间飘着 —— 于是选择器某天
     那组写 33、记录表筛出来只有 24。一条空的还会顺着这个按钮一直生下去，
     实测攒到过 22 条。

     不抄之后 date 一定是 today()，那个洞就没了；而四格留空又让 isBlankReport()
     能直接拿「这几格填了没」判断有没有人在用这条记录 —— 有默认值的时候它判不了，
     制程的空记录清理因此一直是失效的。 */
  PR=ipqcBlank();
  ipqcPaintAll(); await dbPut(PR);
  ipqcShow("entry");
  toast(tr("新记录已建"));
});
$("#pdel").addEventListener("click",async()=>{
  if(!PR) return;
  if(!(await uiConfirm(tr("确定删除该制程检验记录？此操作不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(PR);
  const mine=(await metaAll()).filter(m=>m.type==="ipqc")
    .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(mine.length) await ipqcLoad(rowNext("ipqc",mine));
  else ipqcNone();   /* 删的是最后一条：不再补一条空白 */
  if(!$("#iprec").hidden) await iprecRender();
  toast(tr("已删除"));
});
$("#ip-date").addEventListener("change",e=>{ PR.fields.date=fromDateInput(e.target.value); ipqcSave(); });
$("#ip-shift").addEventListener("change",e=>{
  PR.fields.shift=e.target.value;
  /* 旧记录第一次选上班次之后，那个「—」空选项就该消失了 */
  ipqcFillShift(); ipqcSave();
});
$("#ip-ws").addEventListener("change",e=>{
  PR.fields.ws=e.target.value;
  /* 换车间要重挑工序（两个车间工序不一样），不良描述目录也跟着工序变 */
  if(!ipqcProcsOf(PR.fields.ws).some(p=>p[0]===PR.fields.proc && !p[3])) PR.fields.proc="";
  ipqcFillWsProc(); ipqcPaintDefects(); ipqcSave();
});
$("#ip-proc").addEventListener("change",e=>{
  PR.fields.proc=e.target.value;
  ipqcPaintSip(); ipqcPaintDefects(); ipqcSave();
});
/* toggle 不冒泡，用捕获 */
$("#ip-sip").addEventListener("toggle",e=>{
  if(e.target.tagName==="DETAILS") localStorage.setItem("ipsip-open",e.target.open?"1":"0");
},true);
$("#ip-qty").addEventListener("input",e=>{ PR.fields.qty=e.target.value; ipqcPaintSum(); ipqcSave(); });
$("#ip-inspector").addEventListener("input",e=>{ PR.fields.inspector=e.target.value; ipqcSave(); });

$("#ip-dadd").addEventListener("click",()=>{
  const ds=PR.ipqc.defects;
  let prev={}; for(let i=ds.length-1;i>=0;i--){ if(String(ds[i].model||"").trim()){ prev=ds[i]; break; } }
  const d=ipqcBlankDefect();
  /* 同一道工序上多半是同一批产品，型号/规格带过来；数量默认 1
     （实测 58,359 行里 26,299 行就是 1，最常见） */
  d.model=prev.model||""; d.spec=prev.spec||"";
  ds.push(d);
  ipqcPaintDefects(); ipqcSave();
  const sel=$('[data-ipsel="'+(ds.length-1)+'"]');
  if(sel){ sel.focus(); sel.scrollIntoView({block:"center",behavior:"smooth"}); }
});
$("#ip-defects").addEventListener("click",e=>{
  /* − / ＋：只改这一格和底下的合计，不整张重画（重画会把正在输入的框冲掉焦点）。
     锁定的记录点不到这里：lockGate 在捕获阶段就把按钮拦了 */
  const st=e.target.closest("[data-istep]");
  if(st){
    const d=PR.ipqc.defects[+st.dataset.di]; if(!d) return;
    const v=Math.max(0, Math.round(lnum(d.n)||0) + (+st.dataset.istep));
    d.n=String(v);
    const inp=st.parentNode.querySelector('input[data-ipf="n"]'); if(inp) inp.value=d.n;
    ipqcPaintSum(); ipqcSave();
    return;
  }
  const del=e.target.closest("[data-idel]"); if(!del) return;
  PR.ipqc.defects.splice(+del.dataset.idel,1);
  ipqcPaintDefects(); ipqcSave();
});
$("#ip-defects").addEventListener("change",async e=>{
  const sel=e.target.closest("[data-ipsel]"); if(!sel) return;
  const i=+sel.dataset.ipsel;
  if(sel.value==="__other"){
    const v=((await uiPrompt(tr("不良描述（目录未收录时可直接填写）")))||"").trim();
    PR.ipqc.defects[i].desc=v;
    ipqcPaintDefects();
  }else{
    PR.ipqc.defects[i].desc=sel.value;
  }
  ipqcSave();
});
$("#ip-defects").addEventListener("input",e=>{
  const t=e.target; if(!t.matches("input[data-ipf]")) return;
  const i=+t.dataset.di, k=t.dataset.ipf;
  PR.ipqc.defects[i][k]=t.value;
  if(k==="n") ipqcPaintSum();
  ipqcSave();
});
/* 从建议里选了型号，规格跟着带出来（基础资料里有的话） */
$("#ip-defects").addEventListener("pmpick",e=>{
  const t=e.target; if(!t.matches('input[data-ipf="model"]')) return;
  const i=+t.dataset.di, m=e.detail.item;
  PR.ipqc.defects[i].model=m[0];
  if(m[1]) PR.ipqc.defects[i].spec=m[1];
  ipqcPaintDefects(); ipqcSave();
});

/* 班次/车间/工序筛选下拉（记录表 + 数据分析共用同一份） */
function ipqcFillFilters(){
  /* 班次选项固定就那两个，不像类别那样要跟已有记录取并集 —— 词表是闭的，
     表里出现的值一定在词表里（旧记录的空值不是一个可筛的选项，用「全部」就行）。 */
  ["#iprec-shift","#ipd-shift"].forEach(id=>{
    const s=$(id); if(!s) return; const cur=s.value;
    s.innerHTML='<option value="">'+esc(tr("全部"))+'</option>'+IPQC_SHIFTS.map(x=>
      '<option value="'+esc(x[0])+'">'+esc(tPair(x[0],x[1]))+'</option>').join('');
    s.value=cur;
  });
  ["#iprec-ws","#ipd-ws"].forEach(id=>{
    const s=$(id); if(!s) return; const cur=s.value;
    s.innerHTML='<option value="">'+esc(tr("全部"))+'</option>'+IPQC_WS.map(w=>
      '<option value="'+esc(w.zh)+'">'+esc(ipPair([w.zh,w.id,w.en]))+'</option>').join('');
    s.value=cur;
  });
  ["#iprec-proc","#ipd-proc"].forEach(id=>{
    const s=$(id); if(!s) return; const cur=s.value;
    s.innerHTML='<option value="">'+esc(tr("全部"))+'</option>'+IPQC_ALL_PROCS.map(p=>
      '<option value="'+esc(p)+'">'+esc(tProcAny(p))+'</option>').join('');
    s.value=cur;
  });
}

