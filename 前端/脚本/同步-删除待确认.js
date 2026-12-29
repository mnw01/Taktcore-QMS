/* ── 删除以服务器确认为准（用户 2026-12-29）────────────────────────────
   原来点删除就提示「已删除」：断网、服务器连不上、服务器报错时，其实只删了本机那份，过一会儿又从服务器回来。
   现在：本机先删掉，同时在本机记一笔「等服务器确认」，服务器答应了才说「已删除」。没答应的留着这一笔，
   关掉页面、刷新、重启后都在，每轮同步先补删它们，再传、再下载。这一笔还在的时候，下载时跳过这条，不会又冒出来。

   服务器不删的两种情况，都把服务器那份恢复显示并说明原因：
     · 别人在这之后改过（409）；  · 账号没有删除权限（403，只有管理员能删，见 worker.js）。
   照片跟着记录一起删（服务器那头是一起清的），不用另外记。

   存在 localStorage 的 qc-del-wait：编号 → {
     v 服务器已知的那一版；  own 这台设备自己传过、改过的版本；  who 谁删的；  at 什么时候删的；  t / s / ty 清单里显示用；
     lk 删的时候是不是已锁定；  quiet 服务器多半没有这条，只防万一，不在界面上提；  back 服务器没删，等着恢复显示；
     job 删的是结构图型号时，确认以后要退回「待确认」的生成任务 } */
const DEL_KEY="qc-del-wait";
let DEL_RAW=null, DEL_MAP={};
function delAll(){
  let raw=null; try{ raw=localStorage.getItem(DEL_KEY); }catch(e){}
  if(raw!==DEL_RAW){ DEL_RAW=raw; try{ DEL_MAP=JSON.parse(raw||"{}")||{}; }catch(e){ DEL_MAP={}; } }
  return DEL_MAP;
}
/* 每次都先读最新的再改：另一个窗口可能也在记 */
function delEdit(fn){
  const all=Object.assign({}, delAll()); fn(all);
  try{ if(Object.keys(all).length) localStorage.setItem(DEL_KEY, JSON.stringify(all)); else localStorage.removeItem(DEL_KEY); return true; }catch(e){ return false; }
}
const delHas=id=>!!delAll()[id];
const delMe=()=>WHO ? WHO.username : "";
/* 顶栏和清单里要列出来的 */
const delRows=()=>Object.entries(delAll()).filter(([id,m])=>!m.quiet).map(([id,m])=>({id,...m}));
const delFails=()=>delRows().filter(m=>/^(net|srv)$/.test(UP_FAIL.get(m.id)||"")).length;
const delDrop=id=>{ delEdit(a=>{ delete a[id]; }); UP_FAIL.delete(id); UP_NEXT.delete(id); };
/* 服务器已经删掉的那一版：删的同时正好有一轮在下载，读到的是删之前的，别又写回本机 */
const DEL_DONE=new Map();
const delSkip=(id, at)=>{ const m=delAll()[id]; return m ? !m.back : (at||0)<=(DEL_DONE.get(id)||0); };

/* UP_SENDING 正在上传的：编号 → { at 传的是哪一版, p 传完 }。删的时候它还在路上，等它有了结果再让服务器删 */
const UP_SENDING=new Map(), REC_GONE=new Set();
async function upPush(rec){
  const p=pushOne(rec), w={ at:rec.updatedAt||0, p:p.catch(()=>{}) };
  UP_SENDING.set(rec.id,w);
  try{ await p; } finally{ if(UP_SENDING.get(rec.id)===w) UP_SENDING.delete(rec.id); }
}

/* 人点了删除。返回 { res }：res 等到有结果，见 delSend；"full" = 本机记不下这一笔，没有删。
   opt.job 见上面。删完由各板块重画列表，再调 delTell 说结果 */
async function deleteEverywhere(rec, opt){
  const id=rec.id;
  /* 版本以库里的为准（2026-12-23）：刚新建、已经传上去的记录，屏幕上那份还不知道自己传过 */
  saveDrop(id);
  const cur=await dbGet(id).catch(()=>null) || {}, fly=UP_SENDING.get(id);
  const v=Math.max(rec.syncedAt||0, cur.syncedAt||0, UP_GOT.get(id)||0), own=[rec.updatedAt, cur.updatedAt, UP_GOT.get(id), fly && fly.at].filter((x,i,a)=>x>0 && a.indexOf(x)===i);
  /* 刚新建、从来没传过的：只删本机。试着传过但没传成的，服务器多半没有，悄悄补一次以防万一 */
  const sure=v>0 || !!fly, tried=/^(net|srv)$/.test(UP_FAIL.get(id)||""), job=(opt && opt.job)||"";
  const send=SYNC.enabled && (sure || tried);
  if(send){
    let r={}; try{ r=upRow(metaOf(Object.assign({},rec))); }catch(e){}
    const m={ v, own, who:delMe(), at:Date.now(), t:r.t||"", s:r.s||"", ty:rec.type||"fqc", lk:(cur.locked||rec.locked) ? 1 : 0 };
    if(!sure) m.quiet=1;
    if(job) m.job=job;
    if(!delEdit(a=>{ a[id]=m; })) return { id, res:Promise.resolve("full") };
  }
  /* 这两步要挨着：runSync 靠 REC_GONE 认出「刚读出来就被删了」的，不再传 */
  REC_GONE.add(id);
  try{ await dbDelete(id); }catch(e){ if(send) delDrop(id); throw e; }
  rowUnpick(id);
  if(!send){ if(job) await delJobBack(id, job); return { id, res:Promise.resolve("ok") }; }
  const p=delSend(id);
  if(!sure) return { id, res:Promise.resolve("ok") };
  DEL_ASKED.add(id);
  return { id, res:p.finally(()=>DEL_ASKED.delete(id)) };
}
const DEL_ASKED=new Set();      /* 点删除的人正等着结果的：由 delTell 说，后台那一轮不再说一遍 */

/* 让服务器删这一条。同一条同时只发一次。
   ok 删掉了 / off 没网 / net 连不上 / srv 服务器报错 / auth 会话过期 / who 不是这个账号删的 / race、lock、role 服务器没删，已恢复显示 */
const DEL_BUSY=new Map();
function delSend(id){
  if(!DEL_BUSY.has(id)) DEL_BUSY.set(id, delSend1(id).catch(e=>{ console.error("delSend",e); return "srv"; }).finally(()=>DEL_BUSY.delete(id)));
  return DEL_BUSY.get(id);
}
async function delSend1(id){
  const wait=how=>{ if(how!=="off" && how!=="auth"){ UP_FAIL.set(id,how); UP_NEXT.set(id,how); } refreshPending(); return how; };
  let m=delAll()[id]; if(!m) return "ok";
  if(m.who!==delMe()) return wait("who");      /* 谁删的由谁确认：服务器上记的是「谁删的」 */
  if(!navigator.onLine) return wait("off");
  const fly=UP_SENDING.get(id); if(fly) await fly.p;
  m=delAll()[id]; if(!m) return "ok";
  if(m.back) return delBack(id, m.back);
  const why=e=>e && e.status===401 ? "auth" : e && e.status ? "srv" : navigator.onLine ? "net" : "off";
  let at=m.v || Math.max(0,...m.own) || m.at;
  for(let n=0;;n++){
    try{
      const r=await (await api("/api/report/"+encodeURIComponent(id),{ method:"DELETE", headers:{"x-updated-at":String(at)} })).json();
      DEL_DONE.set(id, Math.max(r.updatedAt||0, at));
      delDrop(id); UP_GOT.delete(id);
      if(m.job) await delJobBack(id, m.job).catch(e=>console.error("delJobBack",e));
      refreshPending(); return "ok";
    }catch(e){
      const st=(e && e.status)||0;
      if(st===409){
        /* 服务器那份更新，但就是这台设备自己传上去的那一版（回复丢了、删的时候还在路上）：按那一版再删一次。
           来料的报告编号由服务器填，填的时候版本加 1，也算自己的 */
        const sv=((e.info||{}).updatedAt)||0;
        if(n<2 && sv>at && m.own.some(x=>x===sv || (m.ty==="iqc" && x+1===sv))){ at=sv; continue; }
        return delBack(id,"race");
      }
      if(st===403) return delBack(id,"role");
      return wait(why(e));
    }
  }
}
/* 服务器没删：把那份下回来重新显示。先把这个决定记下来，没下成的下一轮接着下 —— 每轮的核对不会再提起这一条 */
async function delBack(id, why){
  delEdit(a=>{ if(a[id]){ a[id]=Object.assign({},a[id],{back:why}); delete a[id].quiet; } });
  const m=delAll()[id]||{};
  try{
    const full=await (await api("/api/report/"+encodeURIComponent(id))).json();
    if(!full.deleted){
      if(why==="race" && !m.lk && (full.payload||{}).locked) why="lock";
      const r=await pullAll([{ id, type:full.type, updated_at:full.updatedAt, deleted:0 }]);
      if(r && r.failed) throw new Error("pull");
    }else why="ok";
  }catch(e){
    if(e && e.status===404) why="ok";
    else{ UP_FAIL.set(id, e && e.status ? "srv" : "net"); UP_NEXT.set(id, UP_FAIL.get(id)); refreshPending(); return why; }
  }
  delDrop(id); REC_GONE.delete(id); refreshPending(); refreshHomeIfVisible();
  return why;
}
/* 每轮同步最先做：把还没确认的补删掉。人不在等着的，结果跟别的提示一起在这轮结束时说（reportLost） */
async function delFlush(){
  const all=delAll(), ids=Object.keys(all);
  if(!ids.length) return;
  await withPool(ids, SYNC_CONCURRENCY, async id=>{
    if(SYNC.err==="auth") return;
    const m=all[id], how=await delSend(id);
    if(DEL_ASKED.has(id) || delHas(id)) return;
    if(how==="ok" ? !m.quiet : DEL_LOST[how]) LOST.push({ id, why:DEL_LOST[how]||"deldone", name:m.t });
  });
}
const DEL_LOST={ race:"delrace", lock:"dellock", role:"delrole" };
/* 接在记录名字后面说的，见 reportLost */
const DEL_SAY={
  deldone:()=>L3("已删除。"," sudah dihapus."," has been deleted."),
  delrace:()=>L3("已被其他人修改，未删除，已恢复显示。"," sudah diubah orang lain, jadi tidak dihapus dan ditampilkan kembali."," was changed by someone else, so it was not deleted and is shown again."),
  dellock:()=>L3("已由其他人提交锁定，未删除，已恢复显示。"," sudah dikirim dan dikunci orang lain, jadi tidak dihapus dan ditampilkan kembali."," was submitted and locked by someone else, so it was not deleted and is shown again."),
  delrole:()=>L3("未删除，当前账号没有删除权限，已恢复显示。"," tidak dihapus karena akun ini tidak punya izin menghapus, dan ditampilkan kembali."," was not deleted because this account has no permission to delete, and is shown again.")
};
/* pushOne 传完发现这条已经在本机删掉了：把刚传上去的那一版记进去，再让服务器删 */
function delLate(rec){
  const at=rec.updatedAt||0, id=rec.id;
  delEdit(a=>{ const m=a[id]=a[id] ? Object.assign({},a[id]) : { v:0, own:[], who:delMe(), at:Date.now(), t:"", s:"", ty:rec.type, quiet:1 }; m.own=[...new Set([...(m.own||[]),at])]; m.v=Math.max(m.v||0,at); });
  delSend(id);      /* 不等它：它要等这一条传完才发 */
}

/* 结构图型号删掉以后，最后发布到它的那个生成任务回到「待确认」（用户 2026-11-26 定）。要等服务器确认删了才改 */
const DEL_JOB=new Set();
async function delJobBack(id, job){
  let hit=false;
  await patchRec(job, cur=>{
    if(stJobOf(cur).status!=="published" || stJobOf(cur).publishedTo!==id) return;
    cur.structjob=Object.assign({}, stJobOf(cur), { status:"review", unpublishedAt:Date.now() });
    cur.updatedAt=recStamp(cur); hit=true;
  });
  if(!hit) return;
  DEL_JOB.add(id); scheduleSync(300);
  if(!$("#struct").hidden) stRender();
}

/* 说结果。okText：删成功时说什么，不给就是「已删除」 */
const DEL_WAIT={
  off: ()=>L3("删除尚未完成：当前网络不可用，联网后将自动删除。","Penghapusan belum selesai: jaringan tidak tersedia. Catatan akan dihapus otomatis saat online.","Not deleted yet: no network connection. The record will be deleted automatically once online."),
  net: ()=>L3("删除尚未完成：服务器连接失败，连接恢复后将自动删除。","Penghapusan belum selesai: koneksi ke server gagal. Catatan akan dihapus otomatis setelah koneksi pulih.","Not deleted yet: server connection failed. The record will be deleted automatically once the connection is restored."),
  srv: ()=>L3("删除尚未完成：服务器异常，系统将自动重试。","Penghapusan belum selesai: server mengalami gangguan. Sistem akan mencoba lagi secara otomatis.","Not deleted yet: server error. The system will retry automatically."),
  full:()=>L3("未删除：本设备存储空间不足，请清理后重试。","Belum dihapus: penyimpanan perangkat penuh. Kosongkan ruang lalu coba lagi.","Not deleted: this device is out of storage. Free up space and try again.")
};
async function delTell(d, okText){
  const slow=L3("正在删除，等待服务器确认…","Menghapus, menunggu konfirmasi server…","Deleting. Waiting for the server to confirm…");
  const t=setTimeout(()=>toast(slow, 60000), 400);
  let how="srv"; try{ how=await d.res; } finally{ clearTimeout(t); }
  if(how==="auth") return;      /* 会话过期：那边已经提示，正在重新载入 */
  if(how==="ok") toast((okText && okText()) || tr("已删除"));
  else if(DEL_LOST[how]) toast(L3("该记录","Catatan ini","This record")+DEL_SAY[DEL_LOST[how]](), 8000);
  else toast((DEL_WAIT[how]||DEL_WAIT.srv)(), 6000);
}
/* 另一个窗口里删的、确认的：这边的顶栏跟着变 */
window.addEventListener("storage",e=>{ if(e.key===DEL_KEY) refreshPending(); });
