/* ── housekeeping: drop stale reports nobody typed anything into ───────
   Entering a module (and every "+ New") persists a blank report, so they pile
   up in the picker. "Blank" deliberately ignores what the app fills in by
   itself — the inspection date and the all-Accepted defaults — otherwise a
   perfectly good report would look empty. Anything the inspector actually
   touched (a field, a photo, a caption, a defect flag, a fit toggle) protects
   the report forever.

   1 小时（原来是 24 小时）。改积极是为了让现场不需要「删除」按钮 —— QC 角色
   删不了记录，手滑点两下「+ 新记录」建出来的空壳子必须自己消失，不然记录表
   里会一直挂着。当前打开的那条永远不清，所以正在填的不会被端走。 */
const BLANK_TTL = 60*60*1000;

/* 「垫底」空白：本机一条记录都没有时，各板块不再建一条空记录存库（用户 2026-11-26）。
   原来进板块发现本地没有记录，就当场建一条空白并 dbPut，它照常同步上服务器、记在当时
   登录的人名下 —— 换手机、清过数据、刚登录第一轮同步还没拉完就点进来，都会冒一条，
   11-21 以来六个板块 25 条，全靠管理员设备的 cleanupBlanks 一小时后再删。装柜最显眼：
   「+ 新柜」只给管理员，QC 名下却冒出空柜。
   现在只做一份**不入库**的空白放在 R / IR / PR / OR / FT / LR 里垫着（别的代码默认它们有值），
   停在记录表。用 WeakSet 认：换成真记录（load / +新建）时变量指向别的对象，自然就不是了，
   不用到处清标记。各板块的 xxxShow 遇到垫底的那份不进录入页 —— 不然在它上面一输入，
   save 又把它存成一条新记录。 */
const GHOST = new WeakSet();
const ghost = rec => { GHOST.add(rec); return rec; };
const isGhost = rec => !!rec && GHOST.has(rec);
/* 带着 id 进板块（首页「最近的报告」、切回原来那一屏）：那条马上就要读进来，先把垫底的
   那份摘掉标记，不然 enterXxx 开头那句「先切到录入页、免得闪」会被 xxxShow 挡掉，
   读完了还停在记录表。读失败时 catch 里会重新垫一份。 */
const unghost = rec => { if(rec) GHOST.delete(rec); };

function isBlankReport(rec){
  if(!rec) return false;
  /* 配置记录不是报告，永远不算空白。**用 CFG_TYPES，别再把类型名抄一遍** ——
     原来这里和 cleanupBlanks() 各硬写了 labstd/iqcmat/ipqcmat 三行，2026-09-08
     加公告时两处都漏了：__notice 没有 fields、没有照片、AUTO_FIELDS 里也查不到，
     一路走到底被判成空白，满 1 小时就被 cleanupBlanks 连服务端一起删掉。
     现场实际发生了 —— 昨天发的公告第二天全没了。 */
  if(CFG_TYPES.indexOf(rec.type)>=0) return false;
  /* 处理单永远不算空白：还没编号、又没有车间 / 供应商的，下面几条都挡不住 */
  if(rec.ncr) return false;
  /* 提交过的绝不能被自动清理 —— 哪怕它看起来"什么都没填" */
  if(rec.locked) return false;
  /* serverPhotos 也算（2026-12-19）：服务器上有、本机还没下载（或 7 天清理收掉了本机那份）
     的照片，rec.photos 里是空的。只看 photos 的话，只拍了照片的实验室 / 成品记录在
     管理员设备上就是一个空壳，会被当空记录连服务器照片一起删掉。 */
  for(const bag of ["photos","photoOps","serverPhotos","caps","flags","fits"]){
    if(Object.keys(rec[bag]||{}).length) return false;
  }
  /* 阻燃的报告信息格（cfr1633.rpt）是人填的，只填了这些也不是空记录 */
  const frpt=(rec.cfr1633||{}).rpt||{};
  if(Object.keys(frpt).some(k=>String(frpt[k]==null?"":frpt[k]).trim())) return false;
  const f=rec.fields||{};
  /* itemNo/po 在好几个板块里是**镜像**，不是人直接打进去的：实验室的
     itemNo=品号、po=批号（labSave），来料的 itemNo=品号、po=供应商（iqcSave），
     制程的 itemNo=车间、po=工序（ipqcSave）。所以它们进 auto 表，判据要看
     被镜像的那个源字段，或者下面各板块自己的那几条（读数 / 勾选项 / 不良明细）。
     （2026-08-31：五个板块的「+新增」都不再从上一条照抄了，只有实验室还带
     批号的 ymd/line/seq —— 所以 po 在实验室仍然"证明不了什么"，这条还成立。） */
  /* 建记录那一刻自动填上的字段 —— 它们有值证明不了"人真的用过这条"。

     **按 type 全部列出，不留兜底。** 原来写成
         lab ? [...] : iqc ? [...] : ["inspDate"]
     fqc 的字段名当了兜底，于是后加的 ipqc / oqc 全掉进去 —— 它们的日期字段叫
     date 不叫 inspDate，永远匹配不上，下面那个循环就把 ipqcBlank() 默认填的
     早班/车间/工序当成"有内容"，一律 return false。结果这两个板块的废弃草稿
     一条都清理不掉，而下面专门为它们写的判据（检查数量 / 不良明细 / 勾选项）
     根本执行不到。2026-08-30 实测：制程 110 条有效记录里 17 条是这种空壳。

     加新板块时在这张表里补一行。认不出的 type 拿到空列表 —— 任何字段有值都
     保护住，宁可不清也不误删。 */
  const AUTO_FIELDS = {
    fqc:  ["inspDate"],
    lab:  ["testDate","itemNo","po"],
    iqc:  ["date","itemNo","po"],
    /* 只有 date 是建记录时自动填的（今天）；itemNo/po 是 ws/proc 的镜像
       （见 ipqcSave），本身不是人填的。班次/车间/工序/检验员**不在这里** ——
       ipqcBlank() 现在留空、「+新记录」也不照抄，所以它们有值就是人填的，
       让下面那个通用循环直接判就行。形状跟 iqc 那行一样。 */
    ipqc: ["date","itemNo","po"],
    /* oqcBlank() 只自动填日期。柜号/封条号**故意不进这张表** —— 它们是导入
       计划表填的，导完还没验的柜子要留着，别被清理端走。判据是下面的勾选项、
       实际数量、备注。 */
    oqc:  ["date"],
    cfr1633: ["testDate","itemNo","po"],
    /* 滚压测试：itemNo / po 是品号、样品编号的镜像（见 rlSave） */
    rollus: ["testDate","itemNo","po","purpose"],   /* purpose 新建时默认「留样」 */
    rolleu: ["testDate","itemNo","po","purpose"],
    comprec: ["testDate","itemNo","po","purpose"],
  };
  const auto = AUTO_FIELDS[rec.type] || [];
  for(const k of Object.keys(f)){
    if(auto.includes(k)) continue;                 /* auto-filled at creation */
    if(String(f[k]==null?"":f[k]).trim()) return false;
  }
  /* a lab batch keeps its numbers outside `fields`; any reading protects it */
  const lv=(rec.lab||{}).v||{};
  for(const k of Object.keys(lv)){
    if((lv[k]||[]).some(x=>String(x==null?"":x).trim())) return false;
  }
  const lf=(rec.lab||{}).fat||{};
  if(String(lf.h||"").trim()||String(lf.i||"").trim()) return false;
  /* 滚压测试的测量值、条件都在 rec.roll 里 */
  if(rlHasData(rec)) return false;
  /* 人工改判本身就是"人动过这条记录"，不能被空记录清理端走 */
  if(((rec.iqc||{}).override||"").trim() || ((rec.oqc||{}).override||"").trim()) return false;
  /* 结论 / 反馈（2026-12-11）是人写的，写了就不是空记录 */
  if(String((rec.iqc||{}).fb||"").trim()) return false;
  /* 制程检验：检查数量或任意一条不良明细，都说明这条记录真的被用过 */
  const pq=(rec.ipqc||{});
  if(String((rec.fields||{}).qty||"").trim()) return false;
  if((pq.defects||[]).some(d=>String(d.model||"").trim()||String(d.desc||"").trim()||
                              (lnum(d.n)||0)>0)) return false;
  /* an oqc container: the goods list comes from the imported plan (not typed),
     so it proves nothing on its own — what counts is a check ticked, a photo,
     or anything typed into the actual/order/remark columns the inspector owns */
  const oo=rec.oqc||{};
  if(Object.keys(oo.checks||{}).some(k=>(oo.checks[k]||{}).r||(oo.checks[k]||{}).note)) return false;
  if((oo.goods||[]).some(g=>String(g.actual||"").trim()||String(g.order||"").trim()||String(g.remark||"").trim())) return false;
  if(String(oo.remark||"").trim()||String(oo.opinion||"").trim()) return false;
  /* an iqc batch keeps its checklist outside `fields` too — any item switched
     on, or any value typed into one, means the inspector actually worked it */
  const iItems=(rec.iqc||{}).items||{};
  for(const k of Object.keys(iItems)){
    const it=iItems[k]||{};
    if(it.on) return false;
    /* rows[] 是现在的形状，扁平字段是 2026-08-10 之前的老记录 —— 两种都要看，
       不然没被打开归一化过的老记录会被当成空白清掉 */
    const bags = Array.isArray(it.rows) ? it.rows : [it];
    for(const r of bags){
      for(const kk of ["qty","std","actual","remark","action"]){
        if(String((r||{})[kk]==null?"":r[kk]).trim()) return false;
      }
    }
  }
  return true;
}

/* dbDelete() only touches IndexedDB. A report the server already has a copy
   of comes right back on the next pull if the server side isn't told too —
   this is what made a manually-deleted lab batch "come back on its own". Both
   the fqc and lab toolbar's Delete buttons route through here so neither can
   forget the server half again. Best-effort: if we're offline or the request
   fails, still delete locally — the button is a direct user action and
   shouldn't block on connectivity, it's just possible (rare — only when
   offline right at delete time) it reappears once sync resumes, same as any
   edit made while offline. cleanupBlanks() below deletes the same way but
   deliberately does NOT fall back to a local-only delete on failure — it's a
   silent background sweep, not a user action, so a network hiccup should
   retry next launch rather than risk quietly resurrecting a report. */
const REC_GONE=new Set();      /* 本次打开删掉的记录：正在上传的那一轮传完后要在服务器上也删掉，见 pushOne */
async function deleteEverywhere(rec){
  /* 版本以库里的为准（2026-12-23）：刚新建、已经传上去的记录，屏幕上那份还不知道自己传过，
     按它判断就只删了本机，过一会儿又从服务器回来 */
  saveDrop(rec.id);
  const cur=await dbGet(rec.id).catch(()=>null) || {};
  const synced=Math.max(rec.syncedAt||0, cur.syncedAt||0), at=Math.max(rec.updatedAt||0, cur.updatedAt||0);
  REC_GONE.add(rec.id);
  if(synced>0 && SYNC.enabled && navigator.onLine){
    /* 带上手里这一版（2026-12-19）：服务器那份在这之后被别人改过就不删，回 409。
       本机照删 —— 下次同步别人那版会回来，这比把别人刚填的内容删掉强。 */
    try{ await api("/api/report/"+encodeURIComponent(rec.id),{method:"DELETE",
           headers:{"x-updated-at":String(at)}}); }
    catch(e){
      if(e && e.status===409) toast(tr("服务器上这条刚被别人改过，没有删，同步后会回来"));
      /* 其它 offline/server hiccup — proceed with local delete anyway */
    }
  }
  await dbDelete(rec.id);
  rowUnpick(rec.id);
}

async function cleanupBlanks(){
  /* 只在本次打开的同步**完全成功**之后清（2026-12-19）。判空用的是本机副本：同步失败
     或有推不上去的记录时，本机那份可能是旧的 —— 别人已经在另一台设备上填好了，这里还
     看着是空壳。不确定就不清，下次打开再说。没有后端（单机副本）时不受这条限制。 */
  if(SYNC.enabled && (SYNC.err || SYNC.stuck || !SYNC.at)) return 0;
  let rows=[];
  try{ rows=await metaAll(); }catch(e){ return 0; }
  const cutoff=Date.now()-BLANK_TTL;
  let removed=0;
  for(const m of rows){
    if(R && m.id===R.id) continue;                              /* never the open one */
    if(LR && m.id===LR.id) continue;
    if(IR && m.id===IR.id) continue;
    if(OR && m.id===OR.id) continue;
    if(PR && m.id===PR.id) continue;
    if(FT && m.id===FT.id) continue;
    if(RL && m.id===RL.id) continue;
    /* 配置记录一律不收（见 isBlankReport 里那段：这份清单漏一个类型的代价是
       那类记录被当空壳删掉，而且 syncedAt>0 时连服务端一起删）。 */
    if(CFG_TYPES.indexOf(m.type)>=0) continue;
    if((m.updatedAt||0)>cutoff) continue;                       /* too fresh */
    /* For fqc these two are typed, so their presence proves the report is real.
       A lab batch derives them from the model and serial it inherits from the
       previous batch, so they prove nothing — let isBlankReport read the
       actual measurements instead. Same story for iqc: itemNo/po mirror
       品号/供应商, and 供应商 is one of the fields "+ 新批次" carries forward
       onto an otherwise-untouched record, so its presence alone proves nothing. */
    /* oqc joins lab/iqc here for the same reason: itemNo/po mirror 柜号/封条号,
       which the plan import fills in before anyone has inspected anything. */
    if(m.type!=="lab" && m.type!=="iqc" && m.type!=="oqc" && m.type!=="ipqc" &&
       ((m.itemNo||"").trim() || (m.po||"").trim())) continue;
    if(m.photoPending) continue;
    let rec; try{ rec=await dbGet(m.id); }catch(e){ continue; }
    if(!isBlankReport(rec)) continue;
    /* if the server holds a copy, delete it there too — otherwise the next
       pull just downloads it again */
    /* 服务端只让管理员删记录：检验员 / 观察者的设备发这个请求必定 403，每次打开都白发一遍。
       服务器上有的空记录留给管理员的设备清；只在本机的照清（2026-11-24）。 */
    if((rec.syncedAt||0)>0 && !isAdmin()) continue;
    if((rec.syncedAt||0)>0){
      /* 服务器有的：只在线时连服务器一起删；离线就跳过，不只删本机那份 */
      if(!(SYNC.enabled && navigator.onLine)) continue;
      /* 带上判空时依据的那一版：服务器那份更新（别人填过）→ 409，跳过，下次同步会拉下来 */
      /* x-blank：自动清理不算人删的，删除时间只比原来那版晚 1 毫秒 —— 别的设备离线时往里填了内容的，
         联网后照样传得上来（按现在的时间记，人填的反而成了旧的，2026-12-23） */
      try{ await api("/api/report/"+encodeURIComponent(rec.id),{method:"DELETE",
             headers:{"x-updated-at":String(rec.updatedAt||0), "x-blank":"1"}}); }
      catch(e){ continue; }                                     /* 409 / 网络问题都留着，下次再判 */
    }
    await dbDelete(rec.id);
    removed++;
  }
  return removed;
}

/* 服务器上这条已经删了，本机却还有没传上去的内容：留住内容，按现在的时间重新传。
   照片在服务器上是真删掉的，本机有的也一并重传（2026-12-23） */
function recRevive(rec, at){
  rec.updatedAt=Math.max(recStamp(rec), (at||0)+1);
  recRequeue(rec);
}
/* 本机的照片全部重新排队上传。人刚拍的、要删的照旧；原来已经传过的只是补传（photoFill） */
function recRequeue(rec){
  rec.serverPhotos={}; rec.photosChecked=false; rec.photoOps=rec.photoOps||{};
  Object.keys(rec.photos||{}).forEach(s=>{ if(rec.photos[s] && !rec.photoOps[s]) photoFillSet(rec,s); });
  rec.photoAt={};
}
/* 补传（2026-12-23）：待传标记照旧是 "put"，另外记下是哪一张（按大小认，跟 pushOne 认「换过图没有」同一个办法）。
   补传的只填服务器上空着的格子：别人后来在这一格拍了新的、或者人已经删掉了，都不能拿旧的盖回去。
   人在这一格重拍过，大小就对不上，按平常的上传走。
   at = 这张照片原来的版本，补传时照旧用它：用现在的时间的话，别人刚拍、稍后才传到的那张反而成了旧的，被挡在外面 */
function photoFillSet(rec, s){
  const a=(rec.photoAt||{})[s], old=((rec.photoFill||{})[s]||{}).at;
  rec.photoOps[s]="put";
  (rec.photoFill=rec.photoFill||{})[s]={ n:rec.photos[s].size, at: a>0 ? a : a===0 ? 1 : (old || rec.syncedAt || 1) };
}
const photoIsFill = (rec, s) => (rec.photoOps||{})[s]==="put" && !!(rec.photos||{})[s] &&
  !!(rec.photoFill||{})[s] && rec.photoFill[s].n===rec.photos[s].size;
/* 服务器上这一格已经有照片了：不补传，版本记成 0，打开时把服务器那张下回来 */
function photoUnfill(rec, sp){
  return Object.keys(rec.photoOps||{}).filter(s=>{
    if(!sp[s] || !photoIsFill(rec,s)) return false;
    delete rec.photoOps[s]; delete rec.photoFill[s]; (rec.photoAt=rec.photoAt||{})[s]=0; return true;
  });
}
/* 跟着记录一起被删、后来记录又恢复了的那几格：手上有就重传，返回重新排队的格子（2026-12-23）。
   观察者传不上去，处理单的附件由服务端管，都不排 */
function photoReput(rec, slots){
  if(isViewer() || rec.type==="ncr" || CFG_TYPES.indexOf(rec.type)>=0) return [];
  return (slots||[]).filter(s=>{
    if(!(rec.photos||{})[s] || (rec.photoOps||{})[s]) return false;
    rec.photoOps=rec.photoOps||{}; photoFillSet(rec,s); if(rec.photoAt) delete rec.photoAt[s];
    return true;
  });
}
function recReviveOpen(id, at){
  [R,OR,FT,IR,LR,RL,PR].forEach(o=>{ if(o && o.id===id) recRevive(o, at); });
}
/* 收到别人的删除。本机没有没传的内容才删；有就留住重传 */
async function recPeerDeleted(row){
  await saveFlush(row.id);
  let kept=false;
  await recQueue(row.id, async()=>{
    const cur=await dbGet(row.id); if(!cur) return;
    const unsent=(cur.updatedAt||0)!==(cur.syncedAt||0) || Object.keys(cur.photoOps||{}).length>0;
    if(!unsent || CFG_TYPES.indexOf(cur.type)>=0 || isBlankReport(cur)){ await dbDelete(row.id); return; }
    /* 已经留住过、还没传上去的（观察者的设备、钟不准、一直传不成）：每次同步都会再收到这条删除，别反复改写、反复排同步 */
    if((cur.updatedAt||0)>(row.updated_at||0) && cur.updatedAt!==cur.syncedAt &&
       Object.keys(cur.photos||{}).every(s=>!cur.photos[s] || (cur.photoOps||{})[s]==="put")) return;
    recRevive(cur, row.updated_at); await persistQuiet(cur); kept=true;
  });
  if(kept){ recReviveOpen(row.id, row.updated_at); if(!isViewer()) scheduleSync(800); }
}

