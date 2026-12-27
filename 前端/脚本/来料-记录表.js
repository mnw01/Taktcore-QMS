/* ── 来料检验记录表 ───────────────────────────────────────────────── */
/* 三个子屏（entry/rec/dash）现在共用一个开关，而不是各管各的 —— 数据分析加
   进来之前 irecShow(bool) 只需要在两个屏之间切，加了第三个屏之后光靠一个
   布尔值不够表达"当前在哪个屏"，改成认屏名的 iqcShow()，irecShow() 留着当
   薄包装，enterIqc()/+新批次/preRoute() 等一堆已有调用点不用跟着改。 */
function iqcShow(view){
  if(view==="entry" && isGhost(IR)) return;   /* 还没有可打开的批次（见 GHOST） */
  if(view==="entry") rowSeen("iqc");
  $("#iqcv").hidden = view!=="entry";
  $("#irec").hidden = view!=="rec";
  $("#idash").hidden = view!=="dash";
  $("#imat").hidden = view!=="mat";
  $("#imattab").classList.toggle("cur", view==="mat");
  imatCount();
  $("#irecbtn").classList.toggle("cur", view==="rec"||view==="entry");   /* 录入页算在「记录表」底下 */
  $("#idashbtn").classList.toggle("cur", view==="dash");
  qActsPlace("#iqacts", view==="rec", view==="entry", "#inew", "#iqe-close");
  /* 每次打开都重建一次类别下拉：刚手填的新类别不用退出板块就能筛。
     iqcFillCatFilter() 会保留当前选中项，所以重建不会把筛选条件冲掉；
     不 await，晚一拍填好列表对已经渲染出来的表格没有影响。 */
  backLevel("#iback", view==="rec");
  $("#ilockbtn").hidden = view!=="entry" || isViewer();   /* 提交的是"当前这批"，别的屏上没有；记录表上点选了哪条由 wireRowMark 管 */
  if(view==="rec"){ rangeToday("#irec-date"); iqcFillCatFilter(); irecRender(); }
  if(view==="entry") iqHydrate();
  if(view==="dash"){ iqcDashDefaultRange(); iqcFillCatFilter(); idashRender();
    /* 合格率 / 批次那个分段控件开机时藏着，滑块量不到宽度；显示出来后补一次定位 */
    requestAnimationFrame(()=>{ const c=$("#id-tmode .cur"); if(c){ c.classList.remove("cur"); c.classList.add("cur"); } }); }
  if(view==="mat"){ iqcFillCatFilter(); imatRender(); }
}
function irecShow(open){ iqcShow(open?"rec":"entry"); }
const irecHas=(v,q)=>!q||String(v||"").toLowerCase().includes(q);
/* 供应商筛选（用户 2026-12-23：「可模糊搜索，区间内有来料的」）：候选是所选区间（和其他筛选）里有来料的供应商，
   批次多的在前；输入了才弹，模糊找，空格隔开的几段都对上就行。
   填的正好是一家的全名（选出来的）→ 只算这一家：线上有十几处一家的名字包含在另一家里，按「包含」会混进别家 */
const IQ_SUPS={ "iqsup-rec":[], "iqsup-dash":[] }, iqSupN=v=>String(v||"").trim().toLowerCase();
function iqSupList(rows){
  const m=new Map();
  rows.forEach(r=>{ const k=iqSupN(r.po); if(!k) return; const o=m.get(k); if(o) o.n++; else m.set(k,{w:String(r.po).trim(),n:1}); });
  return [...m.values()].sort((a,b)=>b.n-a.n||a.w.localeCompare(b.w,"zh"));
}
const iqSupFind=(list,q)=>{ const ws=iqSupN(q).split(/\s+/).filter(Boolean); return list.filter(s=>ncPmHit(ws,[s.w])); };
/* all = 全部来料记录的索引，用来认「是不是一家的全名」 */
function iqSupMatch(all,q){
  const k=iqSupN(q); if(!k) return ()=>true;
  if(all.some(r=>iqSupN(r.po)===k)) return v=>iqSupN(v)===k;
  const ws=k.split(/\s+/); return v=>ncPmHit(ws,[v]);
}
/* 下拉而不是输入框。选项 = 物料基础资料里的类别 ∪ **已有记录里实际出现过的
   类别**。第一版只取基础资料，结果手填的类别（基础资料里没有的品号）在下拉里
   根本选不到，记录表看得见却筛不出来；没导入基础资料时更是只有「全部」一项，
   整个筛选形同虚设。取并集之后"表里看得见的，下拉里一定选得到"。
   记录表和数据分析两处筛选栏共用同一份列表，一起填。 */
async function iqcFillCatFilter(){
  const set=new Set(IQC_MAT.map(m=>m[1]).filter(Boolean));
  try{ (await metaAll()).forEach(m=>{ if(m.type==="iqc" && (m.cat||"").trim()) set.add(m.cat.trim()); }); }catch(e){}
  const cats=[...set].sort((a,b)=>a.localeCompare(b,"zh"));
  ["#irec-cat","#id-cat","#imat-cat"].forEach(id=>{
    const sel=$(id); if(!sel) return;
    const cur=sel.value;
    sel.innerHTML='<option value="">全部</option>'+cats.map(c=>'<option value="'+esc(c)+'">'+esc(c)+'</option>').join('');
    if(cats.includes(cur)) sel.value=cur;
  });
}
async function irecRender(){
  const code=$("#irec-code").value.trim().toLowerCase();
  const cat=$("#irec-cat").value;
  const verdict=$("#irec-verdict").value;
  let rows=(await metaAll()).filter(r=>r.type==="iqc");
  const supOk=iqSupMatch(rows,$("#irec-supplier").value);
  /* 先按范围切掉大头，再走其它筛选 —— 日期框是这个窗口的锚点，不是独立条件 */
  rows = rangeFilter("#irec-range","#irec-date",rows,r=>r.date);
  if(verdict) rows=rows.filter(r=>(r.verdict||"")===verdict);
  if(code) rows=rows.filter(r=>irecHas(r.itemNo,code));
  if(cat) rows=rows.filter(r=>(r.cat||"")===cat);
  IQ_SUPS["iqsup-rec"]=iqSupList(rows);
  rows=rows.filter(r=>supOk(r.po));
  recSort(rows, r=>r.date);
  const total = rows.length;          /* 筛完、截断前 —— 小字要报的是这个 */
  rows = rangeCap(rows,"#irec-range");
  rangeNote("#irec-scope","#irec-range","#irec-date",rows.length,total);
  $("#irec-table").innerHTML = !rows.length
    ? '<tbody><tr><td class="irec-empty" colspan="9">没有记录。</td></tr></tbody>'
    : '<thead><tr><th class="seq">序号</th><th>品号</th><th>类别</th><th>供应商</th><th>进料日期</th><th>检验员</th><th>判定</th><th>状态</th>'+recHdTh()+'</tr></thead>'+
      '<tbody>'+rows.map((r,i)=>{
        const bad=r.verdict==="reject", pend=!r.verdict;
        /* 未提交的是草稿，压暗；已提交的正常。r.locked 来自轻量索引 */
        const cls=(rowCur("iqc",r.id,IR)?"cur ":"")+(r.locked?"":"draft");
        return '<tr data-row="'+esc(r.id)+'"'+(cls.trim()?' class="'+cls.trim()+'"':'')+
          '><td class="seq">'+(i+1)+'</td>'+
          '<td>'+esc(r.itemNo||"（未填）")+'</td>'+
          '<td>'+esc(r.cat||"—")+'</td>'+
          '<td>'+esc(r.po||"—")+'</td>'+
          '<td>'+esc(recDateTxt(r.date))+'</td>'+
          '<td>'+esc(r.inspector||"—")+'</td>'+
          '<td><span class="irec-badge '+(pend?"na":bad?"no":"ok")+'">'+(pend?"待检查":bad?"不合格":"合格")+'</span>'+
            (r.override?'<span class="recmark">人工改判</span>':'')+'</td>'+
          '<td>'+recStCell(r.id,r.locked,"data-rpt")+'</td><td>'+recHdCell(r.id,bad)+'</td></tr>';
      }).join('')+'</tbody>';
}
const IQ_LOCK_SVG='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const IQ_GO_SVG='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
/* 物料资料页：搜品号 / 名称 / 规格，按类别筛；几千行不一次画完，最多画 IMAT_CAP 行 */
const IMAT_CAP=500;
function imatCount(){ const n=$("#imatn"); if(n) n.textContent=IQC_MAT.length?IQC_MAT.length.toLocaleString("en-US"):""; }
function imatRender(){
  const q=$("#imat-q").value.trim().toLowerCase(), cat=$("#imat-cat").value;
  let rows=IQC_MAT;
  if(cat) rows=rows.filter(m=>(m[1]||"")===cat);
  if(q) rows=rows.filter(m=>[m[0],m[2],m[3]].some(v=>String(v||"").toLowerCase().includes(q)));
  const total=rows.length, shown=rows.slice(0,IMAT_CAP);
  $("#imat-scope").textContent = !IQC_MAT.length ? "" :
    LANG==="en" ? (q||cat ? total+" of "+IQC_MAT.length+" items" : IQC_MAT.length+" items")+(total>IMAT_CAP ? ", showing first "+IMAT_CAP+"; type to narrow down" : "") :
    (q||cat ? tr("符合")+" "+total+" / "+tr("共")+" "+IQC_MAT.length+" "+tr("项") : tr("共")+" "+IQC_MAT.length+" "+tr("项"))+
    (total>IMAT_CAP ? P_COMMA+tr("显示前")+" "+IMAT_CAP+" "+tr("项，输入搜索可缩小范围") : "");
  $("#imat-table").innerHTML = !IQC_MAT.length
    ? '<tbody><tr><td class="irec-empty" colspan="5">'+esc(tr("还没有导入物料资料。"))+(isAdmin()?(LATIN?" ":"")+esc(tr("点右上角「导入 Excel 表」导入。")):"")+'</td></tr></tbody>'
    : !total ? '<tbody><tr><td class="irec-empty" colspan="5">'+esc(tr("没有符合条件的物料。"))+'</td></tr></tbody>'
    : '<thead><tr><th class="seq">序号</th><th>品号</th><th>类别</th><th>物料名称</th><th>规格</th></tr></thead><tbody>'+
      shown.map((m,i)=>'<tr><td class="seq">'+(i+1)+'</td><td class="imat-k">'+esc(m[0]||"")+'</td><td class="imat-ca">'+esc(m[1]||"—")+
        '</td><td class="imat-nm">'+esc(m[2]||"—")+'</td><td class="imat-sp">'+esc(m[3]||"—")+'</td></tr>').join("")+'</tbody>';
}
$("#imattab").addEventListener("click",()=>iqcShow("mat"));
$("#imat-q").addEventListener("input",imatRender);
$("#imat-cat").addEventListener("change",imatRender);
$("#irecbtn").addEventListener("click",()=>iqcShow("rec"));   /* 标签：点了就到记录表，不再在记录表 / 录入页之间来回切 */
$("#iqe-close").addEventListener("click",()=>irecShow(true));
["#irec-code","#irec-supplier"].forEach(id=>$(id).addEventListener("input",irecRender));
["#irec-verdict","#irec-cat"].forEach(id=>$(id).addEventListener("change",irecRender));
rangeWire("#irec-range","#irec-date",irecRender);
$("#irec-clear").addEventListener("click",()=>{
  ["#irec-code","#irec-supplier"].forEach(id=>$(id).value="");
  $("#irec-verdict").value=""; $("#irec-cat").value="";
  $("#irec-range").value="month"; rangeToday("#irec-date", true);
  irecRender();
});
$("#irec-table").addEventListener("click",async e=>{
  const b=e.target.closest("[data-rpt]"); if(!b) return;
  await iqcLoad(b.dataset.rpt);
  irecShow(false);
});

