/* ── 直接读服务器（用户 2026-12-29：「都改成直接读」）─────────────────────────────────────
   打开记录表、换月份、收到通知、切回页面时，都去问服务器这一段现在有哪几条。先把本机有的画出来，
   服务器回来了再换成服务器的样子，不用干等；本机改了还没传上去的，一直合在一起显示。
   没网、服务器没响应时画本机的，并写明「仅显示本机记录」。

   怎么保证看到的就是服务器上的：/api/list 每次都带回这一段的条数和校验和（各条改动时间取余数相加）。
   本机算一遍，一样 = 一条不多、一条不少、每条都是同一版；不一样就把这一段的编号全部要来，逐条对：
   少的、旧的取回来，本机有而服务器没有的单独问一遍 —— 删掉了就从本机去掉，日期改到别的月份就换成新的。
   判定、统计照旧由页面按同一套规则算，这里只管「有哪几条、是不是最新」。 */

/* 开关：哪个板块出问题，把那一项改成 false，重新发布，那一屏就只画本机的，靠通知通道和每一轮的核对（liveBase）更新，不动数据 */
const LIVE_ON={ fqc:true, iqc:true, ipqc:true, oqc:true, lab:true, cfr1633:true, roll:true, ncr:true, home:true, find:true };

const LIVE_MOD=16777213;      /* 跟 direct-read.js 的 SUM_MOD 一样 */
const LIVE_BATCH=300;         /* 一次取多少条完整内容，服务器上限 500 */
/* 每种类型上次跟服务器对到什么时候（服务器的钟，往前退一分钟）。只用来少传一点：记错了校验和会对不上，照样会全部重问 */
const LIVE_WM_KEY="qc-live-wm";
let LIVE_WM={}; try{ LIVE_WM=JSON.parse(localStorage.getItem(LIVE_WM_KEY)||"{}")||{}; }catch(e){}
const liveWmSave=()=>{ try{ localStorage.setItem(LIVE_WM_KEY, JSON.stringify(LIVE_WM)); }catch(e){} };
/* 这台设备近一年的记录有没有整份取过（见 liveSeed）。以前用增量同步的设备手上本来就是全的，
   从它最后一次同步的时间接着往后问 */
const LIVE_SEED_KEY="qc-live-seed";
let LIVE_SEEDED=false;
try{
  const old=Number(localStorage.getItem("qc-sync-wm"))||0;
  if(old){ liveAll().forEach(t=>{ LIVE_WM[t]=Math.min(LIVE_WM[t]||old, old); }); liveWmSave(); localStorage.setItem(LIVE_SEED_KEY,"1"); localStorage.removeItem("qc-sync-wm"); }
  LIVE_SEEDED=localStorage.getItem(LIVE_SEED_KEY)==="1";
}catch(e){}

/* 日/月/年 → 年-月-日，认不出是空的。跟服务器的式子（direct-read.js 的 DMY）同一个认法：
   这里只用来算校验和，两边对不上也只是多问一次，不会显示错 */
function liveIso(s){
  const m=/^(\d\d)\/(\d\d)\/(\d{4})$/.exec(String(s==null?"":s).trim());
  if(!m || +m[2]<1 || +m[2]>12 || +m[1]<1 || +m[1]>31) return "";
  return toIso(new Date(+m[3],+m[2]-1,+m[1]));
}
const toIso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
/* 这条记录算在哪几天：实验室按批号日期、首页又按测试日期，两个都算 */
function liveDays(m){
  if(m.type!=="lab") return [liveIso(m[typeRule(m.type).day||"date"])];
  const t=liveIso(m.testDate), y=/^(\d\d)(\d\d)(\d\d)$/.exec(m.ymd||"");
  return [y ? liveIso(y[3]+"/"+y[2]+"/20"+y[1]) : t, t];
}
const liveIn=(m,from,to)=>(!from && !to) || liveDays(m).some(d=>!d || (d>=(from||"0000") && d<=(to||"9999")));
/* 本机这一段里服务器收过的那几条：[索引行…]。版本看 syncedAt（本机又改了没传的，服务器上还是那一版） */
async function liveMine(types, from, to){
  const T=new Set(types);
  /* 只剩空壳的（见各板块规则的 hollow）当作没有，校验和就对不上，会重新取 */
  return (await metaAll()).filter(m=>T.has(m.type||"fqc") && (m.syncedAt||0)>0 && liveIn(m,from,to) && !(typeRule(m.type).hollow && typeRule(m.type).hollow(m)));
}
const liveSum=(rows,at)=>rows.reduce((a,x)=>a+at(x)%LIVE_MOD,0);

const liveReady=()=>SYNC.enabled && !whoSwapped();
const liveWhy=e=>!navigator.onLine ? "offline" : e && e.old ? "old" : e && e.status ? "srv" : "net";
/* 仅显示 / 仅搜索本机记录的原因 */
const liveOff=(why,zh,id,en)=>why==="off" ? L3(zh,id.charAt(0).toUpperCase()+id.slice(1),en.charAt(0).toUpperCase()+en.slice(1)) : why==="offline" ? L3("当前网络不可用，"+zh,"Jaringan tidak tersedia, "+id,"No network connection: "+en) : why==="old" ? L3("系统版本已变更，请刷新页面；"+zh,"Versi sistem telah berubah, muat ulang halaman; "+id,"The system version has changed. Refresh the page; "+en) : why==="srv" ? L3("服务器异常，"+zh,"Server mengalami gangguan, "+id,"Server error: "+en)
  : L3("服务器连接失败，"+zh,"Koneksi ke server gagal, "+id,"Server connection failed: "+en);
/* 把这一段跟服务器对齐。返回 { ok, n 动了几条, why 没成的原因 "offline" 没网 | "net" 没有回复 | "srv" 服务器报错 | "old" 服务器退回了没有这几个接口的旧版 } */
async function liveLoad(types, from, to){
  if(!liveReady()) return { ok:false, why:"off", n:0 };
  if(!navigator.onLine) return { ok:false, why:"offline", n:0 };
  try{ return { ok:true, n:await liveDo(types, from, to) }; }
  catch(e){
    if(!(e && e.message==="unauthorized")) console.error("liveLoad", e);
    return { ok:false, why:liveWhy(e), n:1 };      /* 半路断的可能已经换了几条，重画一次 */
  }
}
/* 同上，出错就抛。回动了几条 */
async function liveDo(types, from, to){
  const q="/api/list?types="+types.join(",")+(from?"&from="+from:"")+(to?"&to="+to:"");
  let n=0;
  {
    let mine=await liveMine(types,from,to), same=false, now=0;
    /* 本机这一段是空的就直接要全部；有的先只问变化，一般一次就对上 */
    const wm=Math.min(...types.map(t=>LIVE_WM[t]||0)), since=mine.length ? wm : 0;
    if(since){
      const r=await liveAsk(q+"&since="+since); now=r.now;
      n+=await livePull(r.rows);
      mine=await liveMine(types,from,to);
      same=mine.length===r.n && liveSum(mine,m=>m.syncedAt)===r.sum;
    }
    if(!same){
      const r=await liveAsk(q,{bigReply:true}); now=now||r.now;
      const has=new Set(r.rows.map(x=>x[0]));
      n+=await livePull(r.rows, mine.filter(m=>!has.has(m.id)).map(m=>m.id));
    }
    /* 没问过「变化」的，原来记的时间不能往前挪：这一段以外、那之后的改动还没拿到 */
    if(now){ types.forEach(t=>{ if(since || !LIVE_WM[t]) LIVE_WM[t]=Math.max(LIVE_WM[t]||0, now-60000); }); liveWmSave(); }
  }
  return n;
}
/* 问一次 /api/list，顺便对时。收到响应头就记下时间，不等内容下载完；等了多久取两种计时里大的那个：performance 不受人
   改时间影响，Date 在设备睡过去那段也走（见 clockCheck） */
async function liveAsk(url, opts){
  const p0=performance.now(), w0=Date.now(), r=await api(url,opts), got=Date.now(), took=Math.max(performance.now()-p0, got-w0), b=await r.json();
  clockCheck(b.now, got, took);
  RULES.forEach(x=>{ if(x.clock) x.clock(b.now); });
  return b;
}
/* rows = 服务器说有的（[编号, 类型, 改动时间, 删没删]），gone = 本机有、服务器这一段里没有的编号。
   取内容、合并、处理删除都走 pullAll 那一套：本机有没传的改动就不覆盖 */
async function livePull(rows, gone){
  const list=(rows||[]).map(r=>({ id:r[0], type:r[1], updated_at:r[2], deleted:r[3] }));
  for(let i=0;gone && i<gone.length;i+=LIVE_BATCH){
    const r=await liveRows(gone.slice(i,i+LIVE_BATCH));
    r.rows.forEach(x=>list.push({ id:x.id, type:x.type, updated_at:x.updatedAt, deleted:x.deleted?1:0 }));
    /* missing：服务器上从来没有过这个编号（比如数据库恢复到了从前）。本机可能是最后一份，留着不动 */
  }
  if(!list.length) return 0;
  const r=await pullAll(list);
  if(r.failed) throw new Error("pull failed");
  if(r.n) await liveAfter();
  return r.n;
}
/* ── 每一轮（打开页面、存了东西、定时、断线重连）都做的一次核对：配置、处理单、结构图和近 8 天的检验记录 ──
   顺带把这台设备上次问过以后、全部板块里变过的都带回来（不分日期），一次请求，平常只回几十个字。
   侧边栏角标、自动开单、查重号、没网时翻记录，靠的都是这一份。 */
function liveAll(){ return RULES.flatMap(b=>Object.keys(b.types||{})); }
async function liveBase(){
  if(!LIVE_SEEDED) return liveSeed();
  const d=new Date(); d.setDate(d.getDate()-8);
  return liveDo(liveAll(), toIso(d), "");
}
/* 新设备第一次：先取这个月的，首页就能看；再取近一年的（首页、日历本来就要这一段）。更早的，翻到哪一段取哪一段。
   part = 这个月的到了以后先做什么。首页和同步那边同时要，只取一次 */
let LIVE_SEEDING=null; const LIVE_PART=[];
function liveSeed(part){
  if(part) LIVE_PART.push(part);
  return LIVE_SEEDING || (LIVE_SEEDING=(async()=>{
    const n=new Date(), m0=toIso(new Date(n.getFullYear(),n.getMonth(),1)), all=liveAll();
    await liveDo(all, m0, "");
    for(const f of LIVE_PART) await f();
    await liveDo(all, LIVE_VIEWS["#home"].span()[0], "");
    /* 日期更早、但这几天刚改过的（「最近的报告」按改动时间排） */
    await livePull((await liveAsk("/api/list?types="+all.join(",")+"&from="+m0+"&since="+(Date.now()-3*864e5))).rows);
    LIVE_SEEDED=true; try{ localStorage.setItem(LIVE_SEED_KEY,"1"); }catch(e){}
    return 1;
  })().finally(()=>{ LIVE_SEEDING=null; LIVE_PART.length=0; }));
}
/* 查重号、导入之前：先跟服务器对一遍这几类（或其中一段日期），再看本机。没网、太慢就用本机的，不拦着人 */
const liveNeed=(types, from, to)=>Promise.race([liveLoad(types, from, to), new Promise(r=>setTimeout(r, 3000))]);
/* 打开一条本机没有的记录（别人刚建的、搜索从服务器上找到的）：按编号取回来再开。回 true = 本机有了 */
async function liveFetch(id){
  if(!liveReady() || !navigator.onLine || !SAFE_ID.test(id)) return false;
  try{
    const r=(await liveRows([id])).rows[0]; if(!r || r.deleted) return false;
    await livePull([[r.id, r.type, r.updatedAt, 0]]);
    return !!(await dbGet(id));
  }catch(e){ console.error("liveFetch", e); return false; }
}
const recGet=async id=>(await dbGet(id).catch(()=>null)) || (await liveFetch(id) ? dbGet(id) : null);
const liveRows=async ids=>(await api("/api/rows",{ method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({ids}), bigReply:true })).json();
/* 有记录换过了，跟收到通知拉完一样：待上传的数、侧边栏角标、处理单跟着算 */
async function liveAfter(){
  await refreshPending();
  if($("#home") && $("#home").hidden) sideNgRefresh().catch(()=>{});
  syncedAll();
}

/* ── 哪一屏要读哪一段（板块规则里的 live）─────────────────────────────
   画表的函数画完调一次 liveSee：范围换了、或者这一屏重新打开过，就去问服务器；只是改了筛选字不问。 */
const LIVE_VIEWS={}; RULES.forEach(b=>(b.live||[]).forEach(v=>{ LIVE_VIEWS[v.view]=v; }));
/* 首页：近一年看板和不合格日历要的那一段，加上「最近的报告」里会出现的几类；处理单没有日期，总是整份在里面。
   新设备第一次打开（seed）：先取这个月的画出来，再取前面的，见 liveSeed */
const LIVE_HOME=()=>RULES.flatMap(b=>Object.keys(b.types||{})).filter(t=>typeRule(t).find || !CFG_TYPES.includes(t));
LIVE_VIEWS["#home"]={ view:"#home", on:"home", box:"#home", note:"#hdback", types:LIVE_HOME, draw:async()=>{ await refreshHomeIfVisible(); liveNote("#home"); },
  span(){ const n=new Date(), d=new Date(n.getFullYear(), n.getMonth()-DASH_MONTHS, 1), h=heatStart(heatWeeks($("#hheat"))); return [toIso(h<d?h:d), ""]; },
  none:()=>!(DASH_ROWS||[]).some(m=>LIVE_HOME().includes(m.type||"fqc") && (m.syncedAt||0)>0), seed:true };
/* 不合格处理：单子不多，整份问。换过了由它自己的 synced 重画（正在填表时不打断） */
LIVE_VIEWS["#ncr"]={ view:"#ncr", on:"ncr", box:"#ncr", note:"", types:()=>["ncr"], span:()=>["",""], draw(){} };
const LIVE_AT={};      /* 屏 → { key 问的是哪一段, due 要重新问, busy, why, seq, unread 这一段打开以后还没读完过, long 要写「正在读取」了 } */
const liveOf=view=>LIVE_AT[view]||(LIVE_AT[view]={ key:"", due:true, busy:false, why:"", seq:0 });
/* 这一屏刚打开：下次画完一定问一次 */
function liveOpen(view){ const s=liveOf(view); s.due=true; s.unread=true; }
function liveSee(view){
  const v=LIVE_VIEWS[view]; if(!v || !LIVE_ON[v.on] || $(view).hidden || $(v.box).hidden) return;
  const s=liveOf(view), [from,to]=v.span(), types=v.types(), key=types+"|"+from+"|"+to;
  /* 数据分析上次没问成的：等人再动一下筛选时顺便再问，不自己跳 */
  if(v.once && s.why && !s.busy && !s.self) s.due=true;
  if(s.key!==key || s.due){
    const moved=s.key!==key; if(moved){ s.why=""; s.unread=true; }
    s.key=key; s.due=false; s.busy=true;
    const n=++s.seq;
    const shown=()=>!$(view).hidden && !$(v.box).hidden, fresh=!!v.seed && !LIVE_SEEDED;
    /* 自己叫它重画，不是人动的筛选 */
    const draw=async()=>{ s.self=true; try{ await v.draw(); }finally{ s.self=false; } };
    /* 换了范围马上写「正在读取」；只是重新打开、数据分析，读得慢才写，免得每次闪一下 */
    clearTimeout(s.slow); s.long=moved && !v.once; if(!s.long && (v.once || s.unread)) s.slow=setTimeout(()=>{ s.long=true; liveNote(view); },400);
    const load=async()=>{
      if(!fresh) return liveLoad(types,from,to);
      if(!liveReady() || !navigator.onLine) return liveLoad(types,from,to);
      try{ await liveSeed(async()=>{ if(n!==s.seq) return; s.part=true; if(shown()) await draw(); }); return { ok:true, n:1 }; }
      catch(e){ console.error("liveSeed", e); return { ok:false, why:liveWhy(e), n:1 }; }
    };
    load().then(async r=>{
      if(n!==s.seq) return;      /* 等的时候又换了范围，以后一次为准 */
      s.busy=false; s.part=false; clearTimeout(s.slow); s.why=r.ok ? "" : r.why; if(r.ok) s.unread=false;
      if((r.n || s.wait) && shown()){ s.wait=false; await draw(); } else if(s.due) liveSee(view); else liveNote(view);
    }).catch(e=>console.error("liveSee",e));
  }
  liveNote(view);
}
/* 定时、断线重连、切回页面、点云朵：露着的那一屏再问一次（一轮同步结束时调） */
function liveAgain(){
  for(const view in LIVE_VIEWS){
    const v=LIVE_VIEWS[view], s=liveOf(view);
    if(v.once || $(view).hidden || $(v.box).hidden) continue;
    s.due=true; if(!s.busy) liveSee(view);      /* 正在问的等它回来马上再问一次：问完之后的新改动不能漏 */
  }
}
/* 导出之前：把露着的这一段跟服务器对完再导（2026-12-29：换了范围马上点导出，导出来的少了还没读到的）。
   回 "" = 对过了；没对成回原因，照样导出，由调用的地方提醒「仅包含本机记录」。等的时候又换了范围，以最后那段为准 */
async function liveFirst(view){
  const v=LIVE_VIEWS[view], s=liveOf(view);
  if(!SYNC.enabled) return "";      /* 单机副本：本机的就是全部 */
  if(!LIVE_ON[v.on] || !liveReady()) return "off";
  s.due=true; liveSee(view);
  while((s.busy || s.due) && !$(view).hidden && !$(v.box).hidden){ await new Promise(r=>setTimeout(r,50)); if(!s.busy) liveSee(view); }
  return s.busy || s.due ? "off" : s.why;
}
/* 导出按钮都走这里：make 收到 local（没读到服务器时要写在提示和文件名里的话，读到了是空的），自己生成文件。没导完再点不重复导 */
let LIVE_EXP=false;
async function liveExport(view, make){
  if(LIVE_EXP) return; LIVE_EXP=true;
  try{
    toast(L3("正在读取数据，完成后自动导出…","Memuat data, ekspor berjalan otomatis setelah selesai…","Loading data. The export will start automatically…"), 180000);
    const why=await liveFirst(view);
    await make(why ? { name:L3("（仅本机记录）"," (perangkat ini saja)"," (this device only)"), say:P_SP+liveOff(why,"导出文件仅包含本机记录。","berkas ekspor hanya berisi catatan di perangkat ini.","the export contains only the records on this device.") } : null);
  }catch(e){ console.error("liveExport", e); toast(L3("导出失败，请重试。","Ekspor gagal, coba lagi.","Export failed. Please try again.")); }
  finally{ LIVE_EXP=false; }
}
/* 标题旁边说明看的是不是服务器上的。换了范围还在等服务器时一直写「正在读取」；表是空的更不能写「没有记录」 */
function liveNote(view){
  const v=LIVE_VIEWS[view], s=liveOf(view), at=v.note ? $(v.note) : null; if(!at) return;
  let n=at.nextElementSibling; if(!n || !n.classList.contains("live-n")){ n=document.createElement("span"); n.className="live-n"; at.after(n); }
  const none=s.busy && !s.part && !v.once && (v.none ? v.none() : !$(view).querySelector("tbody [data-row]")); if(none) s.wait=true;      /* 等到了要重画一次，把「正在读取」换回来 */
  n.textContent = v.once && s.busy ? (s.long ? L3("正在读取最新数据…","Memuat data terbaru…","Loading the latest data…") : "")
    : s.part ? L3("正在读取更早的记录…","Memuat catatan sebelumnya…","Loading earlier records…")
    : none || (s.busy && s.long && !s.why) ? L3("正在读取…","Memuat…","Loading…") : s.why && s.why!=="off" ? liveOff(s.why,"仅显示本机记录","hanya menampilkan catatan di perangkat ini","showing records on this device only") : "";
  n.hidden=!n.textContent;
  if(none && !v.none) $(view).querySelectorAll("tbody td").forEach(e=>{ e.textContent=n.textContent; });      /* 只有「没有记录」那一格 */
}
/* ── 搜索：本机的马上出，同时去服务器把全部记录翻一遍（搜索面板用）────────────
   关键字拆成几段交给 /api/find 粗挑，挑回来的由面板按原来的规则再筛（本机删了、等服务器确认的去掉），所以两边对「搜得到」的认法是同一套。
   回 { rows:[索引行…], more }；没网、出错回 { why }。 */
async function liveFind(parts){
  if(!LIVE_ON.find || !liveReady()) return { why:"off" };
  if(!navigator.onLine) return { why:"offline" };
  /* 处理单不多，本机总是整份都有，而且它显示的字大半是算出来的，不去服务器找 */
  const types=LIVE_HOME().filter(t=>!typeRule(t).find);
  const q=parts.map(([w,d])=>({ w, d:d||"", t:types.filter(t=>ckNorm(typeName(t)+" "+tr(typeName(t))).includes(w)) }));
  try{
    const r=await (await api("/api/find?types="+types.join(",")+"&q="+encodeURIComponent(JSON.stringify(q)),{bigReply:true})).json();
    return { more:!!r.more, rows:r.rows.filter(x=>!delSkip(x.id,x.updatedAt)).map(x=>metaOf(adoptServer({ id:x.id, type:x.type, updatedAt:x.updatedAt, payload:x.payload }, {}, x.id))) };
  }catch(e){ console.error("liveFind", e); return { why:liveWhy(e) }; }
}
/* 「范围 + 日期」两个框选的是哪一段：[从, 到]，都是空的 = 全部。算法跟 rangeFilter 一样 */
function rangeSpan(rangeSel, dateSel){
  const range=($(rangeSel)||{}).value||"month", d=parseDMY(fromDateInput(($(dateSel)||{}).value||"")) || parseDMY(today());
  if(range==="all") return ["",""];
  if(range==="day") return [toIso(d),toIso(d)];
  if(range==="month") return [toIso(new Date(d.getFullYear(),d.getMonth(),1)), toIso(new Date(d.getFullYear(),d.getMonth()+1,0))];
  const w=labRangeOf(range,d);
  return [w.from?toIso(w.from):"", w.to?toIso(new Date(w.to.getFullYear(),w.to.getMonth(),w.to.getDate()-1)):""];
}
