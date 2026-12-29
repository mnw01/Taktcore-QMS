/* ── 流程设置 ── */
const ncCfgNorm=NCF.cfgNorm;
const ncClone=o=>JSON.parse(JSON.stringify(o));
/* 流程设置页改的是副本（NC_CFG_ED），点「保存」才生效；NC_CFG_BASE = 开始改的时候那一版，保存时用来看自己改了哪几项 */
let NC_CFG_ED=null, NC_CFG_BASE=null;
let NC_CFG_READY=false;      /* 本机的流程设置靠得住：有内容，或者全量同步过、确实还没人设过 */
async function ncCfgLoad(){
  let r=null; try{ r=await dbGet(NC_CFG_ID); }catch(e){}
  NCCFG=ncCfgNorm(r && r.ncrcfg);
  NC_CFG_READY = r ? !!r.ncrcfg : (!SYNC.enabled || SYNC_LAST_FULL>0);
  return NCCFG;
}
function ncCfgEdit(){
  if(!NC_CFG_ED){ NC_CFG_BASE=ncClone(NCCFG); NC_CFG_ED=ncClone(NCCFG); }
  return NC_CFG_ED;
}
/* 两个管理员同时改：只把自己改过的项合进最新那版，对方改的留着。负责人规则按「来源 + 车间」认是不是同一行 */
function ncCfgMerge(base, mine, now){
  const J=JSON.stringify, out=ncClone(now);
  const pick=(b,m,o)=>{ Object.keys(m).forEach(k=>{ if(J(m[k])!==J((b||{})[k])) o[k]=ncClone(m[k]); }); };
  mine.lim.forEach((v,i)=>{ if(v!==base.lim[i]) out.lim[i]=v; });
  pick(base.laneLim,mine.laneLim,out.laneLim); pick(base.sup,mine.sup,out.sup);
  ["escX","mgr"].forEach(k=>{ if(mine[k]!==base[k]) out[k]=mine[k]; });
  if(mine.auto.on!==base.auto.on) out.auto.on=mine.auto.on;
  NC_SRC_TYPES.forEach(x=>{ const m=mine.auto.srcs.includes(x); if(m!==base.auto.srcs.includes(x)) out.auto.srcs=out.auto.srcs.filter(y=>y!==x).concat(m?[x]:[]); });
  const keyed=R=>{ const n={}; return new Map(R.map(r=>{ const k=r.src+"|"+r.where, i=n[k]=(n[k]||0)+1; return [k+"|"+i, r]; })); };
  const B=keyed(base.rules), M=keyed(mine.rules), O=keyed(out.rules);
  M.forEach((r,k)=>{ if(J(r)!==J(B.get(k))) O.set(k,ncClone(r)); });
  B.forEach((r,k)=>{ if(!M.has(k)) O.delete(k); });
  out.rules=[...O.values()];
  return ncCfgNorm(out);
}
/* 自动开单关掉以后重新勾选（总开关或单个来源）：从这次保存起算，关闭期间的不补开（用户 2026-12-22） */
function ncAutoFrom(prev, c, at){
  const live=(a,x)=>a.on && a.srcs.includes(x);
  NC_SRC_TYPES.forEach(x=>{ if(live(c.auto,x) && !live(prev.auto,x)) c.auto.from[x]=at; });
  return c;
}
/* 返回 "" 没存 / "ok" / "merged"（合进了别人刚保存的修改） */
async function ncCfgSave(){
  if(!isAdmin()) return "";
  /* 先拿一次最新的，再合并：别人刚保存的那版可能还没到这台设备。最多等 8 秒，没网照旧存本机 */
  if(SYNC.enabled && navigator.onLine) await Promise.race([syncNow().catch(()=>{}), new Promise(r=>setTimeout(r,8000))]);
  /* 读、合并、写排在一起做：同步可能还在后台跑，别让晚到的那份插到中间 */
  return recQueue(NC_CFG_ID, async()=>{
  await ncCfgLoad();
  if(!NC_CFG_READY){ toast(ncT("cfgWait"),6000); return ""; }
  let r=null; try{ r=await dbGet(NC_CFG_ID); }catch(e){}
  const ed=ncCfgEdit(), base=NC_CFG_BASE, other=JSON.stringify(Object.assign({},NCCFG,{people:0}))!==JSON.stringify(Object.assign({},base,{people:0}));
  const c=ncAutoFrom(NCCFG, other ? ncCfgMerge(base,ed,NCCFG) : ncCfgNorm(ed), Date.now()+NC_SRV_OFF);
  if(!r) r={ id:NC_CFG_ID, type:"ncrcfg", fields:{}, checks:{}, caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}, syncedAt:0, locked:0 };
  /* 把设置里选中的人的姓名一起存下：没网、拿不到账号名单的设备也显示名字 */
  const used=new Set([c.mgr]);
  c.rules.forEach(x=>{ x.s2.concat(x.s3,x.s4,x.eng).forEach(u=>used.add(u)); });
  Object.keys(c.sup).forEach(k=>c.sup[k].forEach(u=>used.add(u)));
  c.people=[...used].filter(Boolean).map(u=>({ u, n:ncName(u) }));
  r.ncrcfg=ncClone(c); r.updatedAt=Math.max(Date.now(),(r.updatedAt||0)+1);
  try{ await dbPut(r); }catch(e){ toast(tr("保存失败，存储空间可能已满")); return ""; }
  NCCFG=c; NC_CFG_ED=null; NC_CFG_BASE=null; scheduleSync(300);
  return other ? "merged" : "ok";
  });
}

/* ── 人 ── */
const ME=()=>WHO ? WHO.username : "";
/* 账号名单：用户管理里的个人账号（用户 2026-12-21：「不是已经有用户管理了吗，直接从里面选」）。
   接口只给用户名和姓名；10 分钟内不重复要；拿不到（离线）就用本机上次存的那份 */
const NC_DIR_KEY="qc-nc-people";
const ncDir=()=>{ if(!NC_DIR){ try{ NC_DIR=JSON.parse(localStorage.getItem(NC_DIR_KEY)||"null"); }catch(e){} NC_DIR=NC_DIR||[]; } return NC_DIR; };
/* 在后台取，不挡界面：网络连着但不通的时候这个请求可能几十秒没有回音。名单变了才重画（正在填表就等下一轮） */
let NC_DIR_BUSY=false;
async function ncDirLoad(force){
  if(NC_DIR_BUSY || NO_BACKEND || (!force && NC_DIR_AT && Date.now()-NC_DIR_AT<600e3)) return;
  NC_DIR_BUSY=true;
  try{
    const j=await (await api("/api/people")).json();
    if(Array.isArray(j.people)){
      const old=JSON.stringify(ncDir()), first=!NC_DIR_AT; NC_DIR=j.people; NC_DIR_AT=Date.now();
      const now=JSON.stringify(NC_DIR);
      if(now!==old){ try{ localStorage.setItem(NC_DIR_KEY, now); }catch(e){} }
      if((now!==old || (first && NC_VIEW==="set")) && !$("#ncr").hidden && !ncTyping()) ncRender();
    }
  }catch(e){}
  NC_DIR_BUSY=false;
}
function ncName(u){
  if(!u) return "";
  const d=ncDir().find(p=>p.u===u); if(d) return d.n;
  const p=(NCCFG&&NCCFG.people||[]).find(p=>p.u===u); if(p) return p.n;
  if(WHO && u===WHO.username) return WHO.name||u;
  return u;
}
const ncJobName=j=>ncT("job_"+(j||"sys"));
const ncCanWrite=()=>isAdmin() || ROLE==="qc" || (isViewer() && !!WHO);

/* ── 一张单的推导 ── */
const ncIsIqc=t=>t.src==="iqc";
const ncStepName=(t,n)=>ncIsIqc(t)&&n>=4 ? ncT("s"+n+"i") : ncT("s"+n);
const ncA4Rdy=t=>ncIsIqc(t) && NCF.a4Rdy(t);      /* 来料效果验证：满 3 批了，等检验员确认 */
const ncStepJob=(t,n)=>n<=2||(n===5&&ncA4Rdy(t))||(n===5&&!ncIsIqc(t)) ? "qc" : n===3 ? "sup" : n===4 ? (ncIsIqc(t)?"sqe":"shop") : "sys";      /* 原因与纠正归车间（用户 2026-12-22），工艺另有「添加工艺处理」 */
const ncLaneDrivenStep=(t,n)=>ncIsIqc(t)&&n>=4;
/* 一个「格子」：主流程第 n 步（key s1~s5）或某条线的一格（a1~b4） */
function ncCell(t,key){ return key[0]==="s" ? t.steps[+key[1]-1] : (t.lanes||{})[key]; }
const ncCellJob=(t,key)=>key[0]==="s" ? ncStepJob(t,+key[1]) : key==="a4"&&ncA4Rdy(t) ? "qc" : (NC_LANE_JOB[key]||"sys");
/* 任何 QC 都能做的格子：检验员的步骤。隔离标识（s2）不算：它可以设负责人 / 代理人，没设才是任何 QC 都能做（跟 NCF.may 一致） */
const ncAnyQc=(t,key)=>key!=="s2" && ncCellJob(t,key)==="qc";
const ncNoOwner=c=>!c || (!c.who && !c.dep);
const ncCellName=(t,key)=>key[0]==="s" ? ncStepName(t,+key[1]) : ncLaneNm(t,key);
const ncLate=c=>!!(c && c.s && !c.e && c.lim && Date.now()-c.s > c.lim*NC_H);
const ncEsc=c=>!!(c && c.s && !c.e && c.lim && Date.now()-c.s > c.lim*NC_H*(NCCFG?NCCFG.escX:2));
const ncEngOpen=t=>{ const c=(t.lanes||{}).e1; return !!(c && c.s && !c.e); };
/* 现在还开着、需要有人动手的格子 */
function ncOpenCells(t){
  if(!t || (t.status!=="open" && t.status!=="qclosed")) return [];
  const out=[];
  if(t.status==="open" && !ncLaneDrivenStep(t,t.cur)) out.push("s"+t.cur);
  if(t.lanes) NC_LANE_A.concat(NC_LANE_B).forEach(k=>{ const c=t.lanes[k]; if(c && c.s && !c.e && (k!=="a4" || (t.status==="open" && ncA4Rdy(t)))) out.push(k); });
  if(t.status==="open" && ncEngOpen(t)) out.push("e1");
  return out;
}
/* 来料第 4 步（供应商 8D）：正在做的那一小步超时，或者整个第 4 步超过总时限，都算超时（用户 2026-12-22）。
   圈、记录表、侧边栏、「待我处理」都按这个；供应商跟进里每个小圈只看自己那一小步 */
const ncStep4=t=>t.status==="open" && ncIsIqc(t) && t.cur===4 ? t.steps[3] : null;
const ncTLate=t=>ncLate(ncStep4(t)) || ncOpenCells(t).some(k=>ncLate(ncCell(t,k)));
const ncTEsc=t=>ncEsc(ncStep4(t)) || ncOpenCells(t).some(k=>ncEsc(ncCell(t,k)));
/* 只有出库 / 扣款那条线超时、主流程没超：返回超时的那一格 —— 记录表和检验记录上要写明是它超了，不能算到当前步骤头上 */
const ncLateB=t=>{ const ks=ncOpenCells(t).filter(k=>ncLate(ncCell(t,k))); return ks.length && !ncLate(ncStep4(t)) && ks.every(k=>k[0]==="b") ? ks[0] : ""; };
const ncKLate=(t,k)=>ncLate(ncCell(t,k)) || (/^a[123]$/.test(k) && ncLate(ncStep4(t)));
const ncKEsc=(t,k)=>ncEsc(ncCell(t,k)) || (/^a[123]$/.test(k) && ncEsc(ncStep4(t)));
function ncIsMineCell(t,key){
  const me=ME(); if(!me) return false;
  const c=ncCell(t,key); if(!c) return false;
  /* 开单的不是检验员（管理员手动开的，by.x）：没有「发现人」可等，检验员的步骤所有 QC 都看得到（2026-12-29） */
  const b=t.by||{}, finder=ROLE==="qc" && (!b.u || !!b.x || b.u===me || b.u===(NCCFG||{}).mgr);
  if(ncAnyQc(t,key)) return finder || (ROLE==="qc" && c.who===me) || (NCCFG.mgr===me && ncKEsc(t,key));      /* 超时升级后品质负责人也要看得到 */
  if(key==="s2" && ncNoOwner(c) && finder) return true;      /* 隔离标识没设负责人：发现人自己做 */
  if(key!=="s2" && ncNoOwner(c)) return isAdmin() || (NCCFG.mgr===me && ncKEsc(t,key));      /* 别的步骤没设负责人：等管理员处理；升级后品质负责人也算（由他改派给人） */
  if(c.who===me) return true;
  if(c.dep===me && (!c.who || ncKLate(t,key))) return true;      /* 代理人：超时了才算「待我处理」；只设了代理人的直接算 */
  if(NCCFG.mgr===me && ncKEsc(t,key)) return true;       /* 品质负责人：升级了 */
  return false;
}
const ncMine=t=>ncOpenCells(t).some(k=>ncIsMineCell(t,k));
/* 这一格我能不能动手 */
function ncCanCell(t,key){
  if(!t || NC && NC.locked && !isAdmin()) return false;
  if(t.status!=="open" && !(t.status==="qclosed" && key[0]==="b")) return false;
  const c=ncCell(t,key); if(!c || !c.s || c.e) return false;
  if(key[0]==="s" && (+key[1]!==t.cur || ncLaneDrivenStep(t,+key[1]))) return false;
  if(isAdmin()) return true;
  const me=ME();
  if(ncAnyQc(t,key) || key==="a4") return ROLE==="qc" || (!!me && NCCFG.mgr===me && ncKEsc(t,key));      /* 显示「已升级给品质负责人」的，他就要能做 */
  if(ncNoOwner(c) && key!=="s2") return false;      /* 隔离以外的步骤没设负责人：只有管理员（上面已放行） */
  if(me && (c.who===me || c.dep===me)) return true;
  if(me && NCCFG.mgr===me && ncKEsc(t,key)) return true;
  if(ncNoOwner(c) && ROLE==="qc") return true;
  return false;
}
/* 照片 / 附件：没锁、我能写；格子已经开始过 */
function ncCanFile(t,key){
  /* 锁定（全部结案 / 作废）以后谁都不加不删，管理员要改先「解除锁定」 */
  if(!t || (NC && NC.locked) || !ncCanWrite()) return false;
  if(t.status==="void") return false;
  const c=ncCell(t,key); if(!c || !c.s) return false;
  if(isAdmin()) return true;
  /* 2026-12-21 用户选「收紧」：QC 只能动 QC 步骤的附件，别人那一步只有那一步的负责人 / 代理人 / 品质负责人能动
     （服务端 ncrGatePhoto 同一套规则） */
  const me=ME();
  if(ncAnyQc(t,key) || key==="a4") return ROLE==="qc" || (!!me && NCCFG.mgr===me && ncKEsc(t,key));
  if(ncNoOwner(c) && key!=="s2") return false;
  if(me && (c.who===me || c.dep===me || NCCFG.mgr===me)) return true;
  return ncNoOwner(c) && ROLE==="qc";
}
/* 删附件：这一步还开着才能删自己这一轮传的；提交以后、上一轮留下的只有管理员能删（用户 2026-12-22） */
const ncCanDelFile=(t,s)=>{ const f=(t.files||{})[s]; return !!f && ncCanFile(t,f.key) && NCF.mayDel(t,f,ncMe()); };
const ncDebitN=t=>!t.lanes ? 0 : NC_LANE_B.filter(k=>t.lanes[k] && t.lanes[k].e).length;
const ncHasB=t=>NCF.hasB(t);
/* 出库 / 扣款那条线走哪几步、叫什么（用户 2026-12-22）：退货、报废先出库，返工 / 让步接收没有货要出；
   名字按评审结果：「退货扣款」「返工扣款」「报废扣款」…；报废没勾扣款的只有「报废出库」一步 */
const ncDispNames=(t,ks)=>ks.filter(k=>(t.disp||{})[k]).map(k=>ncT("d_"+k)).join(LATIN?", ":"、");
const ncOutNames=t=>ncDispNames(t,["ret","scrap"]);
const ncLaneB=t=>t.lanes && t.lanes.b1 && t.lanes.b1.s ? (NCF.needDebit(t) ? NC_LANE_B : NC_LANE_B.slice(0,1)) : NC_LANE_B.slice(1);
const ncLaneBName=t=>{ const d=ncDispNames(t,["rework","conc","ret","scrap"]);
  return !NCF.needDebit(t) ? ncOutNames(t) : d===ncT("d_ret") ? ncT("laneB") : ncT("laneB2",{d}); };
const ncLaneNm=(t,k)=>k==="b1" && ncOutNames(t) ? ncT("outN",{d:ncOutNames(t)}) : ncT(k);
const ncDebitTx=t=>NCF.needDebit(t) ? ncT("debitN",{ a:ncDebitN(t), n:ncLaneB(t).length }) : ncLaneNm(t,"b1")+" "+ncDebitN(t)+"/1";
function ncCurOwner(t){
  /* 只有出库 / 扣款那一步超时：显示那一步的负责人，跟前面「本步用时」说的是同一步 */
  const lb=ncLateB(t); if(lb){ const c=ncCell(t,lb); return { who:c.who||c.dep, job:ncCellJob(t,lb) }; }
  const cells=ncOpenCells(t);
  if(t.status==="open" && ncLaneDrivenStep(t,t.cur)){
    const k=NC_LANE_A.find(k=>t.lanes&&t.lanes[k]&&t.lanes[k].s&&!t.lanes[k].e);
    if(!k && ncEngOpen(t)) return { who:t.lanes.e1.who, job:"eng" };
    if(k==="a4" && ncA4Rdy(t)) return { who:(t.by||{}).u||"", job:"qc" };
    if(k==="a4" || !k) return { who:"", job:"sys" };
    return { who:t.lanes[k].who, job:NC_LANE_JOB[k] };
  }
  if(!cells.length) return null;
  const k=cells[0], c=ncCell(t,k);
  return { who:c.who||c.dep||(k==="s2" ? (t.by||{}).u||"" : ""), job:ncCellJob(t,k) };      /* 隔离标识没设负责人：显示发现人 */
}
function ncStepCls(t,n){
  const s=t.steps[n-1];
  if(t.status==="void") return s.e ? "d" : "p";
  if(t.status!=="open" || n<t.cur) return "d";
  if(n>t.cur) return "p";
  const cells=ncLaneDrivenStep(t,n) ? NC_LANE_A.filter(k=>t.lanes&&t.lanes[k]&&t.lanes[k].s&&!t.lanes[k].e).map(k=>t.lanes[k]) : [s];
  return cells.some(ncLate) || ncLate(s) ? "x" : "c";
}
const ncTotal=t=>{ if(t.status==="closed") return ncEndAt(t)-(t.at||0); const last=t.steps.filter(s=>s.s).pop(); return ((last&&last.e)||Date.now())-(t.at||0); };

/* 单号由服务器排（用户 2026-12-23）：还没传上去的显示「待编号」。原单的号以那张单现在的为准，开新单时它可能还没编号 */
const ncNo=t=>t.no||ncT("noWait");
const ncNoOf=(id,no)=>{ const r=NC_ALL.find(x=>x.id===id); return (r&&r.ncr.no)||no||ncT("noWait"); };
const ncOpened=t=>ncT("opened",{n:t.no}).replace(/\s+/g," ").trim();

/* ── 建单 ── */
const ncBlankCell=NCF.blankCell;
/* o: {id, src, srcId, srcType, where, proc, model, def, qty, lot, sev, by:{u,n}, at, auto} —— 全部确定的值，
   不在这里取 Date.now()：自动开单几台设备同时开，写进去的要一模一样（见本段开头）。
   ncOps：还没发给服务端的操作（只在本机，不进 payload），见 ncAct。 */
function ncMake(o){
  const t=NCF.make(o.id, o, NCCFG);
  return { id:o.id, type:"ncr", updatedAt:o.at, fields:{ itemNo:t.no, po:t.where }, checks:{}, caps:{}, flags:{}, fits:{},
           photos:{}, photoOps:{}, serverPhotos:{}, syncedAt:0, locked:0, ncOps:[], ncr:t };
}
/* 日志里存的是「哪种 + 参数」，显示时按当前语言拼 —— 中文界面开的单，印尼语界面看日志也是印尼语。
   系统自己写的（数批、自动打勾）by 留空，显示成「系统」。 */

