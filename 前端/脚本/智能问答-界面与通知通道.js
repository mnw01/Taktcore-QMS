/* ── 数据问答：界面（2026-11-26）────────────────────────────────────────
   管理员提问 → 一条 ask 记录（问题排在 payload.ask.turns 末尾，st "queued"）写到服务器 →
   管理员电脑上的问答服务（tools/struct-agent/qa.mjs，跟画图服务同一个进程）领走、用本机
   Claude 查数据、把回答写回同一条 → 这边每 2.5 秒读一次那一条，看到 done / failed 就画出来。
   问答记录**不进本机数据库**：服务端的全量索引本来就不含 ask，这里直接跟服务器读写，同步、
   空白清理、首页列表一概不碰。所以要联网才能用。
   2026-11-26 只给管理员；2026-11-27 起开放给所有角色（用户定）：问答记录各看各的、管理员看全部；
   Opus 只给管理员（模型菜单按心跳里的 adminOnly 藏掉，问答服务那边按提问人角色再把一道关）；
   资料所有人能看、能打开原文件，上传 / 删除只限管理员。权限的真正闸门都在 worker.js。 */
const ASK={ cur:null, view:"chat", list:null, listing:false, poll:0, tick:0, beat:null, beatAt:0, busy:false, jump:false, sig:"",
             docs:null, docsLoading:false, uploading:[], kbPoll:0, prog:null, imgs:[], files:[] };

/* ── 通知通道（用户 2026-11-26）：跟服务端的 Durable Object「Hub」保持一条 WebSocket ──────────
   只在用得着的时候连：问答面板开着（管理员），或者结构图页开着。页面切到后台就断开，回来再连。
   收到的：
     · {kind:"changed", type:"ask"|"kdoc"|"structjob"|"struct", id} —— 问答面板马上读那一条 / 刷新资料，
       结构图页马上同步一次（不用等 60 秒那一轮）；
     · {kind:"ask-progress", id, tid, text, queries, stage} —— 问答服务正在写的回答，面板边写边显示；
     · {kind:"hello"|"agent", agent/online} —— 问答 / 画图服务连没连着，面板的「在线 / 离线」。
   连不上（老服务端、网络不通）就当没有：面板和结构图页照旧靠轮询，只是慢一点。 */
const HUB={ ws:null, open:false, retry:0, timer:0, ping:0 };
/* 各板块同步也走通道（用户 2026-11-27，当天定「直接给所有设备都打开推送」，所有角色都走）：
   别的设备一存 / 一删，这台马上按编号把那几条拉下来；页面开着（没切到后台）就连着。
   连着通道时定时同步放慢到 HUB_POLL_MS 当兜底（见 setInterval 那段）。
   2026-12-02 由 5 分钟改 10 分钟（用户 11-27 定「跑几天没问题兜底改成 10 分钟」，跑了 5 天后确认）。 */
const HUB_POLL_MS = 10*60*1000;
const hubWanted = () => !document.hidden;
/* 这台设备读哪些类型（跟 liveAll 一致）：除问答记录外全部（2026-12-18 起不分角色） */
const hubInScope = t => t!=="ask" && t!=="kdoc";
/* 收到通知后 1.5 秒内的攒成一批处理：连着存好几条、批量导入一百条，都只拉一两次。
   通知里带着记录编号和这一版的 updatedAt（row），所以**只按编号拉那几条**，不读索引；
   拉的时候走的是 pullAll 同一套判断（本机有没推上去的修改就不覆盖）。
   不带 row 的（刚连上要补、通知里缺时间）走一轮核对（liveBase）。正在同步的话等它跑完再来。 */
let HUB_SYNC_T=0, HUB_FULL=false;
const HUB_ROWS=new Map();
function hubSyncSoon(row){
  if(row) HUB_ROWS.set(row.id,row); else HUB_FULL=true;
  if(HUB_SYNC_T) return;
  HUB_SYNC_T=setTimeout(async()=>{
    HUB_SYNC_T=0;
    if(syncInflight){ try{ await syncInflight; }catch(e){} }
    if(syncInflight){ hubSyncSoon(); return; }            /* 等的时候又有一轮开了：再排一次 */
    if(HUB_FULL){ HUB_FULL=false; HUB_ROWS.clear(); syncNow(); return; }   /* 这一轮核对会把这几条一起带上 */
    const rows=[...HUB_ROWS.values()]; HUB_ROWS.clear();
    if(!rows.length || !SYNC.enabled || !navigator.onLine) return;
    syncInflight = pullPushed(rows).finally(()=>{ syncInflight=null; });
  }, 1500);
}
/* 只拉推来的那几条，拉完跟一轮同步一样把屏幕交代清楚。拉失败（断网）就排一轮核对兜底 */
async function pullPushed(rows){
  let r=null;
  try{ r=await pullAll(rows); }catch(e){ r={ failed:true }; }
  if(r && r.failed) scheduleSync(3000);
  await refreshPending();
  if($("#home") && $("#home").hidden) sideNgRefresh().catch(()=>{});
  await refreshHomeIfVisible();
  syncedAll();
}
function hubEnsure(){
  if(!hubWanted() || HUB.ws || HUB.timer || !navigator.onLine) return;
  let s;
  try{ s=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/api/hub"); }catch(e){ return hubLater(); }
  HUB.ws=s;
  s.onopen=()=>{ HUB.open=true; HUB.retry=0; HUB.last=Date.now(); paintSync();
    /* 每 30 秒 ping 一次（服务端自动回 pong，不计费），15 秒内没有任何回音 = 连接其实已经死了
       （工厂路由器悄悄丢掉空闲连接时，浏览器自己要很久才发现）：主动断开、重连，重连时补同步一次。
       原来等 75 秒没动静、下一次 ping 时才看，最长一分半钟收不到别人的新建和删除，页面却显示已同步（2026-12-29） */
    HUB.ping=setInterval(()=>{
      if(!hubWanted()) return hubClose();
      const at=Date.now();
      try{ s.send("ping"); }catch(e){}
      setTimeout(()=>{ if(HUB.ws===s && HUB.last<at && Date.now()-at<60000){ hubClose(); HUB.retry=0; hubLater(); } }, 15000);
    }, 30000);
    /* 刚连上：断线期间可能漏了消息，各读一遍 */
    if(!$("#askwrap").hidden){ askPollStart(true); if(ASK.view==="kb") askRefreshDocs(); }
    hubSyncSoon();
  };
  s.onmessage=e=>{ HUB.last=Date.now(); if(e.data==="pong") return; let m=null; try{ m=JSON.parse(e.data); }catch(err){ return; } hubOn(m); };
  s.onclose=()=>{ if(HUB.ws!==s) return; HUB.ws=null; HUB.open=false; clearInterval(HUB.ping); paintSync();
    if(AGENT_HUB!==null){ AGENT_HUB=null; agentRepaint(); }
    if(hubWanted()) hubLater(); };
  s.onerror=()=>{};
}
/* 重连等待加随机：发布新版本时服务端会断开所有连接，几十台设备别在同一秒一起重连、一起同步 */
function hubLater(){ if(HUB.timer) return;
  const base=Math.min(60000, 2000*Math.pow(2, Math.min(HUB.retry++,5)));
  HUB.timer=setTimeout(()=>{ HUB.timer=0; hubEnsure(); }, base*(0.5+Math.random())+Math.random()*3000); }
function hubClose(){ clearTimeout(HUB.timer); HUB.timer=0; const s=HUB.ws, was=HUB.open; HUB.ws=null; HUB.open=false; clearInterval(HUB.ping); if(s) try{ s.close(); }catch(e){} if(was) paintSync(); }
function hubOn(m){
  if(m.kind==="hello" || m.kind==="agent"){
    AGENT_HUB = m.kind==="hello" ? !!m.agent : !!m.online; agentRepaint();
    /* 发布新版本时服务端会断开所有连接，重连上来的这声 hello 往往就意味着刚发了版：马上查一次 */
    if(m.kind==="hello") updCheck(true);
    return;
  }
  if(m.kind==="ask-progress"){
    if(!ASK.cur || m.id!==ASK.cur.id) return;
    const prev=ASK.prog && ASK.prog.tid===m.tid ? ASK.prog : null;
    ASK.prog={ tid:m.tid, text:String(m.text||""), queries:m.queries||0, stage:m.stage||"", start:prev ? prev.start : Date.now() };
    askLiveUpdate(); return;
  }
  /* 照片单独补传 / 删了：正开着这条的话重新拿照片清单（hydratePhotos 10 秒内只问一次，先把那个记号清掉） */
  if(m.kind==="photo"){
    if(photoOpen(m.id).length){ PHOTO_LIST_AT.delete(m.id); hydratePhotos(m.id).catch(()=>{}); }
    return;
  }
  if(m.kind!=="changed") return;
  if(hubInScope(m.type))
    hubSyncSoon(m.at ? { id:m.id, type:m.type, updated_at:m.at, deleted:m.deleted?1:0 } : null);
  if($("#askwrap").hidden) return;
  if(m.type==="ask"){
    if(ASK.cur && m.id===ASK.cur.id) askPollStart(true);       /* 回答写回来了（或被删了）：马上读 */
    if(ASK.view==="hist"){ ASK.list=null; askRender(); }
  }
  if(m.type==="kdoc" && ASK.view==="kb" && !ASK.uploading.length) askRefreshDocs();
}
document.addEventListener("visibilitychange",()=>{ if(document.hidden) hubClose(); else hubEnsure(); });
/* 开机：页面一打开就连通知通道；角色在开机早期就从 cookie 定了，等两秒让第一轮同步先跑 */
setTimeout(hubEnsure, 2000);
/* 网络恢复：不等排着的那次重连（最长一分多钟），马上连 */
window.addEventListener("online",()=>{ clearTimeout(HUB.timer); HUB.timer=0; HUB.retry=0; hubEnsure(); });
/* 空白页的示例卡片：分类 + 问题；图标用各板块自己的（micon）和结构图的，跟侧边栏一致 */
const ASK_EX=[
  { k:"工艺物料", ic:()=>sideSvg("struct"), q:"10899 这个布用在哪些床垫上？" },
  { k:"来料检验", ic:()=>micon("iqc"),      q:"上个月来料检验哪个供应商不合格批次最多？" },
  { k:"成品检验", ic:()=>micon("fqc"),      q:"本月成品检验的不合格项主要是哪些？" },
  { k:"装柜检验", ic:()=>micon("oqc"),      q:"今天装柜检验了几个柜？" }
];
const askTurns = r => (((r||{}).payload||{}).ask||{}).turns||[];
const askLast = r => { const t=askTurns(r); return t.length ? t[t.length-1] : null; };
const askPending = r => { const t=askLast(r); return !!t && (t.st==="queued" || t.st==="running"); };
const askHM = ms => { const d=new Date(ms), p=n=>String(n).padStart(2,"0"), now=new Date();
  return (d.toDateString()===now.toDateString() ? "" : (LATIN ? d.getDate()+" "+monAbbr(d.getMonth()) : (d.getMonth()+1)+"-"+d.getDate())+" ")+p(d.getHours())+":"+p(d.getMinutes()); };

/* 服务在不在：看画图服务的心跳（问答跟它同一个进程）。心跳里没有 qa 字段 = 那台电脑上的服务还是老版本 */
async function askBeat(){
  try{ ASK.beat=((await (await api("/api/report/struct-agent")).json()).payload||{}).structagent||null; }
  catch(e){ if(e && e.status===404) ASK.beat=null; }
  ASK.beatAt=Date.now(); askPaintStatus();
}
/* 在线不在线跟画图服务同一套判断（agentReachable，见 stAgentPaint 上面那段）。
   原来是「通道说连着」就算在线（用户 2026-11-29 报：那台电脑休眠 / 关机后，画图服务已经显示离线，
   问答还显示在线，提问一直「正在查询」）。
   问题排着没被领走：问答服务是一个一个答的（qa.mjs loop），正在答别人的问题时，后面的问题排几十秒是正常的。
   所以要看心跳里的 qaBusy（正在答题，开始时间）：忙 = 正常排队；不忙、而且提问以后一次心跳都没来过
   （服务领题时会马上补一次心跳）= 那台电脑睡着了。判断用的心跳必须是 45 秒之后才读的，读得太早看不出来。 */
const ASK_PICKUP_MS=45e3;
const askBeatFresh = () => !!(ASK.beat && ASK.beat.qa) && agentBeatFresh(ASK.beat);
/* 正在答别的问题（超过 20 分钟还说在答，服务自己都会当它卡死重答，这里也不信了） */
const askBusyOther = () => { const b=ASK.beat; return !!(b && b.qaBusy) && agentBeatFresh(b) && Date.now()-b.qaBusy < 20*60e3; };
let ASK_BEAT_REQ=false;
function askBeatSoon(){ if(ASK_BEAT_REQ) return; ASK_BEAT_REQ=true; askBeat().finally(()=>{ ASK_BEAT_REQ=false; }); }
/* 问题排着、该领的时候没被领走 */
const askStuck = t => {
  if(!t || t.st!=="queued" || askProg(t) || Date.now()-(t.at||Date.now()) <= ASK_PICKUP_MS) return false;
  if((ASK.beatAt||0) < (t.at||0)+ASK_PICKUP_MS){ askBeatSoon(); return false; }
  const b=ASK.beat;
  if(!b || !("qaBusy" in b)) return true;          /* 老版本服务不报忙不忙：按 45 秒算 */
  return !askBusyOther() && (b.at||0) < (t.at||0);
};
const askOnline = () => {
  if(!askBeatFresh() || AGENT_HUB===false) return false;
  return !(ASK.cur && askStuck(askLast(ASK.cur)));
};
/* 通道说服务连上 / 断了：问答面板和结构示意图页（开着的那个）一起重画状态 */
function agentRepaint(){
  if(!$("#askwrap").hidden) askPaintStatus();
  const st=$("#st-agent"); if(st && !st.closest("[hidden]")) stAgentPaint();
}
function askPaintStatus(){
  const b=ASK.beat; let cls="", t="";
  if(!navigator.onLine){ cls="off"; t="未联网，无法提问"; }
  else if(!ASK.beatAt) t="";
  else if(!b || !b.qa){ cls="off"; t="问答服务尚未安装"; }
  else if(askOnline()){
    /* 暂停（用户 2026-11-29，跟画图服务一样显示黄色）：Claude 额度用完 / 登录失效时 Claude 的模型答不了。
       两个服务用同一个 Claude 登录，所以看同一个 hold。画图脚本那种暂停跟问答无关，不算。
       别家接口（DeepSeek）不受影响，写出来哪些还能用 */
    const h=b.hold;
    if(h && (h.kind==="quota" || h.kind==="login")){
      const rest=(b.qaModels||[]).filter(m=>!/claude|sonnet|opus|haiku/i.test(String(m.label||"")+" "+String(m.id||""))).map(m=>m.label||m.id);
      cls="hold";
      t=tr("问答服务暂停")+" · "+(h.kind==="quota"
          ? L3("Claude 额度已用完，"+stHM(h.until)+" 后继续", "kuota Claude habis, lanjut "+stHM(h.until), "Claude quota used up, resumes at "+stHM(h.until))
          : tr("Claude 登录已失效"))
        +(rest.length ? L3("；"+rest.join("、")+" 仍可使用", "; "+rest.join(", ")+" tetap bisa dipakai", "; "+rest.join(", ")+" still available") : "");
    } else { cls="on"; t="问答服务在线"; }
  }
  /* 问题排着没人领（askStuck）：跟画图那边一样叫「没有响应」，不笼统写离线 */
  else if(askBeatFresh() && AGENT_HUB!==false && ASK.cur && askStuck(askLast(ASK.cur))){ cls="off"; t="问答服务没有响应"; }
  else { cls="off"; t="问答服务离线"; }
  $("#akst").className="ak-st"+(cls?" "+cls:"");
  $("#aksttx").textContent=cls==="hold" ? t : tr(t);
  $("#akst").title = cls==="off" ? tr("问答服务运行在结构图画图服务所在的电脑上。离线时仍可提问，服务恢复后自动回答。") : "";
  askPaintModels();
}
/* 模型下拉框：选项照问答服务心跳里的 qaModels（那台电脑 config.json 决定有哪些，第一个是默认）。
   上次选的记在本机；服务那边删掉了那个模型就退回第一个。老版本服务没报这个字段就整行不显示。 */
const ASK_MODEL_KEY="qc-ask-model";
function askPaintModels(){
  /* 只给管理员的模型（Opus，用户 2026-11-27）别人的菜单里不出现；选过它的退回第一个 */
  const list=((ASK.beat||{}).qaModels||[]).filter(m=>m && m.id && (isAdmin() || !m.adminOnly));
  const row=$("#akopts"), sel=$("#akmodel");
  row.hidden=!list.length;
  /* 附图按钮：新版服务每个模型都报 vision（能不能看图）；老版本没有这个字段，附了图服务也看不到，不显示 */
  /* 「+」：新版服务（模型带 vision 字段）才显示；拍照 / 图片只在有能看图的模型时出现，拍照只在手机、平板（触屏） */
  const vis=list.some(m=>m.vision);
  $("#akattw").hidden=!list.some(m=>"vision" in m);
  $('#akamenu [data-att="img"]').hidden=!vis;
  $('#akamenu [data-att="cam"]').hidden=!vis || !matchMedia("(pointer:coarse)").matches;
  if(!list.length) return;
  const sig=JSON.stringify(list);
  if(sel.dataset.sig!==sig){
    sel.innerHTML=list.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.label||m.id)+'</option>').join("");
    sel.dataset.sig=sig;
  }
  let want=""; try{ want=localStorage.getItem(ASK_MODEL_KEY)||""; }catch(e){}
  sel.value = list.some(m=>m.id===want) ? want : list[0].id;
  const cur=list.find(m=>m.id===sel.value)||list[0];
  $("#akmname").textContent=cur.label||cur.id;
  const tick='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  $("#akmenu").innerHTML=list.map(m=>'<button type="button" class="ak-mi" role="menuitemradio" data-model="'+esc(m.id)+'" aria-checked="'+(m.id===sel.value)+'">'+
    '<span><b>'+esc(m.label||m.id)+'</b>'+(askModelNote(m)?'<small>'+esc(askModelNote(m))+'</small>':'')+'</span>'+tick+'</button>').join("");
}
/* 默认三个 Claude 的一句说明；config.json 里自己加的模型没有说明就只显示名字 */
const ASK_MODEL_NOTE={ sonnet:"速度与质量均衡，日常推荐", opus:"推理能力最强，速度较慢", haiku:"速度最快，适合简单查询",
                       deepseek:"第三方模型，响应较快" };
/* 菜单里每项的说明；看不了图片的模型（vision:false）再注明一句 */
const askModelNote = m => [ASK_MODEL_NOTE[m.id] ? tr(ASK_MODEL_NOTE[m.id]) : "", m.vision===false ? tr("不能识别图片") : ""]
  .filter(Boolean).join(LATIN ? "; " : "；");
const askModelInfo = () => (((ASK.beat||{}).qaModels)||[]).find(m=>m && m.id===askModel()) || null;
function askModelMenu(open){
  const m=$("#akmenu"), b=$("#akmbtn");
  m.hidden=!open; b.setAttribute("aria-expanded", String(!!open));
  if(open){ const c=m.querySelector('[aria-checked="true"]')||m.querySelector(".ak-mi"); if(c) c.focus(); }
}
const askModel = () => $("#akopts").hidden ? "" : $("#akmodel").value;

/* 回答是 Markdown（Claude 写的）：只认段落、列表、表格、粗体、行内代码和记录链接。先整段转义再加标签，
   所以回答里的任何 HTML 都只会原样显示成文字。[文字](rec:记录id) 变成能点开记录的链接，别的链接只留文字。 */
function askInline(s){
  const codes=[];
  s=s.replace(/`([^`]+)`/g,(m,c)=>{ codes.push(c); return "\u0000"+(codes.length-1)+"\u0000"; });
  s=s.replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>");
  s=s.replace(/\[([^\]]+)\]\(rec:([A-Za-z0-9_-]{1,64})\)/g,'<a data-rec="$2" role="link" tabindex="0">$1</a>');
  /* 知识库出处：[文件名 位置](doc:资料id) 或 (doc:资料id#页码)，点了打开原文件（PDF 翻到那一页） */
  s=s.replace(/\[([^\]]+)\]\(doc:([A-Za-z0-9_-]{1,64})(?:#(\d{1,5}))?\)/g,'<a data-doc="$2" data-page="$3" role="link" tabindex="0">$1</a>');
  s=s.replace(/\[([^\]]+)\]\([^)\s]+\)/g,"$1");
  return s.replace(/\u0000(\d+)\u0000/g,(m,i)=>"<code>"+codes[+i]+"</code>");
}
function askMd(src){
  const lines=esc(String(src||"").replace(/\r/g,"")).split("\n"), out=[];
  const cells = l => l.trim().replace(/^\||\|$/g,"").split("|").map(c=>c.trim());
  for(let i=0;i<lines.length;){
    const l=lines[i];
    if(!l.trim()){ i++; continue; }
    if(/^\s*\|/.test(l) && i+1<lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i+1])){
      const head=cells(l); i+=2; const rows=[];
      while(i<lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push('<div class="ak-tw"><table><thead><tr>'+head.map(c=>"<th>"+askInline(c)+"</th>").join("")+"</tr></thead><tbody>"+
        rows.map(r=>"<tr>"+r.map(c=>"<td>"+askInline(c)+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>");
      continue;
    }
    const ul=/^\s*[-*•]\s+/, ol=/^\s*\d+[.)]\s+/;
    if(ul.test(l) || ol.test(l)){
      const re=ul.test(l)?ul:ol, tag=re===ul?"ul":"ol", items=[];
      while(i<lines.length && re.test(lines[i])) items.push(lines[i++].replace(re,""));
      out.push("<"+tag+">"+items.map(x=>"<li>"+askInline(x)+"</li>").join("")+"</"+tag+">");
      continue;
    }
    /* 第一行无条件收进来，再往下接：以「|」开头但不成表格的行（边写边显示时表头到了、分隔行还没到，
       或者回答里本来就有一行竖线开头的字）原来进不了任何一支，i 不动 —— 死循环，整个页面卡死（2026-11-27 录宣传片时发现） */
    const para=[askInline(lines[i++].replace(/^#{1,6}\s+(.*)$/,"<b>$1</b>"))];
    while(i<lines.length && lines[i].trim() && !/^\s*\|/.test(lines[i]) && !ul.test(lines[i]) && !ol.test(lines[i]))
      para.push(askInline(lines[i++].replace(/^#{1,6}\s+(.*)$/,"<b>$1</b>")));
    out.push("<p>"+para.join("<br>")+"</p>");
  }
  return out.join("");
}
const askProg = t => (ASK.prog && t && ASK.prog.tid===t.id) ? ASK.prog : null;
/* 边写边显示时，加粗的结束符号可能还没到，「**2536…」会把星号原样露出来：先去掉落单的那个，等成对了再加粗 */
const askLiveMd = s => { s=String(s||""); return ((s.match(/\*\*/g)||[]).length % 2) ? s.replace(/\*\*(?!.*\*\*)/s, "") : s; };
/* 服务在线时，问题排着的那一下（通知通道一推，不到一秒就被领走）不再单独写「已提交，等待…」，
   直接按「正在查询」显示，秒数从点发送算起（用户 2026-11-27）。离线才另说一句，告诉人问题排着、恢复后才答 */
function askWaitText(t){
  const p=askProg(t);
  /* 等了 45 秒还没被领走 / 正在答的时候那台电脑没了心跳：别一直显示「正在查询」，说清楚怎么回事 */
  if(askStuck(t)) return tr("问答服务没有响应（运行问答服务的电脑可能已休眠或关机）。问题已保存，服务恢复后自动回答。");
  if(t.st==="running" && !askBeatFresh()) return tr("问答服务已中断（运行问答服务的电脑可能已休眠或关机）。服务恢复后会重新回答。");
  if(t.st==="queued" && !p && askBusyOther() && Date.now()-(t.at||Date.now()) > ASK_PICKUP_MS)
    return tr("问答服务正在回答其他问题，请稍候")+P_LP+Math.round((Date.now()-t.at)/1000)+" "+tr("秒")+P_RP;
  if(t.st==="running" || p || askOnline()){
    const s=Math.max(0,Math.round((Date.now()-(t.t0||(p&&p.start)||t.at||Date.now()))/1000))+" "+tr("秒");
    if(p && p.stage==="mirror") return tr("正在更新数据…")+P_LP+s+P_RP;
    if(p && p.queries) return tr("正在查询数据…")+P_LP+tr("已查询")+" "+p.queries+" "+tr("次")+P_COMMA+s+P_RP;
    return tr("正在查询数据…")+P_LP+s+P_RP;
  }
  return tr("问答服务离线，恢复后自动回答。");
}
function askMeta(t){
  const parts=[];
  if(t.modelLabel) parts.push(t.modelLabel);
  if(t.t0 && t.t1) parts.push(tr("用时")+" "+Math.max(1,Math.round((t.t1-t.t0)/1000))+" "+tr("秒"));
  if(t.asOf) parts.push(tr("数据截至")+" "+askHM(t.asOf));
  return parts.join(" · ");
}
function askRender(){
  const body=$("#akbody"), v=ASK.view;
  $("#akhist").classList.toggle("on",v==="hist");
  $("#akkb").classList.toggle("on",v==="kb");
  /* 输入框只在对话页显示：历史 / 资料页要那块地方列文件 */
  $("#askwrap .ak-foot").hidden = v!=="chat";
  clearTimeout(ASK.kbPoll);
  if(v==="hist") askRenderHist(body); else if(v==="kb") askRenderKb(body); else askRenderChat(body);
  askPaintFoot();
}
