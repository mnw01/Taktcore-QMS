/* ── 同步范围：所有角色都同步全部板块（用户 2026-12-18 定：「开放全部同步，不分角色，QC 不再只同步
   进过的，取消 7 天时间限制」）。
   原来（2026-08 起）QC 只拉近 7 天点进去过的板块，为的是省现场手机的流量；现在有了增量同步
   （见下面 since=）和通知通道，平常每轮只拉改动过的那几条，全量只在打开页面 / 每 6 小时 / 本机没数据时跑，
   成本已经不是问题。新设备第一次全量约 1.1 万条、12 MB 左右（2026-12-18 实测）。
   不带 types= 的全量索引本来就不含问答记录（ask / kdoc），见 worker.js apiIndex。 */
/* 配置记录：一直随全量同步，这里只是列出来给首页统计等处排除用 */
const CFG_TYPES=typesWith("notReport");      /* 见各板块规则 */
/* 索引请求的几个参数（拼在下面 fetchIndex 里）：
     v=2    —— 「照片索引不用发了」。每条记录的照片行由 /api/report/:id 自带
     since= —— 增量，见下 */
/* ── 增量同步（用户 2026-11-27）────────────────────────────────────────
   原来每一轮都把这台设备同步的板块的**整个**索引拉一遍（管理员那份上万行），记录越多越重。
   现在只拉「上次以后服务器收到过的」：带 since = 上次服务器给的时间（往前退 WM_OVERLAP 重叠）。
   判据是服务器收到的时间（srv_at，见迁移 0006），**不是**记录自己的 updatedAt —— 那是设备的钟，
   离线录的记录有网才推上来、带的是当初的旧时间，按它筛会被永远漏掉。

   水位（上次同步到服务器的哪个时刻）记在 localStorage，一个数（2026-12-18 前按角色 / 板块分开存，
   所有角色同步全部板块以后不用再分；旧格式读出来不是数，当 0 处理 = 走一次全量）。只在**这一轮该拉的记录
   全部拉成功**之后才往前挪（pullAll 末尾 commit）—— 拉到一半断网的话水位不动，下一轮从原处再来，
   不会因为水位跑到前面而漏掉中间那几条。

   全量照旧保留，三种情况走全量：这个页面打开后的第一轮（等于原来每分钟一次的自愈，现在每次打开做一次）、
   距上次全量超过 SYNC_FULL_EVERY、本机一条记录都没有（新设备 / 清过数据）。服务端是老版本（回包里没有 now）就不记水位，等于跟原来一样每轮全量。
   pullAll 不依赖「完整列表」（只处理回来的行，没有「本地有、列表里没有就删」），所以增量不改变任何语义。 */
const SYNC_WM_KEY="qc-sync-wm", WM_OVERLAP=60000, SYNC_FULL_EVERY=6*3600e3;
let SYNC_LAST_FULL=0;
function wmLoad(){ try{ return Number(localStorage.getItem(SYNC_WM_KEY))||0; }catch(e){ return 0; } }
function wmSave(t){ try{ localStorage.setItem(SYNC_WM_KEY, String(t)); }catch(e){} }
/* 返回 { idx:{reports}, commit() }：commit 在这一轮全部拉成功之后调，才把水位记下来 */
async function fetchIndex(localEmpty){
  const wm=wmLoad(), full = localEmpty || !SYNC_LAST_FULL || Date.now()-SYNC_LAST_FULL > SYNC_FULL_EVERY;
  const since = full ? 0 : wm;
  /* 对时：收到响应头就记下时间，不等内容下载完。等了多久取两种计时里大的那个：performance 不受人改时间影响，
     Date 在设备睡过去那段也走 */
  const p0=performance.now(), w0=Date.now(), r=await api("/api/index?v=2"+(since ? "&since="+since : ""), {bigReply:!since}),
        got=Date.now(), took=Math.max(performance.now()-p0, got-w0), idx=await r.json();
  clockCheck(idx.now, got, took);
  RULES.forEach(b=>{ if(b.clock) b.clock(idx.now); });
  return { idx, commit(){ if(idx.now){ wmSave(idx.now-WM_OVERLAP); if(!since) SYNC_LAST_FULL=Date.now(); } } };
}
try{ window.__SYNC = SYNC; }catch(e){}   /* read-only handle for diagnostics */

/* fetch 本身没有超时。仓库 Wi-Fi 掉一半（连着但发不出去）、或者撞上要登录的
   路由器时，它可能一直挂着不返回。而 syncNow 那道闸（syncInflight）只在 runSync
   结束时才清空 —— 挂住就等于整个会话的同步静默冻结：60 秒轮询照常触发但全是空
   转，徽标不报错，人看不出异常，只能刷新页面才恢复。数据不丢（都在本地待同步队
   列里），但那台设备可能一整天没往上传一条。
   超时按普通网络错误处理：徽标点亮，下一轮重试。

   大件给足时间：8MB 的 PDF 在仓库那种网速下 30 秒根本传不完（180 秒对应约
   370 kbit/s 上行，对争抢中的车间 Wi-Fi 是个保守的地板），一刀切会把本来能成的
   上传掐死。小件 30 秒够：最大的那件是管理员那份未过滤索引 461KB，30 秒只需要
   约 126 kbit/s（2026-12-18 起 QC 也拉这份不过滤的索引，见 fetchIndex）。
   「大件」按字节数认，不按 body 的类型 —— 见下面 BIG_BODY。
   signal 放在 ...opts 后面：调用方万一自带一个，也不能把超时顶掉。 */
const API_TIMEOUT = 30000, API_TIMEOUT_UPLOAD = 180000;
/* 超过这么多才算「在传文件」，给上传那一档。取 128KB 而不是 256KB，是因为下面
   量字符串用的是 .length（见那段注释），对中文 payload 会低估。 */
const BIG_BODY = 128 * 1024;
/* 要联网的事没办成，照实际原因说（2026-12-29）：e = api() / fetch 抛出来的错误，或者带 status 的回复。
   原来不管什么原因都叫人「检查网络」，服务器出错时网络其实是好的 */
function netWhy(e){
  if(e && (e.message==="unauthorized" || e.status===401)) return tr("登录已过期，请重新登录。");
  if(e && e.status===403) return L3("当前账号没有该操作的权限。","Akun ini tidak punya izin untuk tindakan ini.","This account has no permission for this action.");
  const net=!e || !e.status && (e.name==="TypeError" || e.name==="AbortError" || e.message==="timeout");
  if(!net) return L3("服务器异常，请稍后重试。","Server mengalami gangguan. Coba lagi nanti.","Server error. Please try again later.");
  return navigator.onLine ? L3("服务器连接失败，请检查网络后重试。","Koneksi ke server gagal. Periksa jaringan lalu coba lagi.","Server connection failed. Check the network and try again.")
                          : L3("当前网络不可用，请联网后重试。","Jaringan tidak tersedia. Coba lagi saat online.","No network connection. Try again once online.");
}
/* 没传成的原因：srv 服务器回了错误，net 没连上，local 这台设备自己处理时出错（写不进本机等）。
   原来凡是没有状态码的都说成「服务器连接失败」，人去查网络，其实网络是好的（2026-12-30） */
const failWhy=e=>{
  if(e && e.status) return "srv";
  if(!e || e.noBackend || /^(timeout|unauthorized|Failed to fetch)$/.test(e.message) || /^(AbortError|NetworkError)$/.test(e.name)) return "net";
  return e.name==="TypeError" && /fetch|network|load failed|connection|cancel|offline|internet/i.test(e.message) ? "net" : "local";
};
/* head = 没办成的是什么事（带句号），后面接原因 */
const netFail=(head, e)=>head+(LANG==="zh" ? "" : " ")+netWhy(e);
/* 不走 api() 的请求（账号、退出登录）也有时间上限：30 秒没有回音按连接失败算，原来会一直等下去 */
async function fetchFor(path, opts, read){
  const ac=new AbortController(), t=setTimeout(()=>ac.abort(), API_TIMEOUT);
  try{ const r=await fetch(path, {credentials:"same-origin", ...opts, signal:ac.signal}); return read ? await read(r) : r; } finally{ clearTimeout(t); }
}
async function api(path, opts={}){
  const ac = new AbortController();
  /* 按**这次要送多少字节**分档，不是按 body 的类型，更不是「有没有 body」。
     大的可能是 8MB 的照片（Blob，量 .size），也可能是几千行的物料基础资料
     （那也是一次记录 PUT，body 是 JSON 字符串，量 .length）。原来写的是
     opts.body 有没有，于是几 KB 的普通记录推送也占满上传档 —— 卡住时把整轮同步
     压满，而 syncNow 撞上在跑的一轮只返回同一个 Promise，60 秒轮询期间全是空转。
     .length 是 UTF-16 码元数：中文一个字算 1，UTF-8 里却占 3 字节，所以对中文多
     的 payload 会低估 —— 偏的方向是「更容易被判成小的」，阈值因此取低一档。 */
  const bytes = opts.body ? (opts.body.size || opts.body.length || 0) : 0;
  /* bigReply：要**收**的很大（首次同步一批 50 条记录），送的字节数量不出来，
     由调用方说一声。只影响超时档位，fetch 不认这个键、会忽略。 */
  const budget = (opts.bigReply || bytes > BIG_BODY) ? API_TIMEOUT_UPLOAD : API_TIMEOUT;
  /* 一个截止时间戳管到底：响应头和 body 共用同一份额度，不是各排一份。原来 body
     那段重排一个完整 budget，实际上限是常量的两倍（普通 60 秒、上传 360 秒）——
     而这个数就是「同步最长能冻多久」，写在常量上的数字得算数。 */
  const deadline = Date.now() + budget;
  const asTimeout = e => (e && e.name==="AbortError") ? new Error("timeout") : e;
  const arm = () => setTimeout(()=>ac.abort(), Math.max(0, deadline - Date.now()));
  /* 只是「收得多」（bigReply）、送的不多时，**等响应头**仍按普通 30 秒：卡死的网络（Wi-Fi 连着
     但发不出去、要登录的路由器）连头都收不到，30 秒就该报失败；慢网络是头很快到（服务端 1.5~2
     秒就开始回）、body 慢慢流。所以头 30 秒、body 走到 180 秒的总截止。2026-11-14 索引改走
     bigReply 时加的 —— 不然卡死时要转 3 分钟才报错，期间新改动也排不上去。
     送得多的（照片上传）不在此列：它的头要等整个文件传完才回，头那段必须给满。 */
  const t0 = (opts.bigReply && bytes <= BIG_BODY)
    ? setTimeout(()=>ac.abort(), Math.min(API_TIMEOUT, budget))
    : arm();
  let r;
  try{
    r = await fetch(path, { credentials:"same-origin", ...opts, signal:ac.signal });
  }catch(e){ throw asTimeout(e); }
  finally{ clearTimeout(t0); }
  if(r.status===401){ SYNC.err="auth"; throw new Error("unauthorized"); }
  if(!r.ok){
    /* 状态码挂在错误对象上，别让调用方再从消息文本里抠回来。原来 pushOne 的 403
       判断、照片 4xx 判断、runSync 的 noBackend 判断各写一份正则解析这句话，等于
       把消息措辞变成三处的隐式契约 —— 哪天为了排障多写几个字，三处一起静默失配：
       413 的照片回到无限重传，一次 500 又把整个会话的同步关掉。 */
    const err = new Error("http "+r.status); err.status = r.status;
    /* 403 有好几种（记录锁了、只有管理员能写、账号变成观察者），要看服务端给的原因才分得清 */
    if(r.status===403 || r.status===409) err.info = await Promise.race([r.json().catch(()=>null), new Promise(f=>setTimeout(()=>f(null),5000))]);
    throw err;
  }
  /* 响应头到手不等于这次请求完了 —— fetch 收到头就 resolve，真正的大头是调用方
     随后 .json()/.blob() 才流下来的那一段（索引 461KB、照片几百 KB）。body 卡在
     半路的话 syncInflight 永远不清空，整个会话的同步静默冻死，正是这个超时本来
     要挡的那件事：5212557 只挡到了响应头。
     计时器放在 guard 里面：不读 body 的调用（照片 PUT/DELETE、记录 DELETE）一个
     都不开。原来在外面开，每传成功一张照片就留下一个空转 180 秒的计时器，还顺带
     把那个没人读的 Response 钉住不放 —— 装柜一条 30 张照片就是 30 个。 */
  const guard = fn => async () => {
    const t = arm();
    try{ return await fn(); }
    catch(e){
      /* 响应体不是 JSON —— 真后端的 /api/* 一律回 JSON，回别的东西说明这份页面
         压根不是 Worker 在服务（artifact 那个宿主对任何路径都回应用 HTML）。
         标出来，好让 runSync 把它跟「网络这次没打通」分开：前者该永久关掉同步，
         后者下一轮还要再试。 */
      if(e && e.name==="SyntaxError"){ const err=new Error("not_json"); err.noBackend=true; throw err; }
      throw asTimeout(e);
    }
    finally{ clearTimeout(t); }
  };
  return { json:guard(()=>r.json()), blob:guard(()=>r.blob()) };
}

/* Runs fn(item) over items with at most `limit` in flight at once, instead of
   the one-request-then-wait-then-next loop this replaced — a device that's
   been offline a while, or a bulk history import, can have hundreds of
   records to push/pull, and awaiting each one before starting the next turned
   that into minutes. A plain Promise.all(items.map(fn)) would fire everything
   at once instead of capping it, which is its own problem (D1 write
   contention, looking like abusive traffic to a small personal Worker) — this
   keeps a small fixed number of workers running, each pulling the next item
   off a shared cursor as soon as it's free.
   Settles like Promise.allSettled (one item failing never stops the rest) —
   every caller here already treats each record's push/pull as independent and
   only cares about the total failure count, not which one failed first. */
async function withPool(items, limit, fn){
  const results = new Array(items.length);
  let next = 0;
  async function worker(){
    while(next < items.length){
      const i = next++;
      try{ results[i] = { ok:true, value: await fn(items[i], i) }; }
      catch(e){ results[i] = { ok:false, error: e }; }
    }
  }
  await Promise.all(Array.from({length:Math.min(limit, items.length)}, worker));
  return results;
}
/* 同步时同时在飞的请求数上限（拉和推共用 withPool）。**不是批次大小** ——
   要拉的会全部拉完，只是最多这么多个并排跑。

   原来是 6，正好是 HTTP/1.1 每域名 6 连接那个老限制。线上走 Cloudflare 的
   HTTP/2，多路复用，那个限制早就不成立了。

   2026-08-31 实测（harness 每请求注入 80ms 模拟到 APAC 的 RTT，拉 300 条）：
       并发  1 →  31.9 s
       并发  6 →   4.9 s   ← 原来
       并发 10 →   2.8 s   ← 现在（-41%）
       并发 16 →   1.8 s
       并发 40 →   0.7 s
   几乎线性，一次失败都没有。折算到实验室设备首次同步 1,432 条：23 s → 14 s。

   **没往更高调**：那是 Node 打 localhost 的数，跟手机在车间 wifi 上不是一回事
   （没有浏览器的每域名连接限制、没有 TLS 握手、没有丢包重传、harness 的延迟是
   setTimeout 不占 CPU）。并发过高在手机上的典型表现是超时重试反而更慢，而且
   偶发、难复现。10 只比浏览器的老默认高一点，是有把握的一档。

   只影响**首次同步**：日常一次就拉几条，Math.min(limit, items.length) 决定
   实际只开几个 worker，6 和 10 没区别。 */
const SYNC_CONCURRENCY = 10;
/* 首次同步的批量拉取：一批几条、同时几批。
   50 跟服务端 REPORTS_BATCH 对齐（D1 一条查询最多 100 个绑定参数，留一半余量），
   别单改一边 —— 客户端调大了服务端会回 400，整批退回逐条，等于白改。
   同时 3 批：一批的回包比单条大几十倍，并排太多在车间 wifi 上容易一起超时；
   3 批 = 150 条在路上，已经是原来逐条 10 并发的 15 倍。 */
const SYNC_BATCH = 50, SYNC_BATCH_CONC = 3;
let SYNC_BATCH_OFF = false;   /* 服务端没有批量接口（老版本）时置上，本会话不再试 */

/* `lab` carries a batch's readings, `std` the shared 品号标准表 — both are plain
   JSON and the server stores the payload opaquely, so they ride along as-is.
   Undefined keys are dropped by JSON.stringify, so an fqc report is unchanged. */
/* payload 里的板块数据键（见各板块规则的 keys）。payloadOf 写它们、adoptServer 清它们 */
const PAYLOAD_KEYS=[...new Set(RULES.flatMap(b=>b.keys||[]))];

function payloadOf(r){
  const p={ fields:r.fields||{}, checks:r.checks||{}, caps:r.caps||{},
           flags:r.flags||{}, fits:r.fits||{}, tol:r.tol||"1.5",
           /* 「提交并锁定」的时间戳，0/缺省 = 还是草稿。放 payload 里跟着正常
              同步走，所以离线也能提交；服务端会把它抽成一列用来拦写入。 */
           locked:r.locked||0 };
  /* 板块数据键单独贴，键名只在 PAYLOAD_KEYS 里写一次 */
  PAYLOAD_KEYS.forEach(k=>{ p[k]=r[k]; });
  return p;
}

/* 页面开着的时候账号被改成观察者：服务端对所有写入都回 403，跟「记录锁了」不是一回事 —— 本机没传的
   内容留着，不拿服务器那份覆盖（2026-12-23）。提示只说一次 */
let ROLE_TOLD=false;
function roleLost(e){
  if(!(e && e.status===403 && e.info && e.info.role==="viewer") || isViewer()) return false;
  if(!ROLE_TOLD){ ROLE_TOLD=true; toast(tr("账号权限已改为观察者，未上传的内容保留在本设备，暂不上传"), 8000); }
  return true;
}
/* 比现在还晚的时间改成现在（钟快的时候存的）：改动时间、提交时间、补传照片的时间 */
/* now 由外面给同一个：库里那份和屏幕上开着的那份盖成不一样的时间，会一直当成没传完 */
function recRestamp(o, now=Date.now()){
  const over=t=>(t||0)>now;
  if(over(o.updatedAt)) o.updatedAt=Math.max(now, (o.syncedAt||0)+1);
  if(over(o.locked)) o.locked=now;
  Object.values(o.photoFill||{}).forEach(f=>{ if(f && over(f.at)) f.at=now; });
}
async function pushOne(rec){
  /* rec 是这一轮开始时 dbGet 出来的快照。下面每一次网络往返都可能是几秒到几十秒，
     期间用户完全可能改了这条记录、或者新拍了照片 —— 记住进来时的样子，结尾合并时
     拿它跟库里对账。 */
  const snapAt = rec.updatedAt||0, snapSynced = rec.syncedAt||0;
  /* 连动作种类一起快照，不能只留键 —— 结尾对账要判「这一格现在挂的还是不是同一个
     动作」，只有键的话 del 和 put 分不开，见下面那段。 */
  const snapOps = Object.assign({}, rec.photoOps);
  const lf = rec.fields||{}, lostName=(lf.itemNo||lf.po||lf.container||"").trim();
  /* newAt 只装这一轮真正产生的结果，结尾靠它判断「有没有值得写盘的东西」；pushedSize
     装的是这一轮**尝试推**的那个 blob，成功、4xx、clock_skew 都记（对账时要用它认
     「期间这一格被换过图没有」，失败路径同样需要）。要靠它们判断「有没有值得
     写盘的结果」。直接往 rec.photoAt 上堆的话，老记录本来就有的条目会让那个判断
     永远为真，等于每轮都白跑一次读-改-写。 */
  /* lostWhy / adoptApplied 要留到结尾：报给用户的那句「你刚才的改动没有保存」
     得等对完账、确认服务端那份**真的**盖下去了才能说。 */
  let adopted=null, lostWhy="race", adoptApplied=false;
  /* 这个板块上传另有规矩的（处理单），见「公共-板块规则」的 push；没有就是 null */
  const rule=typeRule(rec.type), own=rule.push ? await rule.push(rec) : null;
  if(rule.push && !own) return;
  let photoFail=false, photoLocked=false, delRefused=false, photoStale=false, fillKept=false;
  const dropped=new Set();                /* 补传的这几格，人已经删掉了：本机那张也去掉 */
  const newAt={}, pushedSize={};
  /* 时间戳超前被拒收：这台设备的钟现在是准的 = 记录是钟还没校准时存的，按现在的时间重盖再传；
     钟还是快的 = 留着，等这一轮跑完提示去校时 */
  let restamp=false;
  const skewed=r=>{
    if(!own && r.serverNow && Math.abs(Date.now()-r.serverNow)<=3e5) restamp=true;
    else{ UP_NEXT.set(rec.id,"clock"); CLOCK_BAD=CLOCK_HELD=true; }
  };
  let goneAt=0, unDeleted=false, reput=false;   /* 传照片时发现服务器上这条已删；这次保存把已删的又恢复了；有照片要重传 */
  /* 传 / 删一格照片 */
  const later=new Set();                  /* 临时没传成的（网络、服务器忙），下一轮再试 */
  const pushSlot=async slot=>{
    if(goneAt || delHas(rec.id)) return;      /* 传到一半在本机删掉了：剩下的照片不传 */
    const op=rec.photoOps[slot];
    if(own && own.waits(slot)) return;
    try{
      if(op==="put"){
        const blob=rec.photos[slot];
        if(!blob){ delete rec.photoOps[slot]; return; }
        /* 体积记在**尝试之前**，不是成功之后。结尾那道守卫用它认「期间这一格被换过
           图没有」；只在成功分支记的话，413 这种失败路径上它是 undefined，守卫一比
           就 return，待传标记永远清不掉 —— 于是「4xx 当场丢弃、别无限重传」那条又
           退回了原样，每 60 秒重传一次 8MB。 */
        pushedSize[slot] = blob.size;
        const fill = photoIsFill(rec, slot);
        const stamp = fill ? rec.photoFill[slot].at : rec.updatedAt||Date.now();
        const put = await (await api("/api/photo/"+encodeURIComponent(rec.id)+"/"+encodeURIComponent(slot), {
          method:"PUT",
          headers:{"content-type":blob.type||"image/jpeg","x-updated-at":String(stamp), ...(fill?{"x-fill":"1"}:{})},
          body:blob
        })).json();
        /* 服务端跟记录那头一样，对超前的时间戳回 200 + clock_skew（不是 4xx，
           4xx 会被下面的 catch 当成「这一张永远传不上去」直接丢掉）。这里
           **什么都不动**：photoOps 留着、newAt 不记，这一格下一轮
           再推 —— 跟上面记录的 clock_skew 分支同一个处理，提示也并在一起。 */
        if(put.status==="clock_skew"){
          skewed(put);
          later.add(slot); return;
        }
        /* 记录已经锁定、这一格服务器上有照片：服务器不换（见 worker.js photoGate）。大小一样 = 就是这张，
           上次传到了、回包丢了，当传完。不一样 = 重拍的这张没换上去：跟下面 stale 一样换回服务器那张，
           并且说一声 —— 原来当传成功，拍照的手机一直显示新照片，服务器上却是旧的（2026-12-23） */
        /* 服务器上这条已经删了：照片没收。标记留着，结尾按「已删、本机有没传的内容」处理 */
        if(put.status==="report_deleted"){ goneAt=put.updatedAt||1; later.add(slot); return; }
        /* 补传的没收：这一格已经有别的照片，换成服务器那张；或者人已经删掉了。都不用提示，人没动过这一格 */
        if(put.status==="dropped"){ dropped.add(slot); delete rec.photoOps[slot]; return; }
        if(fill && (put.status==="stale" || (put.status==="kept" && put.size!==blob.size))){ newAt[slot]=0; fillKept=true; delete rec.photoOps[slot]; return; }
        if(put.status==="kept" && put.size!==blob.size){ newAt[slot]=0; photoStale=true; photoLocked=true; delete rec.photoOps[slot]; return; }
        /* 服务器上这一格已经是更新的那张（2026-12-05 起服务端比版本，见 worker.js putSlotVersioned）：
           这次的不算数，跟记录抢写输了同一个规矩，服务器那张赢。待传标记跟传成功一样清掉，
           版本记成 0：hydratePhotos 一看服务器那张比 0 新，就会下回来把本机这张换掉。
           （stale 的回包里故意不带 updatedAt，见 worker.js photoStale。） */
        if(put.status==="stale"){ newAt[slot]=0; photoStale=true; delete rec.photoOps[slot]; return; }
        /* 版本号以服务端回的为准，别本地再算一遍赌它原样回显 —— 判据在它那头，
           而且它现在会把超前的挡掉（见上一段），两边各算各的迟早对不上。这个值
           参与「要不要重下」的判断：服务端大 → 每次打开都把自己刚传的重下一遍；
           小 → 别人的重拍永远拉不下来。两个方向都不自愈。
           读一下响应也让 api() 的 body 超时真正盖住这次上传。
           体积不在这儿记 —— 见上面发请求之前那一段，失败路径也要记得上。 */
        newAt[slot] = put.updatedAt || stamp;
      }else{
        /* 删除也带上版本（2026-12-05）：别的设备在这台删之后又重拍过这一格，服务器那张比这台的记录新，
           服务端就不删、回 stale。放弃这次删除，跟上传 stale 一样把服务器那张下回来（结尾置回 photosChecked） */
        const del = await (await api("/api/photo/"+encodeURIComponent(rec.id)+"/"+encodeURIComponent(slot), {
          method:"DELETE", headers:{"x-updated-at":String(rec.updatedAt||Date.now())}
        })).json();
        if(del.status==="stale") photoStale=true;
      }
      delete rec.photoOps[slot];
    }catch(e){
      /* 一张失败不该连累同一条记录的其它照片。原来这里一抛就中断整个循环，连末
         尾的 persistQuiet 都跳过 —— 本轮已经传成功的那几张，photoOps 的清除没落
         盘，下一轮又全部重传一遍。现在留着这一格下轮再试，其余照传，进度照落盘。
         记录靠 photoPending 仍然算「待上传」，不会假装传完了。
         会话过期要往上抛：那不是"这一张的问题"，继续跑只是白打。 */
      if(SYNC.err==="auth" || roleLost(e)) throw e;
      /* 4xx 是"这一张永远传不上去"（太大 413、槽位非法 400、空文件 400）。留着
         photoOps 只会每 60 秒重传一次、永远不成功，白烧现场流量，记录还一直卡在
         「待上传」也说不清是哪一张。丢掉这一格并报出来。
         408/429 是服务端说"稍后再来"，跟 5xx、网络错误一样算临时，留着下轮再试。 */
      const st=(e && e.status)||0;
      if(st>=400 && st<500 && st!==408 && st!==429){
        /* 403 单独拎出来：它是「这条被锁了 / 只有管理员能写」，属于**暂时**状态 ——
           管理员一解锁就传得上去，跟 413（太大）、400（槽位非法）那种「这个文件永远
           传不上去」不是一回事。丢掉待传标记就再也不会重传，而且 photoOps 一空，
           adoptServer 的 `!serverPhotos[sl] && !photoOps[sl]` 成立，下一轮连本地 blob 一起
           裁掉 —— 照片彻底没了，而现场收到的提示还写着「需要管理员解除锁定」，暗示
           解锁之后能救。留着，下一轮再试。
           代价是这条记录一直锁着的话每轮会报一次「被锁定」，跟时钟不准那个提示同一
           个规矩：没修好就一直提醒，而且人是能去处理的。 */
        /* 删除被 403（锁定之后才送到的删除，2026-11-24）：锁定的证据照不许删，留着待删标记只会
           每轮重试、永远被拒。放弃这次删除，照片从服务器恢复显示（下面置回 photosChecked）。
           跟上传不一样 —— 上传留着是怕丢照片，删除放弃掉什么都不丢；真要删由管理员解锁后再删。 */
        if(st===403 && op==="del"){ delete rec.photoOps[slot]; delRefused=true; photoLocked=true; }
        else if(st===403){ photoLocked=true; UP_NEXT.set(rec.id,"lock"); }
        else{
          /* 剩下的 4xx（413 太大、400 槽位非法/空文件）才是「这一张永远传不上去」，
             丢掉待传标记，别每 60 秒白传一次。报成 photo，提示里会说「多半是文件太大」。 */
          delete rec.photoOps[slot];
          photoFail=true;
        }
      }else{ later.add(slot); if(!UP_NEXT.has(rec.id)) UP_NEXT.set(rec.id, st ? "srv" : "net"); }
    }
  };
  /* 这一轮传完的照片记下来，库里那份、屏幕上开着的那份各调一次。守卫见下面 patchRec 里那段 */
  const settle=o=>{
    o.photoOps=o.photoOps||{}; o.photoAt=o.photoAt||{};
    Object.keys(snapOps).forEach(s=>{
      if(s in rec.photoOps) return;                 /* 这一格这轮没传成功 */
      /* 服务器上这一格现在是哪一版：跟这期间有没有又重拍过无关，都要记 */
      if(newAt[s]!=null) o.photoAt[s]=newAt[s];
      /* 期间这一格换成了另一种动作，就留给下一轮，别拿这一轮的结果去清它。
         原来只比体积，而 pushedSize 只有 put 分支才写 —— 快照是 del 的格子
         pushedSize 是 undefined，那道守卫整条被跳过：del 推成功、期间用户在
         同一格重拍一张，新拍那张的 put 会在这里被删掉，从此没有待推标记、
         永远传不上去；serverPhotos 里也没有它，adoptServer 下次还会把本地
         blob 一并裁掉，照片就没了。 */
      if(o.photoOps[s]!==snapOps[s]) return;
      /* 动作种类没变，但同一格被换过图（体积对不上）也别清，否则新拍那张永远
         传不上去。体积一样就当是同一张 —— 判错只是多传一次，判反了是丢照片。 */
      if(snapOps[s]==="put" && ((o.photos||{})[s]||{}).size!==pushedSize[s]) return;
      delete o.photoOps[s]; if(o.photoFill) delete o.photoFill[s];
      if(dropped.has(s)){ delete o.photos[s]; delete o.photoAt[s]; if(OPEN().includes(o)) photoRepaint(rec.id, s); }
    });
    if(delRefused || photoStale || fillKept) o.photosChecked=false;
  };
  const OPEN=()=>openRecs().filter(o=>o.id===rec.id);
  const first=new Set();
  const dirty=(rec.updatedAt||0)!==(rec.syncedAt||0);
  try{
  /* 「重拍一张再提交并锁定」：服务器上那一格已经有照片的，要赶在锁定之前换掉。记录先上去的话服务器就锁了，
     锁定的照片证据不许换、不许删，重拍的那张会被留在本机，服务器上还是旧的（2026-12-23）。
     哪几格有照片问服务器，不看本机记的（别的设备拍的、回包丢了的，本机都不知道）。
     要删的排在后面，而且照片都传到了才删：装柜「−」是把后面的照片往前挪一格再收最后一格，
     先删的话，挪过去的那张没传成就两头都没了。
     这几格还没传成的，锁定也先不上去，下一轮一起。空格子不受影响：锁定以后照样能补传。
     own：处理单的附件跟着操作走，不照这个顺序 */
  const ops0=Object.keys(rec.photoOps||{});
  if(dirty && rec.locked && !own && ops0.length){
    let have={}, off=false;
    try{ const f=await (await api("/api/report/"+encodeURIComponent(rec.id))).json(); off=!!f.deleted; if(!off) have=photosOf(f.photos); }
    catch(e){ if(!e || e.status!==404) throw e; }
    /* 服务器上这条已经删了：照片也没了，没有要赶在锁定前换的，先把记录存上去 */
    if(!off){
    const dels=ops0.filter(s=>rec.photoOps[s]==="del"), puts=ops0.filter(s=>rec.photoOps[s]!=="del" && (dels.length || have[s]));
    for(const s of puts){ first.add(s); await pushSlot(s); }
    if(puts.every(s=>newAt[s]>0 || !rec.photos[s])) for(const s of dels) await pushSlot(s);
    dels.forEach(s=>first.add(s));                    /* 没删成 / 还不能删的，这一轮后面也别再删 */
    }
  }
  if(dirty && ![...first].some(s=>later.has(s))){
    let res, pay=payloadOf(rec); const more=own ? own.body(pay) : null;
    for(let n=0;;n++){
    const rn=rptNoAsk(rec);      /* 提交时自动编的报告编号，要服务器核对 */
    try{
      res = await (await api("/api/report/"+encodeURIComponent(rec.id), {
        method:"PUT", headers:{"content-type":"application/json"},
        body:JSON.stringify({ type:rec.type||"fqc", updatedAt:rec.updatedAt, payload:pay,
          /* base = 改之前手上是服务器的哪一版：管理员改锁定的记录、发公告时，服务端发现中间有别人改过就不收。
             author = 本机存这条的人（换人登录后才传上去的，记录人还是他） */
          ...(rec.syncedAt>0 ? { base:rec.syncedAt } : {}), ...(rec.who && WHO && rec.who!==WHO.username ? { author:rec.who } : {}), ...(rn ? { rptNo:rn } : {}), ...more })
      })).json();
    }catch(err){
      /* 服务端 403：要么这条已经被管理员锁了、要么 QC 在改基础资料这类
         只有管理员能写的记录。两种情况本地这次修改都赢不了 —— 按"输掉了"
         处理，拉服务端那份覆盖掉。不这么做就会永远卡在「N 条推不上去」。

         ⚠ 还有第三种成因：观察者角色的**任何**写都会 403。走到这里的话，
         「拉服务端那份覆盖掉」就变成了丢数据 —— 那台设备上没推上去的改动会被
         服务端的旧版盖掉，提示还说「已被提交锁定」，完全对不上。所以在
         runSync 那头就把观察者挡在推送阶段之外，不让它走到这一句（见那段注释）。
         以后再加角色，先想清楚它的 403 属于哪一类，别默认落进「输掉了」。 */
      if(!err || err.status!==403 || roleLost(err)) throw err;
      res = { status:"stale" }; lostWhy="locked";
    }
    if(res.status!=="rptno_used") break;
    /* 别的报告用掉了这个编号：换下一个马上再传。本机这条又变了、或者连着几次都撞上的，留给下一轮 */
    if(!(await rptNoAgain(rec, res.used)) || n>=5){ scheduleSync(1600); break; }
    pay=payloadOf(rec);
    }
    if(res.status==="saved" && own && await own.saved(res)){
      /* 板块自己处理完了 */
    }else if(res.status==="saved"){
      rec.syncedAt=rec.updatedAt; upGot(rec);
      unDeleted=!!res.revived;
      if(unDeleted || (res.gone||[]).length){
        /* 服务器上的照片跟着那次删除没了。**马上**给本机的排上重传，别等这一轮传完：中间断了、或者传第一张时
           收到通知去核对清单，本机那几张就会被当成「别的设备删掉的」清掉（2026-12-23） */
        const mark=o=>{ if(unDeleted){ recRequeue(o); reput=true; } else if(photoReput(o,res.gone).length) reput=true; };
        OPEN().forEach(mark); await patchRec(rec.id, mark);
        /* 锁定前先传的那几张也一起没了，这一轮重传 */
        (unDeleted ? Object.keys(newAt) : res.gone).forEach(s=>{
          if(newAt[s]!=null && rec.photos[s]){ delete newAt[s]; rec.photoOps[s]=snapOps[s]; }
        });
        first.clear();
        /* 人要删的那几格先告诉服务器（那边已经没有照片了，先删不会丢），不然别的设备当成要补的又传回来 */
        if(unDeleted) for(const s of Object.keys(rec.photoOps)) if(rec.photoOps[s]==="del"){ first.add(s); await pushSlot(s); }
      }
    }else if(res.status==="clock_skew"){
      /* 这台设备的钟快了，服务端拒收。**什么都不动** —— 记录留在本地，
         updatedAt 仍不等于 syncedAt，照常算进「N 条待上传」。钟校准以后的下一轮
         走 skewed 那条路重盖时间再传（2026-12-29：原来已锁定的记录要等到那个超前的时间过去才传得上去）。
         还没校准的等这一轮跑完统一提示一次（clockTell）。 */
      skewed(res);
    }else if(res.status==="stale"){
      /* Someone else's edit already won. Used to just set syncedAt=0 and leave
         it for pullAll() to notice — but pullAll()'s own staleness check
         requires mine.updatedAt===mine.syncedAt before it'll overwrite a row,
         and 0 is never the real updatedAt, so that equality can never hold.
         The record would retry this exact losing push forever with no way to
         resolve — the "1 pending 一直同步不上去" bug. Fetch the winner right
         here instead. (A dedicated sentinel value was considered instead of a
         second fetch, but migrateLabIds()/xlsx re-import also set syncedAt=0
         for "not pushed yet at all" — including a re-import meant to
         overwrite what the server holds — so reusing that value to also mean
         "lost a race, please pull" would make pullAll() discard a fresh
         re-import in favour of the stale row it was meant to replace.) */
      /* 服务端那份留到结尾再套用。这会儿就替换 rec，等于拿「开始时的快照 + 服务端
         payload」去盖当前状态 —— 这期间用户新填的、新拍的一起没。到结尾对完账再
         adopt，基底用那时候库里的真实内容。 */
      adopted = await (await api("/api/report/"+encodeURIComponent(rec.id))).json();
      /* 提示留到结尾统一报（名字用的是覆盖**之前**那份上的 lostName，人才认得出
         是哪条）—— 这会儿还不知道服务端那份到底盖不盖得下去：对账那一步要是发现
         本地又被改过，adopt 就不执行，人的改动好好地在，那句话就不该说。 */
    }
  }
  for(const slot of Object.keys(rec.photoOps||{})) if(!first.has(slot)) await pushSlot(slot);
  }catch(e){
    /* 半路断了：已经传完的照片先记下来，不然下一轮又从头传一遍 */
    if(Object.keys(snapOps).some(s=>!(s in rec.photoOps))){ await patchRec(rec.id, settle).catch(()=>{}); OPEN().forEach(settle); }
    throw e;
  }
  if(goneAt && !adopted) adopted={ deleted:true, updatedAt:goneAt };
  /* 不能整条写回 rec —— 它是进来时那份快照。整条盖回去就把这期间用户改的抹掉了；
     更糟的是 syncedAt 跟着回到旧值，那条改动连「待上传」都不算，永远不会被推上去。
     昨天在 hydratePhotos 修的是同一个毛病，这里漏了。只合并这一轮真正产生的那几样，
     而且先跟库里对账。 */
  const cleared = Object.keys(snapOps).some(s=>!(s in rec.photoOps));
  /* 还在保存防抖里的改动先写进库，下面对账才看得到（不然刚改的会被服务端那份盖掉） */
  if(adopted) await saveFlush(rec.id);
  let revived=false, dropLocal=false, merged=false;
  /* 这一轮什么都没产出就别开读-改-写：clock_skew 分支（注释里写着「什么都不动」）、
     以及只有照片待传而这批全部失败的记录，原来照样走一次 dbGet+dbPut，而 dbGet 读
     的是整条记录连所有照片 Blob —— 装柜一条十几 MB，每 60 秒一次。 */
  let keptOnly=false;
  const fresh = (!adopted && !(own && own.done) && (rec.syncedAt||0)===snapSynced && !cleared && !Object.keys(newAt).length)
    ? null
    : await patchRec(rec.id, cur=>{
        /* 「服务端已经收到了」是关于服务端的事实，跟本地这期间有没有被改过无关，所以
           无条件合并：syncedAt 记的是这次推上去的那一版，本地要是更新了，记录照样是
           脏的、下轮再推。
           原来把这几样一起卡在对账后面，代价是：装柜 30 张照片要传几分钟，人一直在
           打字 updatedAt 就一直在变，于是每轮都判「不适用」→ photoOps 一格都清不掉
           → 下一轮 30 张全部重传，永远不收敛。 */
        cur.syncedAt = rec.syncedAt;
        settle(cur);
        if(own && own.done) own.apply(cur);
        /* 只有整份 payload 覆盖才需要对账 —— 那才是会盖掉人改动的那个动作。本地这
           期间改过就别盖，让它下轮带着新内容自己去推（重复推一次是幂等的，丢改动
           不是）。 */
        /* 服务器上这条已经删了：原来拿空的那份盖下去，本机离线填的内容和照片整份就没了（2026-12-23）。
           有内容的留住重传；本来就空着的、锁定后删掉的（检验员传不上去）跟着删 */
        if(adopted && adopted.deleted && CFG_TYPES.indexOf(cur.type)<0){
          if(lostWhy==="locked" || isBlankReport(cur)) dropLocal=true;
          else{ recRevive(cur, adopted.updatedAt); revived=true; }
        }
        /* 公告撞上了别人刚发的：自己新发的并进最新清单，再传一次（2026-12-29） */
        else if(adopted && cur.type==="notice" && Array.isArray((adopted.payload||{}).notice)){
          const srv=adopted.payload.notice, mine=noticeOwn(cur).filter(n=>!srv.some(x=>x.id===n.id)), own1=(cur.ntcNew||[]);
          Object.assign(cur, adoptServer(adopted, cur, rec.id)); adoptApplied=true;
          if(mine.length){ cur.notice=mine.concat(srv); cur.ntcNew=own1; cur.updatedAt=recStamp(cur); merged=true; }
        }
        else if(adopted && (cur.updatedAt||0)===snapAt){
          Object.assign(cur, adoptServer(adopted, cur, rec.id));
          adoptApplied=true;
        }
      }).catch(async e=>{
        /* 服务器已经收到了，是本机写不回去（2026-12-30）：只在索引行上记一笔，别当成没传上去、一遍遍重传 */
        console.error("写回本机失败", e);
        if(adopted || own || !(await metaKeep(rec, rec.syncedAt||0, Object.keys(rec.photoOps||{}).length).catch(()=>false))) throw e;
        keptOnly=true; return rec;
      });
  /* 屏幕上正开着的那一份（R / OR / FT，有照片的三个板块）也要把这一轮做完的待办清掉。上面只改了
     库里那份；开着的那份还留着旧待办，人接着一改、一提交，save 就整条写回库，旧待办又活过来 ——
     照片再传一遍，删除则在锁定之后每轮 403（2026-11-24 查 BEAU5989160：16:40:16 删完、16:40:32
     提交，13 格待删全部复活）。守卫跟上面对账同一套：换了动作、换了图的格子不碰。 */
  if(merged){ await noticeLoad(); noticePaintBadge(); scheduleSync(300); return; }
  if(revived){ recReviveOpen(rec.id, adopted.updatedAt); scheduleSync(800); LOST.push({ id:rec.id, why:"revived", name:lostName }); return; }
  if(dropLocal){
    await dbDelete(rec.id);
    if(lostWhy==="locked") LOST.push({ id:rec.id, why:"locked", name:lostName });
    if(UP_WAIT.has(rec.id)) UP_WAIT.get(rec.id).fin("lost");
    return;
  }
  if(restamp){
    const t=Date.now(); await patchRec(rec.id, o=>recRestamp(o,t)); OPEN().forEach(o=>recRestamp(o,t)); scheduleSync(800);
  }
  /* 传的这一会儿里在本机删掉了（新建完马上删的那种）：服务器上也删掉，不然过一会儿又下回来 */
  if(!fresh && !adopted && !(own && own.done) && (rec.syncedAt||0)!==snapSynced && REC_GONE.has(rec.id)){
    delLate(rec);
    return;
  }
  if(fresh) OPEN().forEach(o=>{
    if(o===fresh) return;
    /* 屏幕上那份也要知道传到了哪一版 */
    if(!adopted && !(own && own.done) && (rec.syncedAt||0)>(o.syncedAt||0)) o.syncedAt=rec.syncedAt;
    settle(o);
  });
  if(fresh && rec.locked) lockRepaint(rec.id);
  if(reput && fresh && !keptOnly) scheduleSync(800);
  if(unDeleted && fresh){ LOST.push({ id:rec.id, why:"revived", name:lostName }); }
  /* 报给现场看的那几句统一放在对完账之后 —— 这时候才知道服务端那份到底盖没盖下去。
     一条记录最多报一句「输掉了」：adopt 真执行了就报 lostWhy（抢写输了 / 被锁），
     没执行说明本地改动还在、下一轮自己会带着新内容去推，那就什么都不该说。
     照片被锁挡回来是独立的一路 —— 记录那头没报过的时候才补，否则 reportLost 会把
     同一条记录数成两条。 */
  /* 板块自己的规矩没通过的说一声（处理单的操作） */
  const bad = own ? own.refused() : "";
  if(bad) LOST.push({ id:rec.id, why:bad, name:lostName });
  if(adoptApplied && UP_WAIT.has(rec.id) && !own) UP_WAIT.get(rec.id).fin("lost");
  if(adoptApplied && (!own || own.edited)) LOST.push({ id:rec.id, why:lostWhy, name:lostName });
  else if(photoLocked) LOST.push({ id:rec.id, why:"locked", name:lostName });
  /* 照片输给了别的设备更新的那张（上面 stale 那两支）：记录那头没报过就报一句「已被其他人修改」，
     并且这条正开着的话马上去把服务器那张下回来 —— 那句话里说了「当前显示的是最新版本」 */
  else if(photoStale) LOST.push({ id:rec.id, why:"race", name:lostName });
  if((photoStale || fillKept) && fresh && photoOpen(rec.id).length){
    PHOTO_LIST_AT.delete(rec.id); hydratePhotos(rec.id).catch(()=>{});
  }
  if(photoFail) LOST.push({ id:rec.id, why:"photo", name:lostName });
  /* 服务端那份盖下去了，而且屏幕上正开着这一条：表单里还是输掉的那一版，追上来。
     adopt 被对账挡掉的时候**不能**走这里 —— 从库里重读重画会把人正在打、还没过
     400ms 保存防抖的那几个键入一起抹掉，而他的改动其实一个字都没丢。 */
  if(adoptApplied && fresh) await recReopen(fresh.id);
}

/* /api/report/:id 返回的 photos 行 → serverPhotos 的形状。墓碑（deleted）跳过：
   本地不该去拉一张已经从 R2 删掉的图。 */
const photosOf = rows => {
  const sp={};
  (rows||[]).forEach(p=>{ if(!p.deleted) sp[p.slot]={updatedAt:p.updated_at,size:p.size}; });
  return sp;
};

/* 墓碑分两种（worker.js PHOTO_DEL / PHOTO_GONE）：-1 人单独删的那一张，-2 跟着整条记录一起删的。0 是以前的，分不清 */
const photosGone = (rows, k) => (rows||[]).filter(p=>p.deleted && p.size===k).map(p=>p.slot);

/* 服务端那份 → 本地记录。「抢写输了」（pushOne）和「服务端更新了」（pullAll）做的
   是同一件事，原来各写一份二十几行的重建，于是必然长歪：2026-09-03 就发现 pushOne
   那份漏了 serverPhotos —— 输掉之后再也看不到赢家新加的照片，而且不自愈，因为解决
   完 updatedAt 已经等于服务端的值，pullAll 的「服务端更新才拉」再也不成立。
   注意这不是把六个板块合成一个：板块各有各的行为，那些不能合。这里合的是同步引擎
   自己被抄成两份的同一个动作，以后只会一起对或一起错。

   base = 覆盖之前手上那份：pushOne 传内存里的 rec，pullAll 传 dbGet 出来的
   existing。照片和待传队列只从 base 继承，跟服务端 payload 无关。 */
function adoptServer(full, base, id){
  const rec=Object.assign(blank(), base, {
    id, type: full.type || base.type || "fqc",
    updatedAt: full.updatedAt, syncedAt: full.updatedAt,
    photos: base.photos||{}, photoOps: base.photoOps||{}, photoAt: base.photoAt||{},
    serverPhotos: photosOf(full.photos), photosChecked: true
  }, payloadOf(full.payload||{}));
  rec.checks=Object.assign(defaultChecks(), (full.payload||{}).checks||{});
  /* payloadOf 对没有的板块键写的是 undefined，而 Object.assign 连 undefined 一起
     拷 —— 老版本 payload 里缺的键会把本地已有的抹成空。删掉，别留 undefined。 */
  PAYLOAD_KEYS.forEach(k=>{ if(rec[k]==null) delete rec[k]; });
  const adopt=typeRule(rec.type).adopt; if(adopt) adopt(rec, base);
  /* 别的设备删掉的照片，本地那份也别留着。serverPhotos 已经滤掉墓碑，但 photos
     里是上次下载下来的 blob，原来从不裁剪 —— 那台设备会一直显示一张服务端早就
     没有的照片，永远不自愈（线上 8/22 起累计 18 张墓碑、13 条记录）。
     photoOps 里还挂着的要放过：那是本机刚拍、还没推上去的，裁掉就是把人的照片
     吞了。
     跟着整条记录一起删的、记录后来又恢复了的，不是人删的：手上有就重传（2026-12-23） */
  const lost = full.deleted ? [] : photosGone(full.photos,-2);
  if(photoReput(rec, lost).length) scheduleSync(800);
  photoUnfill(rec, rec.serverPhotos);
  Object.keys(rec.photos).forEach(sl=>{
    if(!rec.serverPhotos[sl] && !rec.photoOps[sl] && lost.indexOf(sl)<0){ delete rec.photos[sl]; delete rec.photoAt[sl]; }
  });
  return rec;
}

async function pullAll(override){
  /* 索引给长超时（bigReply：响应头仍 30 秒，body 可以下到 180 秒，见 api()）。管理员那份不带 types，
     2026-11-14 已经 9,497 行、1.3MB 原文 / 316KB 压缩，用户电脑实测 2.5~3.5 秒；手机弱网、再赶上
     线路绕到欧洲机房（实测 colo=MRS），30 秒下不完就整轮报「同步失败」，下一轮又从头下。 */
  /* 增量：只拿上次以后服务器收到过的（见 fetchIndex）。本机一条都没有就走全量 */
  /* override：通知通道推来的那几条（{id, updated_at, deleted}），只拉它们，不读索引、不动水位 */
  const IDX = override ? { idx:{ reports:override }, commit(){} } : await fetchIndex(!(await metaAll()).length), idx = IDX.idx;
  let pullFailed = false;   /* 这一轮有记录没拉成：水位不挪，下一轮从原处再来 */
  /* 本地索引在拿到服务端索引**之后**再读（跟原来一样）：拉索引那几秒里人新建 / 改的记录也要算进来 */
  const local = {};
  (await metaAll()).forEach(m=>{ local[m.id]=m; });

  /* 照片索引不再从 /api/index 拿（带 v=2 之后服务端就不发了）——
     每条记录的照片行由下面 /api/report/:id 的响应自带，同一份数据，而且更新鲜。 */

  /* deletions are local-only (no network round trip), so they stay a plain
     loop; only the "go fetch this report's full body" half benefits from
     pooling, and pulling it out first also means labRefreshList() below can
     run once for the whole batch instead of once per stale lab row */
  const toFetch=[], goneTypes=new Set();
  for(const row of (idx.reports||[])){
    const mine=local[row.id];
    if(row.deleted){
      if(delHas(row.id)) delDrop(row.id);      /* 正等着删的，别的设备已经删了 */
      /* 六个板块对「别人删了我正开着的这条」反应必须一致。原来只有成品会
         resetToBlank() 并弹一句提示，另外五个什么都不做 —— 于是同一件事在成品是
         「正在填的内容当场没了」，在另外五个是「接着填，下一轮 save 把记录推回去」。
         按这个引擎一贯的 last-write-wins（删除也只是一次写，后来的编辑赢）统一到
         后者：谁都不动屏幕上的表单，人正在填的东西不会被别人的删除销毁。
         代价知道且接受：这样复活回来的记录没有照片 —— apiDeleteReport 把 R2 对象
         真删了，只在 photos 表留墓碑。要连照片一起救，得先让服务端删除改成留一段
         宽限期再收，那是另一件事。 */
      /* 本机还有没传上去的内容就不删，留住重传（recPeerDeleted，2026-12-23） */
      if(mine){
        await recPeerDeleted(row); goneTypes.add(mine.type||"fqc");
        /* 屏幕上正开着这条：表单留着不动，说明一声（原来没有任何提示，2026-12-29） */
        if(RULES.some(b=>b.open && (b.open()||{}).id===row.id && inEntry(b)) && !(await dbGet(row.id).catch(()=>null)))
          toast(L3("当前打开的记录已在其他设备上删除。继续填写将重新保存该记录。","Catatan yang sedang dibuka sudah dihapus di perangkat lain. Bila terus diisi, catatan akan disimpan kembali.","The open record was deleted on another device. If you keep editing, it will be saved again."), 9000);
      }
      continue;
    }
    /* only take the server copy when it is strictly newer, and never while we
       still hold unsent local edits for that report */
    /* ⚠ 这一行不要为了「顺手修一下」去动。2026-09-03 试过改成比 `!==`
       （手上没有未推送改动时，跟服务端对不上就以服务端为准），想让一批被
       时钟超前污染的记录立刻自愈。算下来不值：那批记录在超前的那个时刻过去
       之后，**编辑功能本来就自己恢复**（本地 updatedAt 变成 now，比服务端大，
       推得上去），剩下的只是「没人碰过的那几条一直显示旧日期」，谁编辑一次
       就正了。为这点显示问题动整个同步引擎最核心的判据，不划算。
       真正该堵的是源头 —— 服务端已经对时钟超前的写入直接拒收，见
       worker.js 里 apiPutReport 的 clock_skew 分支。 */
    /* 处理单 / 流程设置只剩个空壳：这台设备用不认识它们的旧页面同步过，内容没存下来，时间却跟服务器一样。要重新下载 */
    if(delSkip(row.id,row.updated_at)) continue;      /* 本机删了、等服务器确认的：不下回来 */
    const rule = typeRule(row.type), hollow = !!mine && !!rule.hollow && rule.hollow(mine);
    const stale = !mine || (mine.updatedAt===mine.syncedAt && (row.updated_at > mine.updatedAt || hollow));
    if(stale) toFetch.push(row);
  }

  const noteFail = rs => { if((rs||[]).some(x=>!x || !x.ok)) pullFailed=true; };
  /* 拉回一条之后对屏幕的交代：正开着的那条要重画、记录表要不要重画。逐条和
     批量两条路共用，别各写一份。各板块自己怎么做见 xx-板块规则 的 pulled / redraw；
     marks 一个板块一格，记着这一轮拉完要重画什么。 */
  const marks=RULES.map(()=>({}));
  /* 有记录被别的设备删了：开着的记录表要重画，不然那一行还在、点开的是别的（2026-12-29） */
  RULES.forEach((b,i)=>{ if(b.box && !$(b.box).hidden && Object.keys(b.types||{}).some(t=>goneTypes.has(t))) marks[i].list=true; });
  const shown = async (rec, rowId)=>{
    tabTell(rec);
    /* 正开着、刚又改了还没写进库的：不换，换了刚填的就没了（on 只认没有待写改动的） */
    const on = o => !!o && o.id===rowId && !savePending(rowId);
    for(let i=0;i<RULES.length;i++) if(RULES[i].pulled) await RULES[i].pulled(rec, on, marks[i]);
  };
  /* 逐条拉：原来的做法，一条一个请求。现在是**后备**：只有一条要拉时直接走它
     （平时 60 秒一轮多半就 0~几条，行为跟以前一模一样），批量那条路失败时也退回它。 */
  /* 本机改过、还没传的。库里那份可能没记上「传到了哪一版」，以索引行为准（见 metaKeep） */
  const changed = b => (b.updatedAt||0)!==Math.max(b.syncedAt||0, (local[b.id]||{}).kept||0);
  const pullOne = async row=>{
    const full = await (await api("/api/report/"+encodeURIComponent(row.id))).json();
    await saveFlush(row.id);
    const rec = await recQueue(row.id, ()=>recSwap(row.id, base=>{
      /* 拉的这一会儿里人又改了，就不换，留给下一轮推上去（批量那条路本来就这么判；原来这里只管处理单，2026-12-23） */
      if(base && changed(base) || delSkip(row.id,full.updatedAt)) return null;      /* 下载的这一会儿里删掉了的，也不写回来 */
      return adoptServer(full, base||{}, row.id);
    }));
    if(rec && R && R.id===rec.id) relabel();
    if(rec) await shown(rec, row.id);
  };
  /* 批量拉：/api/reports?ids= 一次 SYNC_BATCH 条。首次同步要拉上千条，原来一条
     一个请求，时间几乎全耗在往返上（实验室 1,500 条 = 1,500 次往返）。

     写本地也是**一批一个事务**：读旧记录、合并、写回都在同一个 readwrite 事务里，
     原子的。顺带堵了逐条那条路上的一个小窗口：拉的这几秒里人要是改了这条
     （本地 updatedAt≠syncedAt），就**不覆盖**，留给下一轮推上去 —— 跟 toFetch 那条
     「手上有没推的改动就别拿服务端的」是同一个判据，只是在写入那一刻再验一遍。

     任何一批出错（老版本服务端没有这个接口、超时、半路断网）就整批退回逐条拉，
     最差跟以前一样慢，不会拉不下来。401 例外：那是登录过期，逐条也一样过不去 ——
     api() 已经把 SYNC.err 置成 "auth"，跟逐条那条路一样交给它去报，这里直接收手。 */
  const pullBatch = async batch=>{
    /* 前面几批已经确认服务端没有批量接口了，后面的别再白问一次 */
    if(SYNC_BATCH_OFF){ noteFail(await withPool(batch, SYNC_CONCURRENCY, pullOne)); return; }
    let body;
    try{
      body = await (await api("/api/reports?ids="+batch.map(r=>encodeURIComponent(r.id)).join(","),
                              {bigReply:true})).json();
      if(!body || !Array.isArray(body.reports)) throw new Error("bad batch reply");
    }catch(e){
      if(e && e.status===401){ pullFailed=true; return; }
      /* 404/405/400 = 服务端还是老版本（没有这个路由），这个会话里别再试了 */
      if(e && (e.status===404 || e.status===405 || e.status===400)) SYNC_BATCH_OFF=true;
      noteFail(await withPool(batch, SYNC_CONCURRENCY, pullOne));
      return;
    }
    let done=[];
    await saveFlush();
    /* 有一条写不进去，一批都不算：退回逐条，写得进的照样写（2026-12-30） */
    try{ await tx([STORE,META],"readwrite", t=>{
      const st=t.objectStore(STORE), mt=t.objectStore(META);
      body.reports.forEach(full=>{
        if(!full || !full.id || delSkip(full.id,full.updatedAt)) return;
        const g=st.get(full.id);
        g.onsuccess=()=>{
          const base=g.result||{};
          if(g.result && changed(base)) return;   /* 期间被人改了 */
          /* ⚠ try 不能省：IDB 回调里抛异常会让整个事务 abort，而 tx() 只听
             complete / error —— abort 时 promise 可能永远不落地，syncInflight
             不清，整个会话的同步就冻住了。一条坏了只跳过这一条，下一轮再来。 */
          try{
            const rec=adoptServer(full, base, full.id);
            st.put(rec); mt.put(metaOf(rec));
            done.push(rec);
          }catch(err){}
        };
      });
    }); }catch(e){ console.error("批量写入失败，改为逐条", e); noteFail(await withPool(batch, SYNC_CONCURRENCY, pullOne)); return; }
    for(const rec of done) await shown(rec, rec.id);
  };
  if(toFetch.length<=1 || SYNC_BATCH_OFF){
    noteFail(await withPool(toFetch, SYNC_CONCURRENCY, pullOne));
  }else{
    const batches=[];
    for(let i=0;i<toFetch.length;i+=SYNC_BATCH) batches.push(toFetch.slice(i,i+SYNC_BATCH));
    noteFail(await withPool(batches, SYNC_BATCH_CONC, pullBatch));
  }
  /* 该拉的全拉成了才记水位（增量同步）。有一条没成就不记，下一轮从原处再拉一遍，宁可多读几行 */
  if(!pullFailed) IDX.commit();
  const result = { failed: pullFailed };
  for(let i=0;i<RULES.length;i++) if(RULES[i].redraw) await RULES[i].redraw(marks[i]);
  /* ⚠ 到记录表为止，**数据分析看板一律不刷**。这是有意的，别"顺手补上" ——
     它看着很像漏了（六个板块都有看板、render 函数都现成、60 秒轮询也确实把新
     数据拉下来了），但记录表和看板是两种屏：
       记录表是一张列表，多一行少一行不挡你正在看的那一行；
       看板是一屏带筛选的统计，每 60 秒重算一次，人正读着的 KPI 和月度条会自己
       跳动，而筛选条件还都是他自己设的 —— 读到一半数字变了，比晚看到更难受。
     要最新的：切走再切回来，或者动一下筛选，都会重算。
     防火原来多写了一句 ftdashRender()，是六个板块里唯一会自己跳的那个，随
     3a528cf 加看板时带进来的，不是为修什么问题加的 —— 已删，改回跟另外五个一致。 */
  return result;
}

/* 下载一格照片 / 文件的网址，带上服务端那一张的版本（updatedAt）。
   照片接口回的是「缓存一年、期间不用再问」（worker.js apiGetPhoto 的 immutable），而一格的网址
   是固定的 —— 别的设备把这一格重拍了、画图服务把结构图重画了，这台再去下，浏览器直接把
   去年那份缓存交出来，连请求都不发；拿到手还按新版本记进 photoAt，从此再也不会重下。
   2026-11-09 用真的 worker + Chromium 复现：另一台重传之后这台拿到的还是旧内容，刷新页面也一样
   （自己这台重传不受影响 —— 浏览器对同一个网址发过 PUT 会把那份缓存作废）。
   版本进了网址，版本一变网址就变，「一年不用再问」这句话才是真的。服务端只认路径，不看这个参数。 */
const photoUrl = (id, slot, at) =>
  "/api/photo/"+encodeURIComponent(id)+"/"+encodeURIComponent(slot)+(at ? "?v="+at : "");

/** Photos are fetched only when a report is actually opened. */
async function hydratePhotos(id){
  photoOpenedMark(id);   /* 本地照片清理按「多久没打开」判，见 cleanupOldPhotos */
  if(!SYNC.enabled) return;
  const rec = await dbGet(id); if(!rec) return;
  /* serverPhotos 只在「这条记录被同步拉下来」的那一刻写。那一次没写成的话
     （升级窗口里老客户端拿到空索引、或者那轮同步半路断了），它会一直是空的，
     照片就永远不显示 —— 因为记录已经不 stale，再也不会进 toFetch。
     所以这里补一次：没问过就直接跟服务端要这条的照片清单。

     photosChecked 是为了别让「本来就没照片」的记录白问 —— 实验室 1,495 条、
     制程 361 条一张照片都没有，少了这个标记它们每次打开都要多一次请求。
     失败时**不置**标记，留到下次打开再试（离线时就是这条路）。 */
  /* 2026-11-18 起**每次打开都问**（10 秒内重复打开只问一次 —— 成品 load() 和切回录入页会
     连着调两回）。只在「记录本身被拉下来」那一刻记照片清单不够：照片常常比记录晚到 ——
     网慢时传得慢，或者锁定后才补传（worker.js photoGate 允许补传空格）—— 而照片单独到
     服务器不会让记录变新，别的设备就永远不知道。实测 KOCU4682780：管理员电脑 15:24 拉到
     记录，QC 电脑几分钟后补传两张封柜照，管理员电脑「已同步」却一直看不到，重开也没用。
     代价是每次打开多一个几 KB 的请求。 */
  const fresh = PHOTO_LIST_AT.get(id), now = Date.now();
  if(!rec.photosChecked || !fresh || now-fresh>10000){
    try{
      PHOTO_LIST_AT.set(id, now);
      const full = await (await api("/api/report/"+encodeURIComponent(id))).json();
      const sp = photosOf(full.photos);
      /* 清单没变就不写库：装柜一条连照片十几 MB，每次打开都整条读写一遍不值 */
      const same = rec.photosChecked && JSON.stringify(sp)===JSON.stringify(rec.serverPhotos||{});
      /* 别的设备删掉的照片，这边也去掉（2026-12-23，原来只有记录本身变了才去）。只去「问清单之前就在服务器上」的：
         photoAt 有数 = 传上去过 / 下载下来的；还挂着待传标记的、从没传成的都不动。
         而且服务器要写明是人单独删的那一张：跟着整条记录一起删、记录又恢复了的，本机这张可能是最后一份，要重传；
         分不清的（以前删的）留着不动 */
      const at0 = Object.assign({}, rec.photoAt);
      const off = full.deleted || CFG_TYPES.indexOf(rec.type)>=0;
      const gone = off ? [] : photosGone(full.photos,-1).filter(s=>(rec.photos||{})[s] && !(rec.photoOps||{})[s] && at0[s]!=null);
      const lost = off || isViewer() ? [] : photosGone(full.photos,-2).filter(s=>(rec.photos||{})[s] && !(rec.photoOps||{})[s]);
      let reput = 0;
      const put = x => { reput += photoReput(x, lost).length; photoUnfill(x, sp); };
      const over = Object.keys(rec.photoOps||{}).some(s=>sp[s] && photoIsFill(rec,s));
      const drop = x => gone.filter(s=>{
        if(!x.photos || !x.photos[s] || (x.photoOps||{})[s] || (x.photoAt||{})[s]!==at0[s]) return false;
        delete x.photos[s]; delete x.photoAt[s]; return true;
      });
      rec.serverPhotos = sp;
      rec.photosChecked = true;
      if(!same || gone.length || lost.length || over) await patchRec(id, cur=>{ cur.serverPhotos=Object.assign({},sp); cur.photosChecked=true; drop(cur); put(cur); });
      /* 正开着的那份内存记录也跟上，不然下失败的格子判不出「服务器上其实有」（paintPhotoWait） */
      photoOpen(id).forEach(([,x])=>{ x.serverPhotos=Object.assign({},sp); x.photosChecked=true; put(x); drop(x).forEach(s=>photoRepaint(id,s)); });
      drop(rec); put(rec);
      if(reput) scheduleSync(800);
      photoOpen(id).forEach(([b,x])=>{ if(b.photoList) b.photoList(x); });
    }catch(e){ /* 离线 / 服务端出错：下次打开再补 */ }
  }
  /* 只看「本地有没有」不够：别的设备把同一格重拍一张，本地那份还在，就永远不会
     重下 —— serverPhotos 里本来就带着 updatedAt，一直存着没人读。拿它跟手上这张
     的版本（photoAt）比，服务端更新的才拉。 */
  const svAt = s => ((rec.serverPhotos[s]||{}).updatedAt)||0;
  const held = rec.photoAt||{};
  /* photoAt 是后加的字段，老设备上每一张已经缓存的照片都没有它。要是把「没记过」
     当成版本 0，那些照片会因为「服务端更新」被整批重下一遍 —— 装柜一条 30 张
     ≈ 9MB，全司每台设备各来一次，还是串行的。手上有图又没记过版本的，把当前版本
     补上就行，不用下载。 */
  const backfill={};
  const want = Object.keys(rec.serverPhotos||{}).filter(s=>{
    if(rec.photoOps[s]) return false;                 /* 本机还有没推上去的动作，别覆盖 */
    if(PHOTO_LOADING.has(id+"|"+s)) return false;    /* 已经在下（或排着队）了，别重复下 */
    if(!rec.photos[s]) return true;                   /* 本地压根没有 */
    if(!(s in held)){ backfill[s]=svAt(s); return false; }   /* 有图没记过版本 → 补记 */
    return svAt(s) > held[s];                         /* 服务端那张确实更新 */
  });
  if(Object.keys(backfill).length){
    await patchRec(id, cur=>{ cur.photoAt = Object.assign(cur.photoAt||{}, backfill); });
  }
  if(!want.length) return;
  /* 要下的格子先全标「加载中…」（一张一张下，后面的也在等），每下完 / 下失败一格就重画那一格 */
  want.forEach(s=>{ PHOTO_FAILED.delete(id+"|"+s); PHOTO_LOADING.add(id+"|"+s); photoRepaint(id, s); });
  /* 下载到本地这个小袋子里，别往开头那份快照上贴 —— 见下面 patchRec 的说明。 */
  const got={};
  /* 下好的这张还能不能贴：这段时间里人把这一格删了 / 重拍了就不能。只看待传标记不够 —— 删除、重拍已经传完的，
     标记也清掉了，删掉的照片会自己回来（2026-12-23）。删过的服务器清单里没有这一格，重拍过的版本比这张新 */
  const canPut = (x,s)=> !(x.photoOps||{})[s] && !!(x.serverPhotos||{})[s] && ((x.photoAt||{})[s]||0)<=svAt(s);
  for(const slot of want){
    try{
      /* 照片几百 KB 到几 MB：跟结构图下载一样走 bigReply（头 30 秒、正文到 180 秒），慢网下不至于每次都半路掐断 */
      const r = await api(photoUrl(id, slot, svAt(slot)), {bigReply:true});
      got[slot] = await r.blob();
      /* 跟下面落盘那步同一个守卫：这段时间里人可能把这一格删了或者重拍了，两种都
         会留下 photoOps，贴回去就是把人的动作顶掉。落盘那步早就这么判了，这三行
         漏了 —— 结果是库里干净、内存里的 R/OR/FT 被弄脏，人随手再改个字段，
         save() 整条 dbPut 回去就把已删的照片连同 "del" 标记一起写进了库。 */
      photoOpen(id).forEach(([b,x])=>{ if(canPut(x,slot)){ (x.photoAt=x.photoAt||{})[slot]=svAt(slot); x.photos[slot]=got[slot]; b.slot(slot); } });
    }catch(e){ PHOTO_FAILED.add(id+"|"+slot); /* 显示「加载失败，请重试」；下次打开 / 点一下再下 */ }
    finally{ PHOTO_LOADING.delete(id+"|"+slot); photoRepaint(id, slot); }
  }
  if(Object.keys(got).length){
    /* 按 photoOps 判断，不是按「本地有没有」：下载这段时间里人可能把这一格删了或
       者重拍了，两种都会留下 photoOps，贴回去就是把人的动作顶掉。而「本地已有旧
       版」恰恰是应该被覆盖的 —— 那正是重下的原因。 */
    await patchRec(id, cur=>{
      cur.photoAt = cur.photoAt||{};
      Object.keys(got).forEach(s=>{
        if(!canPut(cur,s)) return;
        cur.photos[s]=got[s]; cur.photoAt[s]=svAt(s);
      });
    });
  }
}

/* 落盘前重新读一次，只改要改的那几个字段。
   dbPut 是整条覆盖、不合并，而 hydratePhotos 从开头 dbGet 到最后写盘之间隔着 N
   次网络往返 —— 装柜一条记录最多 30 张照片，仓库那种网速下几十秒很正常。而且它
   在四个调用点全都没有 await，跟 pullAll、pushOne、以及用户自己的 save() 自由
   重叠。把开头那份老快照整条写回去，等于把这段时间里所有人的改动一起抹掉：
   用户刚填的字段没了，同步刚拉下来的服务端新版本也没了，人根本看不出改动被吞了。
   读、改、写在**同一个 readwrite 事务**里（2026-12-29 审查第 5 条）：原来是读一个事务、写一个事务，
   人的保存（saveRun）正好落在两者中间就被整条盖回去 —— 「提交并锁定」屏幕上锁了，本机库和服务器都没锁。
   fn 必须是同步的，里面不能 await（IndexedDB 事务一等就自己提交了）。 */
function patchRec(id, fn){
  return recQueue(id, async()=>{
    const cur = await recSwap(id, r=>{ if(!r) return null; fn(r); return r; });
    if(cur && R && R.id===cur.id) relabel();
    return cur;
  });
}
/* 一个事务里读出这条、交给 fn 改、写回去。fn 收到库里的那份（没有就是 undefined），返回要写的，返回 null = 不写 */
async function recSwap(id, fn){
  let out=null, err=null, bad=null, moved=false;
  /* mem = 照片已经读进内存的那份，拿它的照片代替库里读出来的；这一会儿里照片变过就不写，重来 */
  const run=mem=>tx([STORE,META],"readwrite", t=>{
    const st=t.objectStore(STORE), g=st.get(id); out=err=bad=null; moved=false;
    g.onsuccess=()=>{
      /* 回调里抛异常会让整个事务 abort，先接住，等事务结束再抛 */
      try{
        const cur=g.result;
        if(mem && cur){ if(photoSig(cur)!==mem.sig){ moved=true; return; } ["photos","photoAt","photosChecked"].forEach(k=>{ if(mem.rec[k]!==undefined) cur[k]=mem.rec[k]; }); }
        const r=fn(cur); if(!r) return;
        const m=metaOf(r); out=r;
        try{ st.put(r); t.objectStore(META).put(m); }catch(e){ bad=e; t.abort(); }
      }catch(e){ err=e; }
    };
  });
  try{ await run(); }
  catch(x){ const e=bad||x;
    /* 带照片的写不回去：照片换成内存里新的一份再写（原因见「公共-本地数据库与保存」的 blobRetry） */
    if(err) throw err;
    if(!blobRetry(e, out)) throw e;
    for(let n=0;;n++){
      const rec=await dbGet(id), sig=rec ? photoSig(rec) : "";
      if(rec) await photosFresh(rec, openRecs().find(o=>o.id===id));
      await run(rec && {rec, sig});
      if(!moved) break;
      if(n>=3) throw e;
    }
  }
  if(err) throw err;
  return out;
}
/* 一条记录的照片现在是哪几张：槽位、大小、版本、待传动作 */
const photoSig=r=>JSON.stringify(Object.keys(r.photos||{}).sort().map(s=>[s,(r.photos[s]||{}).size,(r.photoAt||{})[s]||0,(r.photoOps||{})[s]||""]));
/* 同一条记录的「读 → 改 → 写」排队做，一个做完再做下一个（2026-12-22）。处理单的操作和同步回写可能同时发生，
   不排队的话后写的那次会拿着旧的那份盖掉先写的。fn 里不能再对同一条调 recQueue / patchRec（会互相等）。 */
const REC_Q=new Map();
function recQueue(id, fn){
  const p=(REC_Q.get(id)||Promise.resolve()).then(fn, fn);
  const tail=p.catch(()=>{});
  REC_Q.set(id, tail);
  tail.then(()=>{ if(REC_Q.get(id)===tail) REC_Q.delete(id); });
  return p;
}

