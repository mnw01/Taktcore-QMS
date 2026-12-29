/* 首页和各板块的页面，一次只露出一个 */
const BOXES=["#home",...new Set(RULES.map(b=>b.box).filter(Boolean))];
function showBox(box){ BOXES.forEach(s=>{ $(s).hidden = s!==box; }); }
async function showHome(){
  DASH_DREW=false;   /* 进首页时曲线流式画一次（跟数据分析每次打开都画一样）；60 秒自动刷新不重播 */
  /* 从别的板块切回来：日历里还是上次画好的样子，首页一露出来就整张可见，等带数据那次重画时
     再从头播入场，左边几个月会闪一下（用户 2026-11-30）。先把格子藏起来（.hh-wait），由 renderHeat 播 */
  { const hh=$("#hheat"); if(hh){ hh.classList.remove("hh-anim"); hh.classList.add("hh-wait"); } }
  /* 近一年曲线和卡片小折线同理：上次画好的先藏起来，renderDash 带数据那次换上新图、播入场时再露出 */
  $("#home").classList.add("hd-wait");
  showBox("#home");
  if(UPD_NEW) setTimeout(updOffer, 0);   /* 回到首页 = 手上没有开着的记录，正好换新版 */
  paintLangSw();
  document.title=tr("荣升家居 · 品质管理系统");
  sideSync("home");
  let rows=[];
  try{ rows=await metaAll(); }
  catch(e){ toast(tr("无法使用本地存储（可能处于隐私模式），记录不会被保存")); }
  HEAT_SEL=null;   /* 每次进首页都从当月看起，见 HEAT_SEL 那条注释 */
  HEAT_DREW=false;
  DASH_YM=null;    /* 看板同理 */
  renderCards(rows); renderRecent(rows); renderDash(rows).catch(e=>console.error("renderDash", e));
  if(SIDE_TO_CAL && SIDE_NG_DAY) HEAT_SEL=SIDE_NG_DAY;
  renderHeat(rows).then(()=>{ if(SIDE_TO_CAL){ SIDE_TO_CAL=false; $("#hheat").scrollIntoView({block:"center"}); } });
  liveOpen("#home"); liveSee("#home");
  noticePaintIcon();
  await noticeLoad(); noticePaintBadge();
  /* pick up what other devices wrote, then redraw with the fresh counts */
  syncNow().then(async()=>{
    if($("#home").hidden) return;
    try{ const fresh=await metaAll(); renderCards(fresh); renderRecent(fresh); renderHeat(fresh); }catch(e){}
    /* 公告不用在这儿重画：runSync 结尾必定走 refreshHomeIfVisible()，那边统一
       管着（每 60 秒的轮询也走那条，这里只覆盖「刚进首页」这一次）。 */
  });
}
async function enterModule(id,reportId){
  const m=moduleById(id); if(!m || !m.ready) return showHome();
  /* 结构图、滚压测试、不合格处理先收起，再 sideSync：这一下全都藏着，页面回到顶部；
     只靠后面的 showBox，从这几页的问答里打开记录会停在原来滚到的位置 */
  for(const k in SCREENS) if(SCREENS[k].go) $(SCREENS[k].box).hidden=true;
  sideSync(id);
  rowReset(id);
  return SCREENS[id].enter(reportId);
}
/* 切到别的板块再回来，停在原来那一屏（用户 2026-11-26：看明细 / 看图时点到别的板块，
   回来又是记录表，要重新点进去）。离开时记下每个板块停在哪：
     · 录入 / 明细屏 → 记开着的那条，回来按这条 id 打开（跟首页「最近的报告」同一条路），滚动位置还原；
     · 结构图 → 看图页记型号、语言、图片 / PDF；生成任务那一栏也记；
     · 记录表、数据分析 → 不记，照旧落在记录表。
   enterModule 里「落在记录表」防的是**自动**打开最新一条、被人当空表填掉；这里打开的是用户自己
   刚才开着的那条，不是那种情况。只记在内存里（刷新页面就清空）；那条已经删了就落记录表。 */
const LAST_VIEW={};
function snapView(){
  const y=window.scrollY||0, title=document.title;
  for(const k in SCREENS){
    const s=SCREENS[k];
    if($(s.box).hidden || (s.on && !s.on()) || !(s.snap || s.view)) continue;
    const r=s.cur(), v=s.snap ? s.snap() : !$(s.view).hidden && r ? { view:"entry", id:r.id } : null;
    if(v) LAST_VIEW[k]=Object.assign({ y, title }, v); else delete LAST_VIEW[k];
    return;
  }
}
/* 还原滚动：照片 / 图是后到的，页面会慢慢变高，等两帧再滚，滚不到底就滚到能滚的最下面 */
function viewRestoreScroll(back){
  if(!back || !back.y) return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo(0, back.y)));
}
/* 切回来不闪（用户 2026-11-26：「还闪一下才回到」）：那条还原样在内存里（离开期间没被别的设备改过）、
   页面也还停在那一屏 → 只把板块显示出来、滚动当场还原，不重新读、不重画（重画会把照片 / 图重新解码一遍，
   滚动也要等画完才跳过去，就是那一闪）。被改过才走完整的打开。
   离开期间同步不刷看不见的板块（runSync 里的 shown() 只管开着的那个），所以靠 updatedAt 判断有没有变。 */
function viewResume(key, back, row){
  const v=SCREENS[key];
  if(!v || (v.ready && !v.ready())) return false;
  if(back.id){
    const c=v.cur();
    if(!c || c.id!==back.id || !row || (row.updatedAt||0)!==(c.updatedAt||0)) return false;
  }
  const at=back.id ? v.view : v.alt;
  if(!at || $(at).hidden) return false;
  showBox(v.box);
  if(!v.keepCur) CURRENT=key;
  sideSync(key);
  if(back.title) document.title=back.title;
  window.scrollTo(0, back.y||0);
  paintSync(); scheduleSync(300);
  if(v.resumed) v.resumed();
  return true;
}
async function route(first){
  snapView();
  /* 换页：开着的菜单和对话框一起收掉（照 ERPNext）。刚打开页面那一次（boot）不算换页：慢电脑上读库要几秒，
     这时已经打开的搜索框、退出确认不能自己关掉，也不滚回顶部 */
  if(!first){
    pmClose(); if(SN_LANG_MENU) sideLangMenu(false);
    document.querySelectorAll("dialog[open]").forEach(ncDlgHide);
  }
  const h=(location.hash||"").replace(/^#\/?/,"").trim();
  let back=LAST_VIEW[h];
  if(back){
    const r=back.id ? await dbGet(back.id).catch(()=>null) : null;
    if(location.hash.replace(/^#\/?/,"").trim()!==h) return;   /* 等的时候又点了别的 */
    if(back.id && (!r || r.deleted)){ delete LAST_VIEW[h]; back=null; }
    else if(viewResume(h, back, r)) return;
  }
  if(!first) window.scrollTo(0,0);      /* 换页回到最上面；回到原来那条记录的走上面 viewResume，滚动位置照旧还原 */
  const s=SCREENS[h];
  if(s && s.go) return s.go(h, back);      /* 不在 MODULES 里的：结构示意图、滚压测试、不合格处理 */
  const m=moduleById(h);
  if(!(m && m.ready)) return showHome();
  const rid = back && back.view==="entry" ? back.id : null;
  await enterModule(m.id, rid);
  if(rid) viewRestoreScroll(back);
}
let ROUTING=Promise.resolve();      /* 当前这次换页；搜索面板要等它打开完再点标签 */
window.addEventListener("hashchange",()=>{ ROUTING=route(); });

