/* ── 产品基础资料（制程检验 / 装柜检验 / 成品检验 三个板块共用） ─────
   一份型号清单，三个地方用：制程检验的不良明细「型号」、装柜检验货物明细的
   「型号 SKU」和「类型」、成品检验报告的 Description/品名。用户的话是
   「和制程检验共用一套产品基础资料就行」，所以只有一个导入口（制程检验工具栏
   的「产品基础资料」按钮），导一次三个板块都认。

   存法跟来料检验的物料基础资料一样：一条 type:"ipqcmat" 的配置记录，跟着同步
   走。**id 和 type 保持 ipqcmat 不变** —— 这套数据 8-13 就已经上线并同步过了，
   改名字等于把线上那份丢掉。 */
const PM_ID="__ipqcmat";
let PMAT=[];                /* [[型号, 规格, 类型], …]，后两项可能是空串 */
let PMAT_BY_M={};
function pmReindex(){ PMAT_BY_M={}; PMAT.forEach(m=>{ PMAT_BY_M[m[0]]=m; }); }
async function pmLoad(){
  let rec=null; try{ rec=await dbGet(PM_ID); }catch(e){}
  PMAT=(rec && Array.isArray(rec.mat)) ? rec.mat : [];
  pmReindex();
}
/* 导入前给人看清楚这次会改掉什么：导错文件会整份覆盖所有人的下拉选项（2026-12-29）。来料物料资料也用它 */
async function matDiffAsk(olds, news){
  if(!olds.length) return true;
  const by=new Map(olds.map(m=>[m[0],m])), now=new Set(news.map(m=>m[0]));
  const add=news.filter(m=>!by.has(m[0])).length, gone=olds.filter(m=>!now.has(m[0])).length;
  const chg=news.filter(m=>{ const o=by.get(m[0]); return o && m.slice(1).some((v,i)=>String(v||"")!==String(o[i+1]||"")); }).length;
  const half=gone>olds.length/2;
  return uiConfirm(L3("现有 "+olds.length+" 项，表格中有 "+news.length+" 项。\n新增 "+add+" 项，内容变化 "+chg+" 项，移除 "+gone+" 项。"+(half?"\n一半以上的现有项目会被移除，请核对是否选错文件。":""),
      "Data sekarang "+olds.length+", di file "+news.length+".\nDitambah "+add+", berubah "+chg+", dihapus "+gone+"."+(half?"\nLebih dari separuh data sekarang akan hilang. Periksa apakah file sudah benar.":""),
      "Currently "+olds.length+" items, "+news.length+" in the file.\n"+add+" added, "+chg+" changed, "+gone+" removed."+(half?"\nMore than half of the current items would be removed. Check that this is the right file.":"")),
    {title:L3("确定用该表格覆盖？","Timpa dengan file ini?","Replace with this file?"), ok:tr("导入"), danger:half});
}
async function pmSave(list){
  const rec={ id:PM_ID, type:"ipqcmat", updatedAt:Date.now(),
              fields:{}, mat:list, syncedAt:0, photoOps:{}, serverPhotos:{},
              caps:{}, flags:{}, fits:{}, photos:{} };
  try{ const old=await dbGet(PM_ID); if(old){ rec.syncedAt=old.syncedAt||0; rec.updatedAt=recStamp(old); } }catch(e){}
  try{ await dbPut(rec); PMAT=list; pmReindex(); scheduleSync(300); pmatCount(); if(!$("#ipmat").hidden) pmatRender(); }
  catch(e){ toast(tr("产品基础资料保存失败")); }
}
/* 表头认「型号」「规格」「类型」三列（大小写/空格忽略），只有型号是必须的。
   列名多给几个别名，免得导出文件叫法不一样就卡住——来料检验那边为这个吃过亏。 */
const PM_COLS={ "型号":"m","产品型号":"m","品号":"m","品名":"m","SKU":"m","型号SKU":"m",
                "规格":"s","规格描述":"s","尺寸":"s","产品尺寸":"s",
                "类型":"t","产品类型":"t","类别":"t","床垫类型":"t","DEPARTEMEN":"t" };
function pmFromXlsx(book){
  const sheet=Object.values(book)[0]||[];
  let hr=-1, map={};
  for(let rn=1; rn<sheet.length && hr<0; rn++){
    const row=sheet[rn]; if(!row) continue;
    const mm={};
    row.forEach((v,ci)=>{ const k=PM_COLS[oqNormHdr(v)]; if(k && mm[k]==null) mm[k]=ci; });
    if(mm.m!=null){ hr=rn; map=mm; }
  }
  if(hr<0) throw new Error(tr("未找到表头（须包含「型号」列，规格、类型列可选）"));
  const cell=(row,ci)=> ci==null ? "" : String(row[ci]==null?"":row[ci]).trim();
  const out=[], seen=new Set();
  for(let rn=hr+1; rn<sheet.length; rn++){
    const row=sheet[rn]; if(!row) continue;
    const m=cell(row,map.m);
    if(!m || seen.has(m)) continue;
    seen.add(m);
    out.push([m, cell(row,map.s), cell(row,map.t)]);
  }
  return out;
}
const pmTypes = () => {
  const out=[];
  PMAT.forEach(m=>{ const t=(m[2]||"").trim(); if(t && out.indexOf(t)<0) out.push(t); });
  return out;
};
/* 产品资料页：搜型号 / 规格，按类型筛；几千行不一次画完，最多画 PMAT_CAP 行 */
const PMAT_CAP=500;
function pmatCount(){ const n=$("#pmatn"); if(n) n.textContent=PMAT.length?PMAT.length.toLocaleString("en-US"):""; }
function pmatRender(){
  const sel=$("#ipmat-type"), cur=sel.value;
  const types=[...new Set(PMAT.map(m=>m[2]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh"));
  sel.innerHTML='<option value="">'+esc(tr("全部"))+'</option>'+types.map(t=>'<option value="'+esc(t)+'">'+esc(t)+'</option>').join("");
  if(types.includes(cur)) sel.value=cur;
  const q=$("#ipmat-q").value.trim().toLowerCase(), ty=sel.value;
  let rows=PMAT;
  if(ty) rows=rows.filter(m=>(m[2]||"")===ty);
  if(q) rows=rows.filter(m=>[m[0],m[1]].some(v=>String(v||"").toLowerCase().includes(q)));
  const total=rows.length, shown=rows.slice(0,PMAT_CAP);
  $("#ipmat-scope").textContent = !PMAT.length ? "" :
    LANG==="en" ? (q||ty ? total+" of "+PMAT.length+" models" : PMAT.length+" models")+(total>PMAT_CAP ? ", showing first "+PMAT_CAP+"; type to narrow down" : "") :
    (q||ty ? tr("符合")+" "+total+" / "+tr("共")+" "+PMAT.length+" "+tr("个型号") : tr("共")+" "+PMAT.length+" "+tr("个型号"))+
    (total>PMAT_CAP ? P_COMMA+tr("显示前")+" "+PMAT_CAP+" "+tr("项，输入搜索可缩小范围") : "");
  $("#ipmat-table").innerHTML = !PMAT.length
    ? '<tbody><tr><td class="iprec-empty" colspan="4">'+esc(tr("尚未导入产品资料。"))+(isAdmin()?(LATIN?" ":"")+esc(tr("请点击右上角「导入 Excel 表」导入。")):"")+'</td></tr></tbody>'
    : !total ? '<tbody><tr><td class="iprec-empty" colspan="4">'+esc(tr("没有符合条件的型号。"))+'</td></tr></tbody>'
    : '<thead><tr><th class="seq">序号</th><th>型号</th><th>规格</th><th>类型</th></tr></thead><tbody>'+
      shown.map((m,i)=>'<tr><td class="seq">'+(i+1)+'</td><td>'+esc(m[0]||"")+'</td><td>'+esc(m[1]||"—")+'</td><td>'+esc(m[2]||"—")+'</td></tr>').join("")+'</tbody>';
}
$("#pmattab").addEventListener("click",()=>ipqcShow("mat"));
$("#ipmat-q").addEventListener("input",pmatRender);
$("#ipmat-type").addEventListener("change",pmatRender);
$("#pmatbtn").addEventListener("click",async()=>{
  if(!(await uiConfirm(tr("当前产品基础资料共")+" "+PMAT.length+" "+tr("个型号。"),
                       {title:tr("确定重新导入 xlsx 文件并覆盖现有资料？"), ok:tr("导入")}))) return;
  $("#ipmatpick").click();
});
$("#ipmatpick").addEventListener("change",async e=>{
  const file=e.target.files&&e.target.files[0]; e.target.value="";
  if(!file) return;
  if(!/\.xlsx$/i.test(file.name)){ toast(tr("请选择 .xlsx 文件")); return; }
  toast(tr("正在读取表格…"));
  try{
    const list=pmFromXlsx(await readXlsx(await file.arrayBuffer()));
    if(!list.length){ toast(tr("未读取到型号数据")); return; }
    if(!(await matDiffAsk(PMAT, list))) return;
    await pmSave(list);
    const withT=list.filter(m=>m[2]).length;
    toast(tr("产品基础资料已更新，共")+" "+list.length+" "+tr("个型号")+(withT?P_LP+withT+" "+tr("个带类型")+P_RP:""));
  }catch(err){ toast(tr("读取失败：")+(err && err.message || err)); }
});


/* 从基础资料的「规格」里拆出三个数。**顺序是 宽*长*高，不是长*宽*高** ——
   线上那份基础资料全是美制床垫标准尺寸，第一个数永远是宽：
     99*190 Twin(39"x75")   99*203 TwinXL   137*190 Full(54"x75")
     152*203 Queen(60"x80") 193*203 King    183*213 CalKing(72"x84")
   这个注释第一版写成了"长*宽*高"，调用方照着对号入座，结果长宽全填反了，
   用户报的。返回值就按原顺序 [宽,长,高]，谁用谁负责映射对。
   写法有 193*203*35 也有 160x200x25，还可能带空格和 cm 后缀，一起认。
   拆不出正好三个数就当没有——宁可不填，也不要把 "双人加大" 这种描述性
   规格硬塞进尺寸框。 */
function pmSize3(spec){
  const parts=String(spec==null?"":spec).split(/[*xX×＊]/).map(t=>t.trim()).filter(Boolean);
  if(parts.length!==3) return null;
  const nums=parts.map(t=>parseFloat(t.replace(",",".")));
  return nums.every(n=>isFinite(n)&&n>0) ? nums : null;
}
/* 成品检验：品名从建议里选中之后，尺寸直接带出来 —— 第一页表头的
   「产品尺寸（size）」和第二页的「原始尺寸（orig）」是同一组标称值，
   两边都填，省得同一个数手抄两遍还抄错。
   这是**明确挑了一个型号**的动作，所以覆盖式填 —— 换了型号还留着上一个型号
   的尺寸更糟。检验员实测跟标称不一样时照常手改，改完不会再被动过。 */
document.addEventListener("pmpick",e=>{
  const t=e.target;
  if(!t.matches || !t.matches('input[data-f="desc"]')) return;
  const size=pmSize3((e.detail.item||[])[1]);
  if(!size) return;
  let hit=0;
  /* pmSize3 返回的是 [宽, 长, 高]，所以第 0 个数填 W、第 1 个填 L。
     写成 ["L","W","H"] 顺着来是错的 —— 那是最早的 bug。 */
  ["size","orig"].forEach(pre=>{
    ["W","L","H"].forEach((ax,i)=>{
      const n=$('input[data-f="'+pre+ax+'"]');
      if(!n) return;
      n.value=String(size[i]);
      n.dispatchEvent(new Event("input",{bubbles:true}));   /* 走 fqc 自己的保存 */
      hit++;
    });
  });
  if(hit) toast(tr("产品尺寸和原始尺寸已按产品基础资料填入"));
});

/* ── 共用的型号建议下拉 ──────────────────────────────────────────────
   用户要的是「能下拉选择和模糊搜索」，所以这个东西两头都占：**点进输入框
   就把整份清单摊开（下拉）**，一打字就按包含关系过滤（模糊搜索），列表里
   选一条就填进去。

   弹层挂在 <body> 上、position:fixed，不是塞在输入框旁边：装柜检验的货物
   明细表是一个 overflow-x:auto 的横向滚动容器，弹层长在里面会被裁掉半截。

   给输入框加 data-pm="model"（查型号）或 data-pm="dept"（查类型）就生效，
   各板块自己不用写建议逻辑。选中之后：
     1. 先把值写进 input 并派发 input 事件 —— 各板块原有的保存逻辑照常跑
     2. 再在 input 上派发 pmpick 事件（detail 里带整条基础资料），
        需要顺手把规格 / 类型也填上的板块监听它就行
   这样弹层不用知道任何一个板块的数据结构。 */
const PM_LIMIT=50;
let PM_HOST=null, PM_ROWS=[], PM_AT=-1;
/* 刚点进来（还没打字）时不拿框里现有的值去过滤：一个已经填了「LUX-200」的
   格子，按现有值筛就只剩它自己一条，等于点开看不到别的型号，改不了。
   点进来 = 摊开完整清单，打了字才开始模糊匹配。 */
let PM_FRESH=false;
/* 成品检验数据分析的品名候选：已有记录里出现过的品名，由 fqcDashRender 刷新 */
let FQC_DESCS=[];
function pmSourceFor(inp){
  if(inp.dataset.pm==="retain") return rtPickRows(inp);   /* 留样清单，见「阻燃检验：留样清单」 */
  if(inp.dataset.pm==="fqcdesc") return FQC_DESCS.map(d=>[d,"",""]);
  if(inp.dataset.pm==="dept"){
    /* 类型的候选：基础资料里的类型列，加上当前这份记录里已经有的值。
       手工加一行多半是补一条跟表里其他行同类的货，现成的值最有用。 */
    const seen=pmTypes();
    document.querySelectorAll('#oq-goods input[data-og="dept"]').forEach(n=>{
      const v=(n.value||"").trim();
      if(v && seen.indexOf(v)<0) seen.push(v);
    });
    return seen.map(t=>[t,"",""]);
  }
  return PMAT;
}
/* 谁允许"点一下就摊开全部"。**只有类型(dept)** —— 它是个几条的小枚举，
   摊开就是最快的选法。型号 / 品名 / SKU 这类取值很多的一律打字才出。

   原来写的是"候选 ≤20 条就摊开"，想自适应，结果成品数据分析的品名候选只有
   十来个就被摊开了，跟旁边型号框不一致（用户报的）。按数量猜的根本毛病是
   **同一个框的行为会随数据量变化** —— 今天摊开明天不摊开，用的人建立不起
   预期。按字段类型判断，行为是固定的。 */
/* 留样编号也摊开：可选的就是清单里还没烧掉的那些，按到期月排好，点进来最早到期的在最上面 */
/* 来料的供应商筛选不摊开，输入了才弹，跟其他筛选框一样（用户 2026-12-23） */
const pmBrowsable = inp => inp.dataset.pm==="dept" || inp.dataset.pm==="retain";
function pmFilter(inp){
  if(/^nc/.test(inp.dataset.pm)) return ncPmRows(inp.dataset.pm, inp.value);   /* 手动开不合格处理单，见 ncDlgNew */
  if(IQ_SUPS[inp.dataset.pm]) return iqSupFind(IQ_SUPS[inp.dataset.pm], inp.value).map(s=>[s.w,s.n+" "+tr("批"),""]);
  /* PM_FRESH（刚点进来还没打字）只对短清单生效 —— 长清单不给"空关键词摊开"
     这条路，跟来料检验的品号搜索对齐。 */
  const q=(PM_FRESH && pmBrowsable(inp)) ? "" : String(inp.value||"").trim().toLowerCase();
  const src=pmSourceFor(inp), out=[];
  for(const m of src){
    if(!q || m[0].toLowerCase().includes(q) || (m[1]||"").toLowerCase().includes(q)){
      out.push(m);
      if(out.length>=PM_LIMIT) break;
    }
  }
  return out;
}
function pmClose(){
  PM_HOST=null; PM_ROWS=[]; PM_AT=-1;
  const p=$("#pmpop"); if(p){ p.hidden=true; p.innerHTML=""; if(p.parentNode!==document.body) document.body.appendChild(p); }
}
function pmPlace(inp){
  const p=$("#pmpop"), r=inp.getBoundingClientRect();
  p.style.minWidth=Math.max(r.width,180)+"px";   /* 先定宽再量，不然 offsetWidth 是旧的 */
  p.style.left=Math.max(8,Math.min(r.left,window.innerWidth-p.offsetWidth-8))+"px";
  /* 下面放不下就翻到输入框上方 —— 手机上录到屏幕下半截时这一步很关键 */
  const below=window.innerHeight-r.bottom;
  if(below<160 && r.top>below) p.style.top=Math.max(8,r.top-p.offsetHeight-4)+"px";
  else p.style.top=(r.bottom+4)+"px";
}
function pmOpen(inp){
  const p=$("#pmpop"); if(!p) return;
  PM_HOST=inp; PM_AT=-1;
  /* 输入框是空的 → 不弹（类型除外）。用户 2026-08-15 要求跟来料检验一致：
     不打字不出结果。**不能只挡"刚聚焦"那一下** —— 打了字又全删掉时
     PM_FRESH 已经是 false，不在这儿拦就会又摊开。
     基础资料一条都没导入时，第一次敲键才会看到"还没有导入…"那句提示，
     空框不弹就没地方显示 —— 一个字符的代价，换规则简单。

     这里只收起弹层，**不能调 pmClose()** —— 它会把 PM_HOST 清成 null，而下面
     那个 input 监听是 `t===PM_HOST` 才重开的，清了就再也弹不出来（第一版就是
     这么写的，测出来"打了字也不弹"）。 */
  if(!String(inp.value||"").trim() && !pmBrowsable(inp)){
    PM_ROWS=[]; p.hidden=true; p.innerHTML=""; return;
  }
  /* 对话框（<dialog>）打开时盖在所有东西上面，挂在 body 上的弹层会被压住、点不到：先挪进对话框里 */
  const box=inp.closest("dialog[open]")||document.body; if(p.parentNode!==box) box.appendChild(p);
  PM_ROWS=pmFilter(inp);
  if(inp.dataset.pm==="ncsup" && !PM_ROWS.length){ p.hidden=true; p.innerHTML=""; return; }      /* 供应商本来就是手填，没有相近的就不弹 */
  if(inp.dataset.pm==="retain" && !RT.length){
    p.innerHTML='<div class="pmsugg-empty">'+esc(tr("留样清单尚未导入，请在「阻燃检验 → 留样清单」导入"))+'</div>';
  }else if(inp.dataset.pm==="retain" && !PM_ROWS.length){
    p.innerHTML='<div class="pmsugg-empty">'+esc(tr("暂无可选的留样（已划掉的不可再选）"))+'</div>';
  }else if(/^iqsup/.test(inp.dataset.pm) && !PM_ROWS.length){
    p.innerHTML='<div class="pmsugg-empty">'+esc(tr("没有数据。"))+'</div>';
  }else if(!PMAT.length && inp.dataset.pm!=="dept" && inp.dataset.pm!=="fqcdesc" && inp.dataset.pm!=="retain" && !/^(nc|iqsup)/.test(inp.dataset.pm)){
    p.innerHTML='<div class="pmsugg-empty">尚未导入产品基础资料，请在「制程检验」工具栏点击「产品基础资料」导入</div>';
  }else if(!PM_ROWS.length){
    p.innerHTML='<div class="pmsugg-empty">'+esc(tr("无匹配项，可直接手动填写"))+'</div>';
  }else{
    p.innerHTML=PM_ROWS.map((m,i)=>
      '<div class="pmsugg-row" data-pmi="'+i+'"><b>'+esc(m[0])+'</b>'+
      ((m[1]||m[2]) ? '<small>'+esc([m[1],m[2]].filter(Boolean).join(" · "))+'</small>' : '')+
      '</div>').join('');
  }
  p.hidden=false;
  pmPlace(inp);
  /* 再摆一次：focus() 本身会把输入框滚进可视区（装柜检验的货物明细就在一个
     横向滚动容器里），那个滚动发生在 focusin 派发之后，第一次量到的位置是
     滚动前的，弹层会横着错开一大截。 */
  requestAnimationFrame(()=>{ if(PM_HOST===inp && !p.hidden) pmPlace(inp); });
}
function pmPick(i){
  const inp=PM_HOST, m=PM_ROWS[i];
  if(!inp || !m) return;
  inp.value=m[0];
  inp.dispatchEvent(new Event("input",{bubbles:true}));       /* 走各板块自己的保存 */
  inp.dispatchEvent(new CustomEvent("pmpick",{bubbles:true,detail:{item:m}}));
  pmClose();
}
function pmMove(d){
  if(!PM_ROWS.length) return;
  PM_AT=(PM_AT+d+PM_ROWS.length)%PM_ROWS.length;
  const p=$("#pmpop");
  [...p.querySelectorAll(".pmsugg-row")].forEach((n,i)=>n.classList.toggle("on",i===PM_AT));
  const cur=p.querySelector(".pmsugg-row.on");
  if(cur) cur.scrollIntoView({block:"nearest"});
}
/* 留样编号：点进来先按最新的记录重算一遍「哪件已经烧掉」再摊开 —— 别的设备刚选走的、
   本机另一条阻燃记录刚选的，都要立刻从候选里消失 */
document.addEventListener("focusin",e=>{
  const t=e.target;
  if(!(t.matches && t.matches('input[data-pm="retain"]'))) return;
  Promise.all([rtLoad(), rtRefreshUse()]).then(()=>{ if(PM_HOST===t && PM_FRESH) pmOpen(t); }).catch(()=>{});
});
document.addEventListener("focusin",e=>{
  const t=e.target;
  if(t.matches && t.matches("input[data-pm]")){ PM_FRESH=true; pmOpen(t); }
  else if(!e.target.closest("#pmpop")) pmClose();
});
/* **不要加 `&& t===PM_HOST` 这个条件。** 原来有，结果只要 PM_HOST 在打字之前
   被清空过一次，之后再怎么打都不弹 —— 而清空它的路子有好几条：
     · pmOpen 空框时提前返回（我 2026-08-15 第一版就踩了这个）
     · 手机上点输入框弹出键盘 → 页面滚动 → scroll 监听发现宿主移出视口 → pmClose()
     · 任何一次 mousedown 落在别处
   来料检验的品号搜索就是无条件的（`$("#iq-code").addEventListener("input", …)`
   里没有任何守卫），用户要的"和来料一样"就是这个。
   在 [data-pm] 输入框里打字 = 想搜，直接开，没有例外。 */
document.addEventListener("input",e=>{
  const t=e.target;
  if(t.matches && t.matches("input[data-pm]")){ PM_FRESH=false; pmOpen(t); }
});
document.addEventListener("mousedown",e=>{
  const row=e.target.closest && e.target.closest("[data-pmi]");
  if(row){ e.preventDefault(); pmPick(+row.dataset.pmi); return; }
  if(!(e.target.closest && e.target.closest("input[data-pm]"))) pmClose();
});
document.addEventListener("keydown",e=>{
  if(!PM_HOST || $("#pmpop").hidden) return;
  if(e.key==="ArrowDown"){ e.preventDefault(); pmMove(1); }
  else if(e.key==="ArrowUp"){ e.preventDefault(); pmMove(-1); }
  else if(e.key==="Enter" && PM_AT>=0){ e.preventDefault(); pmPick(PM_AT); }
  else if(e.key==="Escape"){ if(PM_HOST.closest("dialog")) e.preventDefault(); pmClose(); }      /* 在对话框里：只收起候选，不连对话框一起关掉 */
});
window.addEventListener("resize",()=>{ if(PM_HOST) pmClose(); });
window.addEventListener("scroll",e=>{
  if(!PM_HOST) return;
  const t=e.target;
  if(t && t.closest && t.closest("#pmpop")) return;   /* 在弹层里面滑，不算 */
  const r=PM_HOST.getBoundingClientRect();
  const gone = r.bottom<0 || r.top>window.innerHeight || r.right<0 || r.left>window.innerWidth
               || (r.width===0 && r.height===0);
  if(gone) pmClose(); else pmPlace(PM_HOST);
},true);

