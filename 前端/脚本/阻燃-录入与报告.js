/* ── 16 CFR 1633 防火检测 ──────────────────────────────────────────── */
let FT = null;
/* 槽位 key → objectURL。**只按槽位 key 存、不带记录 id**，所以换记录时必须
   整个清掉（ftLoad 第一行），否则 ftBuildPhotoGrid 里那句
   `FT_URLS[k]||(FT_URLS[k]=createObjectURL(blob))` 会复用上一条记录的 URL，
   把上一条的照片显示在这一条上。装柜的 oqSetURL / oqcLoad 就是这么做的。 */
const FT_URLS = {};
function ftSetURL(k, url){
  if(FT_URLS[k]) URL.revokeObjectURL(FT_URLS[k]);
  if(url) FT_URLS[k]=url; else delete FT_URLS[k];
}
function ftClearURLs(){ Object.keys(FT_URLS).forEach(k=>ftSetURL(k,null)); }

function ftBlank(){
  return {
    id:uid(), type:"cfr1633", updatedAt:Date.now(), syncedAt:0,
    fields:{ productType:"", sku:"", retainId:"",
             testDate:today(), videoNo:"", prodDate:"", craft:"",
             phrr:"", thr:"", remark:"", result:"", inspector:"",
             itemNo:"", po:"" },
    cfr1633:{},
    locked:0,
    caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}, photosChecked:false
  };
}
function ftNorm(rec){
  rec.fields=rec.fields||{};
  if(!rec.cfr1633) rec.cfr1633={};
  return rec;
}

/* 测试类别：没选过的按默认「留样观察」算，跟录入页、报告显示的一致（索引、筛选也用它） */
const FT_KIND_DEF="留样观察";
const ftKindOf = rec => ((rec.cfr1633||{}).rpt||{}).kind || FT_KIND_DEF;

/* 观察记录里的五格判定（施焰方式、监测时长、燃烧现象、自熄时间、试样烧穿），值是人选的「合格 / 不合格」 */
const FT_OBS_J=[["flameJ","施焰方式"],["monJ","监测时长"],["phenJ","燃烧现象"],["selfJ","自熄时间"],["burnJ","试样烧穿"]];
const ftObsBad = rec => { const p=(rec.cfr1633||{}).rpt||{}; return FT_OBS_J.filter(([k])=>p[k]==="不合格").map(x=>x[1]); };
/* 观察项有一项不合格就是不合格（报告上的合格判定 ①②），两个数值没超标也一样（2026-12-29 审查第 1 条）。
   改这里要同步改 tools/struct-agent/qa.mjs 的 ftVerdict */
function ftVerdict(rec){
  const f=rec.fields||{};
  const phrr=lnum(f.phrr), thr=lnum(f.thr);
  if(ftObsBad(rec).length) return "不合格";
  if(phrr==null && thr==null) return "";
  if(phrr!=null && phrr>200) return "不合格";
  if(thr!=null && thr>15) return "不合格";
  if(phrr!=null && thr!=null) return "合格";
  return "";
}

function ftSave(){
  if(!FT) return;
  FT.fields.itemNo=FT.fields.sku||"";
  FT.fields.po=FT.fields.videoNo||"";
  FT.updatedAt=recStamp(FT);
  return saveSoon(FT, 400, async()=>{
    ftRelabel(); scheduleSync();
    /* 跟来料 / 制程 / 装柜一样：写进库之后再重画记录表（只在它开着时）。
       在记录表上点「提交并锁定」，圆点和压暗要跟着变，见 #ftlockbtn。 */
    if(!$("#ftrec").hidden) await ftrecRender();
  });
}

function ftRelabel(){
  if(!FT) return;
  const lb=$("#ftacts-sel"); if(lb) lb.textContent=ftPickLabel(FT);
}

function ftPickLabel(r){
  const f=r.fields||r;
  const a=(f.sku||f.itemNo||"").trim()||tr("未命名");
  /* 产品类型是枚举值，要过 tr() —— 拼出来的「AUD-1 · 弹簧床垫」整串不匹配
     任何词典键，DOM 走查那遍翻不动它，印尼语下就只有这里还是中文。
     制程 ipqcPickLabel 里的车间/工序早就是这么处理的。 */
  const b=tr((f.productType||"").trim());
  return a+(b?" · "+b:"");
}

function ftPaintAll(){
  if(!FT) return;
  const f=FT.fields;
  $("#ft-retain").value=f.retainId||"";
  $("#ft-prodtype").value=f.productType||"";
  $("#ft-sku").value=f.sku||"";
  $("#ft-testdate").value=toDateInput(f.testDate);
  $("#ft-proddate").value=toDateInput(f.prodDate);
  $("#ft-videono").value=f.videoNo||"";
  $("#ft-inspector").value=f.inspector||"";
  $("#ft-craft").value=f.craft||"";
  $("#ft-phrr").value=f.phrr||"";
  $("#ft-thr").value=f.thr||"";
  $("#ft-result").value=f.result||"";
  $("#ft-remark").value=f.remark||"";
  ftPaintVerdict();
  ftPaintRpt();
  ftPaintPhotos();
  ftPaintLock();
  ftRelabel();
}

function ftPaintVerdict(){
  if(!FT) return;
  const f=FT.fields, phrr=lnum(f.phrr), thr=lnum(f.thr);
  $("#ft-phrr-v").textContent=phrr!=null?nfmt(phrr):"—";
  $("#ft-thr-v").textContent=thr!=null?nfmt(thr):"—";
  const pEl=$("#ft-phrr-v"), tEl=$("#ft-thr-v");
  pEl.className=phrr!=null?(phrr<=200?"pass":"fail"):"";
  tEl.className=thr!=null?(thr<=15?"pass":"fail"):"";
  const v=ftVerdict(FT);
  const ve=$("#ft-verdict");
  ve.textContent=v?(v==="合格"?tr("合格"):tr("不合格")):"—";
  ve.className="ftverdict"+(v==="合格"?" pass":v==="不合格"?" fail":"");
  const w=$("#ft-concl-warn"), t=ftConclWarn(FT); w.textContent=t; w.hidden=!t;
}
/* 结论人工选过、又跟现在的自动判定相反：说出来（多半是选完结论又改了数据，2026-12-29） */
const FT_CONCL_OF={"合格":"通过","不合格":"不通过"};
const ftConclManual = rec => { const c=((rec.cfr1633||{}).rpt||{}).concl; return c && c!==FT_CONCL_OF[ftVerdict(rec)] ? c : ""; };
function ftConclWarn(rec){
  const c=ftConclManual(rec), v=ftVerdict(rec); if(!c || !v) return "";
  return L3("结论人工选了「"+c+"」，按测试数据应为「"+FT_CONCL_OF[v]+"」，请核对。",
    "Kesimpulan dipilih manual: "+(c==="通过"?"Lulus":"Tidak lulus")+". Menurut data uji: "+(v==="合格"?"Lulus":"Tidak lulus")+". Mohon diperiksa.",
    "Conclusion was set manually to "+(c==="通过"?"Pass":"Fail")+", but the test data gives "+(v==="合格"?"Pass":"Fail")+". Please check.");
}

/* ── 报告信息 ──────────────────────────────────────────────────────
   存在 FT.cfr1633.rpt 里（payload 的 cfr1633 键，跟着同步走）。**只存改过的格**：
   没改过的显示默认值、打印也用默认值 —— 「产品型号 / 名称」「工艺结构描述」默认取
   上面的 SKU / 工艺要求，那边改了这边跟着变，存死了反而对不上。 */
const FT_JUDGE=[["","—"],["合格","合格"],["不合格","不合格"]];
document.querySelectorAll('#ftrpt select[data-ftr$="J"]').forEach(sel=>{
  sel.innerHTML=FT_JUDGE.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join("");
});
/* 报告编号默认「测试日期 YYMMDD + 01」，跟实验室报告编号同一个格式 */
function ftRptNoDefault(rec){
  const t=parseDMY((((rec||FT)||{}).fields||{}).testDate||"")||new Date(), p=n=>String(n).padStart(2,"0");
  return String(t.getFullYear()).slice(2)+p(t.getMonth()+1)+p(t.getDate())+"01";
}
/* 默认编号同一天都是 01：打印、提交时本机已有同号的就顺延，存进记录（2026-12-29） */
const ftEnsureNo = (rec,locking) => rptNoEnsure(rec, (rec.cfr1633=rec.cfr1633||{}, rec.cfr1633.rpt=rec.cfr1633.rpt||{}), ftRptNoDefault(rec),
  no=>no.slice(0,-2)+String(+no.slice(-2)+1).padStart(2,"0"), ()=>{ if(FT===rec){ ftPaintRpt(); ftSave(); } else rptNoSave(rec); }, locking);
/* 样品规格按 SKU 从产品基础资料带：那边「规格」一列线上 1078 条全是「宽*长*高cm」
   （如 152*203*30cm），模板是「长 × 宽 × 高」，所以第二个数是长、第一个是宽。
   对不上就留空让人填。 */
function ftSizeOf(sku){
  const k=String(sku||"").trim(); if(!k) return null;
  const m=PMAT_BY_M[k] || PMAT.find(x=>String(x[0]).trim().toUpperCase()===k.toUpperCase());
  const g=m && /^\s*([\d.]+)\s*[*×xX]\s*([\d.]+)\s*[*×xX]\s*([\d.]+)/.exec(String(m[1]||""));
  return g ? { W:g[1], L:g[2], H:g[3] } : null;
}
function ftRptDefaults(){
  const f=FT.fields;
  const model=[(f.sku||"").trim(), (f.productType||"").trim()].filter(Boolean).join(" / ");
  const sz=ftSizeOf(f.sku)||{L:"",W:"",H:""};
  /* 测试类别默认「留样观察」、样品来源默认「留样」（用户 2026-10-26） */
  return { no:ftRptNoDefault(), kind:FT_KIND_DEF, model, L:sz.L, W:sz.W, H:sz.H, qty:"1", source:"留样",
           fabric:"", barrier:"", place:"公司内部实验室", temp:"", rh:"", struct:(f.craft||"").trim(),
           flame:"顶面 70 秒 / 侧面 50 秒", flameJ:"合格", mon:"30 分钟", monJ:"合格",
           phen:"", phenJ:"", selfJ:"", burn:"无", burnJ:"", concl:"" };
}
/* 样品来源默认跟着测试类别（用户 2026-12-07：「样品来源要跟着测试类别的选择」） */
const FT_SRC_BY_KIND={"研发筛选":"研发打样","首件确认":"量产首件","留样观察":"留样"};
function ftRpt(){
  const d=ftRptDefaults(), p=(FT.cfr1633&&FT.cfr1633.rpt)||{};
  Object.keys(p).forEach(k=>{ if(p[k]!=null && k!=="noOf" && (k!=="no" || rptNoOf(p,d.no))) d[k]=p[k]; });
  if(p.source==null && FT_SRC_BY_KIND[d.kind]) d.source=FT_SRC_BY_KIND[d.kind];
  return d;
}
/* 没改过的默认值在印尼语界面里按印尼语**显示**（用户 2026-10-26：印尼语版里还露着中文）。
   打印照旧用中文默认值 —— 报告是中文模板；只有人改过、存进 rpt 的才按原样打印。
   这里不用全局词典：像「无」「30 分钟」这种短词放进词典，会把界面上别处一模一样的
   字也一起翻掉。切换语言会整页重载，所以只在画的时候换一次就够。 */
const FT_DEF_ID={"研发打样":"Sampel R&D","留样":"Sampel simpan","量产首件":"Produk pertama produksi massal","公司内部实验室":"Laboratorium internal perusahaan",
  "顶面 70 秒 / 侧面 50 秒":"Atas 70 detik / samping 50 detik","30 分钟":"30 menit","无":"Tidak ada"};
const FT_DEF_EN={"研发打样":"R&D sample","留样":"Retained sample","量产首件":"First production article","公司内部实验室":"In-house lab",
  "顶面 70 秒 / 侧面 50 秒":"Top burner 70 s / side burner 50 s","30 分钟":"30 min","无":"None"};
const FT_DEF_L = LANG==="id" ? FT_DEF_ID : LANG==="en" ? FT_DEF_EN : {};
function ftPaintRpt(){
  if(!FT) return;
  const d=ftRpt(), p=(FT.cfr1633&&FT.cfr1633.rpt)||{}, f=FT.fields;
  document.querySelectorAll("#ftentryv [data-ftr]").forEach(el=>{
    const k=el.dataset.ftr;
    let v=d[k]??"";
    if(LATIN && !(k in p)){
      if(k==="model") v=[(f.sku||"").trim(), tr((f.productType||"").trim())].filter(Boolean).join(" / ");
      else if(FT_DEF_L[v]) v=FT_DEF_L[v];
    }
    el.value=v;
    /* 灰色示例也一样：「研发打样」「30 分钟」「无」不进全局词典，在这里换 */
    if(LATIN && FT_DEF_L[el.getAttribute("placeholder")]) el.setAttribute("placeholder", FT_DEF_L[el.getAttribute("placeholder")]);
  });
}
/* input 和 change 都听：下拉框只保证 change（有的浏览器选完不发 input） */
const ftRptEdit=e=>{
  const el=e.target.closest("[data-ftr]"); if(!el||!FT||FT.locked) return;
  FT.cfr1633=FT.cfr1633||{}; FT.cfr1633.rpt=FT.cfr1633.rpt||{};
  if(FT.cfr1633.rpt[el.dataset.ftr]===el.value) return;
  FT.cfr1633.rpt[el.dataset.ftr]=el.value;
  /* 换了测试类别：样品来源回到该类别的默认（之前手填的也换掉），立刻重画那一格 */
  if(el.dataset.ftr==="kind"){ delete FT.cfr1633.rpt.source; ftPaintRpt(); }
  ftPaintVerdict();      /* 观察项判定、结论一改，上面的综合判定跟着变 */
  ftSave();
};
/* 听整个录入页：测试类别在「测试信息」里也有一格 */
$("#ftentryv").addEventListener("input",ftRptEdit);
$("#ftentryv").addEventListener("change",ftRptEdit);
/* 打印件。列宽照模板（twip）换成百分比：样品信息 1600/3350/1600/3350，
   观察记录 600/2850/2730/2425/1295，结论 1900/8000，签名 3168/3169/3563 */
/* 第三部分标题、结论栏和重要声明按「测试类别」换。模板原文是研发筛选那一套
   （用户 2026-12-07：「阻燃检验报告明明勾选了留样观察报告里还是写研发筛选的相关内容和结论」） */
const FT_KIND_TXT={
  "研发筛选":{ sec:"三、内 部 筛 选 观 察 记 录", lbl:"筛选结论",
    ok:"通过（研发筛选，可进入第三方送测）", ng:"不通过（需重新选型验证）",
    decl:"本测试为公司内部实验室筛选测试，仅用于结构与材料方案初筛，不作为量产放行依据。"+
      "产品能否量产，完全以具备资质的第三方检测机构出具的 16 CFR 1633 正式合格报告为准。本表仅用于研发阶段结构 / 材料方案的筛选记录。" },
  "首件确认":{ sec:"三、首 件 确 认 观 察 记 录", lbl:"确认结论",
    ok:"通过（首件阻燃性能符合要求）", ng:"不通过（需查明原因、整改后重新确认）",
    decl:"本测试为公司内部实验室测试，用于量产首件阻燃性能的内部确认，不替代第三方检测。"+
      "产品是否符合 16 CFR 1633，以具备资质的第三方检测机构出具的正式合格报告为准。本表仅作为首件确认的内部记录。" },
  "留样观察":{ sec:"三、留 样 观 察 记 录", lbl:"观察结论",
    ok:"通过（留样阻燃性能符合要求）", ng:"不通过（需追溯同批次产品并分析原因）",
    decl:"本测试为公司内部实验室测试，用于量产留样阻燃性能的内部监控，不替代第三方检测。"+
      "产品是否符合 16 CFR 1633，以具备资质的第三方检测机构出具的正式合格报告为准。本表仅作为留样观察的内部记录。" }
};
function ftBuildSheet(){
  const d=ftRpt(), f=FT.fields;
  const E=x=>esc(x==null||x===""?"":String(x));
  const W=(...a)=>{ const t=a.reduce((x,y)=>x+y,0); return '<colgroup>'+a.map(x=>'<col style="width:'+(x/t*100).toFixed(2)+'%">').join('')+'</colgroup>'; };
  const ck=(on,t)=>'<span class="ck"><span class="cbx">'+(on?"☑":"☐")+'</span> '+t+'</span>';
  const blank=(v,n)=>v!==""&&v!=null ? E(v) : "_".repeat(n||6);
  const phrr=lnum(f.phrr), thr=lnum(f.thr);
  const jv=v=>v==="合格"||v==="不合格"?v:"—";
  const jNum=(v,lim)=>v==null?"—":(v<=lim?"合格":"不合格");
  const auto=ftVerdict(FT);
  const concl=d.concl || (auto==="合格"?"通过":auto==="不合格"?"不通过":"");
  const kt=FT_KIND_TXT[d.kind]||FT_KIND_TXT["研发筛选"];
  const obs=[
    [1,"施焰方式","顶面 70 秒 / 侧面 50 秒",E(d.flame),jv(d.flameJ)],
    [2,"监测时长","30 分钟",E(d.mon),jv(d.monJ)],
    /* 模板这张表的序号是 1、2、5、6、7 —— 3、4 就是留给这两个关键指标的 */
    [3,"峰值热释放率 PHRR","≤ 200 kW（30 分钟内）",phrr!=null?E(f.phrr)+" kW":"",jNum(phrr,FT_PHRR_LIMIT)],
    [4,"总热释放量 THR","≤ 15 MJ（前 10 分钟）",thr!=null?E(f.thr)+" MJ":"",jNum(thr,FT_THR_LIMIT)],
    [5,"燃烧现象观察","无持续剧烈燃烧、到时自熄",E(d.phen),jv(d.phenJ)],
    [6,"自熄时间","记录实际值",E(f.result),jv(d.selfJ)],
    [7,"试样烧穿 / 结构破坏","无异常烧穿",E(d.burn),jv(d.burnJ)]
  ];
  $("#ftsheet").innerHTML=
  '<div class="fthdr">'+
    '<div class="lg"><img alt="" src="'+LAB_LOGO+'"></div>'+
    '<div class="tx"><h1>PT. Prestova Home Living Indonesia</h1>'+
      '<p>Jl. Sei Binti Komp. Latrade Industrial Park Blok E6-E8 Tanjung Uncang, Batam 29422</p>'+
      '<p><b>Tel :</b> 0778 4099975</p></div>'+
    '<div class="fbar"></div>'+
  '</div>'+
  '<h2 class="ttl">16 CFR 1633 阻燃测试报告</h2>'+
  '<table class="fb">'+W(1600,3350,1600,3350)+'<tbody>'+
    '<tr><td class="fcat" colspan="4">一、样 品 信 息</td></tr>'+
    '<tr><td class="k">报告编号</td><td class="v">'+E(d.no)+'</td><td class="k">测试类别</td><td>'+
      ck(d.kind==="研发筛选","研发筛选")+ck(d.kind==="首件确认","首件确认")+ck(d.kind==="留样观察","留样观察")+'</td></tr>'+
    '<tr><td class="k">产品型号 / 名称</td><td>'+E(d.model)+'</td><td class="k">样品规格</td><td>长 '+
      blank(d.L,4)+' ×宽 '+blank(d.W,4)+' ×高 '+blank(d.H,4)+' cm</td></tr>'+
    '<tr><td class="k">样品数量</td><td>'+E(d.qty)+'</td><td class="k">样品来源</td><td>'+E(d.source)+'</td></tr>'+
    '<tr><td class="k">面料材质</td><td>'+E(d.fabric)+'</td><td class="k">阻燃层 (FR Barrier)</td><td>'+E(d.barrier)+'</td></tr>'+
    '<tr><td class="k">工艺结构描述</td><td colspan="3">'+E(d.struct)+'</td></tr>'+
    '<tr><td class="k">测试日期</td><td class="v">'+E(slashDate(f.testDate||""))+'</td><td class="k">测试地点</td><td>'+E(d.place)+'</td></tr>'+
    '<tr><td class="k">测试环境</td><td colspan="3">温度 '+blank(d.temp,6)+' ℃　　相对湿度 '+blank(d.rh,6)+' %RH</td></tr>'+
  '</tbody></table>'+
  '<table class="fb">'+W(9900)+'<tbody>'+
    '<tr><td class="fcat">二、测 试 依 据 与 方 法</td></tr>'+
    '<tr><td>测试依据：16 CFR Part 1633，并参照 §1633.6（质量保证要求）、§1633.12（标签要求）。</td></tr>'+
    '<tr><td>测试方法：采用两支 T 型丙烷喷灯对床垫施加明火——顶面施焰 70 秒、侧面施焰 50 秒；点燃后持续监测 30 分钟，记录燃烧现象。</td></tr>'+
    '<tr><td>合格判定：① 测试过程中无持续剧烈燃烧，火焰呈变小趋势；② 无结构性破坏或烧穿防火层；'+
      '③ 峰值热释放率 ≤ 200 kW（30 分钟内）；④ 前 10 分钟总热释放量 ≤ 15 MJ。</td></tr>'+
  '</tbody></table>'+
  '<table class="fb">'+W(600,2850,2730,2425,1295)+'<tbody>'+
    '<tr><td class="fcat" colspan="5">'+kt.sec+'</td></tr>'+
    '<tr><th>序号</th><th>观察 / 测试项目</th><th>技术要求 / 限值</th><th>实测结果</th><th>判定</th></tr>'+
    obs.map(o=>'<tr><td class="c">'+o[0]+'</td><td>'+o[1]+'</td><td>'+o[2]+'</td><td>'+o[3]+'</td><td class="c">'+o[4]+'</td></tr>').join("")+
  '</tbody></table>'+
  '<table class="fb">'+W(1900,8000)+'<tbody>'+
    '<tr><td class="fcat" colspan="2">四、结 论 与 声 明</td></tr>'+
    '<tr><td class="k">'+kt.lbl+'</td><td>'+ck(concl==="通过",kt.ok)+'　'+
      ck(concl==="不通过",kt.ng)+(ftConclManual(FT)?'　（人工判定）':'')+'</td></tr>'+
  '</tbody></table>'+
  '<p class="decl"><b>重要声明：</b>'+kt.decl+'</p>'+
  '<table class="fsig">'+W(3168,3169,3563)+'<tbody><tr>'+
    '<td>测试：____________</td><td>审核：____________</td>'+
    '<td>批准：____________<br>（质量部盖章）<br>日期：　　年　　月　　日</td>'+
  '</tr></tbody></table>'+
  '<div class="ffoot">第 1 页 共 1 页</div>';
}
/* 一页放不下就整张等比缩小。按纸宽排一遍量高度：A4 210mm − 全局 @page 两边各 9mm
   = 192mm（含 .ftsheet 自己左右 10mm 内边距），一页可用高 297 − 18 = 279mm，留 2mm。
   正常长度的内容（实测 275mm）不缩；「工艺结构描述」「燃烧现象」写得很长时才缩。 */
function ftFitSheet(){
  const sh=$("#ftsheet"); sh.style.zoom="";
  sh.style.cssText="display:block;position:absolute;left:-10000px;top:0;width:192mm;visibility:hidden";
  const mm=sh.getBoundingClientRect().height/96*25.4;
  sh.style.cssText="";
  if(mm>277) sh.style.zoom=(277/mm).toFixed(4);
}
/* 打印时文件名（存 PDF 时浏览器拿 document.title 当默认文件名） */
let FT_TITLE_BEFORE_PRINT="";
$("#ftrpt-print").addEventListener("click",async()=>{
  const rec=FT; if(!rec) return;
  await ftEnsureNo(rec); if(FT!==rec) return;
  ftBuildSheet(); ftFitSheet();
  FT_TITLE_BEFORE_PRINT=document.title;
  document.title="1633阻燃测试报告-"+(ftRpt().no||"")+(FT.fields.sku?"-"+FT.fields.sku:"");
  printWhenImgsReady($("#ftsheet"));
});
/* 不点按钮、直接 Ctrl+P 也要有内容（原来防火打印出来是空白页） */
window.addEventListener("beforeprint",()=>{ if(CURRENT==="cfr1633" && FT && !$("#cfr1633").hidden){ ftBuildSheet(); ftFitSheet(); } });
window.addEventListener("afterprint",()=>{ if(FT_TITLE_BEFORE_PRINT){ document.title=FT_TITLE_BEFORE_PRINT; FT_TITLE_BEFORE_PRINT=""; } });

/* 两套槽位命名，必须分得开，否则报告会混进照片网格：
     照片   ft_top / ft_side / ft_third / ft_x<n>_<ts>
     报告   ft_report（第一份，历史数据一直用这个键）/ ft_rpt<n>_<ts>（后加的）
   固定格从两格改成三格（用户 2026-11-16）：加的是 ft_third，排在 top/side 后、
   加出来的 x 格前。旧记录如果早就「＋」过 x 格，第 3 格会是个空格子排在它前面 ——
   不挪历史照片的键（挪了要重传 R2），空着就空着。 */
const ftIsRptSlot = sk => sk==="ft_report" || sk.startsWith("ft_rpt");
const FT_PHOTO_FIXED=["top","side","third"];
function ftPhotoKeys(){
  if(!FT) return [];
  const keys=new Set(Object.keys(FT.photos).filter(k=>k.startsWith("ft_")&&!ftIsRptSlot(k)).map(k=>k.slice(3)));
  FT_PHOTO_FIXED.forEach(k=>keys.add(k));
  return [...keys].sort((a,b)=>{
    const order={top:0,side:1,third:2}; const oa=order[a]??3, ob=order[b]??3;
    return oa!==ob?oa-ob:(a<b?-1:a>b?1:0);
  });
}
let ftPhotoCounter=0;
/* 加出来的格子（不是固定三格、也不是第一份报告）；有没有内容（本机有或服务器上有都算） */
const ftSlotExtra = k => k!=="report" && !FT_PHOTO_FIXED.includes(k);
const ftSlotFilled = k => !!(FT && (FT.photos["ft_"+k] || (FT.serverPhotos||{})["ft_"+k]));
function ftMakePhotoBox(k){
  const box=document.createElement("div");
  const extra=ftSlotExtra(k);               /* 加出来的格子：空着也有 ✕，空格再点 ✕ 连格子去掉 */
  box.className="ftpbox"+(extra?" xslot":""); box.title=FT&&FT.locked?tr("点击查看"):tr("点击上传或拖入照片");
  box.dataset.ftslot=k;                     /* ftPaintSlot 靠它认格子 */
  box.innerHTML='<img alt=""><span class="ftplabel">'+UI_ICO.cam+'<span>'+esc(tr("添加照片"))+'</span></span><button type="button" class="ftpdel" title="'+esc(tr(extra && !ftSlotFilled(k)?"移除这一格":"删除照片"))+'">✕</button>';
  ftBindPhotoBox(box,k);
  return box;
}
/* 点照片看大图 —— 跟成品 / 装柜共用那个全屏查看器（lbShow），只是格子结构
   不一样，这里把 #cfr1633 里所有有图的格子收集成通用清单再交给它。
   「测试报告」那张也算一格，排在最后。
   标题按位置叫：照片 1、照片 2、照片 3…… */
/* 格子名按它在网格里的位置来。原来前两格固定叫「上部」「侧面」，现场说用不上这个
   区分；而且加出来的第三格叫「照片 1」，跟前面两格对不上号，看图时反而更容易混。
   存储键仍然是 ft_top / ft_side（历史数据一直是这个），只换显示名。 */
function ftSlotLabel(k){
  if(ftIsRptSlot("ft_"+k)){
    const i=ftRptKeys().indexOf(k);
    return i<=0 ? tr("测试报告") : tr("测试报告")+" "+(i+1);
  }
  const i=ftPhotoKeys().indexOf(k);
  return tr("照片")+" "+(i<0?1:i+1);
}
function ftLbOpen(k){
  /* PDF 那种格子没有 <img>，要先排掉 —— 否则它进了清单、lbShow 又按 src
     过滤掉，findIndex 算出来的序号就跟实际清单错位。 */
  const cells=[...document.querySelectorAll("#ftentryv .ftpbox.has:not(.pdf)")];
  lbShow(cells.map(b=>({
    src: b.querySelector("img").getAttribute("src"),
    cap: tr(ftSlotLabel(b.dataset.ftslot||"report"))
  })), cells.findIndex(b=>(b.dataset.ftslot||"report")===k));
}
function ftBindPhotoBox(box,k){
  box.addEventListener("click",e=>{
    if(e.target.closest(".ftpdel")) return;
    /* 已经有内容就打开看 —— **锁定之后也要能看**（只读动作）。
       报告格可能是 PDF，走 ftOpenReport 分流；照片格一律看大图。
       空格子才是上传入口。 */
    const isRpt=ftIsRptSlot("ft_"+k);
    if(box.classList.contains("has")) return isRpt ? ftOpenReport(k) : ftLbOpen(k);
    if(!FT||FT.locked) return;
    /* 服务器上有、还没下下来的格子（加载中 / 没下载下来）不当空格子用，见 paintPhotoWait */
    if(box.classList.contains("ploading") || box.classList.contains("pmissing")) return;
    ftPendingSlot=k;
    /* 报告格才放开 PDF；照片格保持只收图片，免得有人往照片位塞 PDF */
    $("#ftpick").accept = isRpt ? "image/*,application/pdf,.pdf" : "image/*";
    $("#ftpick").value=""; $("#ftpick").click();
  });
  $(".ftpdel",box).addEventListener("click",e=>{
    e.stopPropagation();
    if(!FT||FT.locked) return;
    const sk="ft_"+k;
    /* 点两次（用户 2026-12-04）：有内容先只删内容；加出来的格子空了再点一次 ✕ 才连格子去掉。
       留 null 占位，ftPhotoKeys / ftRptKeys 才认得这一格；固定格删了键也会被补回来 */
    if(ftSlotExtra(k) && ftSlotFilled(k)) FT.photos[sk]=null; else delete FT.photos[sk];
    FT.photoOps[sk]="del";
    /* 另外三个板块删照片时都顺手清了 serverPhotos，防火漏了。留着的话，等这次
       删除推上去、photoOps 清空之后，hydratePhotos 会把这一格重新算进 want，
       每次打开这条记录都去拉一张服务端已经没有的照片（404，被静默吞掉，白跑）。 */
    delete FT.serverPhotos[sk];
    ftSetURL(k,null);
    ftBuildPhotoGrid(); ftSave();
  });
  box.addEventListener("dragover",e=>{ e.preventDefault(); if(!FT||FT.locked) return; box.classList.add("dragover"); });
  box.addEventListener("dragleave",()=>{ box.classList.remove("dragover"); });
  box.addEventListener("drop",async e=>{
    e.preventDefault(); box.classList.remove("dragover");
    if(!FT||FT.locked||DRAG_INSIDE) return;   /* 页面里拖起来的图片不算上传（同成品那段） */
    /* 服务器上有、还没下下来的格子不收，免得盖掉没看到的那张 */
    if(box.classList.contains("ploading") || box.classList.contains("pmissing")) return;
    const f=e.dataTransfer.files[0]; if(!f) return;
    /* 报告格也收 PDF，照片格仍然只收图片 */
    const ok = f.type.startsWith("image/") || (ftIsRptSlot("ft_"+k) && ftIsPdf(f));
    if(ok) ftPutFile(k, f);
  });
}
/* 选文件和拖进来的都走这里。压图的工夫换了记录 / 锁上了，就不往当前这条里塞 */
async function ftPutFile(k, f){
  const id=FT.id;
  try{
    const blob=await ftPrepFile(f), sk="ft_"+k;   /* PDF 原样存，图片压到 1400px */
    if(!FT || FT.id!==id || FT.locked) return photoGone();
    FT.photos[sk]=blob; FT.photoOps[sk]="put";
    ftSetURL(k, URL.createObjectURL(blob));
    ftBuildPhotoGrid(); ftSave();
  }catch(err){ toast(ftFileErr(err), 7000); }
}
function ftBuildPhotoGrid(){
  const wrap=$("#ft-photo-wrap");
  const addBtn=$("#ft-photo-add");
  wrap.querySelectorAll(".ftpbox:not(.ftpbox-add)").forEach(el=>el.remove());
  const keys=ftPhotoKeys();
  keys.forEach(k=>{
    const box=ftMakePhotoBox(k);
    const blob=FT.photos["ft_"+k];
    paintPhotoWait(box, FT, "ft_"+k);
    if(blob){
      const url=FT_URLS[k]||(FT_URLS[k]=URL.createObjectURL(blob));
      $("img",box).src=url; box.classList.add("has");
    }
    wrap.insertBefore(box,addBtn);
  });
  addBtn.hidden = keys.some(k=>!ftSlotFilled(k));   /* 还有空格子就不再多给一格（跟锁定无关，解锁不重建也不影响） */
  /* 锁定时的显隐**只交给 CSS**（#ftentryv.locked .ftpbox-add）。原来这里还
     写了一句 addBtn.hidden=FT.locked —— 两套机制管同一件事，而解锁并不重建
     网格，于是解锁之后「＋」再也回不来（实测抓到的）。 */
  ftBuildRptGrid();
}

/* ── 测试报告网格（多份）───────────────────────────────────────── */
function ftRptKeys(){
  if(!FT) return ["report"];
  const keys=new Set(Object.keys(FT.photos).filter(ftIsRptSlot).map(k=>k.slice(3)));
  keys.add("report");                                   /* 第一格永远在 */
  return [...keys].sort((a,b)=> a==="report" ? -1 : b==="report" ? 1 : (a<b?-1:a>b?1:0));
}
let ftRptCounter=0;
function ftMakeRptBox(k){
  const box=document.createElement("div");
  box.className="ftpbox ftpbox-rpt"+(k!=="report"?" xslot":"");   /* 第一份报告是固定格 */
  box.dataset.ftslot=k;
  /* data-lockok：锁定之后这一格仍要能点开看。PDF 没有 <img>，lockGate 那条
     `closest("img")` 放行规则接不住它，只能靠这个标记。写操作各自在 handler
     里有 FT.locked 守卫，放行 click 不会让人改到东西（实测过：锁定后能看、
     删不掉、也传不上）。 */
  box.setAttribute("data-lockok","");
  box.title=FT&&FT.locked?tr("点击查看"):tr("点击或拖入上传测试报告（图片或 PDF）");
  box.innerHTML='<img alt=""><span class="ftplabel">'+UI_ICO.doc+'<span>'+esc(tr("添加报告"))+'</span></span>'+
    '<button type="button" class="ftpdel" title="'+esc(tr(k!=="report" && !ftSlotFilled(k)?"移除这一格":"删除"))+'">✕</button>';
  ftBindPhotoBox(box,k);
  return box;
}
function ftBuildRptGrid(){
  const wrap=$("#ft-rpt-wrap"), addBtn=$("#ft-rpt-add");
  if(!wrap||!addBtn) return;
  wrap.querySelectorAll(".ftpbox:not(.ftpbox-add)").forEach(el=>el.remove());
  const rk=ftRptKeys();
  rk.forEach(k=>{ wrap.insertBefore(ftMakeRptBox(k),addBtn); ftPaintRptBox(k); });
  addBtn.hidden = rk.some(k=>!ftSlotFilled(k));   /* 同照片：还有空报告格就不再多给一格；锁定时的显隐仍交给 CSS */
}
function ftPaintRptBox(k){
  const box=$('#ft-rpt-wrap .ftpbox[data-ftslot="'+CSS.escape(k)+'"]');
  if(!box||!FT) return;
  const blob=FT.photos["ft_"+k];
  const lab=$(".ftplabel",box);
  paintPhotoWait(box, FT, "ft_"+k);
  if(!blob){
    ftSetURL(k,null);
    $("img",box).src=""; box.classList.remove("has","pdf");
    lab.innerHTML=UI_ICO.doc+'<span>'+esc(tr("添加报告"))+'</span>';
    return;
  }
  const url=FT_URLS[k]||(FT_URLS[k]=URL.createObjectURL(blob));
  box.classList.add("has");
  $("#ft-rpt-add").hidden = ftRptKeys().some(x=>!ftSlotFilled(x));   /* 同来料 iqPaintSlot */
  if(ftIsPdf(blob)){
    /* PDF 没法塞进 <img>，画成一张文件卡片：图标 + 「PDF · 点击查看」。
       .pdf 这个 class 让 CSS 把 img 收起来、把 label 重新显示出来
       （.has 默认是藏 label 的，那是给图片格用的）。 */
    $("img",box).src=""; box.classList.add("pdf");
    lab.innerHTML=UI_ICO.doc+'<span>PDF · '+esc(tr("点击查看"))+'</span>';
  }else{
    box.classList.remove("pdf");
    $("img",box).src=url;
  }
}
function ftPaintPhotos(){ ftBuildPhotoGrid(); }

/* ── 测试报告：图片或 PDF ──────────────────────────────────────────
   现场给的报告多半是实验室出的 PDF，原来这一格 accept="image/*" 选都选不中，
   拖进去又会栽在 shrink()（canvas 缩图，PDF 到 createImageBitmap 就抛），
   弹一句「照片处理失败」—— 线上 13 条记录一个 ft_report 都没有就是这么来的。

   服务端本来就存得下：photos 表按 (report_id,slot) 存，content-type 照请求头
   记、取的时候原样发回；R2 的 key 虽然拼了 .jpg，那只是个键名不影响内容。
   所以这里只要**别把 PDF 当图片处理**就行。 */
const ftIsPdf = b => !!b && (b.type==="application/pdf" ||
                             /\.pdf$/i.test(b.name||""));
/* 跟 worker.js 的 MAX_PHOTO_BYTES 一模一样，改一个必须改另一个。 */
const MAX_UPLOAD = 8 * 1024 * 1024;
/* PDF 不缩、原样存；图片照旧走 shrink 压到 1400px */
async function ftPrepFile(file){
  const blob = ftIsPdf(file) ? file : await shrink(file);
  /* 超过上限的当场拒收，别让它进队列。服务端回 413，而那个错会让 pushOne 的
     照片循环整个中断、这一格的 photoOps 永远清不掉 —— 结果是每轮同步重传一次、
     永远不成功，现场只看到一个"推不上去"的数字，不知道是哪个文件、为什么。
     挡在选文件这一刻而不是上传那一刻：人还拿着文件，当场就知道要去压缩。
     图片走 shrink 压到 1400px，够不着这个数；真正会超的是实验室出的扫描版 PDF。 */
  if(blob.size > MAX_UPLOAD) throw new Error("too_big:"+blob.size);
  return blob;
}
/* "这份文件太大"跟"解不开这个文件"是两回事，得分开说 —— 否则人只看到一句
   "文件处理失败"，不知道该去压缩。 */
function ftFileErr(err){
  const m=/^too_big:(\d+)$/.exec(String((err && err.message) || ""));
  if(!m) return tr("文件处理失败");
  return tr("该文件")+" "+(Number(m[1])/1048576).toFixed(1)+" MB —— "+
         tr("超过 8 MB 上限，无法上传，请压缩后重新选择。");
}
/* 点开看：图片走共用的全屏查看器，PDF 用浏览器自带的阅读器开新标签页。
   两者锁定之后都要能用 —— 只读动作，不受提交锁限制。 */
function ftOpenReport(k){
  const blob=FT && FT.photos["ft_"+k];
  if(!blob) return;
  if(!ftIsPdf(blob)) return ftLbOpen(k);
  const url=FT_URLS[k]||(FT_URLS[k]=URL.createObjectURL(blob));
  window.open(url,"_blank","noopener");
}
/* 逐格更新：hydratePhotos 一张到就补一格，跟成品 paintSlot / 装柜 oqcPaintSlot
   同一个形状。不这么做的话，慢网下几张图会一直空着，等全部下完才一起出现。
   slot 是带 ft_ 前缀的（ft_top / ft_side / ft_report / ft_x1_…）。
   格子还不存在（别的设备加拍的动态格）就整块重建一次，重建本身会把图带上。 */
function ftPaintSlot(slot){
  if(!FT) return;
  if(ftIsRptSlot(slot)) return ftPaintRptBox(slot.slice(3));
  const k=slot.slice(3);
  const box=$('#ft-photo-wrap .ftpbox[data-ftslot="'+CSS.escape(k)+'"]');
  if(!box) return ftBuildPhotoGrid();
  const blob=FT.photos[slot];
  paintPhotoWait(box, FT, slot);
  if(!blob){ $("img",box).src=""; box.classList.remove("has"); return; }
  ftSetURL(k, URL.createObjectURL(blob));
  $("img",box).src=FT_URLS[k]; box.classList.add("has");
  $("#ft-photo-add").hidden = ftPhotoKeys().some(x=>!ftSlotFilled(x));   /* 同来料 iqPaintSlot */
}

/* 走共用的 paintLockUI，不自己写一套：原来这里手写按钮文案（锁了固定显示
   「已提交」）+ 手动 disabled + 自拼提示条，三个后果 ——
     · 管理员看不到「解除锁定」，锁上就再也解不开；
     · 提示条文案跟另外五个板块不一样（少了时间格式和那句"需要管理员解除"）；
     · 按钮少了 disabled / .danger 两个态。
   共用函数还会给 #ftentryv 挂 .locked，样式表那条 :is(…).locked 的控件规则
   才生效（那串选择器里也补了 #ftentryv）。 */
function ftPaintLock(){
  if(!FT) return;
  paintLockUI(FT, "#ftentryv", "#ftlockbtn", "#ftlockbar");
}

/* 照抄装柜的 oqcHydrate：**无条件调 hydratePhotos**，别在外面自己加守卫。
   原来这里写的是 `if(SYNC.enabled && !FT.photosChecked)` —— 多出来的
   `!photosChecked` 正好把「别的设备建的记录」全挡死了：pullAll 拉一条新记录
   下来时写的就是 photosChecked:true + photos:{}（空），于是守卫成立、
   hydratePhotos 永远不跑、照片永远不下载。
   photosChecked 是 hydratePhotos **内部**用来决定「要不要再问一次照片清单」的，
   真正的下载走 want = serverPhotos - photos - photoOps，跟这个标记无关。 */
function ftHydrate(id){
  if(!SYNC.enabled || !id) return;
  hydratePhotos(id);          /* 逐张回来时 hydratePhotos 自己调 ftPaintSlot */
}
/* skipPhotos 同装柜 / 成品：记录表点一行也走这里，一行行点过去会连着从 R2
   拉一串图，而点行只是在挑、不是要看图。真开录入屏时 ftShow 会补拉。 */
async function ftLoad(id, skipPhotos){
  const rec=await recRead(id);
  ftClearURLs();              /* 换记录必须清，理由见 FT_URLS 那段注释 */
  FT=ftNorm(rec||ftBlank());
  ftPaintAll();
  if(!skipPhotos) ftHydrate(id);
}

function ftShow(view){
  if(view==="entry" && isGhost(FT)) return;   /* 还没有可打开的记录（见 GHOST） */
  if(view==="entry") rowSeen("cfr1633");
  $("#ftentryv").hidden = view!=="entry";
  $("#ftrec").hidden = view!=="rec";
  $("#ftret").hidden = view!=="ret";
  $("#ftdash").hidden = view!=="dash";
  $("#ftrecbtn").classList.toggle("cur", view==="rec"||view==="entry");
  $("#ftretbtn").classList.toggle("cur", view==="ret");
  $("#ftdashbtn").classList.toggle("cur", view==="dash");
  backLevel("#ftback", view==="rec");
  $("#ftlockbtn").hidden = view!=="entry" || isViewer();
  qActsPlace("#ftacts", view==="rec", view==="entry", "#ftnew", "#fte-close");
  if(view==="rec"){ ftrecDefaultRange(); liveOpen("#ftrec"); ftrecRender(); }
  if(view==="dash"){ ftDashDefaultRange(); liveOpen("#ftdash"); ftdashRender(); }
  if(view==="ret"){ liveOpen("#ftret"); rtRender().then(()=>liveSee("#ftret")); }
  /* 记录表点行是 skipPhotos 进来的，真开录入屏时在这儿补拉（同装柜 oqcShow） */
  if(view==="entry" && FT && FT.id) ftHydrate(FT.id);
}

