async function showHome(){
  DASH_DREW=false;   /* 进首页时曲线流式画一次（跟数据分析每次打开都画一样）；60 秒自动刷新不重播 */
  /* 从别的板块切回来：日历里还是上次画好的样子，首页一露出来就整张可见，等带数据那次重画时
     再从头播入场，左边几个月会闪一下（用户 2026-11-30）。先把格子藏起来（.hh-wait），由 renderHeat 播 */
  { const hh=$("#hheat"); if(hh){ hh.classList.remove("hh-anim"); hh.classList.add("hh-wait"); } }
  /* 近一年曲线和卡片小折线同理：上次画好的先藏起来，renderDash 带数据那次换上新图、播入场时再露出 */
  $("#home").classList.add("hd-wait");
  $("#mod").hidden=true; $("#lab").hidden=true; $("#iqc").hidden=true; $("#oqc").hidden=true; $("#ipqc").hidden=true; $("#cfr1633").hidden=true;
  $("#struct").hidden=true; $("#roll").hidden=true; $("#ncr").hidden=true;
  $("#home").hidden=false;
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
  $("#struct").hidden=true; $("#roll").hidden=true; $("#ncr").hidden=true;   /* 各 enterXxx 只认得检验板块，结构图、滚压测试、不合格处理在这里统一收起 */
  sideSync(id);
  rowReset(id);
  /* the lab and iqc keep their own screens: neither is a photo sheet */
  if(id==="lab") return enterLab(reportId);
  if(id==="iqc") return enterIqc(reportId);
  if(id==="oqc") return enterOqc(reportId);
  if(id==="ipqc") return enterIpqc(reportId);
  if(id==="cfr1633") return enterCfr1633(reportId);
  CURRENT=id; MOD_SHOWN=id;
  $("#modname").textContent = m.zh;   /* 顶栏 = 侧边栏名字；reportZh 只给 A4 抬头和打印文件名 */
  const cap=$("#s1 .head h2 .cn"); if(cap) cap.textContent="/ "+m.reportZh;
  $("#home").hidden=true; $("#lab").hidden=true; $("#iqc").hidden=true; $("#oqc").hidden=true; $("#ipqc").hidden=true; $("#cfr1633").hidden=true;
  $("#mod").hidden=false;
  /* Land on the 记录表, NOT on whatever report happens to be newest. Dropping
     straight into an editable form was how a finished report from days ago (or,
     once sync pulls a colleague's edit down, someone else's in-progress report
     — "newest" is by updatedAt, which counts pulled rows) could get typed over
     by someone who thought they were on a blank form. The overwrite then syncs
     up and wins by last-write-wins, so there is no copy left to recover.
     Landing on the list makes picking a record — or hitting "+ New" — a
     deliberate act. Coming in WITH a reportId (home screen's 最近的报告) does
     mean "open this one", so that goes straight to the form.

     This has to run BEFORE the first await: deciding the view after the record
     loads means the form paints first and visibly flashes before the list
     replaces it. */
  if(reportId) unghost(R);
  frecShow(!reportId);
  await pmLoad();                          /* 品名建议要用产品基础资料 */
  try{
    if(reportId){ await load(reportId); scheduleSync(300); return; }   /* load() 自己会拉照片 */
    const mine=ofModule(await metaAll(),id);
    if(mine.length){ await load(rowNext("fqc",mine)); }
    /* the blank made for an empty database lands after the list above already
       rendered, so re-render to include it */
    else fqcNone();
    scheduleSync(300);
  }catch(e){ fqcNone(); }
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
  const put=(k,v)=>{ if(v) LAST_VIEW[k]=Object.assign({ y, title }, v); else delete LAST_VIEW[k]; };
  if(!$("#struct").hidden)
    put("struct", !$("#stview").hidden && ST ? { view:"view", id:ST.id, list:ST_LIST, lang:ST_LANG, fmt:ST_FMT }
                : ST_LIST==="jobs" ? { view:"jobs", list:"jobs" } : null);
  else if(!$("#lab").hidden)     put("lab",     LAB_VIEW==="entry" && LR ? { view:"entry", id:LR.id } : null);
  else if(!$("#iqc").hidden)     put("iqc",     !$("#iqcv").hidden && IR ? { view:"entry", id:IR.id } : null);
  else if(!$("#ipqc").hidden)    put("ipqc",    !$("#ipqcv").hidden && PR ? { view:"entry", id:PR.id } : null);
  else if(!$("#oqc").hidden)     put("oqc",     !$("#oqcv").hidden && OR ? { view:"entry", id:OR.id } : null);
  else if(!$("#cfr1633").hidden) put("cfr1633", !$("#ftentryv").hidden && FT ? { view:"entry", id:FT.id } : null);
  else if(!$("#roll").hidden)    put(RL_KIND,   !$("#rlentryv").hidden && RL ? { view:"entry", id:RL.id } : null);
  else if(!$("#mod").hidden && CURRENT) put(CURRENT, !$(".wrap").hidden && R ? { view:"entry", id:R.id } : null);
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
const VIEW_BOX={
  struct:  { box:"#struct",  view:"#stview",    cur:()=>ST },
  lab:     { box:"#lab",     view:"#lab .lwrap", cur:()=>LR },
  iqc:     { box:"#iqc",     view:"#iqcv",      cur:()=>IR },
  ipqc:    { box:"#ipqc",    view:"#ipqcv",     cur:()=>PR },
  oqc:     { box:"#oqc",     view:"#oqcv",      cur:()=>OR },
  cfr1633: { box:"#cfr1633", view:"#ftentryv",  cur:()=>FT },
  rollus:  { box:"#roll",    view:"#rlentryv",  cur:()=>RL && RL.type==="rollus" ? RL : null },
  rolleu:  { box:"#roll",    view:"#rlentryv",  cur:()=>RL && RL.type==="rolleu" ? RL : null },
  comprec: { box:"#roll",    view:"#rlentryv",  cur:()=>RL && RL.type==="comprec" ? RL : null },
};
let MOD_SHOWN=null;          /* #mod 现在画的是哪个板块（成品等几个板块共用 #mod） */
function viewResume(key, back, row){
  const v=VIEW_BOX[key] || { box:"#mod", view:".wrap", cur:()=>R, mod:true };
  if(v.mod && MOD_SHOWN!==key) return false;
  if(back.id){
    const c=v.cur();
    if(!c || c.id!==back.id || !row || (row.updatedAt||0)!==(c.updatedAt||0)) return false;
  }
  if($(back.id ? v.view : "#stjobv").hidden) return false;
  ["#home","#mod","#lab","#iqc","#oqc","#ipqc","#cfr1633","#roll","#struct","#ncr"].forEach(s=>{ $(s).hidden = s!==v.box; });
  if(key!=="struct") CURRENT=key;
  sideSync(key);
  if(back.title) document.title=back.title;
  window.scrollTo(0, back.y||0);
  paintSync(); scheduleSync(300);
  if(key==="struct") stRender().catch(()=>{});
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
  if(h==="struct") return enterStruct(back);   /* 不是检验板块，不在 MODULES 里 */
  if(ROLL_SPEC[h]) return enterRoll(h, back);   /* 测试：滚压测试，同上不在 MODULES 里 */
  if(h==="ncr") return enterNcr();               /* 不合格处理，同上 */
  const m=moduleById(h);
  if(!(m && m.ready)) return showHome();
  const rid = back && back.view==="entry" ? back.id : null;
  await enterModule(m.id, rid);
  if(rid) viewRestoreScroll(back);
}
let ROUTING=Promise.resolve();      /* 当前这次换页；搜索面板要等它打开完再点标签 */
window.addEventListener("hashchange",()=>{ ROUTING=route(); });

