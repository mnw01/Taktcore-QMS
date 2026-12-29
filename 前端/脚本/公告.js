/* ── 公告 ──────────────────────────────────────────────────────────────
   一条 type:"notice" 的配置记录（跟基础资料 / 标准表同一路数），payload 里
   是一个数组。这么存的代价：两个管理员同时发会 last-write-wins 覆盖掉一条。
   知道且接受 —— 发公告的就一两个人，为这个上「一条公告一条记录」不划算。

   权限**不在这里**：worker.js 的 ADMIN_TYPES 里有 "notice"，QC 和观察者
   PUT 上去直接 403。前端只管别把「发布」按钮摆给他们看。

   语言：管理员写什么就显示什么，不翻译。tr() 只认词典里的固定词条，翻不了
   当场打的字；机器翻译又可能把「本周起改用新标准」这类话翻拧，比不翻更糟。
   代价是中文公告印尼籍工人看不懂 —— 发的人自己决定用哪种语言写。 */
const NOTICE_ID="__notice";
let NOTICES=[];
const NOTICE_READ_KEY="qc-notice-read";
function noticeLastRead(){
  try{ return Number(localStorage.getItem(NOTICE_READ_KEY))||0; }catch(e){ return 0; }
}
function noticeMarkRead(){
  try{ localStorage.setItem(NOTICE_READ_KEY,String(Date.now())); }catch(e){}
}
const noticeUnread = () => NOTICES.filter(n=>(n.at||0)>noticeLastRead()).length;
async function noticeLoad(){
  let rec=null;
  try{ rec=await dbGet(NOTICE_ID); }catch(e){}
  NOTICES = (rec && Array.isArray(rec.notice)) ? rec.notice : [];
  /* 新的排前面 */
  NOTICES.sort((a,b)=>(b.at||0)-(a.at||0));
}
/* 发 / 删公告：先取服务器最新的清单，在它上面改 —— 拿本机旧清单改，会把别人刚发的冲掉（2026-12-29）。
   没网就在本机的上面改；两边撞上时服务端不收旧版本的（见 reports.js 的 base），新发的并进去再传（见 pushOne）。
   ntcNew：这台设备发了、还没确认传上去的公告编号，只存本机 */
const noticeOwn = rec => (rec.notice||[]).filter(n=>(rec.ntcNew||[]).includes(n.id));
async function noticeEdit(fn){
  if(SYNC.enabled && navigator.onLine){
    try{
      const full=await (await api("/api/report/"+NOTICE_ID)).json(), srv=(full.payload||{}).notice;
      if(!full.deleted && Array.isArray(srv)) await recQueue(NOTICE_ID, ()=>recSwap(NOTICE_ID, mine=>{
        const at=(mine&&mine.syncedAt)||0;
        if(mine && (full.updatedAt||0)<=at) return null;
        /* 本机有还没传上去的新公告：并进来 */
        const add=mine && mine.updatedAt!==at ? noticeOwn(mine).filter(n=>!srv.some(x=>x.id===n.id)) : [];
        const r=adoptServer(full, mine||{}, NOTICE_ID); r.notice=add.concat(srv); if(add.length) r.ntcNew=add.map(n=>n.id); return r;
      }));
    }catch(e){ /* 还没发过公告（404）、没网：用本机的 */ }
    await noticeLoad();
  }
  return noticeSave(fn(NOTICES));
}
async function noticeSave(list){
  const rec={ id:NOTICE_ID, type:"notice", updatedAt:Date.now(),
              fields:{}, notice:list, syncedAt:0, photoOps:{}, serverPhotos:{},
              caps:{}, flags:{}, fits:{}, photos:{} };
  try{
    const old=await dbGet(NOTICE_ID);
    if(old){ rec.syncedAt=old.syncedAt||0; rec.updatedAt=recStamp(old); }
    const had=((old||{}).notice||[]).map(n=>n.id), keep=old && old.updatedAt!==old.syncedAt ? old.ntcNew||[] : [];
    rec.ntcNew=list.map(n=>n.id).filter(id=>keep.includes(id) || !had.includes(id));
  }catch(e){}
  try{ await dbPut(rec); NOTICES=list; scheduleSync(300); return true; }
  catch(e){ toast(tr("公告保存失败")); return false; }
}
/* 角标：0 条就藏起来，有几条显示几条。超过 99 收成 99+ —— 三位数会把
   胶囊撑得比按钮还宽，而且「到底 100 还是 132」对看的人没有区别。 */
function noticePaintBadge(){
  const d=$("#ntcdot"); if(!d) return;
  const n=noticeUnread();
  d.hidden = n===0;
  d.textContent = n>99 ? "99+" : String(n);
  try{ sideSetNotice(n>99?"99+":n); }catch(e){}
  try{ hdNoticePaint(); }catch(e){}
}
/* 首页顶栏的滚动公告（用户 2026-12-06）。公告一有变动（加载 / 同步下来 / 发布 / 删除）
   都会走到上面的 noticePaintBadge，挂在那里就不会漏。轮播最新 HDNTC_MAX 条，一次一条、上下滚动，
   标题和正文接成一行显示，放不下的部分用省略号，全文点开公告面板看。
   只有一条就一直停着不滚。鼠标停在上面时不换，移开后再换。
   换条不靠 animationend：系统设了「减少动态效果」时动画整个不跑，那个事件也就不来。 */
const HDNTC_MAX=3, HDNTC_HOLD=5000, HDNTC_OUT=300;
let HDNTC_LIST=[], HDNTC_I=0, HDNTC_T=0, HDNTC_HOVER=false;
/* 标题加正文接成一行（换行、连续空白都并成一个空格），放不下由 CSS 出省略号（用户：「标题加内容放不下用省略号」）。
   截到 300 字只是别往 DOM 里塞几千字，顶栏再宽也显示不了这么多。 */
function hdNoticeHead(t){
  const line=String(t||"").replace(/\s+/g," ").trim();
  return line.length>300 ? line.slice(0,300) : line;
}
function hdNoticePaint(){
  const b=$("#hdntc"), tk=$("#hdntctk"); if(!b || !tk) return;
  const list=NOTICES.slice(0,HDNTC_MAX).map(n=>hdNoticeHead(n.text)).filter(Boolean);
  b.hidden=!list.length;
  if(!list.length){ clearTimeout(HDNTC_T); HDNTC_LIST=[]; tk.textContent=""; return; }
  const ic=b.querySelector(".ic"); if(ic && !ic.firstChild) ic.innerHTML=micon("ticker");
  b.setAttribute("aria-label", tr("公告")+P_COLON+list.join(" / "));
  /* 角标每次重画都会进来；公告没变就别打断正在显示的那一条 */
  if(list.join("\n")===HDNTC_LIST.join("\n")) return;
  HDNTC_LIST=list; HDNTC_I=0; hdNoticeShow(false);
}
function hdNoticeShow(anim){
  clearTimeout(HDNTC_T);
  const tk=$("#hdntctk"); if(!tk || !HDNTC_LIST.length) return;
  HDNTC_I%=HDNTC_LIST.length;
  const vp=tk.parentNode;
  vp.classList.remove("out","in");
  tk.textContent=HDNTC_LIST[HDNTC_I];
  if(anim){ void vp.offsetWidth; vp.classList.add("in"); }
  if(HDNTC_LIST.length>1) HDNTC_T=setTimeout(hdNoticeNext, HDNTC_HOLD);
}
function hdNoticeNext(){
  if(HDNTC_HOVER || document.hidden){ HDNTC_T=setTimeout(hdNoticeNext, 1000); return; }   /* 人正看着 / 页面在后台：等一等 */
  const tk=$("#hdntctk"); if(!tk) return;
  tk.parentNode.classList.remove("in"); tk.parentNode.classList.add("out");
  HDNTC_T=setTimeout(()=>{ HDNTC_I++; hdNoticeShow(true); }, HDNTC_OUT);
}
$("#hdntc").addEventListener("mouseenter",()=>{ HDNTC_HOVER=true; });
$("#hdntc").addEventListener("mouseleave",()=>{ HDNTC_HOVER=false; });
$("#hdntc").addEventListener("focus",()=>{ HDNTC_HOVER=true; });
$("#hdntc").addEventListener("blur",()=>{ HDNTC_HOVER=false; });
$("#hdntc").addEventListener("click",()=>noticeOpen());
/* 喇叭图标插在角标前面。用 insertAdjacentHTML 而不是 innerHTML= ——
   后者会把角标那个 span 一起冲掉，它是 JS 拿 id 抓着的。 */
function noticePaintIcon(){
  const b=$("#ntcbtn");
  if(b && !b.querySelector("svg")) b.insertAdjacentHTML("afterbegin", micon("notice"));
}
function noticeRender(){
  const host=$("#ntclist"); if(!host) return;
  const lastRead=noticeLastRead();
  if(!NOTICES.length){
    host.innerHTML='<div class="ntcempty">'+esc(tr("暂无公告。"))+'</div>';
  }else{
    host.innerHTML=NOTICES.map(n=>{
      const isNew=(n.at||0)>lastRead;
      const when=n.at?fmtDT(n.at):"";
      return '<div class="ntcitem'+(isNew?' unread':'')+'">'+
        '<div class="ntcmsg">'+esc(n.text||"")+'</div>'+
        '<div class="ntcmeta"><span>'+esc(when)+'</span>'+
        (isAdmin()?'<button type="button" class="ntcdel" data-ntcdel="'+esc(n.id)+'">'+
                   esc(tr("删除"))+'</button>':'')+
        '</div></div>';
    }).join("");
  }
  $("#ntcnew").hidden = !isAdmin();
}
/* 公告的时间戳单独格式化：全站的 fmtD 只给日期，公告要看到几点发的 */
function fmtDT(ms){
  const d=new Date(ms), p=n=>String(n).padStart(2,"0");
  return p(d.getDate())+"/"+p(d.getMonth()+1)+"/"+d.getFullYear()+" "+p(d.getHours())+":"+p(d.getMinutes());
}
function noticeOpen(){
  noticeRender();
  $("#ntcwrap").hidden=false;
  /* 标记已读放在**关闭**时，不是打开时 —— 打开就清掉的话，粗心点开又关掉
     的人再也不会看到那个红点了。 */
}
function noticeClose(){
  $("#ntcwrap").hidden=true;
  noticeMarkRead(); noticePaintBadge();
}
$("#ntcbtn").addEventListener("click",noticeOpen);
$("#ntcx").addEventListener("click",noticeClose);
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !e.isComposing && !$("#ntcwrap").hidden){ e.preventDefault(); noticeClose(); } });   /* preventDefault：别让底下的问答面板也跟着关 */
/* 点浮层背景（不是内容框）也关掉 —— 跟批次选择器一个手感 */
$("#ntcwrap").addEventListener("click",e=>{ if(e.target.id==="ntcwrap") noticeClose(); });

