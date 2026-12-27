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
/* 这台设备比服务器快多少（毫秒）—— 服务端拒收时回报的，见 pushOne。
   每轮同步报一次；只要还没去校时，下一轮又会检出来、又会报。 */
let CLOCK_SKEW=0;
function reportClockSkew(){
  const ms=CLOCK_SKEW; CLOCK_SKEW=0;
  if(!ms) return;
  /* 超过一天就说「N 天 N 小时」—— 现场那台快了 44 小时，直接写「44 小时」
     看的人还得自己换算。 */
  const d=Math.floor(ms/86400000), h=Math.floor(ms%86400000/3600000), m=Math.round(ms/60000);
  const en=(n,w)=>n+" "+w+(n===1?"":"s");
  const amt = LANG==="en"
            ? (d>=1 ? en(d,"day")+(h?" "+en(h,"hour"):"") : ms>=3600000 ? en(Math.round(ms/3600000),"hour") : en(m,"minute"))
            : d>=1 ? (d+" "+tr("天")+(h?" "+h+" "+tr("小时"):""))
            : ms>=3600000 ? Math.round(ms/3600000)+" "+tr("小时")
            : m+" "+tr("分钟");
  /* 说清四件事：谁的问题（这台设备）、错多少、后果（存不上去）、怎么修。
     不提"时间戳""同步冲突"这类词 —— 看到它的是现场 QC。
     也要讲明数据没丢，不然人家会重新输一遍。 */
  toast(tr("本设备的时间快了")+" "+amt+(LATIN?" — ":" —— ")+
        tr("记录暂时无法上传，内容已保存在本设备。请将日期和时间设置为自动同步，更正后将自动上传。"), 12000);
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
    nctaken:"的这一步已由其他人处理，刚才的操作未保存，当前显示的是最新内容。",
    ncno  :"的这一步不由您负责，刚才的操作未保存，当前显示的是最新内容。",
    nceng :"的工艺处理尚未完成，不能关闭，刚才的操作未保存，当前显示的是最新内容。",
    ncbad :"填写的内容不完整，刚才的操作未保存，当前显示的是最新内容。",
    ncfull:"的操作记录已满，不能再添加评论，刚才的操作未保存。",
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
  toast(parts.join(P_SP), 8000);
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

async function runSync(){
  if(!navigator.onLine){ paintSync(); return; }
  SYNC.busy=true; SYNC.err=null; paintSync();
  try{
    const rows = await metaAll();
    let stuck=0;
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
    const dirty = isViewer()
      ? (WHO ? rows.filter(m=>m.type==="ncr" && ((m.updatedAt||0)!==(m.syncedAt||0) || m.photoPending)) : [])
      : rows.filter(m=>(m.updatedAt||0)!==(m.syncedAt||0) || m.photoPending);
    const toPush=[];
    for(const m of dirty){
      /* The server rejects ids outside SAFE_ID with 400. A rejected push used
         to throw out of this loop, so ONE unsyncable row stopped every other
         report from syncing — including fqc's. Skip it, count it, carry on. */
      if(!SAFE_ID.test(m.id)){ stuck++; continue; }
      toPush.push(m.id);
    }
    const pushed = await withPool(toPush, SYNC_CONCURRENCY, async id=>{
      if(SYNC.err==="auth") return;      /* session already gone — stop hammering it */
      const rec = await dbGet(id);
      if(!rec) return;
      await pushOne(rec);
    });
    for(const r of pushed) if(!r.ok) stuck++;
    if(SYNC.err==="auth") throw new Error("unauthorized");   /* session gone — the reload handles it */
    SYNC.stuck=stuck;
    await pullAll();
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
      SYNC.err="net";
    }
  }
  SYNC.busy=false;
  reportLost();
  reportClockSkew();   /* 设备时钟不准的话，在这儿当场告诉拿着它的人 */
  await refreshPending();
  if(!$("#mod").hidden) relabel();
  /* 不在首页时侧边栏角标也得跟着同步更新（在首页的话 renderHeat 会再算一遍，序号挡掉旧的） */
  if($("#home") && $("#home").hidden) sideNgRefresh().catch(()=>{});
  await refreshHomeIfVisible();
  /* 不合格处理：判 NG 自动开单、来料效果验证数批、侧边栏角标、开着的处理单跟上（见 ncAfterSync） */
  ncAfterSync(true).catch(e=>console.error("ncAfterSync", e));
}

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
    const rows=await metaAll();
    SYNC.pending = rows.filter(m=>(m.updatedAt||0)!==(m.syncedAt||0) || m.photoPending).length;
  }catch(e){ /* 读不出来就保持原来的数，别显示成「已同步」 */ }
  paintSync();
}

function paintSync(){
  [$("#sync"),$("#lsync"),$("#isync"),$("#osync"),$("#psync"),$("#ftsync"),$("#rlsync"),$("#stsync"),$("#ncsync")].forEach(n=>n&&paintSyncInto(n));
  paintHomeSync();
}
/* 首页顶栏那颗点：判断跟 paintSyncInto 一模一样（含先后顺序），只是把文字收进提示里、
   颜色按五态分：已同步绿、同步中黄闪、有待同步黄、失败 / 推不上去红、离线灰 */
/* 实时同步中：连着通知通道（别人的修改会推过来）。其余状态（同步中、待上传、失败、离线）优先 */
const syncLive = () => HUB.open;
function syncLiveTip(){ const d=new Date(SYNC.at||Date.now()), p=n=>String(n).padStart(2,"0");
  return tr("实时同步中")+" · "+tr("最近一次全面核对")+" "+p(d.getHours())+":"+p(d.getMinutes()); }
function paintHomeSync(){
  const el=$("#hdsync"); if(!el) return;
  if(!SYNC.enabled){ el.hidden=true; return; }
  el.hidden=false;
  const p=n=>String(n).padStart(2,"0");
  let cls, txt;
  if(!navigator.onLine){ cls="off"; txt=tr("离线")+(SYNC.pending ? " · "+SYNC.pending+" "+tr("条待同步") : ""); }
  else if(SYNC.busy){ cls="busy"; txt=tr("同步中…"); }
  else if(SYNC.err==="net"){ cls="bad"; txt=tr("同步失败 · 点击重试"); }
  else if(SYNC.pending){ cls="wait"; txt=SYNC.pending+" "+tr("条待同步"); }
  else if(SYNC.stuck){ cls="bad"; txt=SYNC.stuck+" "+tr("条无法上传"); }
  else if(syncLive()){ cls="ok live"; txt=syncLiveTip(); }   /* 提示里不再写「已同步」（用户 2026-11-27）；图标同已同步（2026-12-02 起灰云 + 勾） */
  else{ const d=new Date(SYNC.at||Date.now()); cls="ok"; txt=tr("已同步")+" "+p(d.getHours())+":"+p(d.getMinutes()); }
  el.className="hd-sync "+cls;
  el.title=txt; el.setAttribute("aria-label",txt);
  const tip=$("#hdsynctip"); if(tip && !tip.hidden) tip.textContent=txt;
}
function paintSyncInto(el){
  if(!SYNC.enabled){ el.hidden=true; return; }
  el.hidden=false;
  el.className="sync";
  const p=n=>String(n).padStart(2,"0");
  if(!navigator.onLine){
    el.classList.add("off");
    el.textContent = tr("离线") + (SYNC.pending ? " · "+SYNC.pending+" "+tr("条待同步") : "");
  }else if(SYNC.busy){
    el.classList.add("busy","spin"); el.textContent=tr("同步中…");
  }else if(SYNC.err==="net"){
    el.classList.add("bad"); el.textContent=tr("同步失败 · 点击重试");
  }else if(SYNC.pending){
    el.classList.add("busy"); el.textContent=SYNC.pending+" "+tr("条待同步");
  }else if(SYNC.stuck){
    el.classList.add("bad"); el.textContent=SYNC.stuck+" "+tr("条无法上传");
  }else if(syncLive()){
    el.classList.add("ok","live"); el.textContent=tr("已同步"); el.title=syncLiveTip();
    return;
  }else{
    const d=new Date(SYNC.at||Date.now());
    el.classList.add("ok"); el.textContent=tr("已同步")+" "+p(d.getHours())+":"+p(d.getMinutes());
  }
  el.title=tr("同步状态，点击立即同步");
}

window.addEventListener("online",()=>{ paintSync(); syncNow(); });
window.addEventListener("offline",paintSync);
/* 定时同步（2026-11-27 起是**兜底**）：别人的修改靠通知通道推过来（hubOn → 按编号拉），这一轮管的是推送
   照顾不到的：连接断开期间漏掉的、自己这台没推上去要重试的。所以不能关，只是连着通道时放慢到 HUB_POLL_MS
   （而且是增量，一次只读几行）；通道连不上（网络拦了 WebSocket、服务端故障）就退回每 60 秒一次。
   其余路径照旧：自己的改动保存后约 2 秒推上去（scheduleSync），进板块同步一次，网络重连、点徽标都会同步。 */
setInterval(()=>{
  if(document.hidden) return;
  if(HUB.open && Date.now()-(SYNC.at||0) < HUB_POLL_MS) return;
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

