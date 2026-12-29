/* ── sync with the server ─────────────────────────────────────────────
   Offline-first on purpose: every edit lands in IndexedDB first and the page
   never waits on the network, because warehouse Wi-Fi drops. A background pass
   pushes what is unsent and pulls what other devices wrote. Conflicts resolve
   last-write-wins on updatedAt — two people rarely touch the same container,
   and when they do the later save should stand.

   The same HTML also runs with no backend at all (opened as a file, or as the
   Claude artifact). The first failed probe disables sync and hides the badge,
   so those copies behave exactly as before. */
const SYNC = { enabled:true, probed:false, busy:false, err:null, lost:"", old:false, at:0, pending:0, stuck:0 };
/* mirrors the worker's ID_RE — anything else is rejected with 400 and can never sync */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/* 「这份页面根本没有后端」是个**静态事实**，不该从一次网络失败反推。
   file: / blob: = 这份 HTML 被当文件打开（单机副本）。另外两条判据在 runSync 那边：
   /api/* 回 404，或者响应体压根不是 JSON —— artifact 那个宿主对任何路径都回应用
   HTML，两条各盖一种。
   原来是拿「fetch 抛没抛」猜的，而门户认证、DNS 解不开、TLS 握手失败抛的是同一个
   TypeError —— 后端好好的、下一轮就通了，却会被判成没有后端：SYNC.enabled=false，
   徽标直接隐藏、整个会话不再尝试、连提示都没有。命中窗口正是 !SYNC.probed，也就是
   车间平板早上打开、网还没稳的那一次。 */
const NO_BACKEND = location.protocol==="file:" || location.protocol==="blob:";

/* 离线打开：注册 worker.js 发的那个缓存脚本（策略和理由写在 worker.js 的
   serviceWorker() 上面）。单机副本 / artifact 里没有 /sw.js，注册失败就算了，
   什么都不影响。SHELL_CACHE 跟 worker.js 里的名字必须一样，退出登录要删它。 */
const SHELL_CACHE="qc-shell";
if(!NO_BACKEND && window.isSecureContext && "serviceWorker" in navigator){
  navigator.serviceWorker.register("/sw.js").catch(()=>{});
}

/* ── 发新版后刷新（用户 2026-12-06：「每更新一版，能不能让自动刷新或者提示手动刷新」）──────
   打开页面本来就拿最新版（上面缓存脚本是网络优先），问题在**一直开着没关**的那些标签和手机：
   页面不重新打开就一直跑旧版。

   版本号：构建时把下面这个占位符换成整页内容的哈希，同一个号写到 /app-build.txt。
   定时去读那个文件，跟自己的不一样就是发了新版。什么时候查：
     · 通知通道重连上来的 hello —— 发版时服务端会断开所有连接，所以发完一两分钟内就能知道；
     · 页面从后台切回来。
   不定时轮询（用户 2026-12-06：「不用每15分钟检查一次了吧」）：通知通道连不上的设备，
   切一次后台再回来也就查到了。
   一分钟内最多查一次；hello 放宽到 10 秒一次 —— 切回前台时 visibilitychange 和随后重连的
   hello 会前后脚各来一次，不用连查两遍。每次一个几十字节的请求。

   发现新版以后：
     · 「不会打断人」的时候直接刷新 —— 首页开着、没有弹窗 / 浮层、页面在前台。
       刷新前等正在跑的那轮同步结束。数据本来就先存在本机，刷新不丢；
     · 否则（正开着一条记录在填、弹窗开着）底部出一条提示，人自己点「立即刷新」；
       点「稍后」就先收起，等他回到首页时再自动换。
   **不在后台刷新**：手机拍照时页面会被切到后台，这时候刷新，拍回来的照片就接不上了。
   同一个新版本号只自动刷新一次（记在 sessionStorage）：网络慢到缓存脚本 8 秒超时、
   拿了存着的旧页时，刷新完还是旧版，不能一直刷 —— 第二次起只出提示条。 */
var APP_BUILD="__QC_BUILD__", UPD_NEW=null, UPD_AT=0, UPD_LATER=null;
async function updCheck(force){
  if(NO_BACKEND || !/^[0-9a-f]{16}$/.test(APP_BUILD) || !navigator.onLine) return;
  if(Date.now()-UPD_AT < (force ? 10*1000 : 60*1000)) return;
  UPD_AT=Date.now();
  let id="";
  try{
    const r=await fetch("/app-build.txt",{cache:"no-store",credentials:"same-origin"});
    if(!r.ok) return;
    id=(await r.text()).trim();
  }catch(e){ return; }
  if(!/^[0-9a-f]{16}$/.test(id) || id===APP_BUILD) return;   /* 口令页、出错页、老服务端都不是这个形状 */
  UPD_NEW=id; updOffer();
}
/* 此刻刷新会不会打断人：首页开着、没有任何弹窗或浮层（含手机侧边抽屉、语言菜单、看大图）、
   页面在前台、焦点不在输入框里；问答那边没有在传的资料 / 附件、没有发到一半的问题、
   输入框里没有没发出去的字 —— 那些都不经过同步队列，关掉问答面板后还在后台跑，刷新就断了。 */
function updSafe(){
  if(document.hidden || $("#home").hidden || PHOTO_BUSY) return false;
  if(document.querySelector("#ntcwrap:not([hidden]),#askwrap:not([hidden]),#acctwrap:not([hidden]),#picksheet:not([hidden]),"+
     "#snshade:not([hidden]),#sidenav .sn-langmenu:not([hidden]),#lightbox:not([hidden]),dialog[open]")) return false;
  if(CATD.dirty) return false;      /* 工序设置改了还没存 */
  if(ASK.busy || ASK.uploading.length || ASK.imgs.length || ASK.files.length) return false;
  const q=$("#akin"); if(q && q.value.trim()) return false;
  const a=document.activeElement;
  return !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
}
const UPD_TRIED="qc-upd-tried";
async function updOffer(){
  if(!UPD_NEW) return;
  let tried=""; try{ tried=sessionStorage.getItem(UPD_TRIED)||""; }catch(e){}
  if(tried!==UPD_NEW && updSafe()){
    /* 刚从一条记录点回首页时，那条记录最后一下改动还在保存防抖里（各板块 400~500ms），
       这时候刷新就丢了。先等 800ms 让它落进本机数据库，再等同步，然后重新判断一遍。 */
    await new Promise(r=>setTimeout(r,800));
    await saveFlush();
    if(syncInflight){ try{ await syncInflight; }catch(e){} }
    if(updSafe() && !SAVE_PEND.size){
      try{ sessionStorage.setItem(UPD_TRIED,UPD_NEW); }catch(e){}
      location.reload(); return;
    }
  }
  if(UPD_LATER===UPD_NEW || document.hidden) return;
  $("#updbar").hidden=false;
}
async function updReload(){
  const b=$("#updgo"); b.disabled=true;
  /* 输入框的保存有 400ms 防抖：先让焦点离开、等防抖走完，再等正在跑的同步 */
  try{ if(document.activeElement && document.activeElement.blur) document.activeElement.blur(); }catch(e){}
  /* 照片还在处理的等它处理完（最多一分钟），再把没写完的写进库；写不进去就先不刷新，刷新就丢了 */
  const t0=Date.now();
  do{ await new Promise(r=>setTimeout(r,600)); await saveFlush(); }while(PHOTO_BUSY && Date.now()-t0<60000);
  if(SAVE_PEND.size){ b.disabled=false; return; }
  if(syncInflight){ try{ await syncInflight; }catch(e){} }
  location.reload();
}
/* 服务器退回了旧版，这台还开着新页面（2026-12-29）：查一次版本号，走上面同一套提示；查不到也照样提示刷新。
   同一个版本号只自动刷新一次，所以刷新后拿到的还是缓存里的新页面，也不会反复刷 */
async function updOld(){
  await updCheck(true);
  if(!UPD_NEW){ UPD_NEW="old"; updOffer(); }
}
/* 又对得上了（旧版只是发布途中的一会儿）：收起提示 */
function updOldEnd(){ SYNC.old=false; if(UPD_NEW==="old"){ UPD_NEW=null; $("#updbar").hidden=true; } }
$("#updgo").addEventListener("click", updReload);
$("#updlater").addEventListener("click",()=>{ UPD_LATER=UPD_NEW; $("#updbar").hidden=true; });
document.addEventListener("visibilitychange",()=>{ if(!document.hidden){ if(UPD_NEW) updOffer(); else updCheck(false); } });

