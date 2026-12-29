/* Paint the right shell synchronously. Waiting for IndexedDB first would leave
   the screen blank for a beat on a slow phone, and flash the home screen when
   opening a module link directly. Counts fill in when the index resolves.

   It also has to pick the same landing view enterX() will settle on, for the
   same reason enterX() picks it before its first await: boot() runs ensureMeta
   and three meta migrations before route() ever calls enterX(), so leaving the
   markup's default (the entry form) showing until then means a refresh on
   #/lab, #/iqc or #/fqc flashes the entry form first. These modules land on
   their 记录表, so switch to it here — the list fills in when enterX() runs. */
i18nFillDomain();
i18nStart();
i18nPhotoBtns();      /* 必须在 i18nFillDomain 之后：建按钮时词典还是空的 */
applyRole();
(function preRoute(){
  const h=(location.hash||"").replace(/^#\/?/,"").trim();
  const m=moduleById(h);
  if(m && m.ready){
    CURRENT=m.id;
    showBox(SCREENS[m.id].box);
    SCREENS[m.id].land(m);
  }else{
    renderCards([]); renderRecent([]); renderHeat([], {skel:true});
    showBox("#home");
  }
})();

/* ── boot ─────────────────────────────────────────────────────────── */
(async function boot(){
  /* 侧边栏 / 分段控件只是外观：它们出任何错都不能拖垮后面的读库、路由、同步 */
  try{ sideInit(); }catch(e){ console.error("sideInit", e); }
  /* 申请持久化存储（2026-12-19）：不申请的话磁盘紧张时浏览器可以把整个站点的本机数据
     清掉，包括还没同步上去的记录和照片。Chrome / Safari 按使用情况静默决定，不弹框；
     不支持或被拒都不影响别的。 */
  try{ if(navigator.storage && navigator.storage.persist){
    navigator.storage.persisted().then(p=>{ if(!p) navigator.storage.persist().catch(()=>{}); }).catch(()=>{});
  } }catch(e){}
  try{ segInit(); }catch(e){ console.error("segInit", e); }
  /* 公告角标先亮：只读本机一条记录，不用等下面的建索引 / 迁移 / 首页统计
     （原来排在那一串后面，慢电脑上要两三秒才出来） */
  try{ await noticeLoad(); noticePaintBadge(); }catch(e){}
  /* 索引只扫一遍：ensureMeta 读出来的那份给两个迁移共用（原来各自再 metaAll 一次，
     几千条记录时每次都是全表读） */
  let metaRows=null;
  try{ metaRows=await ensureMeta(); }catch(e){ /* storage unavailable — route still works */ }
  for(const b of RULES) if(b.boot) await b.boot(metaRows);
  sideNgRefresh().catch(()=>{});   /* 侧边栏不合格角标：不管停在哪一屏都要有 */
  langReveal(route(true));
  refreshPending();
  await syncNow();    /* also probes whether a backend exists at all */
  /* after the first sync, so the server's view is known before deleting */
  const gone=await cleanupBlanks();
  if(gone){
    toast(gone+" "+tr("条空记录已自动清理"));
    await refreshList();
    await refreshHomeIfVisible();
  }
  /* 本地照片每 7 天清一次，不提示 —— 对人来说什么都没变，打开时照片会自己回来 */
  try{ await cleanupOldPhotos(); }catch(e){}
})();
