/* ── 测试照片（用户 2026-12-07）：照抄来料检验「检验照片」────────────────
   槽位：固定一格 lb_p1（用户定默认 1 格），加出来的 lb_x<n>_<时间戳>。
   只在系统里看，不进实验室检验报告（报告不读 photos）。 */
const LPH_URLS = {};
let LPH_URLS_ID = null;       /* 这些 objectURL 属于哪一批：+新批次、删批次换了 LR 不经过 labLoad，靠它清 */
function lphSetURL(k, url){
  if(LPH_URLS[k]) URL.revokeObjectURL(LPH_URLS[k]);
  if(url) LPH_URLS[k]=url; else delete LPH_URLS[k];
}
function lphClearURLs(){ Object.keys(LPH_URLS).forEach(k=>lphSetURL(k,null)); LPH_URLS_ID=null; }
const LPH_FIXED=["p1"];
const lphXAt = k => +(String(k).split("_")[1]||0);
function lphPhotoKeys(){
  if(!LR) return [];
  const keys=new Set(Object.keys(LR.photos||{}).filter(k=>k.startsWith("lb_")).map(k=>k.slice(3)));
  LPH_FIXED.forEach(k=>keys.add(k));
  return [...keys].sort((a,b)=>{
    const ia=LPH_FIXED.indexOf(a), ib=LPH_FIXED.indexOf(b);
    if(ia>=0 || ib>=0) return (ia<0?9:ia)-(ib<0?9:ib);
    return (lphXAt(a)-lphXAt(b)) || (a<b?-1:a>b?1:0);
  });
}
const lphCanEdit = () => !!LR && !LR.locked && !isViewer() && !isGhost(LR);
const lphSlotFilled = k => !!(LR && (LR.photos["lb_"+k] || (LR.serverPhotos||{})["lb_"+k]));
let lphPhotoCounter=0, lphPendingSlot=null;
function lphMakePhotoBox(k){
  const box=document.createElement("div");
  const extra=!LPH_FIXED.includes(k);
  box.className="lphbox"+(extra?" xslot":""); box.title=lphCanEdit()?tr("点击上传或拖入照片"):tr("点击查看");
  box.dataset.lbslot=k;
  box.innerHTML='<img alt=""><span class="lphlabel">'+UI_ICO.cam+'<span>'+esc(tr("添加照片"))+'</span></span><button type="button" class="lphdel" title="'+esc(tr(extra && !lphSlotFilled(k)?"移除这一格":"删除照片"))+'">✕</button>';
  lphBindPhotoBox(box,k);
  return box;
}
function lphOpen(k){
  const cells=[...document.querySelectorAll("#lb-photo-wrap .lphbox.has")];
  const keys=lphPhotoKeys();
  lbShow(cells.map(b=>({ src:b.querySelector("img").getAttribute("src"),
    cap:tr("照片")+" "+(keys.indexOf(b.dataset.lbslot)+1) })), cells.findIndex(b=>b.dataset.lbslot===k));
}
async function lphPutFile(k, f){
  const rec=LR;
  try{
    const blob=await ftPrepFile(f), sk="lb_"+k;   /* 压到 1400px，超 8MB 当场拒收（同防火 / 来料） */
    /* 压图的工夫换了批次：不往别的批次里塞。比 id 不比对象 —— 同步把这一批从库里重读一遍
       （labLoad 换了个新对象）照片照样落进去，不能悄悄丢掉 */
    if(!LR || LR.id!==rec.id || LR.locked) return photoGone();
    LR.photos[sk]=blob; LR.photoOps[sk]="put";
    lphSetURL(k, URL.createObjectURL(blob));
    lphBuildPhotoGrid(); labSave();
  }catch(err){ toast(ftFileErr(err), 7000); }
}
function lphBindPhotoBox(box,k){
  box.addEventListener("click",e=>{
    if(e.target.closest(".lphdel")) return;
    if(box.classList.contains("has")) return lphOpen(k);     /* 锁定 / 观察者也能看 */
    if(!lphCanEdit()) return;
    if(box.classList.contains("ploading") || box.classList.contains("pmissing")) return;
    lphPendingSlot=k; $("#lbpick").value=""; $("#lbpick").click();
  });
  $(".lphdel",box).addEventListener("click",e=>{
    e.stopPropagation();
    if(!lphCanEdit()) return;
    const sk="lb_"+k;
    /* 点两次（同来料）：有照片先只删照片；加出来的格子空了再点一次 ✕ 才连格子去掉 */
    if(!LPH_FIXED.includes(k) && lphSlotFilled(k)) LR.photos[sk]=null; else delete LR.photos[sk];
    LR.photoOps[sk]="del"; delete LR.serverPhotos[sk];
    lphSetURL(k,null);
    lphBuildPhotoGrid(); labSave();
  });
  box.addEventListener("dragover",e=>{ e.preventDefault(); if(!lphCanEdit()) return; box.classList.add("dragover"); });
  box.addEventListener("dragleave",()=>{ box.classList.remove("dragover"); });
  box.addEventListener("drop",e=>{
    e.preventDefault(); box.classList.remove("dragover");
    if(!lphCanEdit()||DRAG_INSIDE) return;
    if(box.classList.contains("has") || box.classList.contains("ploading") || box.classList.contains("pmissing")) return;
    const f=e.dataTransfer.files[0];
    if(f && f.type.startsWith("image/")) lphPutFile(k, f);
  });
}
function lphBuildPhotoGrid(){
  const wrap=$("#lb-photo-wrap"), addBtn=$("#lb-photo-add");
  if(!wrap || !LR) return;
  if(LPH_URLS_ID!==LR.id){ lphClearURLs(); LPH_URLS_ID=LR.id; }
  wrap.querySelectorAll(".lphbox:not(.lphbox-add)").forEach(el=>el.remove());
  const keys=lphPhotoKeys();
  keys.forEach(k=>{
    const box=lphMakePhotoBox(k), blob=LR.photos["lb_"+k];
    paintPhotoWait(box, LR, "lb_"+k);
    if(blob){
      const url=LPH_URLS[k]||(LPH_URLS[k]=URL.createObjectURL(blob));
      $("img",box).src=url; box.classList.add("has");
    }
    wrap.insertBefore(box,addBtn);
  });
  addBtn.hidden = keys.some(k=>!lphSlotFilled(k));   /* 还有空格子就不再多给一格 */
}
/* hydratePhotos 一张到就补一格；格子还不存在（别的设备加的）就整块重建 */
function lphPaintSlot(slot){
  if(!LR || !String(slot).startsWith("lb_")) return;
  const k=slot.slice(3);
  const box=$('#lb-photo-wrap .lphbox[data-lbslot="'+CSS.escape(k)+'"]');
  if(!box) return lphBuildPhotoGrid();
  const blob=LR.photos[slot];
  paintPhotoWait(box, LR, slot);
  if(!blob){ $("img",box).src=""; box.classList.remove("has"); return; }
  lphSetURL(k, URL.createObjectURL(blob));
  $("img",box).src=LPH_URLS[k]; box.classList.add("has");
  $("#lb-photo-add").hidden = lphPhotoKeys().some(x=>!lphSlotFilled(x));   /* 同来料 iqPaintSlot */
}
function lphHydrate(){
  if(!SYNC.enabled || !LR || !LR.id || isGhost(LR)) return;
  hydratePhotos(LR.id);       /* 逐张回来时 hydratePhotos 自己调 lphPaintSlot */
}
/* 末尾这一格（用户 2026-12-18：「最后一张照片能不能都按测试这种这样做，这样就不需要单独做一个增加按钮了」）：
   长得跟空照片格一样，点它或往里拖照片，就多出一格放这张；**选了文件才建格**，取消不留空格子。
   还有空着的格子（固定格没拍、或删了照片的加出来的格）时不显示，免得一排两个空格。
   锁定时仍由 CSS（.locked .xxx-add）藏起来。 */
$("#lb-photo-add").addEventListener("click",()=>{
  if(!lphCanEdit()) return;
  lphPendingSlot="x"+(++lphPhotoCounter)+"_"+Date.now();
  $("#lbpick").value=""; $("#lbpick").click();
});
$("#lb-photo-add").addEventListener("dragover",e=>{ e.preventDefault(); if(lphCanEdit()) e.currentTarget.classList.add("dragover"); });
$("#lb-photo-add").addEventListener("dragleave",e=>{ e.currentTarget.classList.remove("dragover"); });
$("#lb-photo-add").addEventListener("drop",e=>{
  e.preventDefault(); e.currentTarget.classList.remove("dragover");
  if(!lphCanEdit()||DRAG_INSIDE) return;
  const f=e.dataTransfer.files[0];
  if(f && f.type.startsWith("image/")) lphPutFile("x"+(++lphPhotoCounter)+"_"+Date.now(), f);
});
$("#lbpick").addEventListener("change",e=>{
  const f=e.target.files[0], k=lphPendingSlot; lphPendingSlot=null;
  if(f && k && lphCanEdit()) lphPutFile(k, f);
});

