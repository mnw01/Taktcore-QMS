let syncTimer=null;
/* 改完多久推云端。注意这个计时器每次保存都会重置，所以连续录入时它一直
   往后顺延 —— 真正的上限是下面那个 60 秒轮询，不是这个数。
   它管的也不是"存没存住"：本地写盘和「已保存」都在各板块 400ms 的保存防抖里
   完成了，这里只决定云徽标什么时候清。
   每次开火都跟一次 pullAll，而 /api/index 是全表扫描（没有增量游标），
   2026-09-03 时库里 2960 条。所以这个数往小调，代价是索引全表读成倍增加，
   换来的却是别人早看到一点点 —— 而"别人多久看见"由 60 秒轮询决定。
   这个数是"端到端 2.0 秒"倒推出来的：前面串着一层保存防抖，五个板块 400ms，
   所以 1600；成品的是 500ms，它在 save() 里单独传 1500。两处要一起改，
   只动一个就会一快一慢（用户 2026-09-03 要的是填完 2 秒整）。
   再往下调之前先跑 wrangler d1 insights 看当下谁在烧。 */
function scheduleSync(delay=1600){
  if(!SYNC.enabled) return;
  clearTimeout(syncTimer);
  /* 触发后要置空：切走时那个"有没有待推的同步"判断读的就是它，
     不置空的话第一次排过之后它永远是真，每次切后台都会白打一枪全量拉取。 */
  syncTimer=setTimeout(()=>{ syncTimer=null; syncSoon(); }, delay);
}

/* 推送输掉的记录：本地这次改动已经被服务端那份覆盖掉了。先收集，等这轮同步
   跑完统一报一次 —— 一次输五条就弹五个 toast 是没法看的。 */
let LOST=[];
/* 这台设备的时间比服务器差多少（毫秒，快是正的、慢是负的），5 分钟以内算准，记 0（用户 2026-12-30：「快了慢了都提示不准确」）。
   每次读索引都比（fetchIndex），服务端因为时间超前拒收时也比（pushOne）。now = 服务器处理那一刻，落在请求发出（t0）
   和收完（t1）之间：发出时就已经比它晚 = 快了，收完了还比它早 = 慢了 —— 网络慢不会误报。 */
let CLOCK_OFF=0, CLOCK_TOLD=0;
function clockCheck(t0, now, t1){
  if(!now) return;
  CLOCK_OFF = t0-now>3e5 ? t0-now : now-t1>3e5 ? t1-now : 0;
  if(!CLOCK_OFF) CLOCK_TOLD=0;
}
function clockMsg(){
  const ms=Math.abs(CLOCK_OFF), fast=CLOCK_OFF>0;
  /* 超过一天就说「N 天 N 小时」—— 现场那台快了 44 小时，直接写「44 小时」
     看的人还得自己换算。 */
  const d=Math.floor(ms/86400000), h=Math.floor(ms%86400000/3600000), m=Math.round(ms/60000);
  const en=(n,w)=>n+" "+w+(n===1?"":"s");
  const amt = LANG==="en"
            ? (d>=1 ? en(d,"day")+(h?" "+en(h,"hour"):"") : ms>=3600000 ? en(Math.round(ms/3600000),"hour") : en(m,"minute"))
            : d>=1 ? (d+" "+tr("天")+(h?" "+h+" "+tr("小时"):""))
            : ms>=3600000 ? Math.round(ms/3600000)+" "+tr("小时")
            : m+" "+tr("分钟");
  /* 说清四件事：谁的问题（这台设备）、错多少、后果、怎么修。
     不提"时间戳""同步冲突"这类词 —— 看到它的是现场 QC。
     也要讲明数据没丢，不然人家会重新输一遍。 */
  return fast
    ? L3("本设备时间不准确，比标准时间快 "+amt+"。记录暂时无法上传，内容已保存在本设备。请将日期和时间设置为自动同步，更正后将自动上传。",
         "Waktu perangkat ini tidak tepat, lebih cepat "+amt+" dari waktu standar. Catatan belum dapat dikirim dan tersimpan di perangkat ini. Atur tanggal dan waktu ke otomatis; setelah benar, catatan akan terkirim otomatis.",
         "This device's time is incorrect: "+amt+" ahead of standard time. Records can't be uploaded for now and are saved on this device. Set the date and time to automatic; they will upload once the time is correct.")
    : L3("本设备时间不准确，比标准时间慢 "+amt+"。记录可以上传，但保存的时间会有偏差。请将日期和时间设置为自动同步。",
         "Waktu perangkat ini tidak tepat, lebih lambat "+amt+" dari waktu standar. Catatan tetap dapat dikirim, tetapi waktu yang tersimpan tidak tepat. Atur tanggal dan waktu ke otomatis.",
         "This device's time is incorrect: "+amt+" behind standard time. Records can still be uploaded, but the saved times will be wrong. Set the date and time to automatic.");
}
/* 没更正就每 10 分钟提醒一次；点同步按钮随时能看到（syncTap） */
function reportClock(){
  if(!CLOCK_OFF || (CLOCK_TOLD && Math.abs(Date.now()-CLOCK_TOLD)<600000)) return;
  CLOCK_TOLD=Date.now();
  if(!SYNC_BOX) toast(clockMsg(), 12000);      /* 清单开着，里面已经写了 */
}
function reportLost(){
  const lost=LOST; LOST=[];
  if(!lost.length) return;
  /* why → 说给现场看的话。原来是三个平行 filter，最后一个用「既不是 A 也不是 B」
     兜底 —— 每加一种原因都得改两处，忘了改的话新原因会被套上「已被其他人修改」，
     既不对又足够吓人让人重录一遍。改成一张表，加一种就加一行。 */
  const LOST_MSG={
    locked:"已提交锁定，刚才的修改未保存，需由管理员解除锁定。",
    photo :"有照片上传失败（可能文件过大），已跳过，记录已保存。",
    revived:"已在其他设备上删除，因本设备有未上传的内容，已重新保存。",
    ...Object.assign({}, ...RULES.map(b=>b.lost)),
    race  :"已被其他人修改，刚才的修改未保存，当前显示的是最新版本。"
  };
  const who=a=>(a.length===1 && a[0].name) ? (LATIN ? '"'+a[0].name+'"' : "「"+a[0].name+"」")
    : LANG==="en" ? a.length+(a.length===1?" record":" records") : a.length+" "+tr("条记录");
  const parts=[];
  Object.keys(LOST_MSG).forEach(k=>{
    const g=lost.filter(x=>(LOST_MSG[x.why] ? x.why : "race")===k);
    if(!g.length) return;
    let m=tr(LOST_MSG[k]);
    if(LANG==="en" && g.length>1) m=m.replace(/^ was /," were ");
    parts.push(who(g)+m);
  });
  SYNC.told=Date.now(); toast(parts.join(P_SP), 8000);
}

let syncInflight=null;
/* Returns the in-flight run when one is already going, so a second caller
   awaits the real work instead of getting an instant no-op resolve. */
function syncNow(){
  if(!SYNC.enabled) return Promise.resolve();
  if(syncInflight) return syncInflight;
  syncInflight = runSync().finally(()=>{ syncInflight=null; moveMaybe().catch(()=>{}); });
  return syncInflight;
}
/* 本机有改动要传时用这个，不直接用 syncNow。正在跑的那一轮在开始时就把待推列表读完了，不含刚才这次改动，
   syncNow 又只会把那一轮原样返回 —— 改动就停在「1 条待同步」，要等下一次同步才发（连着通道时定时同步
   是 10 分钟一次，2026-12-22 实测 78 秒后仍没发）。所以等它结束马上再跑一轮；等的时候再来几次也只补一轮。
   结束后可能又被通知通道那边的拉取占住（它只拉不推），所以是再问一次自己，不是直接 syncNow。 */
let syncAgain=false;
function syncSoon(){
  if(!syncInflight){ syncNow(); return; }
  if(syncAgain) return;
  syncAgain=true;
  const next=()=>{ syncAgain=false; syncSoon(); };
  syncInflight.then(next,next);
}

/* ── 换域名（用户 2026-12-20：系统换到 https://prestova.app，见 worker.js「换域名」）──────────
   旧地址 qc.prestova.workers.dev 还开着。在旧地址打开的页面，每轮同步结束后看一次：
     · 本机还有没上传的记录（「N 条待同步」）→ 不跳，提示一次，等下一轮传完再看；
     · 同步出错 / 离线 → 不跳；
     · 都传完了 → 问一下新地址的 /api/health，通了才跳；新地址还没通就照常在旧地址用。
   **为什么一定要先传完**：浏览器的本机数据按网址隔离，新地址读不到旧地址存的记录和照片，
   没传上去就跳，等于把它们丢在旧地址里。
   跳的时机跟「发新版自动刷新」一样不打断人（updSafe：首页、没弹窗、焦点不在输入框）；
   刚打开页面的第一轮除外 —— 那时还没人动过任何东西。页面在后台（拍照中）不跳。
   跳的时候把语言、深浅色、侧边栏收起这几项设置和当前板块带过去（# 后面的 qcmv=，脚本最前面读）。
   MOVE_FROM / MOVE_TO 跟 worker.js 里的一致，test.mjs 核对。 */
const MOVE_FROM="qc.prestova.workers.dev", MOVE_TO="https://prestova.app";
let moveFirst=true, moveTold=false, moveBusy=false;
async function moveMaybe(){
  if(location.hostname!==MOVE_FROM || moveBusy) return;
  const first=moveFirst; moveFirst=false;
  if(!SYNC.enabled || SYNC.err || !navigator.onLine) return;
  if(SYNC.pending){
    if(!moveTold){ moveTold=true;
      toast(tr("系统已换到新地址")+" prestova.app"+tr("。本机还有")+" "+SYNC.pending+" "+tr("条记录没上传，上传完成后会自动转过去，请保持联网。"), 12000); }
    return;
  }
  if(document.hidden || (!first && !updSafe())) return;
  moveBusy=true;
  try{
    let ok=false;
    try{
      const r=await fetch(MOVE_TO+"/api/health",{cache:"no-store",credentials:"omit"});
      ok = r.ok && ((await r.json())||{}).app==="prestova-qc";
    }catch(e){}
    if(!ok) return;
    /* 问新地址那一下的工夫里又改了一条（保存防抖落盘、排上了推送）？再核对一遍本机，有就下一轮再说 */
    await refreshPending();
    if(SYNC.pending || syncTimer || syncInflight) return;
    const o={};
    ["qc-lang","qc-gate-lang","qc-theme","qc-side-mini"].forEach(k=>{ try{ const v=localStorage.getItem(k); if(v!=null) o[k]=v; }catch(e){} });
    if(/^#\/[A-Za-z0-9_\/-]{0,80}$/.test(location.hash)) o.r=location.hash;
    location.replace(MOVE_TO+"/#qcmv="+encodeURIComponent(JSON.stringify(o)));
  }finally{ moveBusy=false; }
}

/* 本机改过、还没传上去的（m = 索引行） */
const unsent = m => (m.updatedAt||0)!==(m.syncedAt||0) || !!m.photoPending;
/* 现在登录的人能不能传这一类：观察者只能传板块规则里写了 viewer 的，而且要是个人账号，原因见 runSync 里那段 */
const maySend = m => !isViewer() || !!(WHO && typeRule(m.type).viewer);
/* 这一轮没传上去的记录：编号 → 原因（WHY_TX 的键）。只记这一轮，下一轮重新记 */
const PUSH_WHY=new Map();
/* 一次失败属于哪一种（用户 2026-12-30：断网、连接失败、服务器异常分开写）：
     net = 没连上（超时、要登录的路由器、回来的不是本系统的内容）· srv = 服务器回了错误 ·
     no = 这一条服务器不收 · local = 本机自己出的错（读不了本机数据之类） */
function failWhy(e){
  const st=(e && e.status)||0;
  if(st) return st>=500 || st===408 || st===429 ? "srv" : "no";
  return e && (e.net || e.noBackend) ? "net" : "local";
}
async function runSync(){
  if(!navigator.onLine) return refreshPending();      /* 断网也要数一遍：刚改的那条马上计入「N 条待同步」 */
  if(whoSwapped()) return;      /* 另一个窗口换了人登录：不能拿他的名义传这边的 */
  SYNC.busy=true; SYNC.err=null; paintSync();
  try{
    const rows = await metaAll();
    let stuck=0; PUSH_WHY.clear();
    /* ⚠ 观察者一条都不推。**这不是省流量，是防丢数据**：
       服务端对 viewer 的任何非 GET 一律 403，而 pushOne 那边把 403 解释成
       「这条被锁了 / 只有管理员能写」——「本地这次修改赢不了」，于是**拉服务端
       那份把本地覆盖掉**，还弹一句「已被提交锁定」。那个判断写在 viewer 这个
       角色存在之前，它只知道 403 的两种成因，不知道第三种。
       后果是真的：车间共用平板上 QC 离线填了几条还没推上去，换人用观察者身份
       登进来，那几条就被服务端的旧版盖掉了，提示还说得像是被谁锁了。
       观察者本来也没有什么可推的（能写的入口全关了），直接不进这一段。 */
    /* 例外（2026-12-21）：个人观察者账号（采购 / 仓库 / 财务）能填不合格处理单，服务端给处理单开了口子
       （worker.js viewerNcrWrite），所以这一种照推。共用观察者口令登进来的（没有 WHO）照旧一条不推。 */
    const dirty = rows.filter(m=>maySend(m) && unsent(m));
    const toPush=[];
    for(const m of dirty){
      /* The server rejects ids outside SAFE_ID with 400. A rejected push used
         to throw out of this loop, so ONE unsyncable row stopped every other
         report from syncing — including fqc's. Skip it, count it, carry on. */
      if(!SAFE_ID.test(m.id)){ stuck++; PUSH_WHY.set(m.id,"no"); continue; }
      toPush.push(m.id);
    }
    const pushed = await withPool(toPush, SYNC_CONCURRENCY, async id=>{
      if(SYNC.err==="auth") return;      /* session already gone — stop hammering it */
      const rec = await dbGet(id);
      if(!rec) return;
      await pushOne(rec);
    });
    if(SYNC.err==="auth") throw new Error("unauthorized");   /* session gone — the reload handles it */
    pushed.forEach((r,i)=>{ if(!r.ok){ stuck++; PUSH_WHY.set(toPush[i], failWhy(r.error)); } });
    SYNC.stuck=stuck;
    SYNC.miss=(await pullAll()).failed;      /* 有记录没拉下来：状态变红、每分钟再试 */
    SYNC.at=Date.now(); SYNC.probed=true;
  }catch(e){
    /* 三种失败必须分开处理：
         · 401                 —— 会话过期，重载回口令页
         · **真的没有后端**    —— fetch 本身抛异常（把 HTML 当文件打开、
                                  artifact 副本），或者路由 404。这种才该
                                  彻底关掉同步、把徽标藏起来。
         · **后端在，但这次失败** —— D1 日额度用完是 500、Worker 冷启动超时、
                                  网关抖一下。必须继续重试，而且**要让人看见**。

       原来这里只看"有没有成功同步过一次"，把后两种混在了一起：额度用完的
       时段里**新打开**页面 → 第一次同步就 500 → 判定成"没有后端" →
       SYNC.enabled=false → 徽标直接隐藏、整个会话不再尝试、也没有任何提示。
       人照常录入（本地存得住），但一条都推不上去，要等到有人想起来刷新页面。
       怎么把三者分开见下面那三条判据 —— 全是静态事实，不再从「这次失败了」反推。 */
    const st=(e && e.status) ? String(e.status) : undefined;
    /* 三条判据，全是**静态事实**，没有一条是从「这次失败了」反推的：
         · NO_BACKEND   —— 这份 HTML 被当文件打开（单机副本）
         · 404          —— 宿主根本没有 /api/* 这些路由
         · e.noBackend  —— 响应体不是 JSON（宿主对任何路径都回应用 HTML）
       其余一律算「后端在，但这次没打通」：超时、门户认证、DNS 解不开、TLS 握手
       失败、500、网关抖一下 —— 徽标点亮报错，下一轮重试。
       原来写的是「没有状态码就算没有后端」（超时单独摘了出去），于是门户认证、
       DNS、握手失败那一整类 —— fetch 抛的都是同一个 TypeError —— 全被误判成没有
       后端。命中窗口正是 !SYNC.probed：车间平板早上打开、网还没稳的那一次。 */
    const noBackend = NO_BACKEND || st==="404" || !!(e && e.noBackend);
    if(SYNC.err==="auth"){
      toast(tr("会话已过期，正在重新加载"));
      setTimeout(()=>location.reload(), 1200);
    }else if(!SYNC.probed && noBackend){
      SYNC.enabled=false;
    }else{
      const w=failWhy(e); SYNC.err = w==="no" ? "srv" : w;
    }
  }
  SYNC.busy=false;
  /* 提示条只有一个：这一轮有改动没保存上，先说这个，时间不准下一轮再提醒 */
  if(LOST.length) reportLost(); else reportClock();   /* 设备时间不准的话，在这儿当场告诉拿着它的人 */
  await refreshPending();
  /* 不在首页时侧边栏角标也得跟着同步更新（在首页的话 renderHeat 会再算一遍，序号挡掉旧的） */
  if($("#home") && $("#home").hidden) sideNgRefresh().catch(()=>{});
  await refreshHomeIfVisible();
  syncedAll(true);
}
/* 同步或收到通知拉完以后，各板块自己还要做的（板块规则里的 synced）。pushed = 这一轮也推过本机的改动 */
function syncedAll(pushed){ RULES.forEach(b=>{ if(b.synced) b.synced(pushed); }); }

/* Any completed sync redraws the home screen — it may have pulled reports from
   another device, and the periodic pass has no other way to surface them. */
async function refreshHomeIfVisible(){
  if(!$("#home") || $("#home").hidden) return;
  try{ const rows=await metaAll(); renderCards(rows); renderRecent(rows); renderDash(rows).catch(e=>console.error("renderDash", e)); renderHeat(rows); }catch(e){}
  /* 公告也吃这一轮同步的结果。原来只有 showHome() 里做了这件事，而那只在
     「进首页」时跑一次 —— 人停在首页不动的话，别人刚发的公告数据同步下来了、
     角标却一直不亮，要切走再回来才看得见。而 60 秒轮询的**全部意义**就是
     「停在同一屏等别人的改动冒出来」。
     浮层开着就顺手重画一遍，否则新公告要关掉再开才看得到。 */
  try{
    const before=NOTICES.map(n=>n.id).join(",");
    await noticeLoad(); noticePaintBadge();
    /* 浮层开着才需要重画，而且**只在真的变了才画**。noticeRender 是整块
       innerHTML 重建，无条件每 60 秒来一次的话，**选中的文字会被清掉** ——
       想复制一条公告发出去，选好了等一会儿选区就没了（实测过：滚动位置倒是
       保得住，内容高度不变时浏览器不动 scrollTop，选区不然）。
       按 id 列表比对够了：公告只能发和删，不能改。 */
    if($("#ntcwrap") && !$("#ntcwrap").hidden && NOTICES.map(n=>n.id).join(",")!==before) noticeRender();
  }catch(e){}
}

async function refreshPending(){
  try{
    const rows=(await metaAll()).filter(unsent);
    SYNC.rows=rows; SYNC.pending=rows.length;
  }catch(e){ /* 读不出来就保持原来的数，别显示成「已同步」 */ }
  paintSync();
}

function paintSync(){
  RULES.forEach(b=>{ const n=b.badge && $(b.badge); if(n) paintSyncInto(n); });
  paintHomeSync(); paintSyncBox();
}
/* 实时同步中：连着通知通道（别人的修改会推过来）。其余状态（同步中、待上传、失败、离线）优先 */
const syncLive = () => HUB.open;
function syncLiveTip(){ const d=new Date(SYNC.at||Date.now()), p=n=>String(n).padStart(2,"0");
  return tr("实时同步中")+" · "+tr("最近一次全面核对")+" "+p(d.getHours())+":"+p(d.getMinutes()); }
/* 同步失败的三种（用户 2026-12-30 要分开写）：状态按钮上的短句、清单和提示里的整句 */
const ERR_TX={ net:()=>L3("服务器连接失败","Gagal terhubung ke server","Can't reach the server"),
               srv:()=>L3("服务器异常","Gangguan server","Server error"),
               local:()=>L3("本设备数据异常","Gangguan data di perangkat ini","Data error on this device") };
/* 没传上去的记录里，这一轮试过没成的 */
const failedRows = () => (SYNC.rows||[]).filter(m=>PUSH_WHY.has(m.id) && PUSH_WHY.get(m.id)!=="held");
/* 现在是哪一种状态，首页那颗和各板块顶栏共用：k = off 断网 / run 同步中 / bad 失败 / wait 待同步 / live 实时同步中 / ok 已同步；
   tx = 按钮上的字（w 原因、n 几条，两样都有时手机上只露 n），tip = 悬停提示 */
function syncState(){
  const n=SYNC.pending ? SYNC.pending+" "+tr("条待同步") : "", more=w=>({ tx:w+(n ? " · "+n : ""), w, n });
  if(!navigator.onLine) return { k:"off", ...more(L3("网络不可用","Tidak ada jaringan","No network")) };
  if(SYNC.busy) return { k:"run", tx:tr("同步中…") };
  if(ERR_TX[SYNC.err]) return { k:"bad", ...more(ERR_TX[SYNC.err]()) };
  if(SYNC.miss) return { k:"bad", ...more(L3("部分记录下载失败","Sebagian catatan gagal diunduh","Some records failed to download")) };
  if(n) return { k:failedRows().length ? "bad" : "wait", tx:n };
  /* 都同步好了：不写「已同步」（用户 2026-12-30），只留图标，说明在悬停提示里 */
  if(syncLive()) return { k:"live", tx:"", tip:syncLiveTip() };
  const d=new Date(SYNC.at||Date.now()), p=x=>String(x).padStart(2,"0");
  return { k:"ok", tx:"", tip:L3("最近一次同步","Sinkron terakhir","Last sync")+" "+p(d.getHours())+":"+p(d.getMinutes()) };
}
/* 首页顶栏那颗：只有图标，文字收进提示里；有没传上去的，右上角标出几条 */
function paintHomeSync(){
  const el=$("#hdsync"); if(!el) return;
  if(!SYNC.enabled){ el.hidden=true; return; }
  el.hidden=false;
  const s=syncState(), txt=s.tip||s.tx;
  el.className="hd-sync "+({ run:"busy", live:"ok live" }[s.k]||s.k);
  if(SYNC.pending && s.k!=="run") el.dataset.n=SYNC.pending>99 ? "99+" : SYNC.pending; else delete el.dataset.n;
  el.title=txt; el.setAttribute("aria-label",txt);
  const tip=$("#hdsynctip"); if(tip && !tip.hidden) tip.textContent=txt;
}
function paintSyncInto(el){
  if(!SYNC.enabled){ el.hidden=true; return; }
  el.hidden=false;
  const s=syncState();
  el.className="sync "+({ run:"busy spin", wait:"busy", live:"ok live" }[s.k]||s.k);
  el.innerHTML = s.w && s.n ? '<span class="w">'+esc(s.w)+' · </span>'+esc(s.n) : esc(s.tx); el.title=s.tip||tr("同步状态，点击立即同步"); el.setAttribute("aria-label", s.tx||el.title);
}

/* ── 点同步按钮（用户 2026-12-30）─────────────────────────────────────────
   「显示几条待同步，可点开清单」「点按钮都有反应」：一切正常就同步一次、说一声「同步完成」；断网、失败、
   有没传上去的、时间不准，都打开清单写明原因，同时马上再试一次，清单跟着变。 */
const WHY_TX={
  net:ERR_TX.net, srv:ERR_TX.srv, local:ERR_TX.local,
  clock :()=>L3("本设备时间不准确","Waktu perangkat tidak tepat","Device time incorrect"),
  locked:()=>L3("记录已锁定，照片未能上传，需由管理员解除锁定","Catatan terkunci, foto tidak dapat dikirim; perlu dibuka oleh admin","Record locked, photo not uploaded; an administrator must unlock it"),
  held  :()=>L3("由其他账号填写，需该账号登录后上传","Diisi oleh akun lain, terkirim setelah akun itu masuk","Entered by another account; uploads after that account signs in"),
  no    :()=>L3("服务器未接受该记录，请联系管理员","Server menolak catatan ini, hubungi admin","The server rejected this record; contact the administrator"),
  role  :()=>L3("当前账号仅可查看，不能上传","Akun ini hanya dapat melihat, tidak dapat mengirim","This account is view-only and can't upload")
};
/* 不是检验记录的那几种，清单里叫什么 */
const CFG_TX={ notice:"公告", labstd:"品号标准表", iqcmat:"物料资料", ipqcmat:"产品资料", ipqccat:"工序设置", retain:"留样清单", ncrcfg:"流程设置", struct:"结构示意图", structjob:"结构示意图" };
let SYNC_BOX=null;
async function syncGo(){
  if(syncInflight) await syncInflight.catch(()=>{});      /* 正在跑的那轮不含刚才的改动，也可能只是在拉别人的（见 syncSoon） */
  await syncNow();
}
/* 有没有出问题（刚改完、还没轮到上传的不算） */
const syncOk = () => navigator.onLine && !SYNC.err && !SYNC.miss && !failedRows().length && !CLOCK_OFF;
async function syncTap(){
  if(!SYNC.enabled) return;
  if(!syncOk() || SYNC.pending){ syncOpen(); syncGo(); return; }
  const t0=Date.now(); await syncGo();
  /* 登录过期、有改动没保存上：已经提示过，提示条只有一个，别盖掉 */
  if(SYNC.err==="auth" || SYNC.told>=t0) return;
  if(syncOk()) toast(L3("同步完成","Sinkronisasi selesai","Sync complete"));
  /* 连不上要等半分钟才知道，这时人可能已经在填表、在答别的确认框 —— 只提示一句，不弹清单抢走焦点 */
  else if(document.querySelector("dialog[open]") || document.activeElement.matches("input,textarea,select,[contenteditable]")) toast(syncState().tx || clockMsg());
  else syncOpen();
}
async function syncOpen(){
  if(SYNC_BOX) return;
  SYNC_BOX=el("div","sy-box"); refreshPending(); paintSyncBox();
  try{ await uiDialog({ kind:"confirm", title:SYNC_BOX.title0, node:SYNC_BOX, no:L3("关闭","Tutup","Close"), ok:L3("立即同步","Sinkronkan","Sync now"), onOk:syncGo }); }
  finally{ SYNC_BOX=null; }
}
function paintSyncBox(){
  const box=SYNC_BOX; if(!box) return;
  const rows=(SYNC.rows||[]).slice().sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)), n=rows.length, p=x=>String(x).padStart(2,"0");
  const kept=n ? L3("记录已保存在本设备，","Catatan tersimpan di perangkat ini, ","Records are saved on this device; ") : "";
  const again=kept+L3("系统每分钟自动重试。","sistem mencoba lagi setiap menit.","the system retries every minute.");
  const st=syncState().k, say=[];
  if(st==="off") say.push(L3("当前网络不可用。","Jaringan tidak tersedia. ","No network connection. ")+kept+L3("联网后将自动同步。","sinkronisasi otomatis setelah terhubung.","sync resumes automatically once online."));
  else if(st==="run") say.push(tr("同步中…"));
  else if(SYNC.err==="net") say.push(L3("服务器连接失败，请检查网络。","Gagal terhubung ke server, periksa jaringan. ","Can't reach the server. Check the network. ")+again);
  else if(SYNC.err==="srv") say.push(L3("服务器异常，暂时无法同步。","Terjadi gangguan server, sinkronisasi belum dapat dilakukan. ","Server error; sync is unavailable for now. ")+again);
  else if(SYNC.err==="auth") say.push(tr("会话已过期，正在重新加载"));
  else if(SYNC.err) say.push(L3("本设备数据读取异常，请刷新页面后重试。","Data di perangkat ini gagal dibaca, muat ulang halaman lalu coba lagi.","Couldn't read data on this device. Reload the page and try again."));
  else if(SYNC.miss) say.push(L3("部分记录下载失败。","Sebagian catatan gagal diunduh. ","Some records failed to download. ")+again);
  else if(!n) say.push(L3("全部记录已同步。","Semua catatan sudah tersinkron.","All records are synced."));
  if(CLOCK_OFF) say.push(clockMsg());
  const item=m=>{
    const r=typeRule(m.type), f=r.find ? r.find(m) : null, cfg=CFG_TX[m.type], d=new Date(m.updatedAt||0);
    const name=f ? f.name : tr(cfg || typeName(m.type)), title=f ? f.title : cfg ? name : r.title ? r.title(m).filter(Boolean).join(" · ")||tr("未命名") : pickLabel(m);
    const w=PUSH_WHY.get(m.id) || (maySend(m) ? "" : "role");
    const why=st==="run" ? "" : w ? WHY_TX[w]() : L3("等待上传","Menunggu dikirim","Waiting to upload");
    return '<li><b>'+esc(title)+'</b><small>'+esc((title===name ? "" : name+" · ")+p(d.getDate())+"/"+p(d.getMonth()+1)+" "+p(d.getHours())+":"+p(d.getMinutes()))+'</small>'+
      (why ? '<span'+(w && w!=="held" && w!=="role" ? ' class="bad"' : '')+'>'+esc(why)+'</span>' : '')+'</li>';
  };
  box.title0 = n ? LANG==="en" ? n+(n===1 ? " record" : " records")+" waiting to sync" : L3(n+" 条记录待同步", n+" catatan belum tersinkron") : L3("同步状态","Status sinkronisasi","Sync status");
  const html=say.map(x=>'<p>'+esc(x)+'</p>').join("")+(n ? '<ul>'+rows.slice(0,50).map(item).join("")+'</ul>' : "")+
    (n>50 ? '<p>'+esc(LANG==="en" ? "and "+(n-50)+" more" : L3("另有 "+(n-50)+" 条","dan "+(n-50)+" lagi"))+'</p>' : "");
  if(box.html0!==html){ box.html0=html; box.innerHTML=html; }
  if(box.isConnected) $("#ud-t").textContent=box.title0;
}

window.addEventListener("online",()=>{ paintSync(); syncNow(); });
window.addEventListener("offline",paintSync);
/* 定时同步（2026-11-27 起是**兜底**）：别人的修改靠通知通道推过来（hubOn → 按编号拉），这一轮管的是推送
   照顾不到的：连接断开期间漏掉的、自己这台没推上去要重试的。所以不能关，只是连着通道时放慢到 HUB_POLL_MS
   （而且是增量，一次只读几行）；通道连不上（网络拦了 WebSocket、服务端故障）就退回每 60 秒一次。
   连着通道、但上一轮失败了或还有没传上去的：也是每 60 秒一次（用户 2026-12-30「每分钟重试」）；
   等别人登录、等管理员解锁、服务器不收的那几种，一分钟一次也传不上去，不算在内。
   其余路径照旧：自己的改动保存后约 2 秒推上去（scheduleSync），进板块同步一次，网络重连、点徽标都会同步。 */
setInterval(()=>{
  if(document.hidden) return;
  const again = SYNC.err || SYNC.miss || (SYNC.rows||[]).some(m=>maySend(m) && !/^(held|locked|no)$/.test(PUSH_WHY.get(m.id)));
  if(HUB.open && !again && Date.now()-(SYNC.at||0) < HUB_POLL_MS) return;
  syncNow();
}, 60000);
/* 切回标签页立刻同步一次。没有这一条的话，切回来会先盯着一屏最多一个轮询
   周期那么旧的数据。30 秒内刚同步过就不重复 —— 有人会在两个标签之间来回切，
   别让每次切换都打一枪。 */
/* 反过来，切走的时候（锁屏、切别的 App、关标签页）把还没到点的那次同步
   立刻冲掉。原来只有"切回来"这一半：人填完最后一个字就锁屏，那次改动正好
   卡在防抖里，要等下次打开 App 才推得上去。数据不丢（在本地待同步队列里），
   但云上会晚一大截，现场感受是"我明明填了，别人那儿怎么没有"。
   这个洞不是靠调小防抖能堵的 —— 总有人比那个数快，所以防抖维持 2 秒，堵在
   这儿。剩下的窗口只有保存防抖那 0.4 秒（那会儿还没落盘，冲上去的是上一版），
   比原来的 2 秒小得多。
   尽力而为，不是保证：页面被立刻冻结的话这次 fetch 也可能发不出去，但那种
   情况下本地那份仍在，下次打开照样推。 */
document.addEventListener("visibilitychange",()=>{
  if(document.hidden){
    if(syncTimer){
      clearTimeout(syncTimer); syncTimer=null;
      syncSoon();      /* 有一轮正在跑的话，等它结束再跑一轮（见 syncSoon） */
    }
    return;
  }
  if(Date.now()-(SYNC.at||0) > 30000) syncNow();
});

