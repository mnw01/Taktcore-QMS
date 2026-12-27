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
    let out; try{ out=fn(t); }catch(e){ rej(e); return; }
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
    t.onerror=()=>{ lost(t.error); rej(t.error); };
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
  try{ toast(tr("存储空间不足，没有保存，请清理手机空间")); }catch(e){}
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
  /* the fqc record table (#frec) needs verdict/inspDate/inspector to list
     pass/fail without opening every report — keeping them on the lightweight
     meta row is what makes that list-building not have to pull every report's
     photo blobs into memory just to render a table of who passed */
  if(type==="fqc"){
    m.inspDate=(f.inspDate||"").trim();
    m.inspector=(f.inspector||"").trim();
    m.verdict=(r.checks||{}).verdict||"accept";
    m.desc=(f.desc||"").trim();
    m.mattress=(f.mattress||"").trim();
    m.hard=(f.hard||"").trim();    /* 软硬度：数据分析的「软硬度分布」要它 */
    m.nw=(f.nw||"").trim();        /* 净重：数据分析的 SPC 控制图要它（2026-12-19） */
    /* 判了拒收的检查项（pk1…fa9）：数据分析的「不合格项分析」要它 */
    m.ngItems=FQC_ITEM_KEYS.filter(k=>(r.checks||{})[k]==="reject");
  }
  /* 实验室记录表按**批号里的日期**归月、品号下拉要列全部品号 —— 这两样进索引，
     打开记录表就只用读日期范围里的那几批，不用把一千多批全读一遍 */
  if(type==="lab"){
    m.ymd=String((r.lab||{}).ymd||"");
    m.model=(r.lab||{}).model||"";
  }
  /* #irec (来料检验记录表) needs the same list-without-opening-every-report
     shape as #frec — date/inspector/verdict live on the meta row */
  if(type==="iqc"){
    m.date=(f.date||"").trim();
    m.inspector=(f.inspector||"").trim();
    m.cat=(f.cat||"").trim();
    m.verdict=iqcVerdict(r);
    m.override=(r.iqc||{}).override||"";
    /* SPC 控制图（2026-12-19）：物料名称 + 每个量测项一批一个数（见 iqcSpcSum），
       数据分析画图就不用逐条读整条记录 */
    m.name=(f.name||"").trim();
    m.spc=iqcSpcSum(r);
  }
  /* 制程检验记录表要显示检查数量/不良数量/不良率，数据分析也先用 meta 初筛，
     所以这几个数进索引；bad 是明细里 n 的合计，metaOf 顺手算一次。 */
  if(type==="ipqc"){
    m.date=(f.date||"").trim();
    m.shift=(f.shift||"").trim();
    m.ws=(f.ws||"").trim();
    m.proc=(f.proc||"").trim();
    m.qty=(f.qty||"").trim();
    m.bad=ipqcBad(r);
    m.inspector=(f.inspector||"").trim();
  }
  /* 装柜检验记录表按柜号/PO列、按装柜日期筛，判定要能直接从索引读出来。
     podi 是从货物明细里的 PO/DI 去重拼出来的（一个柜通常一个 PO，偶尔几个），
     柜选择器和记录表第一列都用它，所以要进索引。 */
  if(type==="oqc"){
    m.container=(f.container||"").trim();
    m.seal=(f.seal||"").trim();
    m.podi=(f.podi||"").trim();
    m.date=(f.date||"").trim();
    m.inspector=(f.inspector||"").trim();
    m.verdict=oqcVerdict(r);
    m.override=(r.oqc||{}).override||"";
  }
  if(type==="cfr1633"){
    m.productType=(f.productType||"").trim();
    m.sku=(f.sku||"").trim();
    m.testDate=(f.testDate||"").trim();
    m.videoNo=(f.videoNo||"").trim();
    m.prodDate=(f.prodDate||"").trim();
    m.craft=(f.craft||"").trim();
    m.phrr=(f.phrr||"").trim();
    m.thr=(f.thr||"").trim();
    m.remark=(f.remark||"").trim();
    m.result=(f.result||"").trim();
    m.inspector=(f.inspector||"").trim();
    m.ftVerdict=ftVerdict(r);
    m.retainId=(f.retainId||"").trim();   /* 留样清单靠它算「这件做过什么」 */
  }
  /* 滚压测试：记录表要的品号 / 客户 / 结论等，见 rlMeta */
  if(ROLL_SPEC[type]) rlMeta(m, r);
  /* 不合格处理单：来源记录（检验记录表「处理」列靠它对上）和状态 */
  if(type==="ncr"){
    const t=r.ncr||{};
    m.nc={ no:t.no||"", src:t.src||"", srcId:t.srcId||"", st:t.status||"", cur:t.cur||0 };
  }
  if(type==="ncrcfg") m.cfg=r.ncrcfg?1:0;      /* 流程设置的内容在不在，见 pullAll 的 hollow */
  return m;
}
/* report and its index row are written in ONE transaction so they cannot drift */
const dbPut = r => tx([STORE,META],"readwrite", t=>{
  t.objectStore(STORE).put(r); t.objectStore(META).put(metaOf(r));
});
const dbDelete = id => tx([STORE,META],"readwrite", t=>{
  t.objectStore(STORE).delete(id); t.objectStore(META).delete(id);
});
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
  return p ? p.rec : dbGet(id);
}
/* 改动时间：一定比手里这一版晚。设备的钟比上一个保存的人慢时，直接用 Date.now() 会比服务器那版还早，
   推上去被当成旧版盖掉。例外：手里这版的时间明显超前（钟快过、后来校准了），不能接着往上加 */
function recStamp(rec){
  const now=Date.now(), s=rec.syncedAt||0, u=rec.updatedAt||0;
  return Math.max(now, s+1, u<=Math.max(now,s)+3e5 ? u+1 : 0);
}
/* 同一个浏览器开了两个标签页：一边存了，另一边开着同一条的跟着重读，不然它再一存就把这边的盖掉 */
let TAB_CH=null;
try{ if(typeof BroadcastChannel==="function"){ TAB_CH=new BroadcastChannel("qc-rec"); TAB_CH.onmessage=e=>{ recCatchUp((e.data||{}).id).catch(()=>{}); }; } }catch(e){}
function tabTell(rec){ try{ if(TAB_CH) TAB_CH.postMessage({id:rec.id}); }catch(e){} }
async function recCatchUp(id){
  const o=[R,LR,IR,PR,OR,FT,RL].find(x=>x && x.id===id);
  if(!o || savePending(id)) return;
  const m=await tx(META,"readonly", t=>t.objectStore(META).get(id));
  if(m && (m.updatedAt||0)>(o.updatedAt||0)) await recReopen(id);
}
/* 库里这条换过了，屏幕上正开着的跟着重读。还有没写完的改动就不动 */
async function recReopen(id){
  if(savePending(id)) return;
  const rec=await dbGet(id);
  if(!rec || savePending(id)) return;
  if(R && R.id===id){ R=rec; relabel(); paintAll(); }
  if(!$("#lab").hidden  && LR && LR.id===id) await labLoad(id);
  if(!$("#iqc").hidden  && IR && IR.id===id) await iqcLoad(id);
  if(!$("#ipqc").hidden && PR && PR.id===id) await ipqcLoad(id);
  if(!$("#oqc").hidden  && OR && OR.id===id) await oqcLoad(id);
  if(!$("#cfr1633").hidden && FT && FT.id===id) await ftLoad(id);
  if(!$("#roll").hidden && RL && RL.id===id) await rlLoad(id);
}
/* 切到后台 / 关页面：等不到计时器了，马上写 */
document.addEventListener("visibilitychange",()=>{
  if(document.hidden) saveFlush();
  else [R,LR,IR,PR,OR,FT,RL].forEach(o=>{ if(o && o.id) recCatchUp(o.id).catch(()=>{}); });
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
const META_VER = 13;   /* 13: 压缩恢复测试的 meta 加了 cr（各阶段恢复率、压陷比、存放条件、允许值，数据分析）／12: 流程设置（ncrcfg）的 meta 加了 cfg（内容在不在）／11: 不合格处理单（ncr）的 meta 加了 nc（单号、来源、状态）／10: 来料的 meta 加了 name（物料名称）、spc（每个量测项的批均值，SPC 控制图）／9: 成品的 meta 加了 nw（净重，SPC 控制图）／8: 阻燃 / 测试三个板块的 meta 加了 retainId（留样编号）／7: 实验室的 meta 加了 ymd（批号日期）、model（品号）／6: 成品的 meta 加了 ngItems（判拒收的检查项）／5: 成品的 meta 加了 hard（软硬度）／4: 制程检验的 meta 加了 shift（班次）／3: meta 加了 locked（提交锁定） */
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

