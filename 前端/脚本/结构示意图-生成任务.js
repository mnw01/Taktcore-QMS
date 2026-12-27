/* ── 生成任务：提交工艺单 → 画图服务出图 → 管理员发布 ─────────────────────
   方案 B（用户 2026-10-27 定的）：QC / 管理员在这页提交工艺单 xlsx，管理员电脑上的画图服务
   （tools/struct-agent，用本机 Claude Code 按 skill 画）领走、出图、传回来，管理员看过发布。
   记录 type "structjob"，任务数据在 rec.structjob（PAYLOAD_KEYS 里有它）：
     status   queued 排队 / running 在画 / review 待确认 / published 已发布 / failed 失败 / dup 已有没画
     srcName  工艺单原文件名；sheet 工作表（工艺单一张表一款，表名就是完整型号）；langs；note
     by / at  谁、什么时候提交的；model / short / confirm / error / mins 由画图服务填
     redoNote 管理员要求重画时写的说明；force 重画时跳过「已经出过」那道判断
     redoImgs 重画时附的图的槽位（redo1..redo4，用户 2026-11-23 加的）；画图服务等这些图传上来才开画
     redoHist 这个任务以前几轮重画的要求 [{at:那一轮的 requeuedAt, note, pics:附图张数}]（用户 2026-12-11：
              「重画能不能保留上下文」）。点重画时把上一轮的 redoNote 挪进来；画图服务每次重画都把历次要求
              一起交给 Claude，并在上一版图上改（见 tools/struct-agent/agent.mjs 的 redoLines）
     srcFrom  一个 xlsx 勾了几张表时，工艺单只传一份，挂在第一条任务上，其余指过去
   工艺单在 "src" 槽位，出的图在 st_<语言>_<img|pdf>（跟结构图记录同名，查看页直接复用）。
   画图服务的心跳是一条 type "structagent"、id "struct-agent" 的记录（2 分钟一次）。
   权限在服务端（worker.js jobGateReport / jobGatePhoto）：QC 只能建任务；观察者只读，
   提交不了（用户 2026-10-27：这个口子不开）。 */
const ST_AGENT_ID="struct-agent";
const ST_JOB_ACTIVE=["pending","queued","running","review"];
/* 工艺单整本导出可以有 25MB（弹簧那本 46 张表），照片的 8MB 上限装不下；
   服务端给 "src" 槽位单独放宽到同一个数（worker.js MAX_SRC_BYTES），改一个必须改另一个 */
const ST_SRC_MAX=30*1024*1024;
const stIsJob = r => !!r && r.type==="structjob";
const stJobOf = r => (r && r.structjob) || {};
const ST_JOB_LABEL={ pending:["待批准","Menunggu persetujuan"], queued:["排队中","Antre"], running:["生成中","Diproses"], review:["待确认","Perlu dicek"],
  published:["已发布","Diterbitkan"], failed:["失败","Gagal"], dup:["已有，未画","Sudah ada"] };
const stJobLabel = st => { const l=ST_JOB_LABEL[st]; return l ? tPair(l[0],l[1]) : (st||"—"); };
const stJobPill = st => '<span class="stpill '+({pending:"review",queued:"run",running:"run",review:"review",published:"ok",failed:"bad"}[st]||"")+'">'+esc(stJobLabel(st))+'</span>';
function stJobTitle(r){ const j=stJobOf(r); return j.model || stModel(r) || j.sheet || j.srcName || "—"; }
function stJobSub(r){ const j=stJobOf(r); return [j.at ? fmtDT(j.at) : "", j.by ? tr(j.by) : ""].filter(Boolean).join(" · "); }
const stJobKey = r => { const j=stJobOf(r); return stCode(j.model || j.sheet || stModel(r)); };
async function stLoadType(type){
  let ids=[];
  try{ ids=(await metaAll()).filter(m=>m.type===type).map(m=>m.id); }catch(e){}
  return (await dbGetMany(ids).catch(()=>[])).filter(Boolean);
}

/* 「几点」：今天的只写 HH:MM，跨天的带日期（额度可能到第二天才恢复） */
function stHM(t){
  const d=new Date(t), n=new Date(), p=x=>String(x).padStart(2,"0");
  return d.toDateString()===n.toDateString() ? p(d.getHours())+":"+p(d.getMinutes()) : fmtDT(t);
}
/* 排队中、但上一次是因为额度用完被放回来的：画图服务会等到 waitUntil 再领 */
const stJobWait = j => j && j.status==="queued" && j.waitUntil && j.waitUntil>Date.now() ? j.waitUntil : 0;
const stWaitText = t => L3(stHM(t)+" 后自动重试", "dicoba lagi otomatis "+stHM(t), "auto-retry at "+stHM(t));

/* ── 画图服务 / 问答服务在不在线：两边一套判断（用户 2026-11-29：「走的不是同一个通道吗？为啥不统一」）──
   两个服务是同一个程序（tools/struct-agent），共用一条心跳（struct-agent 这条记录）和同一个通知通道：
     1. 心跳 3 个周期（至少 6 分钟）内来过。心跳是那台电脑自己定时写的，休眠 / 关机就停；
     2. 通知通道没明确说它断了（AGENT_HUB：true 连着 / false 断了 / null 不知道）。只看通道不行——
        电脑休眠时连接不会正常关闭，服务器那头要很久才发现，通道会一直说「连着」；
     3. 交过去的活该被领走时没被领走：服务领到问题 / 任务会马上补一次心跳（agent.mjs beat(true)、
        qa.mjs onBusy），所以「交出去以后一次心跳都没来、也不在忙别的」就是那台电脑睡着了。
        问题见 askStuck，任务见 stJobStuck。 */
let AGENT_HUB=null;
const agentBeatFresh = b => !!(b && b.at) && Date.now()-b.at < Math.max(3*(b.beatSec||120)*1000, 6*60e3);
const agentReachable = b => agentBeatFresh(b) && AGENT_HUB!==false;
/* 画图任务排着没人领：画图服务收到通道推送马上领，最迟 60 秒轮询一次（agent.mjs pollSec），给 90 秒。
   正在画别的（有「生成中」的 / 心跳说 busy）、暂停中（hold）、等额度（waitUntil）都是正常排队，不算 */
const ST_PICKUP_MS=90e3;
function stJobStuck(jobs,a){
  if(!a || a.busy || (a.hold && a.hold.kind)) return false;
  if(jobs.some(r=>stJobOf(r).status==="running")) return false;
  return jobs.some(r=>{ const j=stJobOf(r);
    if(j.status!=="queued" || stJobWait(j)) return false;
    const since=Math.max(r.updatedAt||0, j.waitUntil||0);
    return Date.now()-since > ST_PICKUP_MS && (a.at||0) < since; });
}
let ST_AGENT_TIMER=0, ST_BEAT=null, ST_BEAT_AT=0;
/* 心跳直接问服务器（跟问答面板 askBeat 一样）：服务器不推心跳的变化（worker.js「心跳不通知」），
   本机那份要等定时同步（连着通道时最长 5 分钟）才更新，拿它判「6 分钟没来」会误报离线。
   30 秒内问过就用上次的；断网时退回本机那份 */
async function stBeatGet(){
  if(ST_BEAT_AT && (Date.now()-ST_BEAT_AT < 30e3 || document.hidden)) return ST_BEAT;   /* 切到后台不再问 */
  try{ ST_BEAT=((await (await api("/api/report/"+ST_AGENT_ID)).json()).payload||{}).structagent||null; ST_BEAT_AT=Date.now(); return ST_BEAT; }
  catch(e){
    if(e && e.status===404){ ST_BEAT=null; ST_BEAT_AT=Date.now(); return null; }
    const r=await dbGet(ST_AGENT_ID).catch(()=>null); return (r && r.structagent) || null;
  }
}
/* 画图服务在线没有：按上面那套判断。
   在线时还要看 hold —— 画图服务暂停领任务时随心跳报上来（tools/struct-agent/agent.mjs）：
     { kind:"quota",  reason, until }  Claude 额度用完，到 until 自己继续
     { kind:"script", reason }         画图脚本版本落后 / 读不到脚本文件夹，换好了自己继续
     { kind:"login",  reason }         Claude 登录失效，在画图电脑上重新登录后自己继续
   两种都不用在页面上点什么，但「脚本」那种要有人去换文件，所以把原因原文写出来。
   离线时不看 hold：那是关机前的旧状态。 */
async function stAgentPaint(jobs){
  const el=$("#st-agent"); if(!el) return;
  const a=await stBeatGet();
  if(!jobs) jobs=await stLoadType("structjob").catch(()=>[]);
  const stuck=!!a && agentReachable(a) && stJobStuck(jobs,a);
  const on=!!a && agentReachable(a) && !stuck;
  const h=on && a.hold && a.hold.kind ? a.hold : null;
  /* 离线 / 没响应时还有没做完的任务：告诉人任务没丢，服务恢复后接着做 */
  const pending=!on && jobs.some(x=>["queued","running"].includes(stJobOf(x).status));
  el.classList.toggle("on", on && !h);
  el.classList.toggle("hold", !!h);
  el.title = h ? (h.reason||"") : "";
  el.textContent = !a ? tr("画图服务未启动")
    : h ? tr("画图服务暂停")+" · "+(h.kind==="quota"
          ? L3("Claude 额度已用完，"+stHM(h.until)+" 后继续", "kuota Claude habis, lanjut "+stHM(h.until), "Claude quota used up, resumes at "+stHM(h.until))
          : h.kind==="login" ? tr("Claude 登录已失效") : tr("画图脚本需更新"))
    : on ? tr(a.busy ? "画图服务在线 · 正在绘制" : "画图服务在线")
    : stuck ? tr("画图服务没有响应")
    : tr("画图服务离线")+" · "+fmtDT(a.at);
  /* 详细原因单独一行：额度那种一句话已经说完；脚本那种要告诉人去换哪个文件。
     原因是画图服务写的中文原文（带文件名和版本号），印尼语界面给一句通用说明。 */
  const hl=$("#st-hold");
  if(hl){
    const show = (!!h && h.kind!=="quota") || (!!a && pending);
    hl.hidden=!show;
    hl.textContent = !show ? "" : !h
      ? tr("运行画图服务的电脑可能已休眠或关机。任务已保存，服务恢复后自动继续。")
      : LATIN && h.kind==="login"
      ? L3("", "Login Claude di komputer gambar sudah tidak berlaku. Perlu login ulang di komputer itu. Tugas yang masuk tetap antre.",
              "The Claude sign-in on the drawing computer has expired. Sign in again on that computer. New jobs stay in the queue.")
      : LATIN
      ? L3("", "Skrip gambar di komputer admin lebih lama dari versi yang diminta skill. Taruh skrip baru di folder 「结构图skill」, layanan lanjut sendiri. Tugas yang masuk tetap antre.",
              "The drawing script on the admin computer is older than the skill requires. Put the new script in the \"结构图skill\" folder and the service resumes by itself. New jobs stay in the queue.")
      : (h.reason||tr("画图脚本需更新"))+" "+tr("期间提交的工艺单将进入排队。");
  }
  /* 状态会随时间变（心跳过期、任务排太久），没有新数据进来也要到点重画一次；页面开着时至少每分钟重读一次心跳 */
  clearTimeout(ST_AGENT_TIMER);
  if(!el.closest("[hidden]")){
    const waits=[60e3];
    if(a && agentBeatFresh(a)) waits.push(a.at+Math.max(3*(a.beatSec||120)*1000, 6*60e3)-Date.now());
    jobs.forEach(x=>{ const j=stJobOf(x); if(j.status==="queued" && !stJobWait(j)) waits.push(Math.max(x.updatedAt||0, j.waitUntil||0)+ST_PICKUP_MS-Date.now()); });
    const next=Math.min(...waits.filter(w=>w>0));
    if(isFinite(next)) ST_AGENT_TIMER=setTimeout(()=>stAgentPaint(), next+1000);
  }
}

/* 收起的已完成任务展开了没有（列表底下那行「N 条已完成任务，点击显示」，用户 2026-11-17 定的原话） */
let ST_JOB_OLD=false;
async function stJobsRender(){
  const card=$("#stjobs"); if(!card) return;
  const jobs=await stLoadType("structjob");
  /* 还在走流程的、失败的一直列着；做完的（发布 / 已有）最后一次变动（发布 / 重画）后只留 1 天，
     再早的收起来，列表底下给一行「N 条已完成任务，点击显示」（用户给的原话，别加字）—— 用户 2026-11-17
     以为任务少了一半，其实只是收起来了。收起不是删除，记录都还在。 */
  /* 3 天改 1 天（用户 2026-11-17：底下有「N 条已完成任务，点击显示」了，不用留那么久） */
  const since=Date.now()-1*864e5;
  const q=($("#stjob-q").value||"").trim().toLowerCase();
  const hit=r=>{ const j=stJobOf(r); return !q || [stJobTitle(r), j.sheet, j.srcName].some(x=>String(x||"").toLowerCase().includes(q)); };
  /* 按发布 / 画完的时间算，不按记录的 updatedAt：画图服务事后补字段（2026-11-26 补产品名称）会刷新 updatedAt，
     不能因此让早就做完的任务又冒回列表 */
  const isOld=r=>{ const j=stJobOf(r), st=j.status;
    return !ST_JOB_ACTIVE.includes(st) && st!=="failed" && ((st==="published" && j.publishedAt) || j.doneAt || r.updatedAt || 0)<=since; };
  /* 按型号搜的时候不收，旧任务也要找得到 */
  const matched=jobs.filter(hit);
  const oldN = q ? 0 : matched.filter(isOld).length;
  const rows=matched.filter(r=>q || ST_JOB_OLD || !isOld(r))
                 .sort((a,b)=>(stJobOf(b).at||b.updatedAt||0)-(stJobOf(a).at||a.updatedAt||0));
  /* 观察者也一直看得到这张卡片（用户 2026-10-27：「观察者也能看到生图任务，但是不能操作」），
     只是没有提交按钮、点进去没有发布 / 重画 / 删除；空的时候不提示去提交 */
  card.hidden = false;
  /* 生成任务在另一屏，管理员不切过去就看不到有事等着 —— 标签上挂个数：待批准 + 待确认 */
  const todo=isAdmin() ? jobs.filter(r=>["pending","review"].includes(stJobOf(r).status)).length : 0;
  const bd=$("#st-jobbadge");
  if(bd){ bd.hidden=!todo; bd.textContent=todo>99 ? "99+" : String(todo); }
  const body=rows.map((r,i)=>{
    const j=stJobOf(r);
    return '<tr data-row="'+esc(r.id)+'"'+(stMarked(r.id) ? ' class="cur"' : '')+'>'+
      '<td class="seq">'+(i+1)+'</td>'+
      '<td>'+esc(j.at ? fmtDT(j.at) : "")+'</td>'+
      '<td class="stsrc" title="'+esc(j.srcName||"")+'">'+esc(j.srcName||"")+'</td>'+
      '<td class="stmodel">'+esc(stJobTitle(r))+'</td>'+
      '<td>'+esc((j.langs||[]).map(stLangName).join(P_LIST))+'</td>'+
      '<td>'+recGoBtn(stJobPill(j.status)+(stJobWait(j) ? '<span class="stwait">'+esc(stWaitText(stJobWait(j)))+'</span>' : ''))+'</td></tr>';
  }).join("");
  $("#stjob-table").innerHTML='<thead><tr><th class="seq">序号</th><th>提交时间</th><th>工艺单</th><th>型号</th><th>语言</th><th>状态</th></tr></thead><tbody>'+
    (body || (oldN ? '' : '<tr><td class="frec-empty" colspan="6">'+(q ? '没有符合筛选的任务。' : isViewer() ? '暂无生成任务。' : '暂无生成任务，请点击「+ 提交工艺单」并选择工艺单 xlsx。')+'</td></tr>'))+
    (oldN ? '<tr class="stjob-more"><td colspan="6"><button type="button" id="stjob-more">'+
      esc(LANG==="en"
        ? (ST_JOB_OLD ? "Hide "+oldN+" finished job"+(oldN===1?"":"s") : oldN+" finished job"+(oldN===1?"":"s")+", click to show")
        : LANG==="id"
        ? (ST_JOB_OLD ? "Sembunyikan "+oldN+" tugas selesai" : oldN+" tugas selesai, klik untuk tampilkan")
        : (ST_JOB_OLD ? "收起 "+oldN+" 条已完成任务" : oldN+" 条已完成任务，点击显示"))+
      '</button></td></tr>' : '')+'</tbody>';
  const more=$("#stjob-more");
  if(more) more.addEventListener("click",()=>{ ST_JOB_OLD=!ST_JOB_OLD; stJobsRender(); });
  await stAgentPaint(jobs);
}

/* 查看页里任务那一块：状态、提交信息、待确认清单、管理员的按钮 */
function stPaintJobInfo(){
  const job=stIsJob(ST);
  $("#st-jobinfo").hidden=!job;
  if(!job) return;
  const j=stJobOf(ST);
  const bits=[stJobPill(j.status)];
  if(j.srcName) bits.push(esc(L3("工艺单：","File: ","File: ")+j.srcName));
  if(j.sheet && j.sheet!==stJobTitle(ST)) bits.push(esc(L3("工作表：","Sheet: ","Sheet: ")+j.sheet));
  if((j.langs||[]).length) bits.push(esc(L3("语言：","Bahasa: ","Languages: ")+j.langs.map(stLangName).join(LATIN?", ":"、")));
  if(j.mins) bits.push(esc(L3("用时 ","Durasi ","Took ")+j.mins+L3(" 分钟"," menit"," min")));
  if(j.note) bits.push(esc(L3("说明：","Catatan: ","Note: ")+j.note));
  if(j.redoNote) bits.push(esc(L3("重画说明：","Catatan ulang: ","Redraw note: ")+j.redoNote));
  else if((j.redoImgs||[]).length) bits.push(esc(L3("重画（见附图）","Gambar ulang (lihat gambar)","Redraw (see images)")));
  if(j.error) bits.push('<b style="color:var(--no)">'+esc(j.error)+'</b>');
  /* 放回排队有两种原因（画图服务写的 waitWhy）：额度用完、画到一半出错（2026-11-13 加的，过 15 分钟重试） */
  if(stJobWait(j)) bits.push(esc((j.waitWhy==="error" ? L3("上次绘制中断，","Gagal di tengah jalan, ","Last run was interrupted, ")
                                                      : L3("Claude 额度已用完，","Kuota Claude habis, ","Claude quota used up, "))+stWaitText(stJobWait(j))));
  $("#st-jobstat").innerHTML=bits.map(b=>'<span>'+b+'</span>').join("");
  const c=Array.isArray(j.confirm) ? j.confirm : [];
  $("#st-confirm").hidden=!c.length;
  /* 发布了就不是「待」确认了（用户 2026-10-30），清单留着当记录看 */
  $("#st-confirm b").textContent=tr(j.status==="published" ? "确认项" : "待确认");
  $("#st-confirm-list").innerHTML=c.map(x=>'<li>'+esc(x)+'</li>').join("");
  $("#st-jobacts").hidden=!isAdmin();
  $("#st-approve").hidden = j.status!=="pending";
  $("#st-pub").hidden = j.status!=="review";
  $("#st-redo").hidden = !["review","failed","dup","published"].includes(j.status);
  stPaintRedoShown(j);
}
/* 重画时附的图：放在任务信息下面，谁打开都看得到；点开走大图查看 */
let ST_SHOWN_URLS=[];
async function stPaintRedoShown(j){
  const box=$("#st-redoshown"), slots=Array.isArray(j.redoImgs) ? j.redoImgs : [], rid=ST && ST.id;
  const key=rid+"|"+slots.join(",");
  if(box.dataset.key===key && (slots.length ? box.children.length : true)) return;
  box.dataset.key=key;
  ST_SHOWN_URLS.forEach(u=>URL.revokeObjectURL(u)); ST_SHOWN_URLS=[];
  box.innerHTML=""; box.hidden=!slots.length;
  if(!slots.length) return;
  const blobs=await Promise.all(slots.map(s=>stBlob(rid, s).catch(()=>null)));
  if(box.dataset.key!==key) return;                      /* 等下载的时候换了一条 */
  const urls=blobs.map(b=>b ? URL.createObjectURL(b) : null);
  ST_SHOWN_URLS=urls.filter(Boolean);
  const items=urls.map((u,i)=>u ? { src:u, cap:tr("重画附图")+" "+(i+1) } : null).filter(Boolean);
  box.innerHTML=urls.map((u,i)=>u ? '<button type="button" class="stredopic" data-stshown="'+i+'"><img src="'+u+'" alt=""></button>' : "").join("");
  box.hidden=!items.length;
  box.onclick=e=>{ const b=e.target.closest("[data-stshown]"); if(!b) return;
    const at=items.findIndex(it=>it.src===urls[+b.dataset.stshown]); lbShow(items, at); };
}

/* xlsx 是 zip：直接读 xl/workbook.xml 拿工作表名（隐藏的不算），不用引库。
   读不出（旧版 .xls、坏文件）返回 null。 */
async function stXlsxSheets(file){
  const u8=new Uint8Array(await file.arrayBuffer()), dv=new DataView(u8.buffer);
  let e=-1;
  for(let i=u8.length-22; i>=Math.max(0,u8.length-65557); i--) if(dv.getUint32(i,true)===0x06054b50){ e=i; break; }
  if(e<0) return null;
  const n=dv.getUint16(e+10,true); let p=dv.getUint32(e+16,true);
  for(let k=0;k<n;k++){
    if(dv.getUint32(p,true)!==0x02014b50) return null;
    const method=dv.getUint16(p+10,true), csize=dv.getUint32(p+20,true);
    const nl=dv.getUint16(p+28,true), xl=dv.getUint16(p+30,true), cl=dv.getUint16(p+32,true), off=dv.getUint32(p+42,true);
    const name=new TextDecoder().decode(u8.subarray(p+46, p+46+nl));
    if(name==="xl/workbook.xml"){
      const at=off+30+dv.getUint16(off+26,true)+dv.getUint16(off+28,true);
      const data=u8.subarray(at, at+csize);
      const raw = method===0 ? data : new Uint8Array(await new Response(
        new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      const xml=new TextDecoder().decode(raw);
      const unx=s=>s.replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,"&");
      return [...xml.matchAll(/<sheet\b[^>]*>/g)].map(m=>m[0])
        .filter(t=>!/\bstate="(hidden|veryHidden)"/.test(t))
        .map(t=>{ const x=/\bname="([^"]*)"/.exec(t); return x ? unx(x[1]).trim() : ""; }).filter(Boolean);
    }
    p+=46+nl+xl+cl;
  }
  return null;
}

/* 提交面板。防重复（用户 2026-10-27：「已经出过的不要重复做」），每张工作表按短号比：
     · 有任务还在走（排队 / 在画 / 待确认）→ 正在做，不能勾
     · 同一个完整型号已经发布、选的语言都有 → 已经出过，不能勾
     · 同型号已有一部分语言 → 只画缺的
     · 短号一样、完整型号不一样（新年月版本）→ 可以画，发布时替换旧版
   画图服务领任务前还会再查一次（两个人同时交同一款时靠那一道）。 */
let ST_SUB=null;
const stSubLangs = () => [...document.querySelectorAll("[data-stsublang]")].filter(x=>x.checked).map(x=>x.dataset.stsublang);
/* 主表 / 附表。一份工艺单 xlsx 通常是「1 张主表 + 附表」：主表是这一款的工艺说明（表名就是
   完整型号），附表是同一款的「产品工艺单图片」「商标图片」—— 是一个整体，不是几款（用户
   2026-10-27 截图指出第一版把附表也列成可勾的「型号」）。表名带中文、或是 Sheet1 这种默认名
   的算附表；只有整本工艺单（几十款一本）才有多张主表，那时才让人勾。 */
const stIsAuxSheet = n => /[㐀-鿿]/.test(n) || /^sheet\s*\d*$/i.test(n);
/* 一张主表都没有：整本当一款交，型号让画图服务认；防重复先拿文件名开头的型号顶一下 */
const stFileModel = n => (/^[A-Z]{1,4}-\d{4}M[0-9A-Z]+(?:-[0-9A-Z]+)*/i.exec(String(n||""))||[""])[0];
/* 一次可以选好几个工艺单 xlsx（用户 2026-10-28）。ST_SUB.items 每项是一个文件：
   { file, models: 主表名（没有主表时是 [""]，型号让画图服务认）, aux: 附表名 }。
   面板上按文件分组；每一款一行。只有一款时照旧不出勾选框。 */
async function stSubStates(){
  const langs=stSubLangs();
  const structs=await stLoadType("struct"), jobs=await stLoadType("structjob");
  const seen=new Set(), out=[];
  ST_SUB.items.forEach((it,fi)=>it.models.forEach(name=>{
    const k=stCode(name || stFileModel(it.file.name));
    const st={ fi, name, label:name || stFileModel(it.file.name), fname:it.file.name };
    if(!k){ out.push(Object.assign(st,{ ok:true, langs, why:"" })); return; }
    /* 这一批里两个文件是同一款：只交第一个 */
    if(seen.has(k)){ out.push(Object.assign(st,{ ok:false, why:L3("这批里重复了","Duplikat di pilihan ini","Duplicate in this selection") })); return; }
    seen.add(k);
    const busy=jobs.find(j=>ST_JOB_ACTIVE.includes(stJobOf(j).status) && stJobKey(j)===k);
    if(busy){ out.push(Object.assign(st,{ ok:false, why:L3("正在做（","Sedang dikerjakan (","In progress (")+stJobLabel(stJobOf(busy).status)+(LATIN?")":"）") })); return; }
    const rec=structs.find(r=>stCode(stModel(r))===k);
    if(!rec){ out.push(Object.assign(st,{ ok:true, langs, why:"" })); return; }
    const full=k!==name.trim().toUpperCase();
    if(full && stModel(rec).toUpperCase()!==name.trim().toUpperCase()){
      out.push(Object.assign(st,{ ok:true, langs, why:L3("已有另一个版本 ","Sudah ada versi lain ","Another version exists: ")+stModel(rec)+L3("，发布后替换",", akan diganti saat terbit",", replaced on publish") })); return; }
    const sl=stSlots(rec), miss=langs.filter(l=>!stHasLang(sl,l));
    if(!miss.length){ out.push(Object.assign(st,{ ok:false, why:L3("已经出过","Sudah pernah dibuat","Already drawn") })); return; }
    out.push(Object.assign(st,{ ok:true, langs:miss, why:L3("只画 ","Hanya buat ","Only draw ")+miss.map(stLangName).join(LATIN?", ":"、") }));
  }));
  return out;
}
async function stSubPaint(){
  if(!ST_SUB) return;
  /* 语言名是短词，不进全局词典，跟查看页一样在这里按界面语言填 */
  document.querySelectorAll("[data-stsublang]").forEach(x=>{ x.nextElementSibling.textContent=stLangName(x.dataset.stsublang); });
  const states=await stSubStates(), one=states.length===1, items=ST_SUB.items;
  /* 重画（改语言）时保留人勾过的；第一次画时「一个文件就一款」的默认勾上 ——
     一次选好几个文件，就是每个都要画；一本几十款的工艺单才要人自己挑 */
  const first=!$("#st-sheets").dataset.painted;
  const prev=new Set([...document.querySelectorAll("[data-stsheet]:checked")].map(x=>x.dataset.stsheet));
  const mb=items.reduce((n,it)=>n+it.file.size,0)/1048576;
  $("#st-subfile").textContent = items.length===1 ? items[0].file.name+" · "+mb.toFixed(1)+" MB"
    : L3("已选 "+items.length+" 个文件 · ", items.length+" file · ", items.length+" files · ")+mb.toFixed(1)+" MB";
  const okN=states.filter(x=>x.ok).length;
  $("#st-subhint").textContent = one ? "" : LANG==="en" ? states.length+" models, tick the ones to draw"+(okN<states.length ? " ("+(states.length-okN)+" can't be submitted, see notes below)" : "") : (LANG==="id" ? states.length+" model, centang yang mau dibuat" : "共 "+states.length+" 款，勾要画的"+(okN<states.length ? "（"+(states.length-okN)+" 款不能交，见后面说明）" : ""));
  const auxOf = it => it.aux.length ? '<span class="stsubhint">'+esc(L3("附表（一起交给画图）：","Lampiran (ikut dikirim): ","Attached sheets (sent along): ")+it.aux.join(LATIN?", ":"、"))+'</span>' : "";
  const nameOf = x => x.label || L3("（型号由画图服务从表里认）","(dibaca oleh layanan gambar)","(read by the drawing service)");
  /* 一款：不出勾选框，直接写型号和能不能交 */
  if(one){
    const x=states[0];
    $("#st-sheets").innerHTML='<div class="stchk'+(x.ok?'':' off')+'"><span>'+esc(tr("型号"))+'</span><b>'+esc(nameOf(x))+'</b>'+
      (x.why?'<small>'+esc(x.why)+'</small>':'')+'</div>'+auxOf(items[0]);
    $("#st-sheets").dataset.painted="1";
    return;
  }
  $("#st-sheets").innerHTML=items.map((it,fi)=>{
    const rows=states.map((x,i)=>[x,i]).filter(([x])=>x.fi===fi);
    const head = items.length>1 ? '<div class="stsubfile">'+esc(it.file.name)+'</div>' : "";
    return head+rows.map(([x,i])=>{
      const on = x.ok && (first ? it.models.length===1 && items.length>1 : prev.has(String(i)));
      return '<label class="stchk'+(x.ok?'':' off')+'"><input type="checkbox" data-stsheet="'+i+'"'+(on?' checked':'')+(x.ok?'':' disabled')+'>'+
        '<span>'+esc(nameOf(x))+'</span>'+(x.why?'<small>'+esc(x.why)+'</small>':'')+'</label>';
    }).join("")+auxOf(it);
  }).join("");
  $("#st-sheets").dataset.painted="1";
}
$("#st-subbtn").addEventListener("click",()=>{ if(isViewer()) return; $("#stsubpick").value=""; $("#stsubpick").click(); });
$("#stsubpick").addEventListener("change",async e=>{
  const files=[...(e.target.files||[])]; e.target.value="";
  if(!files.length || isViewer()) return;
  const items=[], bad=[];
  for(const f of files){
    if(!/\.xlsx$/i.test(f.name)){ bad.push(f.name+L3("（不是 .xlsx）"," (bukan .xlsx)"," (not .xlsx)")); continue; }
    if(f.size>ST_SRC_MAX){ bad.push(f.name+L3("（超过 30 MB）"," (lebih dari 30 MB)"," (over 30 MB)")); continue; }
    let names=null;
    try{ names=await stXlsxSheets(f); }catch(err){}
    if(!names || !names.length){ bad.push(f.name+L3("（无法读取工作表）"," (sheet tidak terbaca)"," (sheets unreadable)")); continue; }
    const models=names.filter(n=>!stIsAuxSheet(n)), aux=names.filter(stIsAuxSheet);
    items.push({ file:f, models: models.length ? models : [""], aux });
  }
  if(bad.length) toast(L3("跳过：","Dilewati: ","Skipped: ")+bad.join(LATIN?", ":"、"), 7000);
  if(!items.length) return;
  ST_SUB={ items };
  $("#st-subnote").value="";
  delete $("#st-sheets").dataset.painted;
  $("#st-sheets").innerHTML="";
  await stSubPaint();
  $("#st-subp").hidden=false;
});
document.querySelectorAll("[data-stsublang]").forEach(x=>x.addEventListener("change",()=>stSubPaint()));
$("#st-subcancel").addEventListener("click",()=>{ ST_SUB=null; $("#st-subp").hidden=true; });
$("#st-subgo").addEventListener("click",async()=>{
  if(!ST_SUB || isViewer()) return;
  if(!stSubLangs().length){ toast(tr("请至少选择一种语言")); return; }
  const states=await stSubStates();
  const picked = states.length===1 ? states.filter(x=>x.ok)
    : [...document.querySelectorAll("[data-stsheet]:checked")].map(x=>states[+x.dataset.stsheet]).filter(x=>x && x.ok);
  if(!picked.length){ toast(states.length===1 && states[0].why ? states[0].why : tr("没有可绘制的工作表")); return; }
  const note=$("#st-subnote").value.trim();
  const by=isAdmin() ? "管理员" : "检验员 QC";
  /* 每个文件的工艺单只传一份，挂在这个文件的第一条任务上，同文件的其余任务 srcFrom 指过去 */
  const firstOf={};
  for(const x of picked){
    const it=ST_SUB.items[x.fi], f=it.file;
    const rec={ id:uid(), type:"structjob", updatedAt:Date.now(), syncedAt:0,
      /* itemNo 镜像文件名：老客户端的空白清理看到 itemNo 有值就不收 */
      fields:{ itemNo:f.name, po:"", model:"" }, locked:0,
      caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}, photosChecked:true,
      /* 一律先待批准（用户 2026-10-27：「不能一提交就全部自动去生成」，管理员提交的也要），
         管理员点「批准生成」才改成 queued、画图服务才领。服务端 jobGateReport 也只让 QC 写 pending。 */
      structjob:{ status:"pending", srcName:f.name, sheet:x.name, aux:it.aux, langs:x.langs, note, by, at:Date.now() } };
    if(!firstOf[x.fi]){ rec.photos.src = f.type ? f : new Blob([f],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}); rec.photoOps.src="put"; firstOf[x.fi]=rec.id; }
    else rec.structjob.srcFrom=firstOf[x.fi];
    await dbPut(rec);
  }
  ST_SUB=null; $("#st-subp").hidden=true;
  scheduleSync(300);
  toast(LANG==="en" ? picked.length+" job(s) submitted" : LANG==="id" ? picked.length+" tugas dikirim" : "已提交 "+picked.length+" 个："+picked.map(x=>x.label||x.fname).join("、"));
  await stRender();
});

/* 管理员：发布 = 把这条任务的图写进对应型号（按短号找，没有就新建），整套走结构图原来的
   同步路（photos + photoOps），跟手动上传一样；任务标成 published。 */
/* 发布先走**服务端复制**（POST /api/photo/:id/:slot，用户 2026-11-16）：出图本来就在
   服务器上，原来这里要把 4 个文件（约 5.8 MB）先下载到本机、再原样传回去，厂里出口
   30~60 KB/s 时一次发布要好几分钟，按钮灰着像卡死。复制失败（离线 / 旧 Worker / 源不在）
   才退回老路：下载 → 写进记录 → 走 photoOps 同步上传。
   复制成功时本机记录**不放 photoOps**（服务器已经有了，别再传一遍）：serverPhotos 记上
   这次的时间戳；任务那份本机已经有、而且是最新的，就顺手拷过来，没有就删掉旧图，
   stBlob 打开时按 serverPhotos 去下。 */
const stCtOf = s => /_pdf$/.test(s) ? "application/pdf" : "image/png";
async function stPubCopy(job, rec, slots, stamp){
  if(!SYNC.enabled) return false;
  const got={};
  try{
    for(const s of slots){
      const r=await (await api("/api/photo/"+encodeURIComponent(rec.id)+"/"+encodeURIComponent(s), {
        method:"POST",
        headers:{"content-type":"application/json","x-updated-at":String(stamp)},
        body:JSON.stringify({fromId:job.id, fromSlot:s, type:stCtOf(s)})
      })).json();
      if(r.status!=="copied") return false;
      got[s]=r;
    }
  }catch(e){ console.warn("struct publish copy", e); return false; }
  rec.serverPhotos=rec.serverPhotos||{}; rec.photoAt=rec.photoAt||{};
  for(const s of slots){
    rec.serverPhotos[s]={updatedAt:got[s].updatedAt, size:got[s].size};
    delete rec.photoOps[s];
    const jb=(job.photos||{})[s], jat=(job.photoAt||{})[s], jsv=(job.serverPhotos||{})[s];
    if(jb && (!jsv || (jat!=null && (jsv.updatedAt||0)<=jat))){
      rec.photos[s]=new Blob([jb],{type:stCtOf(s)}); rec.photoAt[s]=got[s].updatedAt;
    }else{
      delete rec.photos[s]; delete rec.photoAt[s];
    }
  }
  rec.photosChecked=true;
  return true;
}
$("#st-pub").addEventListener("click",async()=>{
  if(!ST || !stIsJob(ST) || !isAdmin()) return;
  const btn=$("#st-pub"), label=btn.textContent; btn.disabled=true; btn.textContent=tr("发布中…");
  try{
    const job=await dbGet(ST.id), j=stJobOf(job);
    const slots=[...stSlots(job)].filter(s=>/^st_/.test(s));
    if(!slots.length) return;
    const model=j.model || stModel(job) || j.sheet || "", k=stCode(model);
    const hit=k && (await stLoadType("struct")).find(r=>stCode(stModel(r))===k);
    const rec=(hit && await dbGet(hit.id)) || stBlank(model);
    rec.fields.model=model; rec.fields.itemNo=model;
    if(j.name) rec.fields.name=j.name;
    const stamp=Date.now();
    let kind=stKindOfConstruction(j.construction);
    if(!await stPubCopy(job, rec, slots, stamp)){
      const blobs={};
      for(const s of slots){
        const b=await stBlob(job.id, s);
        if(!b){ toast(tr("部分文件尚未下载到本设备，请联网后发布。")); return; }
        blobs[s]=b;
      }
      if(!kind){ const pdf=slots.find(s=>/_pdf$/.test(s)); if(pdf) kind=(await stPdfInfo(blobs[pdf])).kind; }
      for(const s of slots){
        rec.photos[s]=new Blob([blobs[s]],{type:stCtOf(s)});
        rec.photoOps[s]="put";
      }
    }else if(!kind){
      /* 结构类型认不出时原来读 PDF 判；复制路径只在 PDF 本机就有时才读，不为它去下 1.7 MB */
      const pdf=slots.find(s=>/_pdf$/.test(s) && rec.photos[s]);
      if(pdf) kind=(await stPdfInfo(rec.photos[pdf])).kind;
    }
    if(kind) rec.fields.kind=kind;
    rec.updatedAt=stamp;
    await dbPut(rec);
    const cur=await dbGet(job.id);
    cur.structjob=Object.assign({}, stJobOf(cur), { status:"published", publishedAt:Date.now(), publishedTo:rec.id });
    cur.updatedAt=recStamp(cur);
    await dbPut(cur);
    scheduleSync(300);
    toast(L3("已发布：","Diterbitkan: ","Published: ")+model);
    ST=null; stShow("rec"); await stRender();
  }finally{ btn.disabled=false; btn.textContent=label; }
});
$("#st-approve").addEventListener("click",async()=>{
  if(!ST || !stIsJob(ST) || !isAdmin()) return;
  const cur=await dbGet(ST.id); if(!cur || stJobOf(cur).status!=="pending") return;
  cur.structjob=Object.assign({}, stJobOf(cur), { status:"queued", approvedAt:Date.now() });
  cur.updatedAt=recStamp(cur);
  await dbPut(cur); ST=cur;
  scheduleSync(300);
  toast(tr("已批准，进入排队"));
  stPaint(); stJobsRender();
});
/* 重画附图（用户 2026-11-23）：在说明框里直接粘贴图片（截图 Ctrl+V），最多 4 张。
   用户说不用另加「附图」按钮，能粘进去就行。
   存在这条任务的 redo1..redo4 槽位，跟工艺单一样随同步传上去；画图服务等图都传上来才开画，
   下载到工作目录交给 Claude 看。再次重画时上一轮的附图删掉，只留这一轮的。 */
const ST_REDO_MAX=4;
let ST_REDO_PICS=[];                                   /* [{blob,url}] 还没提交的 */
function stRedoPicsPaint(){
  const box=$("#st-redopics");
  box.innerHTML=ST_REDO_PICS.map((p,i)=>'<div class="stredopic" data-stredopic="'+i+'"><img src="'+p.url+'" alt="">'+
    '<button type="button" class="stredox" data-stredox="'+i+'" title="'+esc(tr("删除"))+'">✕</button></div>').join("");
  box.hidden=!ST_REDO_PICS.length;
}
function stRedoPicsClear(){ ST_REDO_PICS.forEach(p=>URL.revokeObjectURL(p.url)); ST_REDO_PICS=[]; stRedoPicsPaint(); }
async function stRedoAdd(files){
  const imgs=[...files].filter(f=>f && /^image\//.test(f.type));
  if(!imgs.length) return;
  for(const f of imgs){
    if(ST_REDO_PICS.length>=ST_REDO_MAX){ toast(tr("最多可附 4 张图")); break; }
    /* 截图里有小字和标注，压得比现场照片轻：长边 2000、质量 0.9 */
    let b; try{ b=await shrink(f, 2000, 0.9); }catch(e){ b=f; }
    ST_REDO_PICS.push({ blob:b, url:URL.createObjectURL(b) });
  }
  stRedoPicsPaint();
}
/* 这个任务以前几轮重画的要求：redoHist（更早的）+ 当前这条的 redoNote / redoImgs（上一轮） */
function stRedoRounds(j){
  const r=(Array.isArray(j.redoHist) ? j.redoHist : []).slice();
  if(j.redoNote || (j.redoImgs||[]).length) r.push({ at:j.requeuedAt||0, note:j.redoNote||"", pics:(j.redoImgs||[]).length });
  return r;
}
function stPaintRedoHist(){
  const box=$("#st-redohist"), r=ST ? stRedoRounds(stJobOf(ST)) : [];
  box.hidden=!r.length;
  if(!r.length){ box.innerHTML=""; return; }
  const pics=n=> L3(n+" 张附图", n+" gambar", n+" image(s)");
  box.innerHTML="<b>"+esc(tr("此前的修改要求"))+"</b><ol>"+
    r.map(x=>"<li>"+esc(String(x.note||"").trim() || tr("（未填写说明）"))+(x.pics ? P_LP+esc(pics(x.pics))+P_RP : "")+"</li>").join("")+
    "</ol><p>"+esc(tr("重画时以上要求一并沿用，并在上一版图上修改；此处只需填写新的修改内容。"))+"</p>";
}
$("#st-redo").addEventListener("click",()=>{ $("#st-redobox").hidden=false; $("#st-redonote").value=""; stRedoPicsClear(); stPaintRedoHist(); $("#st-redonote").focus(); });
$("#st-redocancel").addEventListener("click",()=>{ $("#st-redobox").hidden=true; stRedoPicsClear(); });
$("#st-redonote").addEventListener("paste",e=>{
  const files=[...((e.clipboardData||{}).items||[])].filter(it=>it.kind==="file").map(it=>it.getAsFile()).filter(Boolean);
  if(!files.some(f=>/^image\//.test(f.type))) return;   /* 粘的是字就照常进框 */
  e.preventDefault(); stRedoAdd(files);
});
$("#st-redopics").addEventListener("click",e=>{
  const x=e.target.closest("[data-stredox]");
  if(x){ const i=+x.dataset.stredox; URL.revokeObjectURL(ST_REDO_PICS[i].url); ST_REDO_PICS.splice(i,1); stRedoPicsPaint(); return; }
  const p=e.target.closest("[data-stredopic]");
  if(p) lbShow(ST_REDO_PICS.map((q,i)=>({ src:q.url, cap:tr("重画附图")+" "+(i+1) })), +p.dataset.stredopic);
});
$("#st-redogo").addEventListener("click",async()=>{
  if(!ST || !stIsJob(ST) || !isAdmin()) return;
  const note=$("#st-redonote").value.trim();
  if(!note && !ST_REDO_PICS.length){ toast(tr("请填写修改说明或粘贴截图")); return; }
  const cur=await dbGet(ST.id); if(!cur) return;
  cur.photos=cur.photos||{}; cur.photoOps=cur.photoOps||{}; cur.serverPhotos=cur.serverPhotos||{};
  const old=Array.isArray(stJobOf(cur).redoImgs) ? stJobOf(cur).redoImgs : [];
  const slots=ST_REDO_PICS.map((p,i)=>"redo"+(i+1));
  ST_REDO_PICS.forEach((p,i)=>{ cur.photos[slots[i]]=p.blob; cur.photoOps[slots[i]]="put"; });
  old.filter(s=>!slots.includes(s)).forEach(s=>{ delete cur.photos[s]; cur.photoOps[s]="del"; delete cur.serverPhotos[s]; });
  /* 上一轮的要求挪进 redoHist，画图服务把历次要求一起交给 Claude（最多留 20 轮） */
  const redoHist=stRedoRounds(stJobOf(cur)).slice(-20);
  cur.structjob=Object.assign({}, stJobOf(cur), { status:"queued", redoNote:note, redoImgs:slots, redoHist, force:true, error:"", confirm:[], requeuedAt:Date.now() });
  cur.updatedAt=recStamp(cur);
  await dbPut(cur); ST=cur;
  stRedoPicsClear();
  scheduleSync(300);
  $("#st-redobox").hidden=true;
  toast(tr("已重新排队"));
  stPaint();
});
$("#st-src").addEventListener("click",async()=>{
  if(!ST || !stIsJob(ST)) return;
  const j=stJobOf(ST);
  const b=await stBlob(j.srcFrom || ST.id, "src");
  if(!b){ toast(tr("工艺单尚未下载到本设备，请联网后重试。")); return; }
  const url=URL.createObjectURL(b), a=document.createElement("a");
  a.href=url; a.download=j.srcName || "工艺单.xlsx";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 60000);
});
$("#st-jobdel").addEventListener("click",async()=>{
  if(!ST || !stIsJob(ST) || !isAdmin()) return;
  if(!(await uiConfirm(tr("确定删除该生成任务？已发布的结构图不受影响。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(ST);
  ST=null; stShow("jobs"); await stRender();
  toast(tr("已删除"));
});

async function enterStruct(back){
  setTimeout(hubEnsure, 0);   /* 通知通道：任务状态一变（生成中 / 待确认 / 发布）马上同步，不等 60 秒那一轮 */
  $("#home").hidden=true; $("#mod").hidden=true; $("#lab").hidden=true;
  $("#iqc").hidden=true; $("#oqc").hidden=true; $("#ipqc").hidden=true; $("#cfr1633").hidden=true; $("#roll").hidden=true; $("#ncr").hidden=true;
  $("#struct").hidden=false;
  document.title=tr("荣升家居 · 结构示意图");
  sideSync("struct");
  $("#stup").hidden=!isAdmin();
  $("#st-subbtn").hidden=isViewer();   /* 观察者不能提交（服务端照旧一刀切只读） */
  $("#st-subp").hidden=true;
  /* 切板块回来：停在原来那一屏（见 LAST_VIEW） */
  stShow(back && back.list==="jobs" ? "jobs" : "rec");
  await pmLoad();     /* 上传时读不到 PDF 标题，按短号去产品基础资料里找完整型号 */
  await stRender();
  if(back && back.view==="view"){ await stOpen(back.id, back); viewRestoreScroll(back); }
  else if(back) viewRestoreScroll(back);
  paintSync(); scheduleSync(300);
}

$("#stback").addEventListener("click",()=>{
  if(!$("#stview").hidden){ stShow("back"); stRender(); }
  else location.hash="#/";
});
$("#st-close").addEventListener("click",()=>{ stShow("back"); stRender(); });
$("#strecbtn").addEventListener("click",()=>{ stShow("rec"); stRender(); });
$("#stjobbtn").addEventListener("click",()=>{ stShow("jobs"); stRender(); });
$("#st-model-in").addEventListener("change",async e=>{
  if(!ST || !isAdmin() || stIsJob(ST)) return;
  const v=e.target.value.trim();
  if(!v){ e.target.value=stModel(ST); return; }
  if(v===stModel(ST)) return;
  const rec=await dbGet(ST.id).catch(()=>null); if(!rec) return;
  rec.fields.model=v; rec.fields.itemNo=v; rec.updatedAt=recStamp(rec);
  await dbPut(rec); ST=rec;
  $("#st-model").textContent=v;
  scheduleSync(300);
  toast(tr("已保存"));
});
$("#st-model-in").addEventListener("keydown",e=>{ if(e.key==="Enter") e.target.blur(); });
$("#stsync").addEventListener("click",()=>{ SYNC.err=null; syncNow(); });
$("#strec-q").addEventListener("input",()=>stRender());
$("#strec-kind").addEventListener("change",()=>stRender());
$("#st-kind").addEventListener("change",async e=>{
  if(!ST || !isAdmin() || stIsJob(ST)) return;
  const v=e.target.value;
  const cur=await patchRec(ST.id, c=>{ c.fields=c.fields||{}; c.fields.kind=v; c.updatedAt=recStamp(c); });
  if(cur){ ST=cur; stPaint(); scheduleSync(300); }
});
/* 老记录补类型：管理员打开记录表时，在后台把还没标类型、但有 PDF 的记录挨个读一遍 PDF 副标题。
   一次一条、不并发（每份 PDF 要下载，几百 KB 到 2 MB）；读出来才写，读不出就留空，管理员可手选。
   同一个会话里试过的不再试。只有管理员做：结构图记录服务端只收管理员写。
   写回要改 updatedAt 才同步得上去，所以补过的那几条会排到列表上面 —— 一次性的，知道且接受。 */
const ST_KIND_TRIED=new Set();
let ST_KIND_BUSY=false;
async function stKindBackfill(recs){
  if(!isAdmin() || ST_KIND_BUSY || !SYNC.enabled) return;
  const todo=recs.filter(r=>!stKind(r) && !ST_KIND_TRIED.has(r.id) && [...stSlots(r)].some(s=>/^st_\w+_pdf$/.test(s)));
  if(!todo.length) return;
  ST_KIND_BUSY=true;
  let n=0;
  try{
    for(const r of todo){
      ST_KIND_TRIED.add(r.id);
      const slot=[...stSlots(r)].filter(s=>/^st_\w+_pdf$/.test(s)).sort((a,b)=>(b==="st_zh_pdf")-(a==="st_zh_pdf"))[0];
      let kind="";
      try{ const b=await stBlob(r.id, slot); if(b) kind=(await stPdfInfo(b)).kind; }catch(e){}
      if(!kind) continue;
      await patchRec(r.id, c=>{ if(stKind(c)) return; c.fields=c.fields||{}; c.fields.kind=kind; c.updatedAt=recStamp(c); });
      n++;
    }
  }finally{ ST_KIND_BUSY=false; }
  if(n){ scheduleSync(300); if(!$("#strec").hidden) stRender(); }
}
$("#strec-clear").addEventListener("click",()=>{ $("#strec-q").value=""; $("#strec-kind").value=""; stRender(); });
$("#stjob-q").addEventListener("input",()=>stJobsRender());
$("#stjob-clear").addEventListener("click",()=>{ $("#stjob-q").value=""; stJobsRender(); });
/* 两张表都是：单击选中（高亮），双击或点最后一列的「›」才打开 —— 跟六个检验板块的记录表一样
   （用户 2026-10-28）。原来单击整行就打开。选中的那条记在 ST_MARK，表重画（同步拉到新数据）
   时高亮还在；没点过就落在上次打开的那条上。 */
let ST_MARK=null;
const stMarked = id => ST_MARK ? ST_MARK===id : !!(ST && ST.id===id);
function stWireTable(sel){
  const tbl=$(sel); if(!tbl) return;
  tbl.addEventListener("click",e=>{
    const row=e.target.closest("tbody tr[data-row]"); if(!row) return;
    if(e.target.closest("button")){ ST_MARK=row.dataset.row; stOpen(row.dataset.row); return; }
    if(e.target.closest("a,input,select,textarea,label")) return;
    ST_MARK=row.dataset.row;
    tbl.querySelectorAll("tbody tr.cur").forEach(x=>x.classList.remove("cur"));
    row.classList.add("cur");
  });
  tbl.addEventListener("dblclick",e=>{
    if(e.target.closest("button,a,input,select,textarea,label")) return;
    const row=e.target.closest("tbody tr[data-row]"); if(!row) return;
    try{ window.getSelection().removeAllRanges(); }catch(err){}
    ST_MARK=row.dataset.row; stOpen(row.dataset.row);
  });
}
stWireTable("#strec-table");
stWireTable("#stjob-table");
$("#st-lang").addEventListener("click",e=>{
  const b=e.target.closest("[data-stlang]"); if(!b || !ST || b.dataset.stlang===ST_LANG) return;
  ST_LANG=b.dataset.stlang; stPaint();
});
$("#st-fmt").addEventListener("click",e=>{
  const b=e.target.closest("[data-stfmt]"); if(!b || b.disabled || !ST || b.dataset.stfmt===ST_FMT) return;
  ST_FMT=b.dataset.stfmt; stPaint();
});
/* 看图：滚轮 / 双指缩放、拖动、点一下放大或还原（panZoom，跟全屏看照片共用）。
   结构图 3368px 宽，框里显示时大约缩到 1/3，所以放大上限给到 8 倍 */
const ST_PZ=panZoom($("#st-stage"), ()=>$("#st-stage .stimg"), {max:8});
$("#st-dl").addEventListener("click",()=>{
  if(!isAdmin()) return;
  const url=ST && ST_URLS[stSlot(ST_LANG, ST_FMT)]; if(!url) return;
  const a=document.createElement("a");
  a.href=url; a.download=stFileName();
  document.body.appendChild(a); a.click(); a.remove();
});
$("#st-open").addEventListener("click",()=>{
  if(!isAdmin()) return;
  const url=ST && ST_URLS[stSlot(ST_LANG, ST_FMT)]; if(!url) return;
  window.open(url,"_blank","noopener");
});
$("#st-del").addEventListener("click",async()=>{
  if(!ST || !isAdmin() || stIsJob(ST)) return;   /* 任务有自己的「删除任务」 */
  /* 删掉已发布的型号，最后一次发布到这条记录的生成任务回到「待确认」（用户 2026-11-26 定的）：
     图还在任务里，看过直接再发布，不用重画。只改最后一次发布的那条（同短号的旧版任务也指向
     这条记录，不能一下全冒出来）；同型号已经有任务在走（比如在重画）就不改，那条会接上。
     手动上传的型号没有对应任务，提示照旧。 */
  const gone=ST, jobs=await stLoadType("structjob"), k=stCode(stModel(gone));
  const back=jobs.filter(r=>{ const j=stJobOf(r); return j.status==="published" && j.publishedTo===gone.id; })
                 .sort((a,b)=>(stJobOf(b).publishedAt||0)-(stJobOf(a).publishedAt||0))[0];
  const busy=k && jobs.some(r=>ST_JOB_ACTIVE.includes(stJobOf(r).status) && stJobKey(r)===k);
  const revert=back && !busy;
  if(!(await uiConfirm(tr(revert ? "确定删除该型号的全部结构示意图？对应的生成任务将回到「待确认」，可重新发布。"
                        : "确定删除该型号的全部结构示意图？此操作不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(gone);
  let reverted=false;
  if(revert){
    const cur=await dbGet(back.id);
    if(cur && stJobOf(cur).status==="published" && stJobOf(cur).publishedTo===gone.id){
      cur.structjob=Object.assign({}, stJobOf(cur), { status:"review", unpublishedAt:Date.now() });
      cur.updatedAt=recStamp(cur);
      await dbPut(cur); reverted=true;
    }
  }
  scheduleSync(300);
  ST=null; stShow("rec"); await stRender();
  toast(tr(reverted ? "已删除，对应的生成任务已回到「待确认」" : "已删除"));
});

/* 上传（管理员）：一次可以选多个，按文件名归到型号、语言、格式；同一格再传就是替换 */
$("#stup").addEventListener("click",()=>{ if(!isAdmin()) return; $("#stpick").value=""; $("#stpick").click(); });
$("#stpick").addEventListener("change",async e=>{
  const files=[...(e.target.files||[])]; e.target.value="";
  if(!files.length || !isAdmin()) return;
  const bad=[], big=[], groups=new Map();
  for(const f of files){
    const p=stParseName(f.name);
    if(!p){ bad.push(f.name); continue; }
    if(f.size>MAX_UPLOAD){ big.push(f.name); continue; }
    const k=stCode(p.model);
    if(!groups.has(k)) groups.set(k,{ model:p.model, files:[] });
    groups.get(k).files.push({ f, slot:stSlot(p.lang, p.fmt), pdf:p.fmt==="pdf" });
  }
  let metas=[];
  try{ metas=(await metaAll()).filter(m=>m.type==="struct"); }catch(err){}
  const known=await dbGetMany(metas.map(m=>m.id)).catch(()=>[]);
  let n=0, touched=[], short=[];
  for(const [k,g] of groups){
    /* 完整型号：先读这批里 PDF 标题上的（读出来的短号要对得上文件名），读不到再看文件名 /
       产品基础资料。PDF 上印的最准，已有记录也跟着改成它。 */
    let full="", kind="";
    for(const x of g.files){
      if(!x.pdf || (full && kind)) continue;
      const got=await stPdfInfo(x.f);
      if(!full && got.model && stCode(got.model)===k) full=got.model;
      if(!kind && got.kind) kind=got.kind;
    }
    const hit=known.find(r=>r && stCode(stModel(r))===k);
    const rec=(hit && await dbGet(hit.id)) || stBlank(full || stFullName(g.model));
    if(full && stModel(rec)!==full){ rec.fields.model=full; rec.fields.itemNo=full; }
    if(kind) rec.fields.kind=kind;   /* PDF 上印的为准，手选过的也跟着改 */
    if(stModel(rec).toUpperCase()===k) short.push(stModel(rec));
    for(const x of g.files){
      const type = x.pdf ? "application/pdf" : (x.f.type || "image/png");
      rec.photos[x.slot] = x.f.type===type ? x.f : new Blob([x.f],{type});
      rec.photoOps[x.slot]="put";
      n++;
    }
    rec.updatedAt=recStamp(rec);
    await dbPut(rec);
    touched.push(rec.id);
  }
  const msg=[];
  if(n) msg.push(L3("已上传 "+n+" 个文件", n+" file diunggah", n+" file(s) uploaded"));
  if(bad.length) msg.push(L3("认不出型号：","Nama file tidak dikenali: ","Model not recognised: ")+bad.join(LATIN?", ":"、"));
  if(big.length) msg.push(L3("超过 8 MB 上限：","Melebihi batas 8 MB: ","Over the 8 MB limit: ")+big.join(LATIN?", ":"、"));
  if(short.length) msg.push(L3("未读取到完整型号，请打开后在标题处修改：","Nomor model lengkap tidak terbaca (buka lalu ubah): ","Full model number not read (open it and edit the title): ")+short.join(LATIN?", ":"、"));
  if(msg.length) toast(msg.join(" · "));
  if(n) scheduleSync(300);
  await stRender();
  if(ST && touched.indexOf(ST.id)>=0 && !$("#stview").hidden){
    stRevokeAll(); ST=await dbGet(ST.id); stPaint();
  }
});

