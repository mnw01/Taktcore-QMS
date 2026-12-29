/* ── 共用：两级返回键 ──────────────────────────────────────────────
   记录表是进板块的落地屏（2026-08-10 定），所以它就是"板块内的上一层"：
     · 在录入 / 数据分析 / 标准表 → 按钮显示「← 返回」，回记录表
     · 已经在记录表 → 显示「← 板块」，回首页
   文案跟着语言走，所以这里过 tr()；换语言会整页重载，不用额外重刷。 */
function backLevel(sel, atRec){
  const b=$(sel); if(!b) return;
  b.textContent = tr(atRec ? "← 板块" : "← 返回");
  b.title       = tr(atRec ? "返回板块" : "返回记录表");
}
/* ── 记录表的「范围」：五个板块同一套 ──────────────────────────────────
   记录表原来有多少条画多少条。实测 3 万条时来料一张表 11,010 行、
   12.7 万个 DOM 节点，进板块 1 秒、筛选框敲一下 4~5 秒（桌面，手机乘 3~5）。
   默认切到当月，一屏几百行。

   **日期框是这个窗口的锚点，不是独立的筛选条件。** 两个日期条件 AND 在一起
   会漏数据 —— 实验室那边为此专门去掉过一个「测试日期」筛选（30 号裁样、
   1 号测试的批次在两种筛选下都被过滤掉）。 */
const RANGE_CAP = 200;   /* 「全部」也不能真的全画出来 */

/* 记录表排序：**日期倒序 → 同一天里没提交的排前面 → 再按最后修改倒序**。
   原来只有两级（日期 → 最后修改），同一天里已交和没交的混着，真正还要动手的
   那几条得一行行找。locked 在轻量索引里就有（metaOf 存的是 0/1），
   实验室那边拿到的是完整记录、locked 是时间戳 —— 两种都只做真假判断，通用。 */
function recSort(rows, getDate){
  /* 没日期的（parseDMY 认不出）排在最前面，见 rangeFilter 上面那段 */
  /* 每条只算一次 —— 比较函数里每次都 parseDMY 的话，「全部」几千条要多跑几万次正则 */
  const ndc=new Map(), nd=r=>{ let v=ndc.get(r);
    if(v===undefined){ v=parseDMY(getDate(r)||"")?1:0; ndc.set(r,v); } return v; };
  rows.sort((a,b)=>
    (nd(a)-nd(b)) ||
    slashDate(getDate(b)||"").localeCompare(slashDate(getDate(a)||"")) ||
    ((a.locked?1:0)-(b.locked?1:0)) ||
    ((b.updatedAt||0)-(a.updatedAt||0)));
  return rows;
}

/* 锚点日期跟着**今天**走，除非用户自己动过。
   原来实验室是"只在空的时候填一次"，于是跨过零点、或者先打开一份旧记录再开
   记录表，窗口就锚死在旧日期上了 —— 这次一并改掉。 */
const RANGE_TOUCHED = {};
function rangeToday(dateSel, force){
  const n=$(dateSel); if(!n) return;
  if(force){ RANGE_TOUCHED[dateSel]=false; }
  if(!RANGE_TOUCHED[dateSel]) n.value=toDateInput(today());
}
function rangeWire(rangeSel, dateSel, render){
  const r=$(rangeSel), d=$(dateSel);
  if(r) r.addEventListener("change", render);
  /* 选回今天 = 回到「跟着今天走」 */
  if(d) d.addEventListener("change", ()=>{ RANGE_TOUCHED[dateSel]= !!d.value && d.value!==toDateInput(today()); render(); });
}
/* get(row) 要返回 DD/MM/YYYY —— 各板块的日期字段名不一样 */
/* **没日期的记录在任何范围里都显示，排在最上面。**（用户 2026-12-06）
   录入页的日期框能被清空：苹果手机日期选择器上的「还原」、安卓的「清除」、电脑上按
   Delete，都是把值清成空串，网页关不掉那几个按钮（WebKit / Chromium 源码里都是无条件
   生成的，required 也藏不掉）。原来按日期筛的时候，没日期的哪一段都对不上，记录就
   从记录表里消失了 —— 只有「全部」里还在，还排在最末、可能被 200 条截掉。线上当时有
   4 条，其中制程一条带 19 条不良明细。
   现在它们不归哪一段，总是留着、排最前，日期格照日期框空着时的样子写 dd/mm/yyyy，
   点进去补上日期就回到它该在的那一天。数据分析不动：没日期本来也没法归到哪个月。
   「没日期」= parseDMY 认不出（空串，或者老数据里格式不对的），跟筛选口径一致。 */
const NO_DATE_TXT = "dd/mm/yyyy";
const recDateTxt = s => String(s==null?"":s).trim() || NO_DATE_TXT;
function rangeFilter(rangeSel, dateSel, rows, get){
  const range=($(rangeSel)||{}).value||"month";
  /* 没人选过日期的，日期框一直跟着今天：页面从昨天开到今天，「当天」还停在昨天，新记录全被挡在外面（2026-12-29） */
  if(document.activeElement!==$(dateSel)) rangeToday(dateSel);
  /* 日期框清空了按今天算（原来「当天 / 当月」会一条都不剩，2026-12-29） */
  const d=parseDMY(fromDateInput(($(dateSel)||{}).value||"")) || parseDMY(today());
  const dt=r=>parseDMY(get(r)||"");
  if(range==="day" && d)
    return rows.filter(r=>{ const t=dt(r); return !t || t.getTime()===d.getTime(); });
  if(range==="month" && d)
    return rows.filter(r=>{ const t=dt(r);
      return !t || (t.getMonth()===d.getMonth() && t.getFullYear()===d.getFullYear()); });
  if(range!=="all"){
    /* 近 N 个月 / 上个月：跟数据分析同一套完整自然月窗口，从**日期框选的那天**往回算
       （日期框默认是今天，所以默认行为不变）。「全部」不受日期框影响，照旧全给。 */
    const w=labRangeOf(range, d), from=w.from?w.from.getTime():0, to=w.to?w.to.getTime():Infinity;
    return rows.filter(r=>{ const t=dt(r); return !t || (t.getTime()>=from && t.getTime()<to); });
  }
  return rows;
}
/* 排序完再截：先排后截才能保证留下的是最近的那 200 条。
   只返回截断后的数组 —— 小字是调用方紧跟着自己调 rangeNote 写的，这里一个字都不写。
   照字面读成「rangeCap 顺便把小字写掉」的话，会以为后面那句 rangeNote 是多余的，
   删掉就是五张表的范围小字一起消失。 */
function rangeCap(rows, rangeSel){
  /* **范围选择本身就是截断手段。** 当天 / 当月 / 上个月 / 近 N 个月 都是人主动划定
     的一段，选了就该看全 —— 再砍到 200 等于把他刚做的选择否掉，而且下拉里只有
     「全部」那一项写着「（最近 200 条）」，另外几项什么都没写，却也在偷偷砍：
     成品忙月 310 条只画 200 条，少的 110 条没有任何地方交代得清楚。
     只有「全部」是没有边界的，需要一个数字兜底 —— RANGE_CAP 自己的注释写的就是
     这个意思。放开之后最重的是实验室的近 12 个月（1545 批 × 3 行），而那正是实验室
     今天已经在跑的行为（它原来就只截「全部」），线上没出过问题。
     不传 rangeSel 就照旧一律截，留给没有范围下拉的调用方。 */
  const r = rangeSel ? (($(rangeSel)||{}).value||"") : "";
  if(r!=="all") return rows;
  return rows.length>RANGE_CAP ? rows.slice(0,RANGE_CAP) : rows;
}
/* 标题旁边那行小字：现在看的是哪一段、几条。「全部」还要说清楚被截断了 */
function rangeNote(sel, rangeSel, dateSel, shown, total){
  const n=$(sel); if(!n) return;
  const range=($(rangeSel)||{}).value||"month";
  const anchor=fromDateInput(($(dateSel)||{}).value||"") || today();
  /* 「近 N 个月」这类直接用下拉自己的选项文本 —— 它是静态 HTML，
     开机那趟 DOM 走查已经翻好了，不用再拼一遍 */
  const opt=($(rangeSel)||{}).selectedOptions;
  const head =
    range==="day"   ? anchor :
    range==="month" ? (anchor||"").slice(3)+" "+tr("全月") :
    (opt && opt[0] ? opt[0].textContent : "");
  n.textContent = head+" · "+shown+" "+tr("条") +
    (total>shown ? P_LP+tr("共")+" "+total+" "+tr("条")+P_RP : "");
}

/* ── 提交并锁定：五个板块共用 ──────────────────────────────────────
   提交和锁定是同一个动作，没有"交了但还能改"的中间态 —— 现场不需要。
   `locked` 是提交时刻的时间戳（0/缺省 = 草稿），放在 payloadOf 里跟着正常
   同步走，所以**离线也能点提交**。
   真正拦住写入的是服务端：已锁的记录只有管理员能 PUT，QC 拿到 403。
   **服务端那一层不是防恶意，是功能必需** —— 少了它，一台还没同步到锁状态的
   设备照样能改，改完 updatedAt 更新，last-write-wins 会让它赢，把锁冲掉。 */
function lockBarText(ts, adm){
  const d=new Date(ts), p=n=>String(n).padStart(2,"0");
  return tr("该报告已提交并锁定") + P_SP +
    d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+" "+
    p(d.getHours())+":"+p(d.getMinutes()) + P_SP+"· " +
    (adm ? tr("管理员可解除锁定") : tr("需由管理员解除锁定后方可修改"));
}
function paintLockUI(rec, rootSel, btnSel, barSel){
  const num = !!rec && LOCK_NUM.has(rec.id);      /* 点了提交、正在定编号：先按锁定的样子画，见 rptNoLock */
  const on = num || !!(rec && rec.locked), adm = isAdmin(), ro = isViewer(), busy = num || on && LOCK_BUSY.has(rec.id);      /* busy：正在等服务器回复，见 lockSend */
  LOCK_VIEW.set(rootSel, { rec, btn:btnSel, bar:barSel });
  /* 观察者一律按锁定态渲染 —— .locked 那套 CSS 已经把「点了会改记录」的控件
     全收掉了，照片还能点开看大图，正是只读要的样子，不用再写一套。
     .viewonly 只用来把下面的按钮和提示条换成「只读账号」的说法：记录本身
     没锁，说「已提交锁定」是假话。 */
  const w=$(rootSel);
  if(w){ w.classList.toggle("locked", on || ro); w.classList.toggle("viewonly", ro); }
  const b=$(btnSel);
  if(b){
    /* 显示不显示**不归这里管**，这里只认观察者（一律藏）。归两处：
         · 各板块切屏函数：录入页显示，记录表 / 数据分析藏；
         · wireRowMark：在记录表上点了一行，才把它亮出来。
       原来这里写的是 b.hidden = ro —— 每次画记录都把按钮**放出来**，不管当前在
       哪一屏。于是进板块（先切到记录表、再载入最近那条）按钮就挂在记录表上了；
       实验室恰好在载入之后又切了一次屏，才是「进来不显示、点一行才显示」。
       观察者也是被它放出来的另一头：切屏函数把录入页的按钮打开，这里又不再管。 */
    if(ro) b.hidden = true;
    b.textContent = !on ? tr("提交并锁定") : busy ? tr("正在提交…") : adm ? tr("解除锁定") : tr("已锁定");
    b.disabled = busy || on && !adm;
    /* 不给未锁那版加 .key —— 旁边「打印」已经是主按钮，两个蓝的会打架；
       而且提交是不好撤的动作，本来也不该抢眼到手滑。 */
    b.classList.toggle("danger", on && adm && !busy);
  }
  const bar=$(barSel);
  if(bar){
    bar.hidden = on || !ro;
    if(!on && ro) bar.textContent = tr("只读账号：可查看和打印，不可新增或修改。");
  }
  lockNote(w, on ? rec.locked||Date.now() : 0, adm, busy ? "busy" : on && !recSent(rec) ? "wait" : "");
}
/* 已提交：第一张卡片标题后面一小段绿字「已提交 日期 时间」，跟记录表的状态列同色（用户 2026-12-27：
   原来卡片上方那条蓝框「换个方式体现或者换个地方」）。原来那句完整说明放在悬停提示里。
   每次重画都新建：测试板块的标题会整段重画，留着旧元素会丢 */
function lockNote(root, ts, adm, st){
  if(!root) return;
  root.querySelectorAll(".qlocknote").forEach(x=>x.remove());
  const close=ts && root.querySelector('.plx[id$="-close"]'); if(!close) return;
  const host=close.parentNode, s=document.createElement("span"), d=new Date(ts), p=n=>String(n).padStart(2,"0");
  s.className="qlocknote"+(st ? " "+st : ""); s.title=lockBarText(ts, adm);
  /* 服务器收到了才写「已提交」（2026-12-29） */
  if(st) s.textContent = st==="busy" ? tr("正在提交…") : L3("未上传，联网后自动上传","Belum diunggah, otomatis saat online","Not uploaded, uploads when online");
  if(st) s.title=s.textContent;
  else s.textContent=tr("已提交")+" "+d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+" "+p(d.getHours())+":"+p(d.getMinutes());
  host.insertBefore(s, host.querySelector(":scope > .qacts") || close);
}
/* 提交时间用 recStamp，不直接用设备时间：设备时间偏慢时，别人刚存过的那一版反而比它晚，会被当成服务器已经收到了
   这次提交，断网也写「已提交」（recSent 按它比，2026-12-29 审查）。
   问一句再改 rec.locked，改了返回 true（外面负责 save + 重画）。
   statSel 是工具栏那条"还差…"，用来在确认框里提醒一句：
   **没填完只提示、不硬拦** —— 硬拦会逼人乱填凑数。 */
async function lockAsk(rec, missing, cur, later){
  if(!rec) return false;
  if(!rec.locked){
    const warn = missing ? missing + "\n\n" : "";
    if(!(await uiConfirm(warn+tr("锁定后检验员不可修改，需由管理员解除。"),
                         {title:tr("确定提交并锁定该报告？"), ok:tr("提交并锁定")}))) return false;
    if(cur && cur()!==rec) return false;      /* 等确认的时候同步换了对象：当取消，见 uiDialog 那段注释 */
    if(later) return "lock";      /* 确认了，锁由外面上（要先定报告编号，见 rptNoLock） */
    rec.locked=recStamp(rec);
    return true;
  }
  if(!isAdmin()) return false;
  if(!(await uiConfirm(tr("确定解除锁定？解除后检验员可继续修改该报告。"), {ok:tr("解除锁定")}))) return false;
  if(cur && cur()!==rec) return false;
  rec.locked=0;
  return true;
}
/* 记录表上点「查看」：这条已经被别的设备删了，就说明白、把表重画，不打开别的 */
async function recHere(id, redraw){
  if(savePending(id) || await dbGet(id).catch(()=>1)) return true;      /* 读库出错的照旧往下走 */
  toast(L3("该记录已在其他设备上删除。","Catatan ini sudah dihapus di perangkat lain.","This record was deleted on another device."));
  try{ await redraw(); }catch(e){}
  return false;
}
/* 提交前的缺项提示：list = [字段值, 中文, 印尼语, 英语]，空的列出来 */
function lockMissing(list, more){
  const miss=list.filter(x=>!String(x[0]==null?"":x[0]).trim()).map(x=>L3(x[1],x[2],x[3]));
  return [miss.length ? L3("未填写：","Belum diisi: ","Not filled in: ")+miss.join(L3("、",", ",", ")) : ""].concat(more||[]).filter(Boolean).join("\n");
}
/* ── 报告编号查重（阻燃、实验室，2026-12-29）──────────────────────────
   没人填过编号的，默认编号已经有别的记录用了就换下一个。编号在两个时候定下来存进记录：打印没提交的、提交那一下。
   存的时候记着是从哪个默认编号来的（noOf）：之后改了日期 / 批号，默认编号变了，这个就作废、跟着新的走。
   **已经提交的重印不换号**：换了跟发出去的纸对不上。
   各板块的默认编号和下一个怎么排，写在板块规则的 rpt 里；别的记录用了哪些，看索引里的 rptNo。

   **提交时先定编号，再把锁定和编号一起存、一起传**（2026-12-29 审查）。原来先存锁再查编号，网慢时锁先传上去了，
   检验员补上来的编号服务器不收，两份报告就成了同一个编号。定编号要先跟服务器对一遍，等的时候写「正在提交…」、不收输入。

   断网、服务器一直没回应的：按本机已有的往下编，照样能提交；联网后**上传之前**再对一遍，重了而且还没打印过的
   自动换下一个并说明；已经打印过的不换（跟纸对不上），传上去以后提示联系管理员更正。
   两台设备几乎同时提交、都没看到对方的：服务器收的时候再查一次（body.rptNo），后到的那台换下一个再传。 */
const LOCK_NUM=new Set();           /* 点了提交、正在定编号的记录（还没锁） */
const RPT_WAIT_MS=45000;            /* 定编号最多等服务器多久：每个请求 8 秒的网也够问完 */
const RPT_CHK_KEY="qc-rptno-chk";   /* 编号 → { a:1 提交时自动编的, w:1 还没跟服务器对过, p:1 打印过了 }。只存本机，传上去就去掉 */
function rptChk(){ try{ return JSON.parse(localStorage.getItem(RPT_CHK_KEY)||"{}")||{}; }catch(e){ return {}; } }
function rptChkSet(id, v){ const a=rptChk(); if(v) a[id]=v; else delete a[id]; try{ localStorage.setItem(RPT_CHK_KEY, JSON.stringify(a)); }catch(e){} }
/* 印出来了：还没对过编号的，以后就不能自动换了 */
function rptPrinted(rec){ const c=rec && rec.locked && rptChk()[rec.id]; if(c && !c.p) rptChkSet(rec.id, Object.assign(c,{p:1})); }
const rptTaken = async rec => new Set((await metaAll().catch(()=>[])).filter(m=>m.type===rec.type && m.id!==rec.id && m.rptNo).map(m=>m.rptNo));
/* 别的记录用了哪些编号。先跟服务器对一遍这一类，最多等 ms；sure = 对上了（没有后端的单机版也算） */
async function rptNoUsed(rec, ms){
  let r=null, t=0;
  if(SYNC.enabled) r=await Promise.race([liveLoad([rec.type]), new Promise(ok=>{ t=setTimeout(ok, ms); })]);
  clearTimeout(t);
  return { used:await rptTaken(rec), sure:!SYNC.enabled || !!(r && r.ok) };
}
/* 记录里存着的编号还算不算数 */
const rptNoOf = (rpt, base) => { const no=((rpt||{}).no||"").trim(); return no && (!rpt.noOf || rpt.noOf===base) ? no : ""; };
function rptNoNext(no, used, next){ for(let i=0;i<98 && used.has(no);i++) no=next(no); return no; }
const rptNoTold = (from, to) => { if(to!==from) toast(L3("报告编号 "+from+" 已被使用，改为 "+to,"Nomor laporan "+from+" sudah dipakai, diganti "+to,"Report no. "+from+" is already used, changed to "+to), 5000); };
/* 打印没提交的：定下编号存进去。返回 false = 上一次点的还在等，这次不用打 */
const RPT_BUSY=new Set();
async function rptNoEnsure(rec, done){
  const R0=typeRule((rec||{}).type).rpt;
  if(!rec || isGhost(rec) || isViewer() || rec.locked || rptNoOf(R0.of(rec),R0.base(rec))) return true;
  if(RPT_BUSY.has(rec.id) || LOCK_NUM.has(rec.id)) return false;
  RPT_BUSY.add(rec.id);
  const tip=setTimeout(()=>toast(tr("正在生成报告编号…")), 600);
  try{
    const { used }=await rptNoUsed(rec, RPT_WAIT_MS), base=R0.base(rec), rpt=R0.of(rec);
    if(rec.locked || rptNoOf(rpt,base)) return true;
    rpt.no=rptNoNext(base, used, R0.next); rpt.noOf=base; done(); rptNoTold(base, rpt.no);
  } finally{ clearTimeout(tip); RPT_BUSY.delete(rec.id); }
  return true;
}
/* 查重的工夫已经切到别的记录：编号照样存进原来那条 */
function rptNoSave(rec){ rec.updatedAt=recStamp(rec); return saveSoon(rec, 0, scheduleSync); }
/* 提交：定编号 → 锁定和编号一起存 → 传。cur = 屏幕上开着的那条，save = 这个板块的保存。
   等的时候切到别的记录也照样提交原来那条；删掉了、别人已经提交了的不动。返回提交了的那条 */
async function rptNoLock(rec, cur, save){
  const id=rec.id, type=rec.type, R0=typeRule(type).rpt; if(LOCK_NUM.has(id)) return null;
  let got=null;
  LOCK_NUM.add(id); lockRepaint(id);
  const live=()=>{ const o=cur(); return o && o.id===id ? o : null; };
  try{
    for(let i=0;i<3;i++){
      const r=live()||(await dbGet(id))||rec, base=R0.base(r);
      if(rptNoOf(R0.of(r),base)){ got={ base, no:"", sure:true }; break; }
      const u=await rptNoUsed(r, RPT_WAIT_MS); got={ base, no:rptNoNext(base, u.used, R0.next), sure:u.sure };
      if(R0.base(live()||(await dbGet(id))||rec)===base) break;      /* 等的时候别的设备改了日期 / 批号：按新的再来一次 */
    }
  } finally{ LOCK_NUM.delete(id); lockRepaint(id); }
  if(REC_GONE.has(id)) return null;      /* 等的时候删掉了 */
  let auto=false, did=false;
  const put=r=>{
    if(r.locked) return false;
    const rpt=R0.of(r), base=R0.base(r);
    if(got && got.no && got.base===base && !rptNoOf(rpt,base)){ rpt.no=got.no; rpt.noOf=base; auto=true; }
    if(SYNC.enabled && rpt.noOf) rptChkSet(id, auto ? { a:1, ...(got.sure ? {} : { w:1 }) } : {});
    r.locked=recStamp(r); return did=true;
  };
  let o=live();
  if(o){ if(!put(o)) return null; save(); }
  else{
    await saveFlush(id);
    o=await patchRec(id, r=>{ if(put(r)){ r.updatedAt=recStamp(r); if(WHO) r.who=WHO.username; } });
    if(!o || !did) return null;
  }
  if(auto) rptNoTold(got.base, got.no);
  lockSend(o);
  return o;
}
/* 已经提交、还没传上去的那条换一个编号：本机库里的和屏幕上的一起换。返回换好的那条，没换返回 null */
async function rptNoChange(id, type, used){
  const R0=typeRule(type).rpt; let from="", to="";
  await saveFlush(id);
  const cur=await patchRec(id, r=>{ const rpt=R0.of(r), no=rptNoOf(rpt,R0.base(r)); if(!r.locked || !no || !rpt.noOf || !used.has(no)) return; from=no; to=rpt.no=rptNoNext(no, used, R0.next); r.updatedAt=recStamp(r); });
  if(!cur || !to) return null;
  openRecs().forEach(o=>{ if(o.id===id && o!==cur){ R0.of(o).no=to; o.updatedAt=cur.updatedAt; } });
  RULES.forEach(b=>{ if(b.reopen && b.open && (b.open()||{}).id===id) Promise.resolve(b.reopen(b.open())).catch(()=>{}); });
  rptNoTold(from, to);
  return cur;
}
/* 上传之前：断网时提交的，编号跟服务器对一遍，重了就换（打印过的不换）。对不上服务器的留到下一次 */
async function rptNoRecheck(rows){
  const chk=rptChk();
  for(const m of rows){
    const c=chk[m.id]; if(!c || !c.w || c.p || !unsent(m)) continue;
    const u=await rptNoUsed(m, RPT_WAIT_MS); if(!u.sure || (rptChk()[m.id]||{}).p) continue;
    await rptNoChange(m.id, m.type, u.used); rptChkSet(m.id, {a:1});
  }
}
/* pushOne 用。提交时自动编的号要服务器把最后一关：它说别的记录已经用了，就换下一个再传。
   rec 是正在传的那份，换了跟着改；已经打印过的不换，照传，之后由 rptNoAfter 提示 */
const rptNoAsk = rec => { const c=rec.locked && rptChk()[rec.id], R0=typeRule(rec.type).rpt; return c && c.a && !c.p && R0 ? rptNoOf(R0.of(rec),R0.base(rec)) : ""; };
async function rptNoAgain(rec){
  const R0=typeRule(rec.type).rpt, u=await rptNoUsed(rec, RPT_WAIT_MS); u.used.add(R0.of(rec).no);
  if((rptChk()[rec.id]||{}).p) return;
  const cur=await rptNoChange(rec.id, rec.type, u.used);
  if(cur){ Object.assign(R0.of(rec), { no:R0.of(cur).no, noOf:R0.of(cur).noOf }); rec.updatedAt=cur.updatedAt; }
}
/* 传上去、也看过别人的改动以后：还是重的（几乎同时提交、断网时已经打印）说一声 */
async function rptNoAfter(){
  const ids=Object.keys(rptChk()); if(!ids.length) return;
  const rows=await metaAll();
  for(const id of ids){
    const m=rows.find(x=>x.id===id);
    if(m && (m.updatedAt||0)!==(m.syncedAt||0)) continue;
    rptChkSet(id, null);
    if(m && m.rptNo && (await rptTaken(m)).has(m.rptNo))
      toast(L3("报告编号 "+m.rptNo+" 与其他报告重复，需由管理员解除锁定后更正。","Nomor laporan "+m.rptNo+" sama dengan laporan lain. Admin harus membuka kunci lalu memperbaikinya.","Report no. "+m.rptNo+" is also used by another report. An admin must unlock and correct it."), 12000);
  }
}
/* 人填的编号跟别的记录重了：提交时说一声，不拦 */
async function rptNoWarn(rec, no){
  no=String(no||"").trim(); if(!no || !((await rptTaken(rec)).has(no) || (await rptNoUsed(rec, 3000)).used.has(no))) return "";
  return L3("报告编号 "+no+" 与其他记录重复。","Nomor laporan "+no+" sama dengan catatan lain.","Report no. "+no+" is also used by another record.");
}
/* 锁了之后整块录入区不收任何输入 —— **捕获阶段一刀切**。
   不逐个给监听加 if(locked) return：五个板块加起来四十来处，漏一个就是个洞，
   以后新加监听还会再忘。这里一道闸，新监听自动也被管住。
   例外：照片还要能点开看大图（CSS 那边也只关输入控件和角上的操作键，
   不是整块 pointer-events:none）。 */
/* 观察者跟「记录已锁」在这一层是同一件事：都是「这一屏不许写」。
   在闸里认掉，六个板块的调用点一个都不用改。 */
function lockGate(rootSel, isLocked){
  const root=$(rootSel); if(!root) return;
  const shut = () => isViewer() || isLocked() || LOCK_NUM.has(((LOCK_VIEW.get(rootSel)||{}).rec||{}).id);
  /* pmpick：基础资料 / 留样下拉选中一项时发的事件 —— 浮层挂在 body 上、不归 pointer-events 管，
     Tab 进输入框就能弹出来选，选中会直接改记录（2026-12-18 审查发现），一并拦住 */
  ["input","change","click","drop","paste","pmpick"].forEach(t=>root.addEventListener(t,e=>{
    if(!shut()) return;
    if(e.target.closest && e.target.closest("img,[data-lockok]")) return;
    e.stopImmediatePropagation(); e.preventDefault();
  },true));
  /* pointer-events:none 挡得住鼠标，挡不住 Tab 进去再打字 */
  root.addEventListener("keydown",e=>{
    if(!shut()) return;
    if(!e.target.matches || !e.target.matches("input,textarea,select")) return;
    if(e.ctrlKey||e.metaKey||/^(Tab|Escape|Arrow|Page|Home|End|F\d)/.test(e.key)) return;
    e.preventDefault();
  },true);
}
/* 记录表：点一行**只把高亮挪过去**，不打开记录 —— 打开只走「查看」按钮。
   用途是在长表里标住"我看到哪了"。
   用的还是渲染时那个 .cur；点的是哪条记在 ROW_PICK 里，表格重画时照着标（见 rowCur）。
   实验室一批三行，按 data-row 把同一批的都标上。 */
function wireRowMark(sel, loadRec, lockSel, keyOf, curOf){
  const tbl=$(sel); if(!tbl) return;
  /* 记录表上「提交并锁定 / 删除」管的是**当前记录**，所以只在「点选的那条就在表里、而且就是当前记录」时才亮
     （2026-12-23）：高亮能留住之后，删除等服务器、刚进板块自动载入这些空当里两边可能对不上，对不上就会删错。
     表格每次重画都核对一遍，按下去那一刻再核对一遍 */
  const lb=$(lockSel);
  const same=()=>{ const id=ROW_PICK[keyOf()], c=curOf(); return !!(id && c && c.id===id && [...tbl.querySelectorAll("tbody tr")].some(x=>x.dataset.row===id)); };
  const acts=()=>{ if(!tbl.closest("[hidden]")) lb.hidden = isViewer() || !same(); };
  ROW_ACTS.push(acts);
  new MutationObserver(acts).observe(tbl,{childList:true});
  lb.closest(".qacts").addEventListener("click",e=>{
    if(tbl.closest("[hidden]") || same()) return;
    e.stopImmediatePropagation(); e.preventDefault(); acts();
  },true);
  let want=null, busy=false;
  tbl.addEventListener("click",async e=>{
    /* 「查看」和任何表单控件自己有事做，不抢 */
    if(e.target.closest("button,a,input,select,textarea,label")) return;
    const tr=e.target.closest("tbody tr"); if(!tr) return;
    const id=tr.dataset.row||"";
    /* 高亮先挪过去 —— 同步的，点下去立刻有反应，不等载入 */
    tbl.querySelectorAll("tbody tr.cur").forEach(x=>x.classList.remove("cur"));
    if(id) tbl.querySelectorAll("tbody tr").forEach(x=>{ if(x.dataset.row===id) x.classList.add("cur"); });
    else tr.classList.add("cur");
    if(!id || !loadRec) return;
    const key=keyOf(); ROW_PICK[key]=id; acts();      /* 新点的这条载入之前，按钮先收起 */
    /* 连着点两行时，慢的那次可能后返回，把「当前记录」落在上一行上、跟高亮
       对不上 —— 而工具栏那个标签和「删除」都认当前记录，对不上就是删错批次。
       所以不并发：一次只跑一个，跑完再追最新点的那条，直到追上为止。 */
    want=id;
    if(busy) return;
    busy=true;
    try{
      let done=null;
      while(want!==done){
        const t=want; await loadRec(t); done=t;
        /* 别的设备已经删掉、表还没重画：这一行去掉，不留个点不开的 */
        const c=curOf();
        if(!(c && c.id===t) && !(await dbGet(t))){
          if(ROW_PICK[key]===t) delete ROW_PICK[key];
          tbl.querySelectorAll("tbody tr").forEach(x=>{ if(x.dataset.row===t) x.remove(); });
        }
      }
      /* 点了一行，「提交并锁定 / 解除锁定」才亮出来，管的就是这一行 —— 进记录表时自动载入的那条
         不是人挑的，不给按钮，免得没看清是哪条就点了提交 */
      acts();
    }
    catch(err){ /* 载入失败就保持原样，高亮已经挪了，用户再点一次即可 */ }
    finally{ busy=false; }
  });
  /* 双击一行 = 点这一行的「查看」（用户 2026-10-28：单击选中、双击进去）。
     不另写一套打开逻辑，直接点按钮，各板块「查看」原来做什么就还做什么。
     双击之前浏览器已经发了两次 click，选中 + 载入照常走过一遍，没关系。
     按钮按 data-row 找：实验室一批三行只有第一行带「查看」，双击中、下两行也要能进。
     双击会顺手选中一段文字，清掉。手机上双击不一定触发（看浏览器），「查看」按钮照旧在。 */
  tbl.addEventListener("dblclick",e=>{
    if(e.target.closest("button,a,input,select,textarea,label")) return;
    const tr=e.target.closest("tbody tr"); if(!tr || !tr.dataset.row) return;
    try{ window.getSelection().removeAllRanges(); }catch(err){}
    const id=tr.dataset.row;
    const rows=[...tbl.querySelectorAll("tbody tr")].filter(x=>x.dataset.row===id);
    const btn=rows.map(x=>x.querySelector("[data-rpt],[data-iprpt],[data-orpt],.recst-b")).find(Boolean);
    if(btn) btn.click();
  });
}
/* 点一行 = 把它变成「当前这一批」：高亮挪过去，记录也真的载入，于是工具栏上那个
   标签、「删除」、录入页看到的，全都是这一行。**不切屏** —— 你是在列表里挑，
   被弹到录入页就没法接着往下看了；要进录入页仍旧点「查看」。

   原来这里只挪高亮、不载入，是当"看到哪了"的书签用。但那样工具栏标签指着 A、
   高亮停在 B，而「删除」删的是 A —— 标签就在删除键旁边，误删只差一下。
   用户 2026-08-29 要求两者同步，顺带把这个隐患一起消掉。

   载入函数包一层箭头而不是直接传引用：这行在它们定义之前执行，包起来就等到
   点击那一刻再取，不用管声明顺序。

   成品和装柜的记录带照片，载入时会从 R2 拉图。点行只是在挑、不是要看图，一行行
   点过去会连着拉一串，所以第二个参数传 true 跳过（真要看图点「查看」，或者切到
   录入页时 fqcShow/oqcShow 会补拉）。另外三个板块没有照片，不用这个参数。 */
RULES.forEach(b=>{ const r=b.row; if(r) wireRowMark(r.table, r.load, r.lock, r.key, b.open); });

/* 鼠标划过时整批一起亮。只有实验室要走 JS：**它一批三行**，纯 CSS 的
   `tr:hover` 只会亮鼠标底下那一条，三行里亮中间一条看着像错位。
   其余四个板块一行就是一条记录，CSS 那条 `tr:hover td` 就够了。 */
function wireBatchHover(sel){
  const tbl=$(sel); if(!tbl) return;
  let at=null;
  const paint=id=>{
    if(id===at) return;                       /* 同一批里挪动不重画 */
    at=id;
    tbl.querySelectorAll("tbody tr.hov").forEach(x=>x.classList.remove("hov"));
    if(id) tbl.querySelectorAll("tbody tr").forEach(x=>{ if(x.dataset.row===id) x.classList.add("hov"); });
  };
  tbl.addEventListener("mouseover",e=>{
    const tr=e.target.closest && e.target.closest("tbody tr");
    paint(tr ? (tr.dataset.row||null) : null);
  });
  tbl.addEventListener("mouseleave",()=>paint(null));
}
wireBatchHover("#lrec-table");

/* 提交并锁定 / 删除那一组（.qacts）放哪（用户 2026-11-29）：
   记录表那屏 → 记录表卡片头（「+ 新建」那一行）右边；录入页 → 第一张卡片右上角（✕ 前面）。
   按钮还是原来那两个元素、原来的监听和显示规则，只是换个位置。data-v 给样式用：
   记录表上没点选哪一行时整组不出现，手机上底部那条写不写「选中的是哪一批」。 */
function qActsPlace(actsSel, isRec, isEntry, newSel, closeSel){
  const a=$(actsSel); if(!a) return;
  const close=$(closeSel), host=isEntry ? (close && close.parentNode) : ($(newSel) && $(newSel).parentNode);
  if(host && a.parentNode!==host){ if(isEntry && close) host.insertBefore(a, close); else host.appendChild(a); }
  a.dataset.v = isEntry ? "entry" : isRec ? "rec" : "other";
}
