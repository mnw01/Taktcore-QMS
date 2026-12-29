/* ── IndexedDB (blobs stored natively — no base64 bloat) ──────────── */
const DB="prestova-ir", STORE="reports", META="meta";
let dbp;
function db(){
  if(dbp) return dbp;
  const p=new Promise((res,rej)=>{
    const r=indexedDB.open(DB,2);
    r.onupgradeneeded=()=>{
      const d=r.result;
      if(!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE,{keyPath:"id"});
      if(!d.objectStoreNames.contains(META))  d.createObjectStore(META,{keyPath:"id"});
    };
    /* 系统会在后台断开连接（手机上常见）：断了就把这条连接作废，下次用的时候重新打开。
       原来一直拿着断掉的那条，之后每次保存都失败，直到刷新页面（2026-12-23 审查） */
    r.onsuccess=()=>{
      const d=r.result, drop=()=>{ if(dbp===p) dbp=null; };
      d.onclose=drop;
      d.onversionchange=()=>{ drop(); d.close(); };
      res(d);
    };
    r.onerror =()=>{ if(dbp===p) dbp=null; rej(r.error); };
  });
  return dbp=p;
}
async function tx(stores,mode,fn,again){
  const cur=db(), d=await cur;
  let t;
  try{ t=d.transaction(stores,mode); }
  catch(e){                       /* 连接已经断了：重新打开再做一次 */
    if(dbp===cur) dbp=null;
    if(again) throw e;
    return tx(stores,mode,fn,true);
  }
  return new Promise((res,rej)=>{
    let out; try{ out=fn(t); }catch(e){ try{ t.abort(); }catch(x){} rej(e); return; }      /* 写到一半出错的整个不算，别只写进去一半 */
    /* 回调返回 IDBRequest 时一律解析成它的 .result —— 原来写的是
       `out.result!==undefined ? out.result : out`，key 不存在时 .result 是
       undefined，于是把 **IDBRequest 对象本身** 当结果返回了。这样
       `await dbGet(不存在的id)` 拿到的不是 undefined 而是一个真值对象，
       `if(rec)` / `rec || fallback` 这类判断全部失效。装柜检验导入计划表要靠
       "这个柜是不是已经存在"来决定新建还是更新，第一次跑就撞上了
       （TypeError: Cannot set properties of undefined (setting 'container')）。
       用 'result' in out 判断是不是 IDBRequest，比看 .result 有没有值可靠。 */
    t.oncomplete=()=>res(out && typeof out==="object" && "result" in out ? out.result : out);
    const lost=e=>{ if(e && (e.name==="UnknownError" || e.name==="InvalidStateError") && dbp===cur) dbp=null; };
    /* 报错那一刻事务自己的 error 还是空的，原因在出错的那个请求上（2026-12-30：原来抛出去的是 null，不知道为什么失败） */
    t.onerror=ev=>{ const e=t.error||(ev && ev.target && ev.target.error)||new Error("idb"); lost(e); rej(e); };
    /* onabort 必须挂（2026-12-19）。存储配额用满时浏览器只中止事务、**不一定**触发
       onerror —— 原来这个 Promise 就永远不 resolve 也不 reject：照片看着在格子里，
       其实没进库、刷新就没了；调用方的「保存失败」提示永远出不来；卡在里面的那轮
       同步一直挂着，这次打开之后整个会话都不再同步。Promise 只认第一次，两个都触发也无妨。 */
    t.onabort=()=>{
      const e=t.error||new Error("aborted");
      if(e && e.name==="QuotaExceededError") quotaToast();
      lost(e); rej(e);
    };
  });
}
/* 配额满了一次会连着好几个事务失败，提示 30 秒内只弹一次 */
let QUOTA_TOAST_AT=0;
function quotaToast(){
  const now=Date.now(); if(now-QUOTA_TOAST_AT<30000) return; QUOTA_TOAST_AT=now;
  try{ toast(tr("存储空间不足，保存失败，请清理设备存储空间")); }catch(e){}
}
const dbGet   = id => tx(STORE,"readonly", t=>t.objectStore(STORE).get(id));
/* 一批 id 在**一个事务里一次发完**、一起等。逐条 await dbGet 每条都单开一个
   事务排队：实验室 1800 条要 1.1 秒多，这样 0.2 秒（CPU 降速 4 倍实测）。
   不存在的 id 那一格是 undefined，调用方自己滤。 */
const dbGetMany = ids => ids.length ? tx(STORE,"readonly", t=>{
  const st=t.objectStore(STORE), out=new Array(ids.length);
  ids.forEach((id,i)=>{ st.get(id).onsuccess=e=>{ out[i]=e.target.result; }; });
  return out;
}) : Promise.resolve([]);
const dbAll   = () => tx(STORE,"readonly", t=>t.objectStore(STORE).getAll());
/* Index rows: id/type/编号/时间 only. The home screen and the report picker
   read these, so listing never has to pull megabytes of photo blobs. */
const metaAll = () => tx(META,"readonly", t=>t.objectStore(META).getAll());
/* syncedAt / photoPending live on the index row too, so the pending count can
   be shown without loading a single photo blob. */
function metaOf(r){
  const f=r.fields||{};
  const type=r.type||"fqc";
  const m = { id:r.id, type, updatedAt:r.updatedAt||Date.now(),
           itemNo:(f.itemNo||"").trim(), po:(f.po||"").trim(),
           /* the lab groups by the day the sample was tested, which is not the
              day the row was last edited; blank for fqc, which has no such field */
           testDate:(f.testDate||"").trim(),
           syncedAt:r.syncedAt||0,
           /* 记录表要把未提交的置灰。放进索引，上色就不用去读全量记录 */
           locked:r.locked?1:0,
           photoPending:Object.keys(r.photoOps||{}).length };
  /* 各板块记录表、数据分析要的字段，见各「xx-板块规则」的 index */
  const rule=typeRule(type);
  if(rule.index) rule.index(m, r, f);
  /* 提交了、服务器还没收到（见「同步-待上传」）。旧索引行没有这个键 = 已收到，不用重算 */
  if(r.locked && !recSent(r)) m.lockWait=1;
  return m;
}
/* report and its index row are written in ONE transaction so they cannot drift */
const dbPut = r => { let m; const put=()=>tx([STORE,META],"readwrite", t=>{
  t.objectStore(STORE).put(r); t.objectStore(META).put(m=metaOf(r));
}); return put().catch(async e=>{
  /* 带照片的写不进去：照片读进内存、换成新的再写一次（见下） */
  if(!blobRetry(e, r)) throw e;
  await photosFresh(r, await dbGet(r.id).catch(()=>null)); return put();
}).then(x=>{ tabTell(r); upMark(r.id, m); return x; }); };
/* ── 带照片的记录写不进本机（2026-12-30）────────────────────────────
   用户：「提交和解除锁定传不上去，一直显示上传失败」。内容其实已经到了服务器，是服务器回「已存好」之后，把
   「传到了哪一版」写回本机那一步失败：这一步要把整条记录连照片重写一遍，照片是刚从库里读出来的那几张，
   有的浏览器（Safari 有先例，报 Error preparing Blob）不肯再写回去。写不回去，本机就一直当成没传，反复重传。
   办法：把每张照片读进内存、做成新的一份再写。读不出来的，先找另一处的同一张；服务器上有的去掉本机这份，下次打开
   重新下载；服务器上也没有的留着不动（写还是会失败，但不能替人把照片扔掉） */
const blobRetry=(e, r)=>!!r && !(e && e.name==="QuotaExceededError") && Object.values(r.photos||{}).some(b=>b instanceof Blob);
async function blobFresh(b){
  const buf=await (b.arrayBuffer ? b.arrayBuffer() : new Response(b).arrayBuffer());
  if(buf.byteLength!==b.size) throw new Error("short blob");
  return new Blob([buf], {type:b.type});
}
/* 把 r 里的照片都换成内存里的新的一份。also = 同一条记录的另一份（屏幕上的 / 库里的） */
async function photosFresh(r, also){
  for(const s of Object.keys(r.photos||{})){
    const b=r.photos[s]; if(!(b instanceof Blob)) continue;
    const c=((also||{}).photos||{})[s];
    let n=null; try{ n=await blobFresh(b); }catch(e){ if(c instanceof Blob && c.size===b.size) try{ n=await blobFresh(c); }catch(x){} }
    if(r.photos[s]!==b) continue;                 /* 读的这一会儿里换过图了 */
    if(n) r.photos[s]=n;
    else if(!(r.photoOps||{})[s] && ((r.serverPhotos||{})[s] || (r.photoAt||{})[s]>0)){ delete r.photos[s]; if(r.photoAt) delete r.photoAt[s]; r.photosChecked=false; }
  }
}
/* 照片换了几次也写不回去（存储满了等）：至少在索引行上记下服务器收到了哪一版。索引行不带照片，写得进去；待上传的
   条数、要不要再传都看它。kept 在记录本身写成功的那一次自己消失。回 true = 记下了 */
async function metaKeep(rec, at, wait){
  let done=false;
  await tx(META,"readwrite", t=>{ const st=t.objectStore(META), g=st.get(rec.id);
    g.onsuccess=()=>{ const m=g.result; if(!m || at<(m.syncedAt||0)) return; m.syncedAt=m.kept=at; m.photoPending=wait; if(rec.locked && at>=rec.locked) delete m.lockWait; st.put(m); done=true; }; });
  if(done) tabTell(rec);
  return done;
}
/* 从库里读出来的记录，传到哪一版以索引行为准（见 metaKeep） */
async function keptFix(rec){
  if(!rec) return rec;
  const m=await tx(META,"readonly", t=>t.objectStore(META).get(rec.id)).catch(()=>null);
  if(m && m.kept>(rec.syncedAt||0) && m.kept<=(rec.updatedAt||0)) rec.syncedAt=m.kept;
  return rec;
}
const dbDelete = id => tx([STORE,META],"readwrite", t=>{
  t.objectStore(STORE).delete(id); t.objectStore(META).delete(id);
}).then(()=>{ tabTell({id}); upMark(id, null); });
/* ── 保存（各板块共用，2026-12-23）──────────────────────────────────
   改一下等 400~500ms 再写库。原来每个板块各写一份，计时器到点时存的是「那一刻开着的那条」——
   改完（或提交并锁定后）马上切到另一条，存下来的是新开的这条，刚才的改动就没了。
   现在记住**改的是哪一条**，切换记录前（recRead）、收到别人的版本前、页面切到后台时先写进库。
   写库失败的留在 SAVE_PEND 里重试，切走再切回来看到的还是没存下来的那份。 */
const SAVE_PEND=new Map();              /* 记录id -> {rec, after, timer, ver, tries, done} */
const savePending = id => SAVE_PEND.has(id);
/* 上一次写库失败了、还没补上："full" = 存储空间满，"retry" = 会自动重试；没失败是空串 */
const saveFailed = id => { const p=SAVE_PEND.get(id); return p && p.tries>0 ? (p.full?"full":"retry") : ""; };
function saveSoon(rec, ms, after){
  const p=SAVE_PEND.get(rec.id) || { ver:0, tries:0, done:[] };
  clearTimeout(p.timer);
  p.rec=rec; p.after=after; p.ver++; p.tries=0;
  if(WHO) rec.who=WHO.username; else delete rec.who;      /* 谁在这台设备上改的，只存本机；换人登录后才上传的靠它记对人 */
  SAVE_PEND.set(rec.id, p);
  return new Promise(res=>{ p.done.push(res); p.timer=setTimeout(()=>saveRun(rec.id), ms); });
}
/* 立刻写。回 true = 存进去了 */
async function saveRun(id){
  const p=SAVE_PEND.get(id); if(!p) return true;
  clearTimeout(p.timer);
  const rec=p.rec, after=p.after, ver=p.ver, done=p.done; p.done=[];
  let ok=true;
  try{ await dbPut(rec); }
  catch(e){
    ok=false; console.error("save", e);
    toast(tr(e && e.name==="QuotaExceededError" ? "保存失败，存储空间可能已满" : "保存失败，将自动重试"));
    p.full=!!(e && e.name==="QuotaExceededError");
    if(SAVE_PEND.get(id)===p && p.ver===ver && ++p.tries<=5) p.timer=setTimeout(()=>saveRun(id), 3000*p.tries);
  }
  if(ok){
    if(SAVE_PEND.get(id)===p && p.ver===ver) SAVE_PEND.delete(id);
    tabTell(rec);
    try{ Promise.resolve(after && after()).catch(e=>console.error("save after", e)); }catch(e){ console.error("save after", e); }
  }
  done.forEach(f=>f(ok));
  return ok;
}
/* 把还没写的先写进库；不给 id 就是全部 */
const saveFlush = id => id ? saveRun(id) : Promise.all([...SAVE_PEND.keys()].map(saveRun));
function saveDrop(id){ const p=SAVE_PEND.get(id); if(!p) return; clearTimeout(p.timer); SAVE_PEND.delete(id); p.done.forEach(f=>f(false)); }
/* 打开一条记录都走这里：先把没写完的写进库再读 */
async function recRead(id){
  await saveFlush();
  const p=SAVE_PEND.get(id);
  return p ? p.rec : keptFix(await dbGet(id));
}
/* 改动时间：一定比手里这一版晚。设备的钟比上一个保存的人慢时，直接用 Date.now() 会比服务器那版还早，
   推上去被当成旧版盖掉。例外：手里这版的时间明显超前（钟快过、后来校准了），不能接着往上加 */
function recStamp(rec){
  const now=Date.now(), s=rec.syncedAt||0, u=rec.updatedAt||0;
  return Math.max(now, s+1, u<=Math.max(now,s)+3e5 ? u+1 : 0);
}
/* 同一个浏览器开了两个标签页：一边存了，另一边开着同一条的跟着重读，不然它再一存就把这边的盖掉 */
let TAB_CH=null;
try{ if(typeof BroadcastChannel==="function"){ TAB_CH=new BroadcastChannel("qc-rec"); TAB_CH.onmessage=e=>{ recCatchUp((e.data||{}).id).catch(()=>{}); tabRedraw(); }; } }catch(e){}
function tabTell(rec){ try{ if(TAB_CH) TAB_CH.postMessage({id:rec.id}); }catch(e){} }
/* 两个窗口共用一份本机数据：那边新建、修改、删除了，这边收到服务器通知时本机已经是新的，不会再重画 ——
   露着的记录表和首页在这里跟着画（2026-12-29）。攒一下再画，那边连着打字不会每次都画 */
let TAB_DRAW=0;
function tabRedraw(){
  if(TAB_DRAW) return;
  TAB_DRAW=setTimeout(async()=>{ TAB_DRAW=0;
    try{ for(const b of RULES) if(b.redraw && b.box && !$(b.box).hidden) await b.redraw({list:true}); await refreshHomeIfVisible(); refreshPending(); }catch(e){ console.error("tabRedraw", e); }
  }, 600);
}
/* 现在开着、库里换过了要跟着重读的那几条（板块规则里写了 reopen 的；处理单不在内，它自己跟，见 ncAfterSync） */
const reopenRecs = () => RULES.map(b=>b.reopen && b.open()).filter(Boolean);
async function recCatchUp(id){
  if(id===IPQC_CAT_ID) return ipqcCatCatch();      /* 工序设置没有「正开着的那条」，换的是全站的选项 */
  const o=reopenRecs().find(x=>x.id===id);
  if(!o || savePending(id)) return;
  const m=await tx(META,"readonly", t=>t.objectStore(META).get(id));
  if(m && (m.updatedAt||0)>(o.updatedAt||0)) await recReopen(id);
}
/* 库里这条换过了，屏幕上正开着的跟着重读。还有没写完的改动就不动 */
async function recReopen(id){
  if(savePending(id)) return;
  const rec=await keptFix(await dbGet(id));
  if(!rec || savePending(id)) return;
  for(const b of RULES) if(b.reopen && (b.open()||{}).id===id) await b.reopen(rec);
}
/* 切到后台 / 关页面：等不到计时器了，马上写 */
document.addEventListener("visibilitychange",()=>{
  if(document.hidden) saveFlush();
  else{ reopenRecs().forEach(o=>{ if(o.id) recCatchUp(o.id).catch(()=>{}); }); ipqcCatCatch().catch(()=>{}); }
});
window.addEventListener("pagehide",()=>{ saveFlush(); });
/* ── meta 索引的版本 ──────────────────────────────────────────────────
   记录表 / 数据分析读的都是这张轻量索引，里面的 verdict、bad、podi 这些是
   **保存那一刻**由 metaOf() 算出来的派生值。所以只要 metaOf 的推导变了，
   已经躺在各台设备上的索引行就成了旧口径 —— 记录本身没变，永远不会重算。

   真实事故（2026-08-13）：来料检验 8/10 的一条记录，厚度四排里三排 reject，
   电脑上显示不合格、**手机上显示合格**。因为那台手机的索引行是在 8/10
   "一个检查项可以记多排"之前写的，老 iqcVerdict 读 x.result（新形状里没有）
   判不出 reject。之前三次同族问题都是靠一次性回填函数补的，各自还带着
   "已经有这个字段就跳过"的自限条件，早跑过的设备补不到。

   **以后改 metaOf 里任何一处推导，就把 META_VER 加 1。** 开机对不上就整表
   重算一遍，不用再写一次性回填。重算只写索引、不碰记录本身，也不动
   updatedAt/syncedAt，所以不会引起任何同步。 */
const META_VER = 15;   /* 15: 阻燃的判定算上观察项，阻燃 / 实验室的 meta 加了 rptNo（报告编号）／14: 阻燃的 meta 加了 ftKind（测试类别）／13: 压缩恢复测试的 meta 加了 cr（各阶段恢复率、压陷比、存放条件、允许值，数据分析）／12: 流程设置（ncrcfg）的 meta 加了 cfg（内容在不在）／11: 不合格处理单（ncr）的 meta 加了 nc（单号、来源、状态）／10: 来料的 meta 加了 name（物料名称）、spc（每个量测项的批均值，SPC 控制图）／9: 成品的 meta 加了 nw（净重，SPC 控制图）／8: 阻燃 / 测试三个板块的 meta 加了 retainId（留样编号）／7: 实验室的 meta 加了 ymd（批号日期）、model（品号）／6: 成品的 meta 加了 ngItems（判拒收的检查项）／5: 成品的 meta 加了 hard（软硬度）／4: 制程检验的 meta 加了 shift（班次）／3: meta 加了 locked（提交锁定） */
const META_VER_KEY = "qc-meta-ver";

/* 只重写索引行，不重写记录 —— 记录里带着照片 Blob，1400 条全 put 一遍又慢
   又费。用游标一条条过，处理完就丢，不在内存里攒。 */
function rebuildMeta(){
  return tx([STORE,META],"readwrite", t=>{
    const store=t.objectStore(STORE), meta=t.objectStore(META);
    meta.clear();
    store.openCursor().onsuccess = e => {
      const c=e.target.result;
      if(!c) return;                 /* 走完了；事务的 oncomplete 会兑现 promise */
      const r=c.value;
      if(r){ r.type=r.type||"fqc"; meta.put(metaOf(r)); }
      c.continue();
    };
    /* 不返回任何东西：tx() 只在返回值像 IDBRequest 时才去取 .result */
  });
}
/* first run after the upgrade: build index rows for reports saved earlier */
async function ensureMeta(){
  let ver=null;
  try{ ver=localStorage.getItem(META_VER_KEY); }catch(e){}
  let m=await metaAll();
  if(m.length && ver===String(META_VER)) return m;
  if(!m.length){
    const all=await dbAll();
    if(!all.length){
      try{ localStorage.setItem(META_VER_KEY,String(META_VER)); }catch(e){}
      return [];
    }
    for(const r of all){ r.type=r.type||"fqc"; await dbPut(r); }
  }else{
    /* 版本对不上：整表按当前的 metaOf 重算 */
    try{ await rebuildMeta(); }catch(e){}
  }
  try{ localStorage.setItem(META_VER_KEY,String(META_VER)); }catch(e){}
  return await metaAll();
}

