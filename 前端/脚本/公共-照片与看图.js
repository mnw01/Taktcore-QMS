/* ── 照片格「加载中…」：成品 / 装柜 / 防火共用（用户 2026-11-16）──────────
   服务器上有、本机还没下下来的格子，原来跟空格子一模一样，网慢时看不出这格到底有没有照片。
     · 加载中…   hydratePhotos 正在下（或排在后面等着下，照片是一张一张下的）
     · 加载失败，请重试  这一轮下失败了（网太慢 / 断了）；点这一格重下，下次打开记录也会自动再下
   这两种状态下把拍照 / 相册入口收起来：这一格其实有照片，别让人以为是空的又拍一张盖掉。
   不显示百分比：照片平均 160~450 KB，网慢时一张也就几秒到十几秒，百分比跳不了几下；
   要做还得把 api() 改成流式读，不值。 */
const PHOTO_LOADING=new Set();          /* "记录id|槽位"，hydratePhotos 维护 */
const PHOTO_FAILED=new Set();           /* "记录id|槽位"，这一轮真的下失败了才进来 */
const PHOTO_LIST_AT=new Map();          /* 记录id -> 上次向服务器要照片清单的时间，hydratePhotos 用 */
const PHOTO_ASK=new Map();              /* 记录id -> 正在问的那一次（问完，成不成都算完） */
const PHOTO_LIST_OK=new Set();          /* 这次打开页面以后，跟服务器核对过照片清单的记录 */
/* 「加载失败」只给**真的下失败过**的格子。原来是「服务器有、本机没有、又不在下载队列里」就判失败
   —— 打开记录那一刻格子先画出来，hydratePhotos 还在等照片清单（2026-11-18 起每次打开都问），
   还没排进队列，于是先闪一下「加载失败，请重试」才变「加载中…」（用户 2026-11-18 在防火看到的）。
   没下过、正要下的，一律算「加载中…」。 */
function photoWait(rec, slot){
  if(!rec || !rec.photos || rec.photos[slot] || (rec.photoOps||{})[slot]) return "";
  const k=rec.id+"|"+slot;
  if(PHOTO_LOADING.has(k)) return "loading";
  if(PHOTO_FAILED.has(k)) return "missing";
  return (rec.serverPhotos||{})[slot] ? "loading" : "";
}
/* 这条记录有哪些照片格（去掉前缀）：本机的，加上服务器有、还没下下来的 —— 加出来的格子没下下来也要占着位置
   写「加载中 / 加载失败」，打印才数得到（2026-12-29） */
function photoKeysOf(rec, pre){
  const sp=Object.keys(rec.serverPhotos||{}).filter(s=>(rec.photoOps||{})[s]!=="del");
  return new Set(Object.keys(rec.photos||{}).concat(sp).filter(s=>s.startsWith(pre)).map(s=>s.slice(pre.length)));
}
function paintPhotoWait(box, rec, slot){
  const st=photoWait(rec, slot);
  box.classList.toggle("ploading", st==="loading");
  box.classList.toggle("pmissing", st==="missing");
  /* 失败那格的悬停提示换成「点击重新加载」，恢复时还原原来的（防火格原本有「点击上传…」） */
  if(st==="missing" && !("waitTitle" in box.dataset)){ box.dataset.waitTitle=box.title||""; box.title=tr("点击重新加载"); }
  if(st!=="missing" && "waitTitle" in box.dataset){ box.title=box.dataset.waitTitle; delete box.dataset.waitTitle; }
  let tag=box.querySelector(":scope > .pwait");
  if(!st){ if(tag) tag.remove(); return; }
  if(!tag){ tag=document.createElement("span"); tag.className="pwait"; box.appendChild(tag); }
  tag.textContent = st==="loading" ? tr("加载中…") : tr("加载失败，请重试");
}
/* 「加载失败，请重试」那一格点一下就重下（hydratePhotos 只下还没在下的格子，连点不会重复下） */
document.addEventListener("click",e=>{
  const box=e.target.closest(".pmissing"); if(!box) return;
  const b=RULES.find(x=>x.slot && box.closest(x.box)), rec=b && b.open();
  if(rec && rec.id) photoRetry(rec.id);
});
/* 点了马上变「加载中…」：要先问服务器照片清单，网慢时几秒到几十秒，原来这段时间画面不动（2026-12-29） */
async function photoRetry(id){
  const ks=[...PHOTO_FAILED].filter(k=>k.startsWith(id+"|")); if(!ks.length) return;
  if(!navigator.onLine){ toast(netWhy(null), 4000); return; }
  ks.forEach(k=>{ PHOTO_FAILED.delete(k); photoRepaint(id, k.slice(id.length+1)); });
  try{ await hydratePhotos(id); }catch(e){}
  /* 清单没问到、没有开始下的：恢复成「加载失败」，还能再点 */
  ks.forEach(k=>{ const s=k.slice(id.length+1); if(!PHOTO_LOADING.has(k) && photoOpen(id).some(([,x])=>!(x.photos||{})[s] && (x.serverPhotos||{})[s])){ PHOTO_FAILED.add(k); photoRepaint(id, s); } });
}
function photoRepaint(id, slot){ photoOpen(id).forEach(([b])=>b.slot(slot)); }

function paintSlot(key){
  const s=document.querySelector('.slot[data-slot="'+key+'"]'); if(!s) return;
  const box=$(".pimg",s), img=$("img",box), blob=R.photos[key];
  img.removeAttribute("data-retried");   /* 换了图就允许再兜底一次，见 #grid1/1b/2 的 error 监听 */
  if(blob){ const u=setURL(key,blob); if(img.getAttribute("src")!==u) img.src=u; box.classList.add("has"); box.classList.remove("builtin"); }
  else if(BUILTIN[key]){ if(img.getAttribute("src")!==BUILTIN[key]) img.src=BUILTIN[key]; box.classList.add("has","builtin"); setURL(key,null); }
  else { img.removeAttribute("src"); box.classList.remove("has","builtin"); setURL(key,null); }
  paintPhotoWait(box, BUILTIN[key] ? null : R, key);   /* 内置图那几格本来就有图显示，不叠「加载中」 */
  /* 默认铺满（用户 2026-12-04：「全部铺满，以前的页改过来」）—— fits 里没有这一格 = 铺满，
     包括以前的报告和湿度计那格；只有点过按钮、存成 "contain" 的才完整显示 */
  const cover = R.fits[key]!=="contain";
  box.classList.toggle("cover",cover);
  const fit=$(".pfit",box); if(fit) fit.textContent = cover ? "Fill" : "Fit";
  s.classList.toggle("bad",!!R.flags[key]);
  const cap=$("[data-cap]",s); if(cap) cap.value=capFor(R,key);
}

/* ── photo intake: EXIF-correct, downscaled, JPEG ─────────────────── */
let pendingSlot=null, lastSlot=null;
const filepick=$("#filepick"), campick=$("#campick");
/* "cam" uses the single-file input with capture → phone opens the camera app
   directly. "lib" uses the multiple input → gallery / file dialog, multi-select. */
function pickFor(k,mode){
  pendingSlot=k;
  const inp = mode==="cam" ? campick : filepick;
  inp.value=""; inp.click();
}
function onPicked(inp){
  const fs=inp.files;
  if(fs && fs.length) distribute(fs,pendingSlot);
  pendingSlot=null;
}
/* camera-or-gallery —— 2026-08-15 起两个入口直接摆在空照片格里（上拍照、
   下相册），openSheet() 只剩"走相册"这一条路。
   2026-08-12 到 08-15 之间是"只调 multiple 那个 input，让系统面板出来"，
   **那在安卓 Chrome 上没有相机项**，现场只能从相册选，用户报了。
   下面这段旧说明留着记录当时的想法：
   直接调 `accept="image/*" multiple` 的那个 input，让**系统自己**的选择面板
   出来（iOS/Android 上是「照片库 / 拍摄照片 / 选择文件 / 云盘」那一栏），
   比自制的"拍照 / 相册"两个按钮多给了云盘和文件，而且是用户已经熟悉的样式。
   装柜检验一开始就是这么做的，用户看到之后要求成品检验也统一过来。
   #picksheet 那段 DOM 和它的按钮监听留着没删（没有别的东西引用，留着无害，
   哪天想退回自制面板改这一个函数就行）。 */
let sheetSlot=null;
function openSheet(key){
  pickFor(key,"lib");
}
function closeSheet(){ $("#picksheet").hidden=true; sheetSlot=null; }
$("#ps-cam").addEventListener("click",()=>{ const k=sheetSlot; closeSheet(); pickFor(k,"cam"); });
$("#ps-lib").addEventListener("click",()=>{ const k=sheetSlot; closeSheet(); pickFor(k,"lib"); });
$("#ps-cancel").addEventListener("click",closeSheet);
$("#picksheet").addEventListener("click",e=>{ if(e.target.id==="picksheet") closeSheet(); });
document.addEventListener("keydown",e=>{
  if(e.key==="Escape" && !$("#picksheet").hidden) closeSheet();
});

/* ── 看图缩放：滚轮 / 双指缩放、拖动平移、点一下放大或还原 ──────────────
   用户 2026-10-30：「所有的图片不能做成滚轮放大缩小吗，现在只能点一下放大缩小不方便」。
   全屏看照片（成品 / 装柜 / 防火共用的 #lightbox）和结构示意图的查看框共用这一个。
   做法是给 <img> 加 transform（translate + scale），图片本身的布局不动：
     · 滚轮：以光标为中心缩放；双指：以两指中点缩放；
     · 放大后按住拖动平移，拖到边就停（图比框小的那个方向保持居中）；
     · 点一下（没拖动）：在点的位置放大到 2.5 倍，已放大就还原 —— 原来「点一下看原尺寸」的手感留着；
     · 换图时调 reset()。
   容器要让图片在自己中间（grid / flex 居中），clamp 的算法按这个前提。 */
function panZoom(box, getImg, opt){
  opt=opt||{};
  const MAX=opt.max||8;
  let s=1, tx=0, ty=0, start=null, pinch=null, moved=false;
  const ptrs=new Map();
  const img=()=>{ const i=getImg(); return i && i.isConnected ? i : null; };
  const apply=()=>{
    const i=img(); if(!i) return;
    i.style.transform = s===1 ? "" : "translate("+tx+"px,"+ty+"px) scale("+s+")";
    box.classList.toggle("pz-on", s>1);
  };
  const clamp=()=>{
    const i=img(); if(!i || s<=1){ s=1; tx=0; ty=0; return; }
    const mx=Math.max(0,(i.offsetWidth*s-box.clientWidth)/2), my=Math.max(0,(i.offsetHeight*s-box.clientHeight)/2);
    tx=Math.min(mx,Math.max(-mx,tx)); ty=Math.min(my,Math.max(-my,ty));
  };
  const zoomAt=(s2,px,py)=>{
    const i=img(); if(!i) return;
    s2=Math.min(MAX,Math.max(1,s2));
    const r=i.getBoundingClientRect();
    const cx=r.left+r.width/2-tx, cy=r.top+r.height/2-ty;      /* 不带位移时图片中心 */
    const qx=(px-cx-tx)/s, qy=(py-cy-ty)/s;                     /* 光标落在图上的哪一点 */
    tx=px-cx-s2*qx; ty=py-cy-s2*qy; s=s2;
    clamp(); apply();
  };
  box.addEventListener("wheel",e=>{
    if(!img()) return;
    e.preventDefault();
    zoomAt(s*Math.exp(-e.deltaY*(e.deltaMode===1?0.05:0.0015)), e.clientX, e.clientY);
  },{passive:false});
  box.addEventListener("pointerdown",e=>{
    if(!img() || (e.pointerType==="mouse" && e.button!==0)) return;
    ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(ptrs.size===1){ moved=false; start={x:e.clientX,y:e.clientY,tx,ty}; }
    if(ptrs.size===2){
      const [a,b]=[...ptrs.values()];
      pinch={d:Math.hypot(a.x-b.x,a.y-b.y)||1, s}; moved=true;
    }
  });
  box.addEventListener("pointermove",e=>{
    if(!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pinch && ptrs.size>=2){
      const [a,b]=[...ptrs.values()];
      zoomAt(pinch.s*Math.hypot(a.x-b.x,a.y-b.y)/pinch.d, (a.x+b.x)/2, (a.y+b.y)/2);
      return;
    }
    if(!start) return;
    const dx=e.clientX-start.x, dy=e.clientY-start.y;
    if(Math.abs(dx)+Math.abs(dy)>4) moved=true;
    if(s>1 && moved){
      if(!box.hasPointerCapture(e.pointerId)) try{ box.setPointerCapture(e.pointerId); }catch(_){}
      tx=start.tx+dx; ty=start.ty+dy; clamp(); apply();
    }
  });
  const up=e=>{
    ptrs.delete(e.pointerId);
    if(ptrs.size<2) pinch=null;
    if(ptrs.size===1){ const p=[...ptrs.values()][0]; start={x:p.x,y:p.y,tx,ty}; }
    if(!ptrs.size) start=null;
  };
  box.addEventListener("pointerup",up);
  box.addEventListener("pointercancel",up);
  /* 拖完松手也会冒一个 click，那个不算「点一下」；捕获阶段吃掉，各自的点击处理就看不到它 */
  box.addEventListener("click",e=>{
    if(moved){ moved=false; e.stopPropagation(); e.preventDefault(); return; }
    const i=img(); if(!i || e.target!==i) return;
    e.stopPropagation();
    if(s>1){ s=1; tx=0; ty=0; apply(); } else zoomAt(2.5, e.clientX, e.clientY);
  },true);
  /* 图片的默认拖动（拖成一个文件）关掉，不然按住一拉就变成拖图片了 */
  box.addEventListener("dragstart",e=>{ if(e.target===img()) e.preventDefault(); });
  return { reset(){ s=1; tx=0; ty=0; const i=img(); if(i) i.style.transform=""; box.classList.remove("pz-on"); } };
}

/* ── full-screen photo viewer ─────────────────────────────────────────
   The cells are deliberately small (the sheet is a print facsimile), so a
   defect can only really be judged full screen. Browses every filled slot on
   the current sheet, and toggles to actual size for close inspection. */
/* lbList 是 [{src,cap}] —— 一个通用清单，不认任何板块的 DOM 结构。
   成品检验和装柜检验的照片格长得不一样（.slot[data-slot] vs
   .oqimg[data-os]），各自把自己的格子收集成这个形状再调 lbShow()。 */
let lbList=[], lbAt=0;
const LB_PZ=panZoom($("#lb-stage"), ()=>$("#lb-img"), {max:6});
function lbShow(items,at){
  lbList=(items||[]).filter(i=>i && i.src);
  if(!lbList.length) return;
  lbAt=Math.max(0,Math.min(at|0,lbList.length-1));
  $("#lightbox").hidden=false;
  lbPaint();
  $("#lb-close").focus();
}
/* 成品检验：#mod 里所有已经有图的格子 */
function lbOpen(slot){
  const cells=[...document.querySelectorAll("#mod .slot")].filter(s=>s.querySelector(".pimg.has"));
  lbShow(cells.map(s=>{
    const cap=$("[data-cap]",s);
    return { src:s.querySelector("img").getAttribute("src"), cap:cap ? cap.value : s.dataset.slot };
  }), cells.findIndex(s=>s.dataset.slot===slot));
}
function lbPaint(){
  const it=lbList[lbAt];
  if(!it || !it.src) return lbClose();
  $("#lb-img").src=it.src;
  $("#lb-cap").textContent = it.cap || "";
  $("#lb-count").textContent = (lbAt+1)+" / "+lbList.length;
  $("#lb-stage").classList.remove("actual");
  LB_PZ.reset();
  $("#lb-prev").disabled = lbAt<=0;
  $("#lb-next").disabled = lbAt>=lbList.length-1;
}
function lbClose(){ $("#lightbox").hidden=true; $("#lb-img").removeAttribute("src"); }
function lbStep(d){ const n=lbAt+d; if(n>=0 && n<lbList.length){ lbAt=n; lbPaint(); } }

document.addEventListener("click",e=>{
  if(!e.target.closest) return;
  const img=e.target.closest(".pimg.has img");
  if(!img || e.target.closest("button")) return;   /* corner buttons keep their own jobs */
  const s=img.closest(".slot");
  if(s && s.dataset.slot) lbOpen(s.dataset.slot);
});
$("#lb-close").addEventListener("click",lbClose);
$("#lb-prev").addEventListener("click",()=>lbStep(-1));
$("#lb-next").addEventListener("click",()=>lbStep(1));
$("#lb-stage").addEventListener("click",e=>{
  if(e.target.id!=="lb-img") lbClose();            /* tapping around the photo closes；点图本身由 panZoom 管 */
});
document.addEventListener("keydown",e=>{
  if($("#lightbox").hidden) return;
  if(e.key==="Escape"){ e.preventDefault(); lbClose(); }
  else if(e.key==="ArrowLeft"){ e.preventDefault(); lbStep(-1); }
  else if(e.key==="ArrowRight"){ e.preventDefault(); lbStep(1); }
});
filepick.addEventListener("change",()=>onPicked(filepick));
campick.addEventListener("change",()=>onPicked(campick));

/* Several photos can arrive at once (multi-select, drag of a whole folder,
   paste). The first goes to the slot the user aimed at; the rest fill the
   next EMPTY slots in form order so nothing already filled gets clobbered. */
async function distribute(fileList,startKey){
  const files=[...fileList].filter(f=>/^image\//.test(f.type));
  if(!files.length){ toast(tr("没有可用的图片文件")); return; }

  /* 照片只进开始时那一条：处理期间换了记录、或者锁上了就停，加了几张报几张（2026-12-23）。
     找空格子要连「服务器上有、本机还没下下来」的一起看，不然会盖掉别的设备拍的 */
  const id=R.id;
  let i=0, n=0, full=0, bad=0;
  const next=()=>{
    if(startKey){ const k=startKey; startKey=null; i=FILL_ORDER.indexOf(k)+1; return k; }
    while(i<FILL_ORDER.length){ const k=FILL_ORDER[i++]; if(!photoSlotUsed(R,k)) return k; }
    return "";
  };
  for(let j=0;j<files.length;j++){
    if(R.id!==id || R.locked) break;
    const key=next();
    if(!key){ full=files.length-j; break; }
    toast(files.length>1 ? tr("处理中")+" "+(j+1)+" / "+files.length+" …" : tr("处理中…"));
    const r=await ingest(key,files[j],id);
    if(r==="gone") break;
    if(r) n++; else bad++;
    if(r==="unsaved" && saveFailed(id)==="full") break;      /* 空间满了，再加也存不下 */
  }
  if(saveFailed(id)) return photoUnsaved(id, files.length-n);
  if(!n && full===files.length){ toast(tr("没有可用的照片格，请先删除一张照片")); return; }
  photoAdded(n, files.length-n-full, full, bad);
}
/* 照片加完报一句：加了几张、没有格子的几张、没加上的几张 */
function photoAdded(n, left, full, bad){
  if(!n && !full && bad===left){ toast(tr("照片处理失败，请重试")); return; }
  toast(tr("已添加")+" "+n+" "+tr("张")+(full>0?" · "+full+" "+tr("张无可用照片格"):"")+(left>0?" · "+left+" "+tr("张未添加"):""), left>0||full>0 ? 5000 : 0);
}
/* 加进记录了、但没存进本机：别用「已添加」盖掉「保存失败」。会自动重试的，后面几张照样加（补存时一起存） */
function photoUnsaved(id, left){
  toast(tr(saveFailed(id)==="full" ? "保存失败，存储空间可能已满" : "保存失败，将自动重试")+(left>0?" · "+left+" "+tr("张未添加"):""), 5000);
}
const photoGone = () => toast(tr("记录已切换或已锁定，照片未添加"), 5000);

/* true = 加上并存好了；"gone" = 处理期间换了记录 / 锁上了；"unsaved" = 没存进本机；false = 图片打不开 */
async function ingest(key,file,id){
  let blob;
  try{ blob = await shrink(file); }catch(e){ return false; }
  if(!R || R.id!==id || R.locked) return "gone";
  /* 换了新照片回到默认的铺满（之前这一格点过「完整显示」也不沿用），见 paintSlot */
  R.fits[key]="cover";
  R.photos[key]=blob; R.photoOps[key]="put"; paintSlot(key);
  return (await save()) || "unsaved";
}

/* 拖文件到页面**空白处**：不收，只拦住浏览器默认动作。照片只能拖到格子上（成品 / 装柜 /
   防火各自格子上的 drop）。原来这里会把拖到页面任意处的照片自动填进成品空格，还盖一层
   「Drop photos to fill empty slots」—— 那层遮罩挡住了格子，用户 2026-11-20 去掉了。
   preventDefault 必须留着：少了它，拖偏了松手浏览器会跳去打开那张图，正在填的表单整页丢掉。
   DRAG_INSIDE：页面里自己拖起来的图（dragstart 只在页内拖动时触发）不当上传。 */
let DRAG_INSIDE=false;
document.addEventListener("dragstart",()=>{ DRAG_INSIDE=true; });
document.addEventListener("dragend",()=>{ DRAG_INSIDE=false; });
const fqcTakesPhotos = () => !$("#mod").hidden && !$(".wrap").hidden && !isViewer() && !(R && R.locked);
/* 拖到这一格能不能收：页面里拖的不算；报告锁了 / 观察者不收；格子里已经有图（含加载中、
   加载失败那种服务器上有图的）不收，免得盖掉原图 */
const fqcDropOk = box => !DRAG_INSIDE && fqcTakesPhotos() &&
  !["has","ploading","pmissing"].some(c=>box.classList.contains(c));
window.addEventListener("dragover",e=>{
  if(e.dataTransfer && [...e.dataTransfer.types].indexOf("Files")>=0) e.preventDefault();
});
window.addEventListener("drop",e=>{ e.preventDefault(); });

/* 粘贴截图（Ctrl+V）进成品照片格：用户 2026-11-20 去掉了。 */
let PHOTO_BUSY=0;      /* 正在压缩的照片数：不为 0 时不为换新版本刷新页面（见 updSafe） */
async function shrink(file, MAX, Q){
  PHOTO_BUSY++;
  try{ return await shrinkRaw(file, MAX, Q); } finally{ PHOTO_BUSY--; }
}
async function shrinkRaw(file, MAX=1400, Q=0.82){
  let src, w, h;
  try{
    src = await createImageBitmap(file,{imageOrientation:"from-image"});
    w=src.width; h=src.height;
  }catch(e){
    src = await new Promise((res,rej)=>{
      const i=new Image(); i.onload=()=>res(i); i.onerror=rej; i.src=URL.createObjectURL(file);
    });
    w=src.naturalWidth; h=src.naturalHeight;
  }
  const k=Math.min(1,MAX/Math.max(w,h));
  const cw=Math.max(1,Math.round(w*k)), ch=Math.max(1,Math.round(h*k));
  const c=document.createElement("canvas"); c.width=cw; c.height=ch;
  c.getContext("2d").drawImage(src,0,0,cw,ch);
  if(src.close) src.close();
  const out = await new Promise(r=>c.toBlob(r,"image/jpeg",Q));
  return out || file;
}

