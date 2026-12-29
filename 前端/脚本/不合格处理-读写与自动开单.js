/* ── 读写 ──
   处理单不整张保存（2026-12-22）：SQE 走 8D、仓库走退货是同时进行的，整张推上去会把对方刚做完的那一步盖掉。
   每个动作是一个操作（格式见 NCF）：先在本机那份上执行、排进 ncOps，同步时发给服务端，由服务端在最新的单上
   再执行一遍，回来的整张单换掉本机这份（ncTakeServer）。没网也能做，联网后补发。 */
const ncMe=()=>({ role:isAdmin()?"admin":ROLE, u:ME(), n:(WHO&&(WHO.name||WHO.username))||"", mgr:NCCFG.mgr });
const ncSameNg=w=>w==="" || w==="dup" || w==="same";
/* 执行一个操作。put：{槽位: Blob} 随操作一起存的文件。返回 true = 已保存。
   改的是**库里现在那份**，不是屏幕上这份：屏幕上的可能比刚同步下来的旧 */
/* 本机待发的操作是谁做的：共用平板换人登录以后，前一个人没传完的不能算到后一个人名下（用户 2026-12-22：
   「各人的操作只由本人上传」）。个人账号记用户名，共用口令记角色。u / ro 只在本机，发送时去掉；系统自动数批的不记 */
const ncWho=()=>ME() || "@"+(isAdmin()?"admin":ROLE);
const ncOpMine=o=>o.u==null || o.u===ncWho();
const ncOpMe=o=>ncOpMine(o) ? ncMe() : { role:o.ro||"", u:o.u[0]==="@"?"":o.u, n:o.n||"", mgr:NCCFG.mgr };
/* 还没传到服务器过的单：手动开的只由开单的人传；观察者不能新建，也不传别人留下的 */
const ncMayPush=rec=>!!rec.syncedAt || (!isViewer() && (rec.ncBy==null || rec.ncBy===ncWho()));
let NC_HELD=new Set(), NC_HELD_SIG="";
async function ncAct(op, put){
  if(!NC) return false;
  const id=NC.id, key=op.k==="step" ? "s"+op.step : op.k==="file" ? (/^(?:p|nf)([sabe]\d)_/.exec(op.slot)||[])[1] : op.key;      /* 附件也带上是第几轮：晚到的旧报告不能算成新一轮的 */
  op.id=uid(); op.at=Date.now(); op.n=ncMe().n; op.u=ncWho(); op.ro=ncMe().role;
  if(key) op.r=(ncCell(NC.ncr,key)||{}).r||0;
  let why="gone", out=null;
  try{
    await recQueue(id, async()=>{
      const cur=await dbGet(id); if(!cur || !cur.ncr) return;
      /* 别人加的、还没上传的文件：等他本人传完再删，不然单上会留下一条打不开的附件 */
      const hf=op.k==="delf" && (cur.ncOps||[]).find(o=>o.k==="file" && o.slot===op.slot && !ncOpMine(o));
      if(hf){ why="held"; toast(ncT("heldOps",{n:hf.n}),6000); return; }
      why=NCF.apply(cur, op, NCCFG, ncMe());
      if(why){ out=cur; return; }
      cur.ncOps=(cur.ncOps||[]).concat(op);
      cur.photos=cur.photos||{}; cur.photoOps=cur.photoOps||{};
      Object.keys(put||{}).forEach(s=>{ cur.photos[s]=put[s]; cur.photoOps[s]="put"; });
      if(op.k==="delf"){
        if(cur.photos[op.slot] || (cur.serverPhotos||{})[op.slot]) cur.photoOps[op.slot]="del";
        delete cur.photos[op.slot];
      }
      cur.updatedAt=Math.max(Date.now(), (cur.updatedAt||0)+1);
      await dbPut(cur); out=cur;
    });
  }catch(e){ toast(tr("保存失败，存储空间可能已满")); return false; }
  if(out && NC && NC.id===id) NC=out;
  /* 记录表的处理情况和角标马上跟上，不等同步（离线时同步根本不跑） */
  if(out){ NC_ALL=NC_ALL.map(r=>r.id===id?out:r); ncIndex(); }
  if(why!=="held" && !ncSameNg(why)) toast(ncT(why==="no"||why==="locked"||why==="bad"||why==="eng" ? "act_"+why : "act_taken"), 6000);
  if(!why) scheduleSync(300);
  return !why;
}
/* 服务端执行完的结果换进本机那份 cur。sent = 这次发出去的操作编号；发送途中新做的操作还没发，
   在新的单上重放一遍、留着下一轮发。没通过的文件操作：文件不再上传；没通过的删除：文件恢复显示 */
function ncTakeServer(cur, res, sent){
  const ops=cur.ncOps||[], rej=new Set((res.rejected||[]).map(x=>x.id));
  cur.ncr=res.ncr; cur.locked=res.locked||0;
  cur.fields=Object.assign({}, cur.fields, { itemNo:res.ncr.no, po:res.ncr.where });
  cur.photos=cur.photos||{}; cur.photoOps=cur.photoOps||{};
  ops.filter(o=>rej.has(o.id)).forEach(o=>{
    if(o.k==="file"){ delete cur.photos[o.slot]; delete cur.photoOps[o.slot]; }
    if(o.k==="delf"){ delete cur.photoOps[o.slot]; cur.photosChecked=false; }
  });
  cur.ncOps=ops.filter(o=>!sent.has(o.id));
  cur.ncOps.forEach(o=>NCF.apply(cur, o, NCCFG, ncOpMe(o)));
  cur.syncedAt=res.updatedAt;
  cur.updatedAt=cur.ncOps.length ? Math.max(Date.now(), res.updatedAt+1) : res.updatedAt;
}
const NC_GONE=new Set(), NC_ASKING=new Set();      /* 问过服务器、来源确实删了的；这次打开已经问过的 */
function ncAskGone(id){
  if(NC_ASKING.has(id) || !SYNC.enabled || !SYNC.at || !navigator.onLine) return;
  NC_ASKING.add(id);
  ncGone(id).then(async gone=>{
    if(gone){ NC_GONE.add(id); await ncLoadAll(); if(!$("#ncr").hidden && !ncTyping()) ncRender(); }
    else if(!(await liveFetch(id))) NC_ASKING.delete(id);      /* 没问成的下次再问 */
  }).catch(()=>NC_ASKING.delete(id));
}
async function ncLoadAll(){
  let metas=[]; try{ metas=await metaAll(); }catch(e){}
  const ids=metas.filter(m=>m.type==="ncr" && !m.deleted).map(m=>m.id);
  const full=await dbGetMany(ids).catch(()=>[]);
  NC_ALL=full.filter(r=>r && r.ncr);
  /* 来源记录后来改判合格的：单上写明，由管理员决定作不作废（系统不自动关） */
  const by=new Map(metas.map(m=>[m.id,m])), ms=NC_ALL.filter(r=>/^(open|qclosed)$/.test(r.ncr.status) && r.ncr.srcId).map(r=>by.get(r.ncr.srcId)).filter(m=>m && m.locked);
  const labs=ms.filter(m=>m.type==="lab"); if(labs.length) await labNgOf([]).catch(()=>{});      /* 只为把标准表读进来 */
  const labOk=new Set(labs.length&&LAB_STD.length&&!LAB_STD_SEEDED ? (await dbGetMany(labs.map(m=>m.id)).catch(()=>[])).filter(r=>r&&labVerdict(r)==="合格").map(r=>r.id) : []);      /* 要明确判了合格才算；没有标准、没有数据的不算 */
  NC_SRC_OK=new Set(ms.filter(m=>m.type==="lab" ? labOk.has(m.id) : m.type==="ipqc" ? ncNum(m.qty)>0 && !metaIsNg(m) : m.type==="cfr1633" ? m.ftVerdict==="合格" : m.verdict==="accept").map(m=>m.id));
  /* 自动开的单，来源记录后来改了数量 / 内容，或者删掉了（2026-12-29）。跟开单时抄过来的那几样比；手动开的人自己改过文字，不比。
     本机没有的去问服务器：真删了才写「已删除」，只是没下载到这台的就取回来（2026-12-29） */
  NC_SRC_CHG=new Map();
  for(const r of NC_ALL){
    const t=r.ncr; if(!t.auto || !t.srcId || !/^(open|qclosed)$/.test(t.status)) continue;
    const src=by.has(t.srcId) ? await dbGet(t.srcId).catch(()=>null) : null;
    if(!src){ if(NC_GONE.has(t.srcId)) NC_SRC_CHG.set(t.srcId,"gone"); else if(!by.has(t.srcId)) ncAskGone(t.srcId); continue; }
    if(!src.locked) continue;      /* 解锁了正在改，等重新提交再比 */
    /* 开单时间就是来源当时的提交时间：没重新提交、之后也没改过的不比 —— 判定标准、文字写法变了，算出来的内容会不一样，不算来源改过 */
    if(src.locked===t.at && (src.updatedAt||0)-src.locked<60000) continue;
    const now=ncSrcInfo(src);
    if(["model","def","lot"].some(k=>String(now[k]||"").trim()!==String(t[k]||"").trim())) NC_SRC_CHG.set(t.srcId,"chg");
  }
  ncIndex();
  return NC_ALL;
}
function ncIndex(){
  NC_BY_SRC=new Map();
  /* 作废后重新开过的，一条检验记录会有几张单：认最后开的那张 */
  NC_ALL.forEach(r=>{ const t=r.ncr, p=t.srcId && NC_BY_SRC.get(t.srcId); if(t.srcId && (!p || (p.t.at||0)<=(t.at||0))) NC_BY_SRC.set(t.srcId, { id:r.id, t }); });
  NC_SIDE_LATE=NC_ALL.filter(r=>ncTLate(r.ncr)).length;
  ncPaintPills();
}

/* ── 照片 / 附件 ─────────────────────────────────────────────────────
   槽位：照片 p<格>_<序号>（ps3_2、pa2_1），附件 nf<格>_<序号>（nfa2_1）。文件名、谁传的记在 ncr.files，
   内容走记录原有的照片通道（photos / photoOps → pushOne 上传，hydratePhotos 下载）。 */
const ncIsImgSlot=s=>s[0]==="p";
function ncUrl(slot){
  const b=NC && NC.photos && NC.photos[slot]; if(!b) return "";
  if(!NC_URLS[slot] || NC_URLS[slot].b!==b){ if(NC_URLS[slot]) URL.revokeObjectURL(NC_URLS[slot].u); NC_URLS[slot]={ b, u:URL.createObjectURL(b) }; }
  return NC_URLS[slot].u;
}
function ncFilesOf(t,key){ return Object.keys(t.files||{}).filter(s=>t.files[s].key===key).sort((a,b)=>(t.files[a].at||0)-(t.files[b].at||0)); }
function ncFilesHtml(t,key){
  const slots=ncFilesOf(t,key), can=ncCanFile(t,key);
  const items=slots.map(s=>{
    const f=t.files[s], has=!!(NC.photos||{})[s], wait=photoWait(NC,s);
    const del=ncCanDelFile(t,s) ? '<button type="button" class="nc-fdel" data-ncfdel="'+esc(s)+'" title="'+esc(ncT("del"))+'" aria-label="'+esc(ncT("del"))+'">'+ncSvg("x",2)+'</button>' : '';
    if(ncIsImgSlot(s)){
      return '<span class="nc-fi nc-fimg'+(wait?" nc-fwait":"")+'" data-ncslot="'+esc(s)+'">'+
        '<button type="button" class="nc-fthumb" data-ncfopen="'+esc(s)+'" title="'+esc(f.n||"")+'">'+(has?'<img src="'+ncUrl(s)+'" alt="">':'<span class="nc-fph">'+ncSvg("cam",1.5)+(wait?'<i>'+esc(wait==="loading"?tr("加载中…"):tr("加载失败，请重试"))+'</i>':'')+'</span>')+'</button>'+del+'</span>';
    }
    return '<span class="nc-fi nc-ffile'+(wait?" nc-fwait":"")+'" data-ncslot="'+esc(s)+'"><button type="button" class="nc-fdoc" data-ncfopen="'+esc(s)+'">'+ncSvg("doc",1.6)+
      '<span><b>'+esc(f.n||s)+'</b>'+(wait?'<small>'+esc(wait==="loading"?tr("加载中…"):tr("加载失败，请重试"))+'</small>':'<small>'+((f.sz?(f.sz/1048576).toFixed(1)+" MB · ":""))+esc(ncName(f.by)||"")+' · '+ncFmtT(f.at)+'</small>')+'</span></button>'+del+'</span>';
  }).join("");
  if(!can && !slots.length) return "";
  return '<div class="nc-files"><div class="nc-fh">'+ncSvg("clip",1.6)+'<b>'+esc(ncT("files"))+'</b>'+
    (can ? '<span class="nc-fadd"><button type="button" class="nc-btn sm" data-ncadd="img" data-nckey="'+key+'">'+ncSvg("cam",1.6)+esc(ncT("addPhoto"))+'</button>'+
           '<button type="button" class="nc-btn sm" data-ncadd="file" data-nckey="'+key+'">'+ncSvg("clip",1.6)+esc(ncT("addFile"))+'</button></span>' : '')+
    '</div>'+(slots.length ? '<div class="nc-flist">'+items+'</div>' : '')+'</div>';
}
async function ncAddFiles(key, files, asImg){
  if(!NC || !key) return;
  const rid=NC.id;
  for(const f of files){
    let blob=f, img=asImg && /^image\//.test(f.type||"");
    try{
      if(img){ blob=await shrink(f); if(blob.size>NC_IMG_MAX) throw new Error("too_big:"+blob.size+":"+NC_IMG_MAX); }
      else if(f.size>NC_FILE_MAX) throw new Error("too_big:"+f.size+":"+NC_FILE_MAX);
    }catch(err){
      const m=/^too_big:(\d+):(\d+)$/.exec(String(err&&err.message||""));
      toast(m ? ncT("fileBig",{a:(m[1]/1048576).toFixed(1), b:Math.round(m[2]/1048576)}) : ncT("fileFail"), 7000);
      continue;
    }
    if(!NC || NC.id!==rid) return;      /* 压图的工夫换了一张单：不往别的单里塞 */
    /* 序号后面再带一段时间戳：两台设备同时往同一格加文件，序号可能一样，不能互相盖掉 */
    const slot=(img?"p":"nf")+key+"_"+((NC.ncr.fseq||0)+1)+Date.now().toString(36).slice(-4)+Math.random().toString(36).slice(2,5);
    await ncAct({ k:"file", slot, f:{ n:f.name||(img?"photo.jpg":"file"), sz:blob.size } }, { [slot]:blob });
  }
  ncRender();
}
async function ncDelFile(slot){
  if(!NC) return;
  const rid=NC.id; if(!(NC.ncr.files||{})[slot]) return;
  if(!(await uiConfirm(ncT("delFile"),{ok:ncT("del"),danger:true}))) return;
  if(!NC || NC.id!==rid) return;
  await ncAct({ k:"delf", slot }); ncRender();
}
function ncOpenFile(slot){
  if(!NC) return;
  const b=NC.photos[slot];
  if(!b){
    /* 还没下载到本机（别人刚传的、或者上次下载失败）：马上去下 */
    if(!PHOTO_LOADING.has(NC.id+"|"+slot)){ PHOTO_LIST_AT.delete(NC.id); hydratePhotos(NC.id).catch(()=>{}); }
    toast(tr("加载中…")); return;
  }
  const f=(NC.ncr.files||{})[slot]||{};
  if(ncIsImgSlot(slot)){ ncDlgImg(ncUrl(slot), f.n||""); return; }
  /* 附件：浏览器能直接看的（PDF、图片）新标签页打开，其余下载，文件名用原名 */
  const u=ncUrl(slot);
  if(/^(application\/pdf|image\/)/.test(b.type||"")){ window.open(u,"_blank","noopener"); return; }
  const a=el("a"); a.href=u; a.download=f.n||slot; document.body.appendChild(a); a.click(); setTimeout(()=>a.remove(),500);
}
/* hydratePhotos 每下完一格调一次（见 photoRepaint）：只重画那一格所在的文件区，免得整页闪 */
function ncPaintSlot(slot){
  if(!NC || $("#ncr").hidden || NC_VIEW!=="det") return;
  const f=(NC.ncr.files||{})[slot]; if(!f) return;
  const box=document.querySelector('#ncr [data-ncfbox="'+f.key+'"]');
  if(box) box.innerHTML=ncFilesHtml(NC.ncr, f.key);
}

/* ── 推进流程 ── 规则都在 NCF 里，这里只管发操作和收拾界面 */
/* 主流程某一步完成。d 是这一步表单里填的东西 */
async function ncDoStep(n, d){
  const id=NC.id;
  if(await ncAct({ k:"step", step:n, d })){ delete NC_DRAFT[id+"|s"+n];
    /* 服务器收到了才说完成（2026-12-29）；操作都发出去了就是收到了，没通过的那头另有提示 */
    if(!SYNC.enabled) toast(ncT("stepDone",{a:n}));
    else upSend(id, 0, async()=>{ const c=await dbGet(id); if(c && (c.ncOps||[]).length) return false; const s=c && c.ncr.steps[n-1]; return !s || s.e || c.ncr.cur!==n ? true : "lost"; }).then(how=>how!=="lost" && toast(how==="ok" ? ncT("stepDone",{a:n}) : upNotYet(how,id), how==="ok"?2600:6000));
  }
  NC_SEL=null; ncRender();
}
/* 来料的两条线：k 这一格做完（act 区分 a2 催 / a3 退回 / a4 确认、无效） */
async function ncLaneDo(k, act, d){
  const id=NC.id;
  if(await ncAct({ k:"lane", key:k, act, d:d||{} }) && act!=="nudge"){ delete NC_DRAFT[id+"|"+k]; if(act==="no" && NC_SEL===k) NC_SEL="a2"; }      /* 退回重写 / 验证无效：展开重新开始的那一步 */
  ncRender();
}

/* ── 自动开单 + 效果验证数批（同步完一轮跑一次）────────────────────── */
/* 成品、阻燃按床垫类型分，装柜按柜里装的分（用户 2026-12-23：「不能按 po」）；PO 跟在型号 / 柜号后面 */
const NC_KIND={ fqc:["海绵床垫","弹簧床垫"], cfr1633:["海绵床垫","弹簧床垫"], oqc:["海绵柜","弹簧柜","混合柜"] };
/* 实验室测的是海绵：一律归海绵床垫车间的发泡工序，手动开单不用选（用户 2026-12-23） */
const NC_LAB_AT={ where:"海绵床垫车间", proc:"发泡" };
function ncCabOf(goods){
  const k=new Set((goods||[]).filter(Boolean).map(oqTypeOf)), f=k.has("海绵床垫"), s=k.has("弹簧床垫");
  return f&&s ? "混合柜" : f ? "海绵柜" : s ? "弹簧柜" : "";
}
function ncSrcInfo(rec){
  const f=rec.fields||{}, ty=rec.type||"fqc";
  const by={ u:"", n:(f.inspector||"").trim() };
  if(ty==="iqc"){
    /* 数量里的点 / 逗号：「1.500.000」这种两个以上的一定是千分位；只有一个的（1,500）分不清是一千五还是一点五，
       留给第 2 步按实物填，批量那一格照抄原文 */
    const raw=String(f.qty||"").trim(), q=ncQty(raw);
    /* 不合格内容 = 判了不合格的检查项 + 检验员写的「结论 / 反馈」；人工改判的没有不合格项，就写改判理由 */
    const I=rec.iqc||{}, no=x=>!!x && !!x.on && (Array.isArray(x.rows) ? x.rows.some(r=>r&&r.result==="reject") : x.result==="reject");
    const names=IQC_ITEMS.filter(it=>no((I.items||{})[it.k])).map(it=>it.zh).join("；"), one=s=>String(s||"").trim().replace(/\s*[；;\r\n]+\s*/g,"，"), fb=one(I.fb)||one(I.why);
    return { src:"iqc", where:(f.supplier||"").trim(), proc:(f.cat||"").trim(),
             model:[(f.name||"").trim(),(f.code||"").trim()].filter(Boolean).join(" · "),
             def:(names&&fb ? names+"（"+fb+"）" : names||fb) || "来料检验 NG", qty:q, lot:raw?(raw+" "+(f.unit||"").trim()).trim():"", by };
  }
  if(ty==="ipqc"){
    const ds=((rec.ipqc||{}).defects||[]).filter(d=>d && (d.desc||d.n));
    const bad=ds.reduce((s,d)=>s+(ncNum(d.n)||0),0);
    return { src:"ipqc", where:(f.ws||"").trim(), proc:(f.proc||"").trim(),
             model:[...new Set(ds.map(d=>(d.model||"").trim()).filter(Boolean))].slice(0,3).join(" / "),
             def:ds.slice().sort((a,b)=>ncNum(b.n)-ncNum(a.n)).slice(0,3).map(d=>(d.desc||"")+(d.n?" ×"+ncNum(d.n):"")).join("；"),
             qty:bad, lot:(f.qty||"")+" / "+bad, by };
  }
  if(ty==="lab"){
    /* 不合格内容 = 三块样里超标的项目；数量交给第 2 步填 */
    const L=rec.lab||{}, b=labBounds(L.model), fat=L.fat||{};
    const bad=LAB_ITEMS.filter(it=>b && LAB_POS.some((p,i)=>judgeVal(b[it.k],((L.v||{})[it.k]||[])[i])==="no")).map(it=>it.zh);
    if(fat.on){
      const p=fatIfdPct(fat.i,((L.v||{}).ifd||[])[fat.at]);
      if((lnum(fat.h)!=null && lnum(fat.h)>fatHMaxOf(L.model)) || (lnum(fat.i)!=null && p!=null && p>fatIfdMaxOf(L.model))) bad.push("疲劳测试");
    }
    return { src:"lab", ...NC_LAB_AT, model:[L.model,labBatchNo(L)].filter(Boolean).join(" · "),
             def:bad.join("；") || (L.why||"").trim() || "实验室测试 NG", qty:0, lot:"", by };
  }
  if(ty==="oqc"){
    /* 装柜：不合格内容 = 判了 × 的检查项，写了备注的带上；人工改判的没有 × 就写改判理由。数量交给第 2 步填 */
    const o=rec.oqc||{}, c=o.checks||{};
    const bad=OQC_CHECKS.map(([k])=>k).filter(k=>(c[k]||{}).r==="ng").map(k=>{ const n=((c[k]||{}).note||"").trim(); return OQC_ITEM_SHORT[k]+(n?"（"+n+"）":""); });
    return { src:"oqc", where:ncCabOf(o.goods), proc:"", model:[(f.container||"").trim(),(f.podi||"").trim()].filter(Boolean).join(" · "),
             def:bad.slice(0,3).join("；")+(bad.length>3?" …":"") || (o.why||"").trim() || "装柜检验 NG", qty:0, lot:"", by };
  }
  if(ty==="cfr1633"){
    /* 阻燃：按床垫类型归；不合格内容 = 超标的那几个数（限值同 ftVerdict） */
    const p=lnum(f.phrr), h=lnum(f.thr), pt=(f.productType||"").trim();
    return { src:"cfr1633", where:pt, proc:"", model:[(f.sku||"").trim(),(f.videoNo||"").trim()].filter(Boolean).join(" · "),
             def:[p!=null&&p>200?"PHRR "+f.phrr+" kW（≤ 200）":"", h!=null&&h>15?"THR "+f.thr+" MJ（≤ 15）":""].concat(ftObsBad(rec)).filter(Boolean).join("；") || "阻燃测试 NG", qty:0, lot:"", by };
  }
  /* 成品：判了拒收的检查项（中文那半）当不合格内容；数量交给第 2 步的检验员填 */
  const ng=FQC_ITEM_KEYS.filter(k=>(rec.checks||{})[k]==="reject");
  const names=ng.map(k=>{ for(const c of CHECKS) for(const r of c[2]) if(r[0]===k) return r[2]; return k; });
  return { src:"fqc", where:(f.mattress||"").trim(), proc:"", model:[(f.desc||"").trim(),(f.itemNo||"").trim()].filter(Boolean).join(" · "),
           def:names.slice(0,3).join("；")+(names.length>3?" …":"") || (f.desc||"").trim() || "成品检验 NG", qty:0, lot:"", by };
}
/* 实验室哪些要开单。判定是拿标准表现算的，标准改严以后，以前合格的旧记录会变成不合格 ——
   那些不补开：只认标准最后一次改动前一天起提交的；人工改判的不看标准。本机还没有正式标准表时先不开，下一轮再判 */
async function ncLabNg(metas){
  if(!metas.length) return [];
  const ng=await labNgOf(metas), std=await dbGet(LAB_STD_ID).catch(()=>null);
  const from=std && Array.isArray(std.std) && std.std.length && !LAB_STD_SEEDED ? (std.updatedAt||0)-864e5 : Infinity;
  const out=[];
  for(const m of metas){
    if(!ng.has(m.id)) continue;
    const r=await dbGet(m.id).catch(()=>null);
    if(r && r.lab && (r.lab.override==="不合格" || (r.locked||0)>=from)) out.push(m);
  }
  return out;
}
/* 检验 / 测试日期。实验室没填测试日期的，用批号里的日期（年月日 6 位或 8 位，是发泡那天，通常早一天） */
function ncRecDay(m){
  const d=parseDMY(m.inspDate||m.date||m.testDate); if(d) return d;
  if(m.type==="lab"){ const x=/^(?:20)?(\d\d)(\d\d)(\d\d)$/.exec(String(m.ymd||"")); if(x) return new Date(2000+ +x[1],x[2]-1,+x[3]); }
  return null;
}
/* 这条记录是不是真的删了：问服务器。问不到（没网）回 false */
async function ncGone(id){
  try{ const r=await (await api("/api/report/"+encodeURIComponent(id))).json(); return !!r.deleted; }catch(e){ return !!e && e.status===404; }
}
const NC_LOT_SIG=new Set();
async function ncReconcile(){
  if(NC_RECON || !SYNC.enabled || !LIVE_SEEDED) return;      /* 近一年的记录还没取全：数批次、开单都可能算错 */
  NC_RECON=true;
  try{
    const cfg=await ncCfgLoad(), metas=await metaAll();
    const have=new Set(metas.filter(m=>m.type==="ncr").map(m=>m.id));
    /* 1) 判 NG 自动开单：流程设置里勾选了才开；观察者不开（服务端也不让观察者新建） */
    /* 流程设置还没下载到本机、起点还没跟服务器对过时间：先不开，下一轮再判 */
    if(cfg.auto.on && NC_CFG_READY && NC_SINCE_OK && !NC_IS_PREVIEW && !isViewer()){
      /* 起点、检验日期都在取前 30 条之前筛：原来先取 30 条再筛，起点以前的旧不合格积满 30 条，新的就再也轮不到（2026-12-23） */
      const sinceOf=m=>Math.max(NC_SINCE, NC_FLOOR, cfg.auto.from[m.type||"fqc"]||0);
      const newOf=m=>{
        if(!cfg.auto.srcs.includes(m.type||"fqc") || !m.locked || (m.updatedAt||0)<sinceOf(m) || have.has(("nc_"+m.id).slice(0,64))) return false;
        /* 起点以前检验的记录，解锁更正后重新提交：不补开（看检验日期；没填日期的只看提交时间） */
        const day0=new Date(sinceOf(m)); day0.setHours(0,0,0,0);
        const rd=ncRecDay(m); return !(rd && +rd<+day0);
      };
      const cand=metas.filter(m=>newOf(m) && metaIsNg(m)).concat(await ncLabNg(metas.filter(m=>m.type==="lab" && newOf(m))));
      let opened=0;
      for(const m of cand){
        if(opened>=30) break;                /* 一轮最多开 30 张，剩下的下一轮 */
        const r=await dbGet(m.id).catch(()=>null);
        if(!r || !r.locked || r.locked<sinceOf(m)) continue;
        const id=("nc_"+r.id).slice(0,64);
        if(await dbGet(id).catch(()=>null)) continue;
        if(r.type==="oqc" && !PMAT.length) await pmLoad();      /* 明细没填类型的，柜型要按产品基础资料认 */
        const info=ncSrcInfo(r);
        const rec=ncMake(Object.assign(info, { id, srcId:r.id, srcType:r.type||"fqc", at:r.locked, auto:1, sev:"minor" }));
        /* updatedAt = 来源记录锁定那一刻：几台设备同时开出来是同一份，服务器上谁先到都一样；
           要是别的设备已经往下走了几步，它那份更新，这份推上去会被判旧、自动换成它那份 */
        await dbPut(rec); opened++;
        have.add(id);
        scheduleSync(800);
      }
    }
    /* 2) 来料效果验证：同一供应商、同一物料（品号，没有就名称），a4 开始以后提交的 IQC 记录，
          连续 3 批合格 → 待确认，由检验员点「验证通过」才关；中间一批不合格从头算。只在 QC / 管理员设备上写。
          按进料日期认（用户 2026-12-22）：几个月前的旧批次改过后重新提交，不算新来的批次。没填日期的只看提交时间 */
    if(!isViewer()){
      const iqcs=metas.filter(m=>m.type==="iqc" && m.locked && m.syncedAt>0 && m.updatedAt===m.syncedAt);      /* 还没传上去的批次别的设备看不到，数进去两边就对不上 */
      const open=metas.filter(m=>m.type==="ncr");
      const full=await dbGetMany(open.map(m=>m.id)).catch(()=>[]);
      for(const r of full){
        const t=r && r.ncr; if(!t || t.src!=="iqc" || t.status!=="open" || !t.lanes || !t.lanes.a4 || !t.lanes.a4.s || t.lanes.a4.e) continue;
        /* 解锁后等重新确认的：不重数（结案以后的新批次会把已数的冲掉）。本机还有别人没上传的操作：先不数，
           这一步可能只是本机重放出来的，发上去服务端不认，会来回不停地发 */
        const wait=x=>x.ncr.end0 || (x.ncOps||[]).some(o=>!ncOpMine(o)); if(wait(r)) continue;
        const src=await dbGet(t.srcId).catch(()=>null);
        const sf=(src&&src.fields)||{}, sup=(sf.supplier||"").trim(), code=(sf.code||"").trim(), name=(sf.name||"").trim();
        if(!sup || !(code||name)) continue;
        const a4s=t.lanes.a4.s, d0=new Date(a4s); d0.setHours(0,0,0,0);
        const dayOf=m=>{ const d=parseDMY(m.date); return d ? +d : +d0; };
        const lots=iqcs.filter(m=>m.id!==t.srcId && (m.po||"").trim()===sup && (code ? (m.itemNo||"").trim()===code : (m.name||"").trim()===name) &&
                               (m.updatedAt||0)>a4s && dayOf(m)>=+d0).sort((a,b)=>dayOf(a)-dayOf(b) || (a.updatedAt||0)-(b.updatedAt||0));
        let run=[], ng="";
        lots.forEach(m=>{ if(metaIsNg(m)){ run=[]; ng=m.id; } else if(m.verdict==="accept") run.push(m.id); });      /* 没有判定结果的批次（一项检查都没勾）不算合格，跳过 */
        const now3=run.slice(0,3), a4=t.lanes.a4, from=NCF.lotsKey(a4);
        if(NCF.lotsKey({ d:{ lots:now3, ng } })===from) continue;
        /* 单子上已经记了的批次，这台设备还没同步到 → 数出来的不作数，等同步齐了再说 */
        const old=(a4.d||{}).lots||[], has=id=>metas.some(m=>m.id===id);
        const miss=old.concat((a4.d||{}).ng||[]).filter(id=>!has(id));
        let gone=true; for(const id of miss) if(!(await ncGone(id))){ gone=false; break; }      /* 真删了的就重新数，不然一直停在 2/3 */
        if(!gone) continue;
        await recQueue(r.id, async()=>{
          const rec=await dbGet(r.id), c=rec && rec.ncr && ((rec.ncr.lanes||{}).a4); if(!c || wait(rec)) return;
          /* 同样的数据、同样的改法，这台设备只提一次：万一两台设备手上的批次就是不一样，也不会没完没了地互相改 */
          const sig=[r.id,c.r||0,from,NCF.lotsKey({ d:{ lots:now3, ng } })].concat(lots.map(m=>m.id+":"+m.updatedAt)).join("|"); if(NC_LOT_SIG.has(sig)) return;
          const op={ id:uid(), at:Date.now(), n:"", k:"lots", r:c.r||0, from, ng, nl:(iqcs.find(m=>m.id===ng)||{}).date||"", lots:now3, l:now3.map(id=>(iqcs.find(m=>m.id===id)||{}).date||id) };
          if(NCF.apply(rec, op, cfg, ncMe())) return;
          rec.ncOps=(rec.ncOps||[]).concat(op);
          rec.updatedAt=Math.max(Date.now(), (rec.updatedAt||0)+1);
          await dbPut(rec); NC_LOT_SIG.add(sig); scheduleSync(800);
        });
      }
    }
  }catch(e){ console.error("ncReconcile", e); }
  finally{ NC_RECON=false; }
}
/* runSync 跑完一轮调：自动开单、数批、侧边栏角标、开着的页面跟上 */
async function ncAfterSync(pushed){
  await ncReconcile();
  if(!$("#ncr").hidden) ncDirLoad();
  await ncLoadAll().catch(()=>{});
  /* 共用平板：前一个人没传完的操作留着等他本人，说一声（同一批只说一次） */
  if(pushed){
    const held=[...NC_HELD].filter(Boolean).sort().join(LATIN?", ":"、"); NC_HELD=new Set();
    if(held && held!==NC_HELD_SIG) toast(ncT("heldOps",{n:held}),9000);
    NC_HELD_SIG=held;
  }
  if(!$("#ncr").hidden){ try{ NC_IQC_METAS=(await metaAll()).filter(m=>m.type==="iqc"); }catch(e){} }
  if(!$("#iqc").hidden && !$("#idash").hidden) iqScoreRender();      /* 供应商评分开着：新批次、处理单的变化跟上 */
  if(NC_SIDE_LATE!==NC_SIDE_SHOWN) sideSafeRender();      /* 数字没变不重画：会把打开着的语言菜单关掉 */
  if(!$("#ncr").hidden){
    if(NC_VIEW==="det" && NC){
      const f=await dbGet(NC.id).catch(()=>null);
      /* 刚开的单传上去以后时间不变，只是多了单号 */
      if(f && f.ncr && ((f.updatedAt||0)!==(NC.updatedAt||0) || f.ncr.no!==NC.ncr.no)){ NC=f; }
      /* 别人新传的照片 / 附件，本机还没有：下载 */
      if(Object.keys(NC.ncr.files||{}).some(s=>!(NC.photos||{})[s] && !(NC.photoOps||{})[s])) hydratePhotos(NC.id).catch(()=>{});
    }
    if(!ncTyping()) ncRender();
    else if(NC_VIEW==="det" && NC){ const b=$("#ncr .nc-tt b"); if(b) b.textContent=ncNo(NC.ncr); }      /* 正在填表：不重画，只把单号换上 */
  }
}
/* 人正在填表的时候别整页重画（会把光标和没提交的字冲掉）——草稿虽然存在 NC_DRAFT，焦点会丢 */
const ncTyping=()=>{ const a=document.activeElement; return !!(a && a.closest && a.closest("#ncr") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };

