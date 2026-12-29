/* ── build checklist rows ─────────────────────────────────────────── */
const chk=$("#chk");
function tickPair(name){
  const w=el("div","rslt");
  w.innerHTML =
    '<label class="tick"><input type="radio" name="'+name+'" value="accept" data-c="'+name+'"><span class="box"></span><span class="t2"><span>Accepted</span><span>接受</span></span></label>'+
    '<label class="tick no"><input type="radio" name="'+name+'" value="reject" data-c="'+name+'"><span class="box"></span><span class="t2"><span>Reject</span><span>拒绝</span></span></label>';
  return w;
}
CHECKS.forEach(([short,title,rows])=>{
  const cat=el("div","cat");
  const [en,zh]=title.split("/ ");
  cat.innerHTML="<span>"+en+"/</span><span>"+zh+"</span>";
  cat.style.gridRow="span "+rows.length;
  chk.appendChild(cat);
  rows.forEach(([id,en2,zh2])=>{
    const d=el("div","desc"); d.innerHTML="<span>"+en2+"</span><span>"+zh2+"</span>";
    chk.appendChild(d); chk.appendChild(tickPair(id));
  });
});
/* size rows live inside the 外观 category — extend its rowspan by 3 */
(function(){
  const cats=chk.querySelectorAll(".cat");
  cats[1].style.gridRow="span "+(CHECKS[1][2].length+3);
})();
function trip(prefix){
  const d=el("div","sv");
  d.innerHTML='<div class="trip" data-trip="'+prefix+'">'+
    '<input data-f="'+prefix+'L" inputmode="decimal" aria-label="长"><span>*</span>'+
    '<input data-f="'+prefix+'W" inputmode="decimal" aria-label="宽"><span>*</span>'+
    '<input data-f="'+prefix+'H" inputmode="decimal" aria-label="高"></div>';
  return d;
}
function sizeRow(descEn,descZh,cells){
  /* one value pair → description spans the wide desc area; two pairs → it shrinks to col 2 */
  const d=el("div", cells.length===1 ? "desc" : "d1 desc");
  d.innerHTML="<span>"+descEn+"</span><span>"+descZh+"</span>";
  chk.appendChild(d);
  cells.forEach(([lab,pre])=>{
    const l=el("div","sl"); l.innerHTML=lab; chk.appendChild(l);
    chk.appendChild(trip(pre));
  });
}
sizeRow("Original mattress size?","原始尺寸？",[["L*W*H","orig"]]);
sizeRow("Recovery mattress size?","压缩后的回弹尺寸？",[["10 mins<br>L*W*H","rec10"],["1 hour<br>L*W*H","rec60"]]);
sizeRow("Carton size （CM）","纸箱尺寸（厘米）",[["Original<br>L*W*H","ctnO"],["Loaded<br>L*W*H","ctnL"]]);

/* ── binding ──────────────────────────────────────────────────────── */
/* 回 true = 存进去了。1500 而不是默认的 1600：成品这层保存防抖是 500ms 不是 400，凑够端到端 2 秒 */
function save(){
  R.updatedAt=recStamp(R);
  return saveSoon(R, 500, ()=>{ relabel(); refreshPending(); scheduleSync(1500); });
}
/* cheap: retitle the current entry in place — a full list rebuild reads every blob */
function relabel(){
  const s=$("#facts-sel");   /* 手机底部操作栏上写「选中的是哪一份」 */
  if(s) s.textContent=pickLabel(R);
}
/* 提交时确认框里那句「还差几项」。没缺东西就返回空串，确认框不加这段 */
function missingText(){
  /* mattress（床垫类型）2026-08-12 加进来的：它现在是报告上要印的正式字段，
     不算进"还差几项"的话检验员容易漏选。存量报告因此会显示还差 1 项——是实话，
     它们确实没有床垫类型。 */
  const need = ["po","itemNo","inspector","inspDate","desc","mattress","orderQty","inspQty","sizeL","sizeW","sizeH","nw","gw"];
  let miss = need.filter(k=>!(R.fields[k]||"").trim()).length;
  const allChecks = CHECKS.flatMap(c=>c[2].map(r=>r[0])).concat(["verdict"]);
  miss += allChecks.filter(k=>!R.checks[k]).length;
  const noPhoto = PHOTOS_1.concat(PHOTOS_2).filter(([k])=>!R.photos[k]).length;
  /* 有单项拒收、总判定还是接受：允许提交，但说一声（总判定默认就是接受，容易漏改，2026-12-29） */
  const rej=R.checks.verdict==="reject" ? 0 : FQC_ITEM_KEYS.filter(k=>R.checks[k]==="reject").length;
  const w=rej ? L3("有 "+rej+" 项检查判为拒收，但总判定不是拒收，请核对。","Ada "+rej+" item Rejected, tetapi hasil akhir bukan Rejected. Mohon diperiksa.",
                   rej+" item(s) are Rejected but the overall result is not. Please check.")+"\n" : "";
  if(!miss && !noPhoto) return w.trim();
  return w+(miss ? tr("还差")+' '+miss+' '+tr("项")+' · '+tr("还差")+' '+noPhoto+' '+tr("张照片")
              : tr("各项已填完")+' · '+tr("还差")+' '+noPhoto+' '+tr("张照片"));
}

document.addEventListener("input",e=>{
  const t=e.target;
  if(t.matches("[data-f]")){
    /* 原生日期框的 value 是 YYYY-MM-DD，存之前转回 DD/MM/YYYY —— 全站
       （parseDMY、记录表、数据分析、打印件）认的都是后者，格式不能变。
       跟来料检验 iq-date 同一套做法。 */
    R.fields[t.dataset.f] = t.type==="date" ? fromDateInput(t.value) : t.value;
    const dp=t.type==="date" && document.querySelector('[data-dp="'+t.dataset.f+'"]');
    if(dp) dp.textContent=slashDate(R.fields[t.dataset.f]);
    if(/^(nw|gw)$/.test(t.dataset.f)) computeGW();
    if(/^(orig|rec10|rec60)[LWH]$/.test(t.dataset.f)) computeDrift();
    if(/^(itemNo|po)$/.test(t.dataset.f)) syncTitle();
    autoGrow(t); save();
  } else if(t.matches("[data-cap]")){
    R.caps[t.dataset.cap]=t.value; save();
  } else if(t.id==="tolv"){
    R.tol=t.value; computeDrift(); save();
  }
});
document.addEventListener("change",e=>{
  const t=e.target;
  if(t.matches("[data-c]")){ R.checks[t.dataset.c]=t.value; save(); }
});
function autoGrow(t){
  if(t.tagName!=="TEXTAREA") return;
  t.style.height="auto"; t.style.height=(t.scrollHeight+2)+"px";
}

/* Enter walks to the next data field so a whole container can be typed without
   touching the mouse; Shift+Enter walks back. Order follows the form's reading
   order. The Test Result box is excluded — Enter there must insert a newline. */
function navFields(){
  return [...document.querySelectorAll("input[data-f]")]
    .filter(i=>!i.readOnly && !i.disabled && i.offsetParent!==null);
}
document.addEventListener("keydown",e=>{
  if(e.key!=="Enter" || e.isComposing) return;
  const t=e.target;
  if(!t.matches || !t.matches("input[data-f]")) return;
  e.preventDefault();
  const list=navFields(), i=list.indexOf(t);
  if(i<0) return;
  const next=list[i+(e.shiftKey?-1:1)];
  if(next){ next.focus(); next.select && next.select(); return; }
  if(!e.shiftKey){ const ta=$("textarea[data-f]"); if(ta) ta.focus(); }
});
/* Browsers seed the "Save as PDF" filename from the document title, so keeping
   the title as "<项目编号> 成品检查报告" is what makes the saved file land with
   the right name. Falls back to PO# if 项目编号 is still blank. */
/* 2026-10-08：标签页标题改成跟另外五个板块一样固定（用户要的），只在打印那一刻
   换成「项目编号 成品检查报告」—— 存 PDF 的默认文件名照旧带编号，打印完换回来。 */
let FQC_PRINT_TITLE="";
function syncTitle(){
  const m=moduleById(CURRENT)||{};
  const id=(R.fields.itemNo||"").trim() || (R.fields.po||"").trim();
  FQC_PRINT_TITLE = (id ? id+" " : "") + (m.reportZh || "检查报告");
  document.title = tr("荣升家居 · 成品检验");
}
let FQC_TITLE_BEFORE_PRINT="";
window.addEventListener("beforeprint",()=>{
  if(CURRENT!=="fqc" || !$("#mod") || $("#mod").hidden || !FQC_PRINT_TITLE) return;
  FQC_TITLE_BEFORE_PRINT=document.title; document.title=FQC_PRINT_TITLE;
});
window.addEventListener("afterprint",()=>{
  if(FQC_TITLE_BEFORE_PRINT){ document.title=FQC_TITLE_BEFORE_PRINT; FQC_TITLE_BEFORE_PRINT=""; }
});
function num(v){ const n=parseFloat(String(v||"").replace(/[^\d.\-]/g,"")); return isNaN(n)?null:n; }
function computeGW(){
  const nw=num(R.fields.nw), gw=num(R.fields.gw);
  const v = (nw!=null && gw!=null) ? (gw-nw).toFixed(2) : "";
  R.fields.gwnw=v; $("#gwnw").value=v;
}
function computeDrift(){
  const tol=num(R.tol)!=null?num(R.tol):1.5;
  ["rec10","rec60"].forEach(p=>{
    const box=chk.querySelector('[data-trip="'+p+'"]'); if(!box) return;
    const over="LWH".split("").some(ax=>{
      const a=num(R.fields["orig"+ax]), b=num(R.fields[p+ax]);
      return a!=null && b!=null && Math.abs(b-a)>tol;
    });
    box.classList.toggle("over",over);
  });
}

/* ── 提交并锁定 ──────────────────────────────────────────────────────
   一个动作，不是"提交"和"锁定"两步 —— 现场不需要"交了但还能改"这种中间态。
   locked 存的是提交时刻的时间戳，跟着 payload 正常同步（所以离线也能提交）。
   真正拦住写入的是服务端：已锁的记录只有管理员能 PUT，QC 拿到 403。
   前端这一层是为了别让人白填一通才发现存不上。 */
function paintLock(){ paintLockUI(R, ".wrap", "#lockbtn", "#lockbar"); }
lockGate(".wrap", ()=>!!(R && R.locked));
$("#lockbtn").addEventListener("click",async()=>{
  if(!(await lockAsk(R, missingText(), ()=>R))) return;
  await save();
  paintLock();
  if(!$("#frec").hidden) await frecRender();
});

/* ── load / paint a report ────────────────────────────────────────── */
function paintAll(){
  document.querySelectorAll("[data-f]").forEach(i=>{
    const v=R.fields[i.dataset.f]||"";
    i.value = i.type==="date" ? toDateInput(v) : v;      /* 日期框要 YYYY-MM-DD */
    autoGrow(i);
  });
  /* 只在打印时露出来的那份日期文本 */
  document.querySelectorAll("[data-dp]").forEach(n=>{ n.textContent=slashDate(R.fields[n.dataset.dp]); });
  paintLock();
  document.querySelectorAll("[data-c]").forEach(i=>{ i.checked = R.checks[i.dataset.c]===i.value; });
  document.querySelectorAll("[data-cap]").forEach(i=>{ i.value=capFor(R,i.dataset.cap); });
  $("#tolv").value = R.tol||"1.5";
  PHOTOS_1.concat(PHOTOS_1B,PHOTOS_2).forEach(([k])=>paintSlot(k));
  computeGW(); computeDrift(); syncTitle();
}
const ofModule = (rows,id) => rows.filter(r=>(r.type||"fqc")===id)
                                  .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
function pickLabel(r){
  const f=r.fields||r;
  const label=typeRule(r.type).label; if(label) return label(f);
  const a=(f.itemNo||"").trim()||tr("未命名");
  const b=(f.po||"").trim();
  return a+(b?" · "+b:"");
}

/* 原来还要刷新「切换报告」弹层的列表；弹层 2026-11-29 撤了，只剩改写当前这份的名字 */
async function refreshList(){
  relabel();
}

let MOD_SHOWN=false;      /* 这次打开网站以后进过成品检验没有 */
function fqcHead(m){
  $("#modname").textContent = m.zh;   /* 顶栏 = 侧边栏名字；reportZh 只给 A4 抬头和打印文件名 */
  const cap=$("#s1 .head h2 .cn"); if(cap) cap.textContent="/ "+m.reportZh;
}
async function enterFqc(reportId){
  const m=moduleById("fqc");
  CURRENT="fqc"; MOD_SHOWN=true;
  fqcHead(m);
  showBox("#mod");
  /* Land on the 记录表, NOT on whatever report happens to be newest. Dropping
     straight into an editable form was how a finished report from days ago (or,
     once sync pulls a colleague's edit down, someone else's in-progress report
     — "newest" is by updatedAt, which counts pulled rows) could get typed over
     by someone who thought they were on a blank form. The overwrite then syncs
     up and wins by last-write-wins, so there is no copy left to recover.
     Landing on the list makes picking a record — or hitting "+ New" — a
     deliberate act. Coming in WITH a reportId (home screen's 最近的报告) does
     mean "open this one", so that goes straight to the form.

     This has to run BEFORE the first await: deciding the view after the record
     loads means the form paints first and visibly flashes before the list
     replaces it. */
  if(reportId) unghost(R);
  frecShow(!reportId);
  await pmLoad();                          /* 品名建议要用产品基础资料 */
  try{
    if(reportId){ await load(reportId); scheduleSync(300); return; }   /* load() 自己会拉照片 */
    const mine=ofModule(await metaAll(),"fqc");
    if(mine.length){ await load(rowNext("fqc",mine)); }
    /* the blank made for an empty database lands after the list above already
       rendered, so re-render to include it */
    else fqcNone();
    scheduleSync(300);
  }catch(e){ fqcNone(); }
}

async function load(id, skipPhotos){
  const r=await recRead(id); if(!r) return;
  Object.keys(urls).forEach(k=>setURL(k,null));
  R=Object.assign(blank(),r);
  R.type=r.type||"fqc";
  /* Reports saved before "default = Accepted" existed have no value for those
     rows; fill only the blanks so anything already answered is preserved. */
  R.fields=r.fields||{}; R.checks=Object.assign(defaultChecks(),r.checks||{}); R.caps=r.caps||{};
  R.flags=r.flags||{}; R.fits=r.fits||{}; R.photos=r.photos||{};
  R.locked=r.locked||0;
  paintAll(); await refreshList();
  /* 别的设备传上来的照片是懒加载的，打开这条记录才去取。放在 load() 里而不是
     各个调用点上 —— 记录表的「查看」、工具栏的选择器、进板块自动载入，
     全都经过这里。原来只有 enterModule 那两处调，于是从记录表点进去的记录
     照片一直是空的（而进板块默认就落在记录表）。
     不 await：表单先画出来，照片到一张 paintSlot 补一张。

     skipPhotos：记录表里**点一行**也会走 load()（点行 = 把它变成当前这一批），
     一行行点过去就会连着从 R2 拉一串图。点行只是在挑，不是要看图，所以跳过；
     真要看图走「查看」，或者切到录入页时 fqcShow() 会补拉。 */
  if(!skipPhotos) hydratePhotos(id);
}

/* ── toolbar wiring ───────────────────────────────────────────────── */
$("#new").addEventListener("click",async()=>{
  Object.keys(urls).forEach(k=>setURL(k,null));
  R=blank(); paintAll(); await dbPut(R); await refreshList();
  frecShow(false);        /* the point of "+ New" is to fill it in — show the form */
  toast(tr("新报告已建"));
});
$("#del").addEventListener("click",async()=>{
  if(!(await uiConfirm(tr("确定删除该报告？照片将一并删除，且不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(R);
  const mine=ofModule(await metaAll(),CURRENT);
  if(mine.length){ await load(rowNext("fqc",mine)); }
  else { fqcNone(); await refreshList(); }   /* 删的是最后一份：不再补一份空白 */
  /* 留在记录表上删的话得把表重画，不然删掉那行还杵在那儿，要刷新页面才没。
     来料/制程/装柜三个板块本来就有这一行，成品漏了。 */
  if(!$("#frec").hidden) await frecRender();
  toast(tr("已删除"));
});
$("#back").addEventListener("click",()=>{
  if($("#frec").hidden) fqcShow("rec");          /* 先退回记录表 */
  else location.hash="#/";                 /* 已经在记录表了，才回首页 */
});
$("#sync").addEventListener("click",()=>{ SYNC.err=null; syncNow(); });
(()=>{
  const b=$("#hdsync"), tip=$("#hdsynctip"); if(!b||!tip) return;
  let timer=0, longed=false, hideT=0;
  const showTip=()=>{
    tip.textContent=b.title; tip.hidden=false;
    const r=b.getBoundingClientRect();
    tip.style.left=r.right+"px"; tip.style.top=(r.bottom+6)+"px";
    clearTimeout(hideT); hideT=setTimeout(()=>{ tip.hidden=true; },2500);
  };
  b.addEventListener("pointerdown",e=>{
    longed=false; if(e.pointerType==="mouse") return;
    timer=setTimeout(()=>{ longed=true; showTip(); },450);
  });
  ["pointerup","pointercancel","pointerleave"].forEach(t=>b.addEventListener(t,()=>clearTimeout(timer)));
  b.addEventListener("contextmenu",e=>e.preventDefault());   /* 长按别弹系统菜单 */
  b.addEventListener("click",e=>{
    if(longed){ e.preventDefault(); longed=false; return; }
    SYNC.err=null; syncNow();
  });
})();
$("#prt").addEventListener("click",()=>window.print());

/* ── 记录表：合格/不合格总览 ──────────────────────────────────────
   #frec sits next to .wrap inside #mod as its own screen, toggled the same
   way the lab toggles between its .lwrap/#lstd/#ldash/#lsheetv screens — just
   without a shared LAB_VIEWS-style registry, since fqc only ever has these two. */
/* 三个子屏（form/rec/dash）共用一个开关，跟来料检验的 iqcShow() 同一个理由：
   数据分析加进来之前 frecShow(bool) 只需要在两个屏之间切，一个布尔值就够，
   加了第三个屏之后改成认屏名——frecShow() 留着当薄包装，enterModule()/+New/
   preRoute() 这些已有调用点不用跟着改。 */
