/* ── 有没有传上去（用户 2026-12-29：「只看有没有录进去传上CF数据库」）────────────────────
   顶栏只说一件事：这台设备上还有几条没进服务器。全部传好只剩云朵打勾；有没传的写「1 条待上传」，点一下
   马上传并列出是哪几条；传不上去变红，原因写在清单里；没网写「离线 · 1 条待上传」。
   文字和照片都到了才算传好，照片没传完的也算待上传。记录表的行上不加标记（用户同日定的）。

   UP_DIRTY  还没传完的记录编号。改动一写进本机就加上，不等下一轮同步去数；每轮同步结束按整张索引重算一遍
   UP_FAIL   上一次没传成的：编号 → 原因（见 UP_WHY）。role 不是失败，只是要换账号传
   UP_NEXT   这一轮新记下的原因，跑完再换进 UP_FAIL，清单不会在传的中途闪 */
/* UP_ERR  最近一次本机出错的错误名，写在提示后面，截图发来就知道是哪一种 */
let UP_ERR="";
const UP_DIRTY=new Set(), UP_FAIL=new Map(), UP_NEXT=new Map(), UP_HELD=new Set();
/* 原因 → 说给现场看的话。stay = 不会自己好，隔一分钟再试也没用，跟着普通的定时同步走 */
const UP_WHY={
  net:  { t:()=>L3("服务器连接失败，系统将自动重试。","Koneksi ke server gagal. Sistem akan mencoba lagi secara otomatis.","Server connection failed. The system will retry automatically.") },
  srv:  { t:()=>L3("服务器异常，系统将自动重试。","Server mengalami gangguan. Sistem akan mencoba lagi secara otomatis.","Server error. The system will retry automatically.") },
  local:{ t:()=>L3("本设备处理异常，系统将自动重试。如持续出现，请刷新页面。","Terjadi gangguan di perangkat ini. Sistem akan mencoba lagi secara otomatis. Bila terus terjadi, muat ulang halaman.","An error occurred on this device. The system will retry automatically. If it continues, refresh the page.")+(UP_ERR ? LANG==="zh" ? "（"+UP_ERR+"）" : " ("+UP_ERR+")" : "") },
  clock:{ stay:1, t:()=>clockMsg(true) },
  lock: { stay:1, t:()=>L3("报告已锁定，照片无法上传，需由管理员解除锁定。","Laporan sudah terkunci, foto tidak bisa diunggah. Admin harus membuka kunci.","The report is locked, so the photo can't be uploaded. An admin must unlock it.") },
  id:   { stay:1, t:()=>L3("记录编号有误，无法上传，请联系管理员。","Nomor catatan tidak valid, tidak bisa diunggah. Hubungi admin.","Invalid record ID; it can't be uploaded. Contact an admin.") },
  role: { stay:1, t:()=>L3("当前账号为观察者，无法上传。请使用检验员账号登录后上传。","Akun ini adalah akun Pengamat dan tidak bisa mengunggah. Masuk dengan akun QC untuk mengunggah.","This is a Viewer account and cannot upload. Sign in with a QC inspector account to upload.") },
  who:  { stay:1, t:()=>L3("该记录由其他账号删除，需使用该账号登录后完成。","Catatan ini dihapus oleh akun lain. Masuk dengan akun itu untuk menyelesaikannya.","This record was deleted by another account. Sign in with that account to finish.") }
};
const upFails=()=>[...UP_FAIL].filter(([id,w])=>w!=="role" && UP_DIRTY.has(id)).length;
/* 顶栏上的数：没传完的，加上等服务器确认的删除（见「同步-删除待确认」） */
const upTotal=()=>UP_DIRTY.size+delRows().length;
/* 有等着自动重试的：连着通知通道时也隔一分钟试一次（原来要等 10 分钟） */
const upRetry=()=>[...UP_DIRTY, ...Object.keys(delAll())].some(id=>!(UP_WHY[UP_FAIL.get(id)]||{}).stay);
/* 写进本机的那一下：m = 索引行，删掉了给空。
   新多出一条没传的，就在这里排上传（2026-12-29）：原来由各处存完自己排，九种「+新增」都漏了 —— 空白的新记录
   只在本机，要等填第一项或下一轮定时同步才传，顶栏却还写着已同步。之后自己另排的（填写时的 1.6 秒）照旧盖过这里 */
function upMark(id, m){
  const n=upTotal(), on=!!m && unsent(m);
  if(on && !UP_DIRTY.has(id)) scheduleSync(400);
  if(on) UP_DIRTY.add(id); else{ UP_DIRTY.delete(id); if(!delHas(id)) UP_FAIL.delete(id); }
  if(m && m.lockWait) UP_HELD.add(id); else UP_HELD.delete(id);
  if(upTotal()!==n || SYNC.pending!==n){ SYNC.pending=upTotal(); paintSync(); }
}
/* 按整张索引重算。rows = metaAll() */
function upCount(rows){
  UP_DIRTY.clear(); UP_HELD.clear();
  rows.forEach(m=>{ if(unsent(m)) UP_DIRTY.add(m.id); if(m.lockWait) UP_HELD.add(m.id); });
  [...UP_FAIL.keys()].forEach(id=>{ if(!UP_DIRTY.has(id) && !delHas(id)) UP_FAIL.delete(id); });
  SYNC.pending=upTotal();
}
/* 顶栏现在该显示什么：[状态, 文字, 提示]。首页那颗云和各板块的共用，先后顺序只写在这里 */
function upState(){
  const n=SYNC.pending, del=Math.min(n,delRows().length), badUp=upFails(), badDel=delFails(), bad=badUp+badDel, at=()=>{ const d=new Date(SYNC.at||Date.now()), p=x=>String(x).padStart(2,"0"); return p(d.getHours())+":"+p(d.getMinutes()); };
  const wait=x=>!del ? L3(x+" 条待上传", x+" belum diunggah", x+" to upload") : del===x ? L3(x+" 条待删除", x+" belum dihapus", x+" to delete") : L3(x+" 条待处理", x+" belum diproses", x+" pending");
  const more=!del ? L3("点击查看并立即上传","Klik untuk melihat dan mengunggah sekarang","Click to view and upload now") : L3("点击查看并立即重试","Klik untuk melihat dan mencoba lagi sekarang","Click to view and retry now");
  if(!navigator.onLine){ const t=tr("离线")+(n ? " · "+wait(n) : ""); return ["off",t, n ? (del ? L3("联网后自动处理，点击查看","Diproses otomatis saat online, klik untuk melihat","Processed automatically when online. Click to view") : L3("联网后自动上传，点击查看","Diunggah otomatis saat online, klik untuk melihat","Uploads automatically when online. Click to view")) : t]; }
  if(bad) return ["bad", !badDel ? L3(bad+" 条上传失败", bad+" gagal diunggah", bad+" failed to upload") : !badUp ? L3(bad+" 条删除失败", bad+" gagal dihapus", bad+" failed to delete") : L3(bad+" 条处理失败", bad+" gagal diproses", bad+" failed"), L3("点击查看原因并重试","Klik untuk melihat penyebab dan mencoba lagi","Click to see why and retry")];
  if(n) return [SYNC.busy ? "send" : "wait", wait(n), more];
  if(UP_TRY===1){ const t=L3("正在连接服务器…","Menghubungi server…","Connecting…"); return ["load",t,t]; }
  if(SYNC.lost){ const t=SYNC.lost==="srv" ? L3("服务器异常","Gangguan server","Server error") : SYNC.lost==="local" ? L3("本设备处理异常","Gangguan perangkat","Device error") : L3("服务器连接失败","Koneksi server gagal","Server unreachable"); return ["bad", t, L3("点击重试","Klik untuk mencoba lagi","Click to retry")]; }
  if(CLOCK_BAD) return ["bad", L3("本设备时间不准确","Waktu tidak tepat","Incorrect device time"), clockMsg()];
  if(SYNC.busy && !SYNC.at){ const t=L3("下载中…","Mengunduh…","Downloading…"); return ["load",t,t]; }
  return ["ok","", L3("全部已上传","Semua sudah diunggah","All uploaded")+" · "+at()];
}

/* ── 点顶栏那颗云 ── 哪种状态点了都要有反应（用户 2026-12-29：「服务器连接失败，点击右上角没有反应」，原来重试又失败时什么都不说）。
   有没传的：马上传，同时列出是哪几条。没有：顶栏先写「正在连接服务器…」，查一次服务器，再说结果。等的时候再点不重复查。
   UP_TRY 正在替人查：1 = 查一次，2 = 打开页面后的第一次下载还没完，等它 */
let UP_TRY=0;
const upNetMsg=()=>UP_WHY[SYNC.lost||"net"].t(), upOffMsg=()=>L3("当前网络不可用，本设备没有待上传的记录","Jaringan tidak tersedia. Tidak ada catatan yang belum diunggah di perangkat ini","No network connection. This device has no records waiting to upload");
async function upClick(){
  if(!SYNC.enabled) return;
  if(SYNC.pending){ SYNC.err=null; if(!upOpen()) toast(upState()[1]); syncSoon(); return; }
  if(!navigator.onLine){ toast(upOffMsg()); return; }
  if(SYNC.busy && !SYNC.at && UP_TRY!==1) toast(L3("正在下载数据，请稍候。","Sedang mengunduh data, mohon tunggu.","Downloading data. Please wait."));
  if(UP_TRY) return;
  UP_TRY=SYNC.busy && !SYNC.at ? 2 : 1; SYNC.err=null; paintSync();
  try{
    await syncNow();
    /* 刚好碰上通知通道只拉那几条的一趟：它不核对有没有连上，顶栏还写着连接失败，再正经查一次才说结果 */
    if(SYNC.lost && !SYNC.err && SYNC.enabled) await syncNow();
  } finally{ UP_TRY=0; paintSync(); }
  if(!SYNC.enabled || SYNC.err==="auth" || WHO_SWAP) return;      /* 会话过期、换人登录：那边已经提示过，正在重新载入 */
  if(SYNC.pending) toast(upState()[1]);                            /* 等的时候新改了一条 */
  else if(!navigator.onLine) toast(upOffMsg());
  else if(SYNC.err) toast(upNetMsg(), 5000);
  else if(CLOCK_BAD) clockToast();
  else toast(L3("全部已上传，没有待上传的记录","Semua sudah diunggah","Everything has been uploaded"));
}
/* 配置记录没有板块名，清单里要叫得出来 */
const upCfgName=t=>({ notice:tr("公告"), labstd:L3("实验室标准表","Tabel standar lab","Lab standards table"), iqcmat:L3("物料资料","Data material","Material data"), ipqcmat:L3("产品资料","Data produk","Product data"),
  retain:L3("留样清单","Daftar sampel simpan","Retained sample list"), ncrcfg:L3("不合格处理设置","Pengaturan penanganan NG","NG handling settings") })[t] || L3("系统设置","Pengaturan sistem","System settings");
function upRow(m){
  const r=typeRule(m.type), f=r.find ? r.find(m) : null, nm=f ? f.name : typeName(m.type) ? tr(typeName(m.type)) : "", cfg=!nm || CFG_TYPES.includes(m.type) && !r.find;
  const d=f ? f.day : cfg ? null : reportDate(m), day=d ? String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0")+"/"+d.getFullYear() : "";
  const t=cfg ? upCfgName(m.type) : f ? f.title : r.title ? r.title(m).filter(Boolean).join(" · ")||tr("未命名") : pickLabel(m);
  const n=m.photoPending||0, text=(m.updatedAt||0)!==(m.syncedAt||0), ph=x=>L3(x+" 张照片待上传","Sisa "+x+" foto",x+(x===1?" photo":" photos")+" pending");
  return { id:m.id, cfg, ic:cfg ? UI_ICO.doc : typeIcon(m.type), t, s:[cfg ? "" : nm, day].filter(Boolean).join(" · "), why:UP_FAIL.get(m.id)||"", at:m.updatedAt||0,
           n:n ? (text ? L3("内容和 "+n+" 张照片","Isi dan "+n+" foto","Content and "+n+(n===1?" photo":" photos")) : ph(n)) : L3("内容","Isi","Content") };
}
/* 等服务器确认的删除 */
const delRow=m=>({ id:m.id, del:1, cfg:1, ic:typeIcon(m.ty), t:m.t||tr("未命名"), s:m.s||"", why:UP_FAIL.get(m.id)||"", at:m.at||0, n:L3("删除待确认","Menunggu konfirmasi hapus","Deletion pending") });
let UP_SIG="", UP_DRAW=0;
const UP_MAX=100;
async function upRender(){
  const d=$("#uplist"); if(!d.open) return;
  const ids=[...UP_DIRTY], ms=(await tx(META,"readonly", t=>{ const st=t.objectStore(META), out=[]; ids.slice(0,UP_MAX).forEach(id=>{ st.get(id).onsuccess=e=>{ if(e.target.result) out.push(e.target.result); }; }); return out; }).catch(()=>[])).filter(m=>UP_DIRTY.has(m.id));
  if(!d.open) return;
  const del=delRows().map(delRow), nd=del.length, all=ids.length+nd, on=navigator.onLine;
  const rows=ms.map(upRow).concat(del).sort((a,b)=>(!!b.why-!!a.why) || (b.at-a.at));
  $("#up-t").textContent=rows.length ? (!nd ? L3("待上传","Belum diunggah","Waiting to upload") : nd===all ? L3("待删除","Belum dihapus","Waiting to delete") : L3("待处理","Belum diproses","Pending"))+" · "+all : L3("全部已上传","Semua sudah diunggah","All uploaded");
  $("#up-m").textContent=!rows.length ? L3("本设备的记录已全部上传至服务器。","Semua catatan di perangkat ini sudah diunggah ke server.","All records on this device have been uploaded to the server.")
    : nd===all ? (on ? L3("本设备已删除，等待服务器确认，系统将自动重试。确认前请勿清除浏览器数据。","Sudah dihapus di perangkat ini, menunggu konfirmasi server. Sistem mencoba lagi secara otomatis. Jangan hapus data browser sebelum dikonfirmasi.","Deleted on this device, waiting for the server to confirm. The system retries automatically. Do not clear browser data until it is confirmed.")
      : L3("当前网络不可用，联网后将自动删除服务器上的记录。确认前请勿清除浏览器数据。","Jaringan tidak tersedia. Catatan di server akan dihapus otomatis saat online. Jangan hapus data browser sebelum dikonfirmasi.","No network connection. The records on the server will be deleted automatically once online. Do not clear browser data until it is confirmed."))
    : nd ? (on ? L3("联网时将自动上传和删除，无需停留在此页面。完成前请勿清除浏览器数据。","Unggahan dan penghapusan berjalan otomatis saat online, Anda tidak perlu tetap di halaman ini. Jangan hapus data browser sebelum selesai.","Uploads and deletions run automatically while online; you do not need to stay on this page. Do not clear browser data until they are complete.")
      : L3("当前网络不可用，联网后将自动上传和删除。内容和照片已保存在本设备。","Jaringan tidak tersedia. Unggahan dan penghapusan akan berjalan otomatis saat online. Isi dan foto sudah tersimpan di perangkat ini.","No network connection. Uploads and deletions will run automatically once online. Content and photos are saved on this device."))
    : on ? L3("联网时将自动上传，无需停留在此页面。上传完成前请勿清除浏览器数据。","Data diunggah otomatis saat online, Anda tidak perlu tetap di halaman ini. Jangan hapus data browser sebelum unggahan selesai.","Records upload automatically while online; you do not need to stay on this page. Do not clear browser data until the upload is complete.")
    : L3("当前网络不可用，联网后将自动上传。内容和照片已保存在本设备。","Jaringan tidak tersedia. Data akan diunggah otomatis saat online. Isi dan foto sudah tersimpan di perangkat ini.","No network connection. Records will upload automatically once online. Content and photos are saved on this device.");
  const go=$("#up-go"); go.hidden=!rows.length; go.disabled=!on || SYNC.busy; go.textContent=nd ? (on && SYNC.busy ? L3("正在处理…","Sedang diproses…","Working…") : L3("立即重试","Coba lagi sekarang","Retry now")) : on && SYNC.busy ? L3("正在上传…","Sedang mengunggah…","Uploading…") : L3("立即上传","Unggah sekarang","Upload now");
  $("#up-x").setAttribute("aria-label",tr("关闭"));
  const html=rows.map(r=>{
    const w=UP_WHY[r.why], in_='<span class="ck-ic">'+r.ic+'</span><span class="up-tx"><b>'+esc(r.t)+'</b>'+(r.s?'<small>'+esc(r.s)+'</small>':'')+(w?'<em'+(r.why==="role"||r.why==="who"?' class="soft"':'')+'>'+esc(w.t())+'</em>':'')+'</span><span class="up-n">'+esc(r.n)+'</span>';
    return r.cfg ? '<div class="up-row">'+in_+'</div>' : '<button type="button" class="up-row" data-up="'+esc(r.id)+'" title="'+esc(tr("查看"))+'">'+in_+'</button>';
  }).join("")+(ids.length>UP_MAX ? '<div class="up-more">'+esc(L3("另有 "+(ids.length-UP_MAX)+" 条未列出","dan "+(ids.length-UP_MAX)+" lainnya","and "+(ids.length-UP_MAX)+" more"))+'</div>' : "");
  if(html!==UP_SIG){ UP_SIG=html; $("#up-list").innerHTML=html; }
}
/* 清单开着时跟着变，攒一下再画 */
function upDrawSoon(){ const d=$("#uplist"); if(!d || !d.open || UP_DRAW) return; UP_DRAW=setTimeout(()=>{ UP_DRAW=0; upRender().catch(e=>console.error("upRender",e)); },80); }
function upOpen(){
  const d=$("#uplist"); if(typeof d.showModal!=="function" || document.querySelector("dialog[open]")) return false;
  UP_SIG=""; $("#up-list").innerHTML=""; d.showModal(); upRender().catch(e=>console.error("upRender",e)); return true;
}
const upClose=()=>{ const d=$("#uplist"); if(d.open) d.close(); };
$("#up-x").addEventListener("click",upClose);
$("#up-go").addEventListener("click",()=>{ SYNC.err=null; syncSoon(); upDrawSoon(); });
$("#uplist").addEventListener("mousedown",e=>{ if(e.target.id==="uplist") upClose(); });
$("#uplist").addEventListener("keydown",e=>{ if(e.key==="Escape") e.stopPropagation(); });
$("#up-list").addEventListener("click",e=>{ const b=e.target.closest("[data-up]"); if(!b) return; upClose(); askOpenRec(b.dataset.up).then(()=>window.scrollTo(0,0)); });
/* 首页那颗云也走 upClick，见「成品-录入」里长按提示那段 */
RULES.forEach(b=>{ const n=b.badge && $(b.badge); if(n) n.addEventListener("click",()=>{ upClick().catch(e=>console.error("upClick",e)); }); });

/* ── 提交以服务器收到为准（2026-12-29）──────────────────────────────
   点「提交并锁定」：先照旧存本机、锁住，再马上传，等服务器回复。收到了才写「已提交」；没收到写「未上传，联网后
   自动上传」，内容和照片留在本机，之后传上去了那行字自己变成「已提交」。照片还没传完不影响算提交，提示里说还差几张。
   LOCK_BUSY 正在等回复的；UP_GOT 这次打开以后服务器收到过的版本（编号 → 改动时间），照片还在传、本机那份还没
   写回来时先看它；UP_WAIT 等结果的人 */
const LOCK_BUSY=new Set(), UP_GOT=new Map(), UP_WAIT=new Map(), LOCK_VIEW=new Map();
const LOCK_WAIT_MS=30000;
/* 这次提交服务器收到了没有。提交以后管理员又改过、那次改动还没传的，照样算提交了 */
const recSent=r=>!r.locked || !SYNC.enabled || (r.syncedAt||0)===(r.updatedAt||0) || Math.max(r.syncedAt||0, UP_GOT.get(r.id)||0)>=r.locked;
/* pushOne：服务器收下了这一版 */
function upGot(rec){
  UP_GOT.set(rec.id, Math.max(UP_GOT.get(rec.id)||0, rec.updatedAt||0));
  const w=UP_WAIT.get(rec.id); if(w && w.at && rec.locked && (rec.updatedAt||0)>=w.at) w.fin("ok");
  if(rec.locked){ UP_HELD.delete(rec.id); lockRepaint(rec.id); }
}
/* 马上传这一条，等到有结果：ok 收到了 / off 没网 / fail 这一轮没传成 / slow 太久 / lost 被别人的版本盖掉了（已经另外提示）。
   check 是另一种判断收到没有的办法（处理单看操作发完没有） */
function upSend(id, at, check){
  if(!navigator.onLine) return Promise.resolve("off");
  return new Promise(res=>{
    const w={ at, check, fin(v){ clearTimeout(w.t); if(UP_WAIT.get(id)===w) UP_WAIT.delete(id); res(v); } };
    w.t=setTimeout(()=>w.fin("slow"), LOCK_WAIT_MS);
    UP_WAIT.set(id,w); clearTimeout(syncTimer); syncTimer=null; syncSoon();
  });
}
/* 一轮同步结束：开始之前就在等的，没等到「收到了」就是没传成 */
async function upSettle(ws){
  for(const w of ws){ let v="fail"; try{ const r=w.check && await w.check(); if(r) v=r===true ? "ok" : r; }catch(e){} w.fin(navigator.onLine || v!=="fail" ? v : "off"); }
}
/* id 有就看这一条为什么没传成：服务器报错、连不上的照实说，不说成没有联网 */
const upNotYet=(how,id)=>how==="fail" && /^(srv|net|local)$/.test(UP_FAIL.get(id)||"") ? L3("未上传。","Belum diunggah. ","Not uploaded. ")+UP_WHY[UP_FAIL.get(id)].t()+L3("内容和照片已保存在本设备。"," Isi dan foto sudah tersimpan di perangkat ini."," Content and photos are saved on this device.")
  : how==="slow" ? L3("网络较慢，正在继续上传。内容已保存在本设备。","Jaringan lambat, unggahan masih berlangsung. Isi sudah tersimpan di perangkat ini.","The network is slow. The upload is still in progress, and the content is saved on this device.")
                                  : L3("未上传，联网后自动上传。内容和照片已保存在本设备。","Belum diunggah, akan diunggah otomatis saat online. Isi dan foto sudah tersimpan di perangkat ini.","Not uploaded. It will upload automatically once online. Content and photos are saved on this device.");
/* 公告、流程设置这类配置记录存进本机以后：马上传，等到结果。true = 服务器收到了（没有后端的单机版也算） */
async function upCfgSent(id){
  if(!SYNC.enabled) return true;
  return await upSend(id, 0, async()=>{ const r=await dbGet(id); return !r || (r.updatedAt||0)===(r.syncedAt||0); })==="ok";
}
const upCfgKept=()=>L3("修改尚未上传，已保存在本设备，系统将自动上传。","Perubahan belum diunggah, sudah tersimpan di perangkat ini. Sistem akan mengunggahnya otomatis.","The change has not been uploaded. It is saved on this device and will upload automatically.");
/* 各板块点完「提交并锁定」存好以后调。pre = 还要先做完的事（编报告编号） */
async function lockSend(rec, pre){
  if(!rec || !rec.locked || !SYNC.enabled) return;
  const id=rec.id, at=rec.locked;
  LOCK_BUSY.add(id); UP_HELD.add(id); lockRepaint(id);
  let how="";
  try{
    await Promise.race([Promise.resolve(pre).catch(()=>{}), new Promise(r=>setTimeout(r,LOCK_WAIT_MS))]);
    if(!(await saveFlush(id))) how="unsaved";      /* 本机都没存进去：保存那头已经提示过 */
    else how=recSent((await dbGet(id))||rec) ? "ok" : await upSend(id, at);
  }catch(e){ console.error("lockSend",e); how="fail"; }
  finally{ LOCK_BUSY.delete(id); lockRepaint(id); }
  if(how==="unsaved" || how==="lost") return;
  if(how!=="ok"){ if(UP_FAIL.get(id)==="clock") clockToast(true); else toast(upNotYet(how,id), 6000); return; }
  const m=await tx(META,"readonly", t=>t.objectStore(META).get(id)).catch(()=>null), n=(m && m.photoPending)||0;
  toast(tr("已提交")+(n ? L3("，还有 "+n+" 张照片正在上传",", "+n+" foto masih diunggah",", "+n+(n===1?" photo":" photos")+" still uploading") : ""), n?5000:2600);
}
/* 屏幕上正开着的那条：按钮和标题旁那行字跟着变 */
function lockRepaint(id){ LOCK_VIEW.forEach((v,root)=>{ if(v.rec && v.rec.id===id && openRecs().includes(v.rec)) paintLockUI(v.rec, root, v.btn, v.bar); }); }
