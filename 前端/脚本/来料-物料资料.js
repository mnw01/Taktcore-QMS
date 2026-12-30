/* ── 来料检验：物料基础资料（品号→类别/品名/规格） ───────────────────
   Not baked into the source — 在库一览.xlsx runs to ~3000 rows, which would
   near-double this file for every user even before they touch iqc. Stored
   the same way LAB_STD is: a single config record (type:"iqcmat") in
   IndexedDB, imported once through the toolbar and synced like any other
   report, editable again any time the warehouse's product list changes. */
const IQC_MAT_ID="__iqcmat";
let IQC_MAT=[];             /* [[code,cat,name,spec], …] */
let IQC_MAT_BY_CODE={};
function iqcMatReindex(){
  IQC_MAT_BY_CODE={};
  IQC_MAT.forEach(m=>{ IQC_MAT_BY_CODE[m[0]]=m; });
}
async function loadIqcMat(){
  let rec=null;
  try{ rec=await dbGet(IQC_MAT_ID); }catch(e){}
  IQC_MAT = (rec && Array.isArray(rec.mat)) ? rec.mat : [];
  iqcMatReindex();
}
async function saveIqcMat(list){
  const rec={ id:IQC_MAT_ID, type:"iqcmat", updatedAt:Date.now(),
              fields:{}, mat:list, syncedAt:0, photoOps:{}, serverPhotos:{},
              caps:{}, flags:{}, fits:{}, photos:{} };
  try{
    const old=await dbGet(IQC_MAT_ID);
    if(old){ rec.syncedAt=old.syncedAt||0; rec.updatedAt=recStamp(old); }
  }catch(e){}
  try{ await dbPut(rec); IQC_MAT=list; iqcMatReindex(); scheduleSync(300); imatCount(); if(!$("#imat").hidden) imatRender(); }
  catch(e){ toast(tr("物料基础资料保存失败")); }
}
/* 「在库一览」导出：A=类别名称 B=品号 C=品名 D=规格描述 E=库存单位，正式数据从
   「品号」这行表头之后开始 — 找表头而不是硬编在第几行，导出格式稍微变一下也不怕。
   readXlsx() 的 colIndex() 是 1-based（A=1），不是数组下标习惯的 0-based —
   row[1]=A, row[2]=B, row[3]=C, row[4]=D, row[5]=E，别按 0-based 去减一。 */
function iqcMatFromXlsx(book){
  const sheet=Object.values(book)[0]||[];
  let start=-1;
  for(let rn=1; rn<sheet.length; rn++){
    const row=sheet[rn]; if(!row) continue;
    if(String(row[2]==null?"":row[2]).trim()==="品号"){ start=rn+1; break; }
  }
  if(start<0) start=5;
  const out=[], seen=new Set();
  for(let rn=start; rn<sheet.length; rn++){
    const row=sheet[rn]; if(!row) continue;
    const code=String(row[2]==null?"":row[2]).trim();
    if(!code || seen.has(code)) continue;
    seen.add(code);
    out.push([code, String(row[1]==null?"":row[1]).trim(),
              String(row[3]==null?"":row[3]).trim(), String(row[4]==null?"":row[4]).trim(),
              String(row[5]==null?"":row[5]).trim()]);
  }
  return out;
}
function iqcMatSearch(q){
  q=String(q||"").trim().toLowerCase();
  if(!q) return [];
  const out=[];
  for(const m of IQC_MAT){
    if(m[0].toLowerCase().includes(q) || (m[2]||"").toLowerCase().includes(q)){
      out.push(m);
      if(out.length>=30) break;
    }
  }
  return out;
}
function iqcSuggClose(){ const h=$("#iq-sugg"); h.hidden=true; h.innerHTML=""; }
function iqcSuggShow(list){
  const host=$("#iq-sugg");
  if(!IQC_MAT.length){
    host.innerHTML='<div class="iqsugg-empty">尚未导入物料基础资料，请点击工具栏「物料基础资料」导入</div>';
  }else if(!list.length){
    host.innerHTML='<div class="iqsugg-empty">无匹配的品号 / 品名，可直接手动填写后续栏位</div>';
  }else{
    host.innerHTML=list.map(m=>
      '<div class="iqsugg-row" data-code="'+esc(m[0])+'"><b>'+esc(m[0])+'</b> — '+esc(m[2])+
      '<small>'+esc(m[1])+(m[3]?' · '+esc(m[3]):'')+(m[4]?' · '+esc(m[4]):'')+'</small></div>'
    ).join('');
  }
  host.hidden=false;
}
$("#imatbtn").addEventListener("click",async()=>{
  if(!(await uiConfirm(tr("当前物料基础资料共")+" "+IQC_MAT.length+" "+tr("项。"),
                       {title:tr("确定重新导入 xlsx 文件并覆盖现有资料？"), ok:tr("导入")})))
    return;
  $("#iqmatpick").click();
});
$("#iqmatpick").addEventListener("change",async e=>{
  const file=e.target.files&&e.target.files[0]; e.target.value="";
  if(!file) return;
  if(!/\.xlsx$/i.test(file.name)){ toast(tr("请选择 .xlsx 文件")); return; }
  toast(tr("正在读取表格…"));
  try{
    const list=iqcMatFromXlsx(await readXlsx(await file.arrayBuffer()));
    if(!list.length){ toast(tr("未读取到有效的品号数据")); return; }
    if(!(await matDiffAsk(IQC_MAT, list))) return;
    await saveIqcMat(list);
    await iqcFillCatFilter();
    toast(tr("物料基础资料已更新，共")+" "+list.length+" "+tr("项"));
  }catch(err){ toast(tr("读取失败：")+(err && err.message || err)); }
});

