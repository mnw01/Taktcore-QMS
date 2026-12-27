/* ── state ────────────────────────────────────────────────────────── */
/* Most items pass, so every row — including the overall Inspection Result —
   starts at Accepted and the inspector only flips what fails. */
const FQC_ITEM_KEYS = CHECKS.flatMap(c=>c[2].map(r=>r[0]));
function defaultChecks(){
  const o={ verdict:"accept" };
  CHECKS.forEach(c=>c[2].forEach(row=>{ o[row[0]]="accept"; }));
  return o;
}
function blank(){
  return {
    id: (crypto.randomUUID ? crypto.randomUUID() : "r"+Date.now()+Math.random().toString(36).slice(2)),
    type: CURRENT,
    updatedAt: Date.now(),
    fields:{ inspDate: today() },
    checks: defaultChecks(),
    caps:{},
    flags:{},
    fits:{},
    photos:{},
    tol:"1.5",
    locked:0,          /* 「提交并锁定」的时间戳，0 = 还是草稿 */
    syncedAt:0,        /* the updatedAt value the server has confirmed */
    photoOps:{},       /* slot -> "put" | "del", cleared once the server has it */
    serverPhotos:{},   /* slot -> {updatedAt,size} the server holds but we may not */
    photoAt:{},        /* slot -> 手上这张 blob 对应的服务端 updatedAt。没有它就
                          只能比「有没有」，别的设备把同一格重拍一张，这台永远
                          显示旧图（serverPhotos 里的 updatedAt 一直存着没人读）。 */
    photosChecked:false /* 问过服务端「这条有哪些照片」了没有 —— 见 hydratePhotos */
  };
}
let R = blank();
const urls = {};              // slot -> object URL
const urlBlobs = {};          // slot -> 上次拿来生成 URL 的那个 Blob
/* 图没换就沿用同一个 objectURL。换 URL = 浏览器要把这张图从头解码一遍：
   一轮重画 14 张全换就是 14 次重解码，实测占了整轮 16ms 里的绝大部分（DOM 那
   点拆建反而便宜）。而且解码跑到一半再被下一轮打断，就是 iOS Safari 上那个
   破图问号。force 只给 onerror 兜底用 —— 那时候恰恰需要一个新 URL 重试。 */
function setURL(k,blob,force){
  if(!force && blob && urlBlobs[k]===blob) return urls[k];
  if(urls[k]) URL.revokeObjectURL(urls[k]);
  urlBlobs[k] = blob || null;
  urls[k] = blob ? URL.createObjectURL(blob) : null;
  return urls[k];
}

/* ── build photo slots ────────────────────────────────────────────── */
function slotNode(key,defCap,opts){
  opts = opts || {};
  const s = el("div","slot"); s.dataset.slot=key;
  const box = el("div","pimg");
  box.innerHTML =
    '<img alt="">'+
    '<button type="button" class="pcam"><span class="camico">'+UI_ICO.cam+'</span><span>'+esc(tr("拍照"))+'</span></button>'+
    '<button type="button" class="padd"><span class="plus">'+UI_ICO.plus+'</span><span>'+(opts.addText||esc(tr("相册")))+'</span></button>'+
    '<button type="button" class="pfit" title="Toggle: fit whole photo / fill the frame">Fit</button>'+
    '<button type="button" class="pdel" title="Delete photo">✕</button>';
  s.appendChild(box);
  $(".pfit",box).addEventListener("click",()=>{
    R.fits[key] = R.fits[key]==="contain" ? "cover" : "contain";   /* 没写过 = 铺满，见 paintSlot */
    paintSlot(key); save();
  });
  s.addEventListener("pointerdown",()=>{ lastSlot=key; });
  if(!opts.noCap){
    const cap = el("div","pcap");
    cap.innerHTML='<input data-cap="'+key+'" value="'+defCap.replace(/"/g,"&quot;")+'" aria-label="Photo caption">'+
                  '<button type="button" class="pflag" title="Mark as defect (caption turns red)">●</button>';
    s.appendChild(cap);
  }
  $(".pcam",s).addEventListener("click",()=>pickFor(key,"cam"));
  $(".padd",s).addEventListener("click",()=>openSheet(key));
  $(".pdel",s).addEventListener("click",()=>{
    delete R.photos[key]; setURL(key,null);
    R.photoOps[key]="del"; delete R.serverPhotos[key];
    paintSlot(key); save();
  });
  /* 拖照片到格子上（用户 2026-11-20：跟防火一样拖到哪格进哪格；不要整页自动分配 —— 那层
     遮罩会挡住格子，自动分配也不准）。只收**空格子**：有照片的、正在加载 / 加载失败的格子
     其实有图，拖上去不当上传，免得把原图盖掉。一次拖几张就从这格往后填空格（distribute）。
     拖上去 / 鼠标移上去都高亮边框（CSS：#mod .pimg:hover / .pimg.drag）。 */
  box.addEventListener("dragover",e=>{ if(!fqcDropOk(box)) return; e.preventDefault(); box.classList.add("drag"); });
  box.addEventListener("dragleave",e=>{ if(!box.contains(e.relatedTarget)) box.classList.remove("drag"); });
  box.addEventListener("drop",e=>{
    box.classList.remove("drag");
    if(!fqcDropOk(box)) return;
    e.preventDefault();
    const fs=e.dataTransfer && e.dataTransfer.files;
    if(fs && fs.length) distribute(fs,key);
  });
  const fl=$(".pflag",s);
  if(fl) fl.addEventListener("click",()=>{ R.flags[key]=!R.flags[key]; paintSlot(key); save(); });
  return s;
}
function mount(host,list,opts){
  list.forEach(([k,c])=>host.appendChild(slotNode(k,c,opts)));
}
mount($("#grid1"),PHOTOS_1);
mount($("#grid1b"),PHOTOS_1B);
mount($("#grid2"),PHOTOS_2);
/* 兜底：blob 图解码中途被打断（URL 被 revoke，比如同步把整份记录换掉那一下重画）
   会停在破图问号上，自己不会恢复。重新给一个 URL 再试一次，只试一次。
   error 不冒泡，所以用捕获阶段。装柜 #oq-photos 上有一份一样的。
   内置图（BUILTIN）不走这里 —— 它们的 src 不是 blob，R.photos 里也没有。 */
[$("#grid1"),$("#grid1b"),$("#grid2")].forEach(host=>{
  if(!host) return;
  host.addEventListener("error",e=>{
    const img=e.target;
    if(img.tagName!=="IMG" || img.dataset.retried) return;
    const slot=img.closest(".slot"), k=slot && slot.dataset.slot;
    const blob=k && R.photos[k];
    if(!blob) return;
    img.dataset.retried="1";
    img.src=setURL(k,blob,true);
  },true);
});
/* 品质部 / 总经理/执行经理 are signed by hand on the printout — no upload here. */

