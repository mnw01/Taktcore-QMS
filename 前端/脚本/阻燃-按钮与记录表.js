/* 本机一条阻燃记录都没有：垫一份不入库的空白，停在记录表（见 GHOST） */
function ftNone(){
  FT=ghost(ftBlank());
  ftPaintAll(); ftShow("rec");
}
async function enterCfr1633(recordId){
  CURRENT="cfr1633";
  showBox("#cfr1633");
  if(recordId) unghost(FT);
  ftShow(recordId?"entry":"rec");
  document.title=tr("荣升家居 · 16 CFR 1633 阻燃检验");
  await pmLoad();                          /* SKU 建议要用产品基础资料 */
  await rtLoad().catch(()=>{}); rtRefreshUse().catch(()=>{});   /* 留样编号的候选 */
  try{
    if(recordId){ await ftLoad(recordId); }
    else{
      const mine=(await metaAll()).filter(m=>m.type==="cfr1633")
        .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
      if(mine.length) await ftLoad(rowNext("cfr1633",mine));
      else ftNone();
    }
  }catch(e){ ftNone(); }
  if(!$("#ftrec").hidden) await ftrecRender();
  paintSync(); scheduleSync(300);
}

/* ── wiring ─────────────────────────────────────────────────────────── */
$("#ftback").addEventListener("click",()=>{
  if($("#ftrec").hidden) ftShow("rec");
  else location.hash="#/";
});
$("#ftnew").addEventListener("click",async()=>{
  FT=ftBlank();
  ftPaintAll(); await dbPut(FT);
  ftShow("entry");
  toast(tr("新记录已建"));
});
$("#ftdel").addEventListener("click",async()=>{
  if(!FT) return;
  if(!(await uiConfirm(tr("确定删除该阻燃检验记录？此操作不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  const del=await deleteEverywhere(FT);
  const mine=(await metaAll()).filter(m=>m.type==="cfr1633")
    .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(mine.length) await ftLoad(rowNext("cfr1633",mine));
  else ftNone();   /* 删的是最后一条：不再补一条空白 */
  if(!$("#ftrec").hidden) await ftrecRender();
  delTell(del);
});
$("#ftlockbtn").addEventListener("click",async()=>{
  const rec=FT, go=await lockAsk(FT, FT && !FT.locked ? [ftConclWarn(FT), await rptNoWarn(FT, ((FT.cfr1633||{}).rpt||{}).no)].filter(Boolean).join("\n") : "", ()=>FT, true); if(!go) return;
  /* 提交：先定报告编号，锁定和编号一起存、一起传；解锁直接存 */
  if(go==="lock"){ if(!(await rptNoLock(rec, ()=>FT, ()=>{ ftPaintRpt(); ftSave(); }))) return; } else ftSave();
  ftPaintLock();
  /* 记录表的圆点和压暗由 ftSave 写库之后重画。原来在这里直接 ftrecRender()，
     可 ftSave 有 400ms 防抖、还没写进库，读到的是旧索引 —— 表上的状态不变。 */
});

/* head fields */
const FT_FIELDS=[
  ["ft-prodtype","productType"],["ft-sku","sku"],
  ["ft-videono","videoNo"],["ft-inspector","inspector"],["ft-craft","craft"],
  ["ft-phrr","phrr"],["ft-thr","thr"],["ft-result","result"],["ft-remark","remark"]
];
FT_FIELDS.forEach(([id,k])=>{
  const ev=$("#"+id).tagName==="SELECT"?"change":"input";
  $("#"+id).addEventListener(ev,e=>{ FT.fields[k]=e.target.value; if(k==="phrr"||k==="thr") ftPaintVerdict();
    if(k==="sku"||k==="productType"||k==="craft") ftPaintRpt(); ftSave(); });
});
/* 样品编号（= 留样编号）：输入框兼作搜索框，打的字不直接存 —— 跟清单里某件的编号一致、且没有
   划掉，才算选了那件；否则不占任何一件（跟测试板块 rlOnEdit 同一规矩）。离开输入框时
   框里留着的搜索字清掉，显示回已选的那件（2026-12-18 审查：原来打的字原样存成 retainId） */
const ftRetainOk = v => { const it=v && rtFind(v); return !!it && !rtGone(it, FT && FT.id); };
$("#ft-retain").addEventListener("input",e=>{
  if(!FT) return;
  const v=e.target.value.trim(), id=ftRetainOk(v) ? v : "";
  if((FT.fields.retainId||"")===id) return;
  FT.fields.retainId=id; ftSave();
});
$("#ft-retain").addEventListener("change",e=>{ if(FT) e.target.value=FT.fields.retainId||""; });
$("#ft-testdate").addEventListener("change",e=>{ FT.fields.testDate=fromDateInput(e.target.value); ftPaintRpt(); ftSave(); });
$("#ft-proddate").addEventListener("change",e=>{ FT.fields.prodDate=fromDateInput(e.target.value); ftSave(); });
/* 选中 SKU 之后把产品类型带出来 —— 跟装柜检验一个规矩：基础资料没填类型就不管，
   已经挑过类型也不覆盖（现场手选的优先）。这里的产品类型是个只有两项的 <select>，
   基础资料里的写法对不上就什么都不做 —— 硬塞会把选框刷成空白，比不填更糟。 */
$("#ft-sku").addEventListener("pmpick",e=>{
  if(!FT||FT.locked) return;
  const t=((e.detail||{}).item||[])[2];
  if(!t || String(FT.fields.productType||"").trim()) return;
  const sel=$("#ft-prodtype");
  if(![...sel.options].some(o=>o.value===t)) return;
  sel.value=t; FT.fields.productType=t; ftPaintRpt(); ftSave();
});

/* photos */
let ftPendingSlot=null;
/* 末尾这一格（用户 2026-12-18：「最后一张照片能不能都按测试这种这样做，这样就不需要单独做一个增加按钮了」）：
   长得跟空照片格一样，点它或往里拖照片，就多出一格放这张；**选了文件才建格**，取消不留空格子。
   还有空着的格子（固定格没拍、或删了照片的加出来的格）时不显示，免得一排两个空格。
   锁定时仍由 CSS（.locked .xxx-add）藏起来。 */
$("#ft-photo-add").addEventListener("click",()=>{
  if(!FT||FT.locked) return;
  ftPendingSlot="x"+(++ftPhotoCounter)+"_"+Date.now();
  $("#ftpick").accept="image/*";
  $("#ftpick").value=""; $("#ftpick").click();
});
$("#ft-photo-add").addEventListener("dragover",e=>{ e.preventDefault(); if(FT&&!FT.locked) e.currentTarget.classList.add("dragover"); });
$("#ft-photo-add").addEventListener("dragleave",e=>{ e.currentTarget.classList.remove("dragover"); });
$("#ft-photo-add").addEventListener("drop",async e=>{
  e.preventDefault(); e.currentTarget.classList.remove("dragover");
  if(!FT||FT.locked||DRAG_INSIDE) return;
  const f=e.dataTransfer.files[0]; if(!f || !f.type.startsWith("image/")) return;
  ftPutFile("x"+(++ftPhotoCounter)+"_"+Date.now(), f);
});
/* 报告格由 ftBuildRptGrid 动态生成并逐个绑定，这里不用再静态绑一次 */
/* 「添加报告」：跟「添加照片」一样**选了文件才建格**（2026-12-18 前先建一个空格占位），取消不留空格子 */
$("#ft-rpt-add").addEventListener("click",()=>{
  if(!FT||FT.locked) return;
  ftPendingSlot="rpt"+(++ftRptCounter)+"_"+Date.now();
  $("#ftpick").accept="image/*,application/pdf,.pdf";
  $("#ftpick").value=""; $("#ftpick").click();
});
$("#ft-rpt-add").addEventListener("dragover",e=>{ e.preventDefault(); if(FT&&!FT.locked) e.currentTarget.classList.add("dragover"); });
$("#ft-rpt-add").addEventListener("dragleave",e=>{ e.currentTarget.classList.remove("dragover"); });
$("#ft-rpt-add").addEventListener("drop",async e=>{
  e.preventDefault(); e.currentTarget.classList.remove("dragover");
  if(!FT||FT.locked||DRAG_INSIDE) return;
  const f=e.dataTransfer.files[0]; if(!f || !(f.type.startsWith("image/") || ftIsPdf(f))) return;
  ftPutFile("rpt"+(++ftRptCounter)+"_"+Date.now(), f);
});
$("#ftpick").addEventListener("change",async e=>{
  const f=e.target.files[0], k=ftPendingSlot; ftPendingSlot=null;
  if(f && k && FT && !FT.locked && !isViewer()) ftPutFile(k, f);
});

/* record table */
function ftrecDefaultRange(){
  const sel=$("#ftrec-range");
  if(!sel.value) sel.value="month";
  rangeToday("#ftrec-date");   /* 日期锚点默认今天，用户手改过就不再回拨 */
}

async function ftrecRender(){
  let rows=[];
  try{ rows=(await metaAll()).filter(m=>m.type==="cfr1633"); }catch(e){}
  /* 改用共用的 rangeFilter，按**测试日期**筛（原来是手写一段按 updatedAt 筛的
     —— updatedAt 是「最后改动时间」，跟这条记录测的是哪天没关系，补录一条上个月
     的测试会算进当月）。另外四个板块（成品 inspDate / 来料 date / 装柜 date）
     早就是这一套，防火当初漏了。 */
  rows = rangeFilter("#ftrec-range","#ftrec-date",rows,r=>r.testDate);
  const pt=$("#ftrec-prodtype").value;
  if(pt) rows=rows.filter(r=>(r.productType||"")==pt);
  const kd=$("#ftrec-kind").value;
  if(kd) rows=rows.filter(r=>r.ftKind===kd);
  const vf=$("#ftrec-verdict").value;
  if(vf) rows=rows.filter(r=>(r.ftVerdict||"")==vf);
  /* SKU 模糊匹配，跟装柜「柜号」/ 来料「品号」一个写法：SKU 很长，
     现场多半只记得中间那几位。 */
  const sku=$("#ftrec-sku").value.trim().toLowerCase();
  if(sku) rows=rows.filter(r=>String(r.sku||"").toLowerCase().includes(sku));
  /* 排序也走共用那套：测试日期倒序 → 同一天里没提交的排前面 → 最后改动的在前。
     原来是裸的 updatedAt 倒序。筛选那半边早就改成按测试日期了（见上面那段注释），
     排序这半边当时没跟上 —— 于是补录一条上个月的测试，会插到今天这批的最前面，
     而且「共 N 条」报的是全部记录数而不是筛完的数。 */
  recSort(rows, r=>r.testDate);
  const total=rows.length;          /* 筛完、截断前 —— 小字要报的是这个 */
  rows=rangeCap(rows,"#ftrec-range");   /* 共用的上限，别手写 slice(0,200) */
  /* 共用的 rangeNote：会写成「02/09/2026 · 3 条（共 14 条）」，
     跟成品 / 来料 / 装柜 三张记录表一个格式 */
  rangeNote("#ftrec-scope","#ftrec-range","#ftrec-date",rows.length,total);
  const tbl=$("#ftrec-table");
  tbl.innerHTML='<thead><tr>'+
    '<th class="seq">序号</th>'+
    '<th>产品类型</th>'+
    '<th>型号</th>'+
    '<th>测试日期</th>'+
    '<th>生产日期</th>'+
    '<th class="num">PHRR(kW)</th>'+
    '<th class="num">THR(MJ)</th>'+
    '<th>燃烧时间</th>'+
    '<th>视频编号</th>'+
    '<th>备注</th>'+
    '<th>判定</th>'+
    '<th>状态</th>'+recHdTh()+
    '</tr></thead>';
  const body=document.createElement("tbody");
  rows.forEach((r,i)=>{
    const row=document.createElement("tr");
    /* wireRowMark 靠 data-row 认行 —— 少了它点行只会把别处的 .cur 清掉、
       自己这行永远高亮不上，另外五张表都写了这个属性。 */
    row.dataset.row=r.id;
    if(!r.locked) row.classList.add("draft");
    if(rowCur("cfr1633",r.id,FT)) row.classList.add("cur");
    const v=r.ftVerdict||"";
    const vbadge=v?('<span class="frec-badge '+(v==="合格"?"ok":"no")+'">'+esc(v)+'</span>'):"—";
    const skuFull=r.sku||"";
    const phrr=r.phrr||"";
    const thrVal=r.thr||"";
    row.innerHTML='<td class="seq">'+(i+1)+'</td>'+
      '<td>'+esc(r.productType||"")+'</td>'+
      '<td>'+esc(skuFull)+'</td>'+
      '<td>'+esc(recDateTxt(r.testDate))+'</td>'+
      '<td>'+esc(r.prodDate||"")+'</td>'+
      '<td class="num'+(lnum(phrr)!=null&&lnum(phrr)>200?" warn":"")+'">'+esc(phrr)+'</td>'+
      '<td class="num'+(lnum(thrVal)!=null&&lnum(thrVal)>15?" warn":"")+'">'+esc(thrVal)+'</td>'+
      '<td>'+esc(r.result||"")+'</td>'+
      '<td>'+esc(r.videoNo||"")+'</td>'+
      '<td>'+esc(r.remark||"")+'</td>'+
      '<td>'+vbadge+'</td>'+
      '<td>'+recStCell(r.id,r.locked,"data-rpt")+'</td><td>'+recHdCell(r.id,v==="不合格")+'</td>';
    /* skipPhotos=true：紧接着的 ftShow("entry") 会补拉。不传的话
       ftLoad 拉一遍、ftShow 再拉一遍，同一个槽位请求两次（实测 ft_top /
       ft_report 各发了 2 次）—— 装柜那边的注释专门记过这个坑。 */
    $(".recst-b",row).addEventListener("click",async()=>{ if(!(await recHere(r.id, ftrecRender))) return; await ftLoad(r.id,true); ftShow("entry"); });
    body.appendChild(row);
  });
  tbl.appendChild(body);
  liveSee("#ftrec");
}
["ftrec-prodtype","ftrec-kind","ftrec-verdict"].forEach(id=>{
  $("#"+id).addEventListener("change",ftrecRender);
});
/* 区间 + 日期锚点走共用的 rangeWire（它会在用户手改日期时记 RANGE_TOUCHED，
   之后 rangeToday 就不再把它拨回今天）——同成品 / 来料 / 装柜 */
rangeWire("#ftrec-range","#ftrec-date",ftrecRender);
/* 文本框走 input 不是 change —— 打一个字就筛，跟装柜柜号 / 来料品号一致 */
$("#ftrec-sku").addEventListener("input",ftrecRender);
$("#ftrec-clear").addEventListener("click",()=>{
  $("#ftrec-range").value="month"; $("#ftrec-prodtype").value=""; $("#ftrec-kind").value=""; $("#ftrec-verdict").value="";
  $("#ftrec-sku").value="";
  rangeToday("#ftrec-date", true);   /* force：连 RANGE_TOUCHED 一起复位 */
  ftrecRender();
});
$("#ftrecbtn").addEventListener("click",()=>ftShow("rec"));
$("#ftretbtn").addEventListener("click",()=>ftShow("ret"));
$("#fte-close").addEventListener("click",()=>ftShow("rec"));

lockGate("#ftentryv", ()=>!!(FT && FT.locked));

