/* 不合格处理单的流程规则（2026-12-22）。服务端用这一份，页面（前端源文件）里有一字不差的另一份 ——
   两个标记之间的内容必须相同，test.mjs 会比对；改一边要把整段抄到另一边。 */
/*==ncr-flow:start==*/
/* 处理单怎么往下走，只在这里定义。页面和服务端都用它：
     · 页面上每个动作（完成一步、传附件、改派……）记成一个「操作」op，先在本机执行，同时排进待发队列；
     · 同步时把操作发给服务端，服务端在**库里最新的那张单**上按同一套规则再执行一遍，核对权限，回最新的整张单。
   所以两个人同时处理同一张单（SQE 走 8D、仓库走退货）互不覆盖；谁也改不了不归自己的格子。
   op: { id, at, n（姓名）, k（种类）, r（第几轮）, … }
     step{step,d} lane{key,act,d} eng{key,to,w} lots{lots,l} file{slot,f} delf{slot} re{key,to,w} cmt{w} void{w} unlock{}
   apply 返回 "" = 执行了；"dup" = 早就执行过；"same" = 没有变化；"locked" / "taken" / "no" / "bad" / "eng" = 没执行。 */
const NCF=(()=>{
  const H7=7*3600e3;
  const A=["a1","a2","a3","a4"], B=["b1","b2","b3","b4"], LANES=A.concat(B);
  /* e1 = 添加工艺处理（用户 2026-12-22）：来料、制程、成品单处理途中都可能要工艺处理一环。跟主流程并行，
     不是每张单都有；没处理完单子不能关闭；处理完还可以再加一次（轮次加一） */
  const ENG="e1";
  const SRC=["iqc","ipqc","fqc","lab","oqc","cfr1633"], CAUSES=["man","mac","mat","met","env","mea"], LOCS=["loc1","loc2","loc3"];
  const num=v=>{ const n=parseFloat(String(v==null?"":v).replace(/\s/g,"").replace(",",".")); return isFinite(n)?n:0; };
  const pos=v=>Math.max(0,num(v));
  const str=(v,max)=>String(v==null?"":v).trim().slice(0,max||2000);
  const pad=n=>String(n).padStart(2,"0");

  /* ── 流程设置 ── */
  function cfgNorm(c){
    c=Object.assign({}, c||{});
    const lim=Array.isArray(c.lim)?c.lim:[];
    c.lim=[1,4,24,72,24].map((d,i)=>num(lim[i])>0?num(lim[i]):d);
    const ll=c.laneLim||{}, dl={a1:24,a2:120,a3:24,b1:24,b2:72,b3:72,e1:24};
    c.laneLim={}; Object.keys(dl).forEach(k=>{ c.laneLim[k]=num(ll[k])>0?num(ll[k]):dl[k]; });
    c.escX=num(c.escX)>=1?num(c.escX):2;
    const au=c.auto||{};
    /* from：关掉以后重新勾选的来源，从哪一刻起算（没关过的没有这一项） */
    const fr=au.from||{}, from={}; SRC.forEach(x=>{ if(num(fr[x])>0) from[x]=num(fr[x]); });
    /* 来源默认一个都不勾（用户 2026-12-23）；总开关没开时存着的勾选不算，重新打开后从全空开始选 */
    c.auto={ on:au.on===true, srcs:au.on===true&&Array.isArray(au.srcs)?au.srcs.filter(x=>SRC.includes(x)):[], from };
    /* people：设置里选过的人的姓名（只当名字缓存用，保存时按选中的人重算）——选人本身直接从账号名单选 */
    c.people=(Array.isArray(c.people)?c.people:[]).filter(p=>p&&p.u).map(p=>({u:String(p.u),n:String(p.n||p.u)}));
    const pair=v=>Array.isArray(v)?[String(v[0]||""),String(v[1]||"")]:["",""];
    c.rules=(Array.isArray(c.rules)?c.rules:[]).map(r=>({src:String(r.src||"*"),where:String(r.where==null?"*":r.where).trim()||"*",s2:pair(r.s2),s3:pair(r.s3),s4:pair(r.s4),eng:pair(r.eng)}));
    if(!c.rules.length) c.rules=[{src:"*",where:"*",s2:["",""],s3:["",""],s4:["",""],eng:["",""]}];
    const sp=c.sup||{}; c.sup={}; LANES.forEach(k=>{ c.sup[k]=pair(sp[k]); });
    c.mgr=String(c.mgr||"");
    return c;
  }
  function rule(cfg,t){
    const R=cfg.rules, w=String(t.where||"").trim();
    return R.find(r=>r.src===t.src&&r.where===w) || R.find(r=>r.src===t.src&&r.where==="*") ||
           R.find(r=>r.src==="*"&&r.where===w) || R.find(r=>r.src==="*"&&r.where==="*") || {s2:["",""],s3:["",""],s4:["",""],eng:["",""]};
  }

  /* ── 格子：主流程第 n 步（s1~s5）、某条线的一格（a1~b4）、添加工艺处理（e1）── */
  const blankCell=()=>({s:0,e:0,lim:0,who:"",dep:"",by:"",d:{}});
  const isIqc=t=>t.src==="iqc";
  const laneDriven=(t,n)=>isIqc(t)&&n>=4;      /* 来料单第 4 / 5 步跟着 8D 那条线走 */
  const isKey=k=>/^s[1-5]$/.test(k)||k===ENG||LANES.includes(k);
  const cell=(t,k)=>k[0]==="s" ? (t.steps||[])[+k[1]-1] : (t.lanes||{})[k];
  /* 检验员的格子：登记、制程 / 成品单的验证关闭、来料的效果验证 —— 任何 QC 都能做。
     隔离标识（s2）2026-12-22 起可以设负责人 / 代理人（用户定）；没设的话任何 QC 都能做。别的步骤没设负责人时只有管理员能做（用户 2026-12-22，原来是 QC 先顶上） */
  const qcKey=(t,k)=>k==="s1"||(k==="s5"&&(!isIqc(t)||a4Rdy(t)))||k==="a4";
  /* r = 第几轮：退回重做的格子每开始一次加一。操作带着它那一轮的号，上一轮的操作晚到不会算到这一轮头上 */
  function start(c, lim, own, at){
    c.s=at; c.e=0; c.lim=lim||0; c.who=(own&&own[0])||""; c.dep=(own&&own[1])||""; c.by=""; c.d=c.d||{}; c.r=(c.r||0)+1;
  }
  function beginStep(t,cfg,n,at){
    const c=t.steps[n-1];
    if(laneDriven(t,n)){ start(c, n===4 ? cfg.laneLim.a1+cfg.laneLim.a2+cfg.laneLim.a3 : 0, ["",""], at); return; }
    start(c, cfg.lim[n-1], n===3 ? rule(cfg,t).s3 : n===4 ? rule(cfg,t).s4 : [t.by.u||"",""], at);
  }
  function beginLane(t,cfg,k,at){
    t.lanes=t.lanes||{};
    const c=t.lanes[k]=t.lanes[k]||blankCell();
    start(c, k==="a4"||k==="b4" ? 0 : cfg.laneLim[k], k==="a4" ? ["",""] : cfg.sup[k], at);
    if(k==="a4") c.d={ lots:[] };
  }

  /* ── 建单 ── 单号 = NCR-开单日期-当天流水号（用户 2026-12-23 定，原来后三位是算出来的识别码）。流水号只有服务器排得出
     （worker.js ncrNextNo），建单时留空，页面显示「待编号」。日期按印尼西部时间（UTC+7），跟设备、服务器在哪个时区无关 */
  function noDay(at){
    const d=new Date((+at||0)+H7);
    return "NCR-"+String(d.getUTCFullYear()).slice(2)+pad(d.getUTCMonth()+1)+pad(d.getUTCDate())+"-";
  }
  /* 全部由传进来的值算出，不取当前时间：自动开单几台设备同时开，写出来的要一模一样 */
  function make(id, o, cfg){
    const at=+o.at||0, by=o.by||{};
    const t={ no:"", src:SRC.includes(o.src)?o.src:"other", srcId:str(o.srcId,64), srcType:str(o.srcType,20), where:str(o.where,200), proc:str(o.proc,200),
              model:str(o.model,300), def:str(o.def), qty:pos(o.qty), lot:str(o.lot,200), sev:o.sev==="major"?"major":"minor",
              by:Object.assign({ u:str(by.u,64), n:str(by.n,80) }, by.x?{ x:1 }:{}), at, auto:o.auto?1:0, status:"open", cur:2,
              steps:[1,2,3,4,5].map(blankCell), lanes:null, disp:null, claim:0, files:{}, fseq:0, log:[], voidWhy:"" };
    /* 作废后重新开的单（用户 2026-12-22：「错了就作废重来」）：记下原单，两张单互相能打开。发现人照旧，谁重开的写在操作记录里 */
    if(o.prev){ t.prev=str(o.prev,64); t.prevNo=str(o.prevNo,40); }
    start(t.steps[0], cfg.lim[0], [t.by.u,""], at); t.steps[0].e=at; t.steps[0].by=t.by.u;
    start(t.steps[1], cfg.lim[1], rule(cfg,t).s2, at);
    /* by.x：开单的不是检验员。存「自动 / 手动」这个事实，不存拼好的句子：跟界面语言无关 */
    t.log.push({ t:at, by:t.prev ? str(o.prevBy,80) : t.by.n||t.by.u||"", k:"reg", step:1, x:Object.assign({ a:o.auto?1:0 }, t.prev?{ p:t.prevNo }:{}) });
    return t;
  }

  /* ── 权限 ── me: { role: admin|qc|viewer, u: 用户名, mgr: 品质负责人的用户名 } */
  const isOwner=(c,me)=>!!me.u && (c.who===me.u || c.dep===me.u || me.mgr===me.u);
  function may(t,k,me){
    if(me.role==="admin") return true;
    const c=cell(t,k); if(!c || !c.s) return false;
    if(qcKey(t,k)) return me.role==="qc" || (!!me.u && me.mgr===me.u);      /* 超时升级后品质负责人也能做（页面上到了时限才给他） */
    if(!c.who && !c.dep && k!=="s2") return false;      /* 没设负责人：只有管理员，品质负责人要先改派给人 */
    return isOwner(c,me) || (!c.who && !c.dep && me.role==="qc");
  }
  /* 删附件：这一步提交以后、上一轮留下的，只有管理员能删（用户 2026-12-22）—— 那是已经提交的依据 */
  function mayDel(t,f,me){
    if(me.role==="admin") return true;
    const c=cell(t,f.key); return !!c && !c.e && fileR(f)===(c.r||1) && may(t,f.key,me);
  }
  /* 评论（用户 2026-12-22：「每个处理人员应该可以添加评论」）：QC、管理员、品质负责人，以及这张单上和流程设置里
     排到的负责人 / 代理人、做过其中一步的人。跟轮到谁无关；锁定后不能写 */
  function mayCmt(t,me,cfg){
    if(me.role==="admin"||me.role==="qc") return true;
    if(!me.u) return false;
    const R=rule(cfg,t), own=[cfg.mgr].concat(R.s2, R.s3, R.eng, isIqc(t)?[]:R.s4);
    (t.steps||[]).concat(LANES.concat(ENG).map(k=>(t.lanes||{})[k])).forEach(c=>{ if(c) own.push(c.who,c.dep,c.by); });
    if(isIqc(t)) LANES.forEach(k=>own.push(...cfg.sup[k]));
    return own.includes(me.u);
  }
  /* 这一格现在是不是开着、等人处理 */
  function isOpen(t,k){
    const c=cell(t,k); if(!c || !c.s || c.e) return false;
    if(k[0]==="s") return t.status==="open" && +k[1]===t.cur && !laneDriven(t,t.cur);
    return t.status==="open" || (t.status==="qclosed" && k[0]==="b");
  }

  /* 出库 / 扣款那条线：退货、报废的货要从仓库出去，从出库（b1）开始；返工 / 让步接收扣款没有货要出，直接从「确认数量金额」（b2）开始。
     来料退货一律扣款，报废没勾扣款的出库完就结束；别的来源是工厂内部的，不涉及扣款，报废只走出库（用户 2026-12-22） */
  const hasB=t=>["b1","b2"].some(k=>((t.lanes||{})[k]||{}).s);
  const needDebit=t=>!!((t.disp||{}).ret || ((t.steps[2]||{}).d||{}).claimOn);
  const debitOpen=t=>hasB(t) && !((t.lanes[needDebit(t)?"b4":"b1"]||{}).e);
  const engOwner=(t,cfg)=>rule(cfg,t).eng[0];
  const engOpen=t=>{ const c=cell(t,ENG); return !!(c && c.s && !c.e); };
  /* 谁能添加工艺处理：QC、管理员，以及现在轮到的那几格的负责人 / 代理人 / 品质负责人；已经添加、还没处理完的不能再加 */
  function mayEng(t,me){
    if(t.status!=="open" || engOpen(t)) return false;
    if(me.role==="admin"||me.role==="qc") return true;
    return ["s1","s2","s3","s4","s5"].concat(LANES).some(k=>isOpen(t,k)&&may(t,k,me));
  }

  /* ── 执行 ── */
  function setStatus(rec,log,st,at){
    rec.ncr.status=st;
    if(st==="closed"||st==="void"){ rec.locked=at; log(st==="closed"?"closed":"void0",0); }
    if(st==="qclosed") log("qclosed",0);
    if(st==="closed"||st==="qclosed") rec.ncr.log[rec.ncr.log.length-1].t=at;
  }
  /* 主流程走完了：工艺还没处理完就先不关；出库 / 扣款没走完是「品质关闭」，都完了才结案 */
  function settle(rec,log,at){
    const t=rec.ncr;
    if(!t.steps[4].e || engOpen(t)) return;
    /* 几条线并行、离线做的可能晚到：关单时间取各条线里最晚完成的那一刻，不会早于验证 */
    at=Math.max(at, t.steps[4].e, ...["b1","b4",ENG].map(k=>(cell(t,k)||{}).e||0));
    setStatus(rec, log, debitOpen(t) ? "qclosed" : "closed", at);
  }
  /* 附件是第几轮传的 */
  const fileR=f=>(f&&f.r)||1;
  const lotsKey=c=>JSON.stringify([(c.d||{}).lots||[], (c.d||{}).ng||""]);
  const lotsFull=t=>((((t.lanes||{}).a4||{}).d||{}).lots||[]).length>=3;
  /* 等检验员确认：满 3 批，或者解锁后重新确认（原来已经验证通过过，不用再等 3 批） */
  const a4Rdy=t=>lotsFull(t)||!!t.end0;
  function a4Done(rec,log,at){
    const t=rec.ncr, L=t.lanes;
    L.a4.e=at; t.steps[4].e=at;
    settle(rec,log,at);
  }
  function doStep(rec,op,cfg,me,log,at){
    const t=rec.ncr, n=t.cur, d=op.d||{}, c=t.steps[n-1], note=str(d.note);
    const done=x=>{ c.e=at; c.by=me.u; c.d=Object.assign({}, x, note?{note}:{}); };
    if(n===2){
      const qty=pos(d.qty); if(!d.tag || !qty) return "bad";
      const loc=LOCS.includes(d.loc)?d.loc:"loc1";
      done({ tag:true, loc, qty }); t.qty=qty;
      log("tag",2,{ loc }); if(note) log("note",2,{ t:note });
      t.cur=3; beginStep(t,cfg,3,at); return "";
    }
    if(n===3){
      const disp={ rework:pos(d.rework), conc:pos(d.conc), ret:isIqc(t)?pos(d.ret):0, scrap:pos(d.scrap) };
      if(Math.abs(disp.rework+disp.conc+disp.ret+disp.scrap-(t.qty||0))>1e-6) return "bad";
      /* 严重程度由评审负责人在这一步定（用户 2026-12-22），必选；开单时填的只是初判（自动开的单一律先按一般） */
      const sev=d.sev, sev0=t.sev; if(sev!=="major" && sev!=="minor") return "bad";
      const claimOn=isIqc(t)&&(disp.ret>0||!!d.claimOn), claim=claimOn?pos(d.claim):0;
      done(Object.assign({ claimOn, claim, sev }, disp)); t.disp=disp; t.claim=claim; t.sev=sev;
      log("rev",3,Object.assign({ disp:Object.assign({},disp), claim, sev }, sev0!==sev?{ sev0 }:{})); if(note) log("note",3,{ t:note });
      t.cur=4; beginStep(t,cfg,4,at);
      if(isIqc(t)) beginLane(t,cfg,"a1",at);
      const out=disp.ret||disp.scrap; if(out||claimOn) beginLane(t,cfg,out?"b1":"b2",at);
      return "";
    }
    if(n===4){
      /* 人机料法环测可以多选（用户 2026-12-22），按固定顺序存成数组 */
      const cat=CAUSES.filter(x=>[].concat(d.cat||[]).includes(x));
      const cause=str(d.cause), fix=str(d.fix); if(!cat.length || !cause || !fix) return "bad";
      done({ cat, cause, fix, due:str(d.due,10) });
      log("cause",4,{ c:cat, t:cause }); log("fix",4,{ t:fix, due:str(d.due,10) });
      t.cur=5; beginStep(t,cfg,5,at); return "";
    }
    if(n===5){
      if(d.ver==="no"){
        log("back4",5); if(note) log("note",5,{ t:note });
        c.e=0; c.s=0; c.by=""; c.d={ ver:"no" };
        t.cur=4; beginStep(t,cfg,4,at); return "";
      }
      if(engOpen(t)) return "eng";
      done({ ver:"ok" }); log("ver",5); if(note) log("note",5,{ t:note });
      settle(rec,log,at); return "";
    }
    return "bad";
  }
  function doLane(rec,op,cfg,me,log,at){
    const t=rec.ncr, L=t.lanes, k=op.key, c=L[k], d=op.d||{};
    if(k===ENG){
      const w=str(d.t); if(op.act!=="ok" || !w) return "bad";
      c.e=at; c.by=me.u; c.d=Object.assign({}, c.d, { t:w }); log(ENG,ENG,{ t:w });
      if(isIqc(t)) settle(rec,log,at);
      return "";
    }
    if(op.act==="nudge"){ if(k!=="a2") return "bad"; log("a2n",k); return ""; }
    if(op.act==="no" && k==="a4"){
      /* 满 3 批、检验员核对下来原来的问题还在：退回供应商重新回复 8D，第 4 步重开，批次以后从头数 */
      if(!a4Rdy(t)) return "bad";
      log("a4n",k); if(str(d.note)) log("note",k,{ t:str(d.note) });
      delete t.end0;      /* 解锁后判了无效：原来那次关单不算数，以后按新的日期 */
      ["a3","a4"].forEach(x=>{ L[x]=Object.assign(blankCell(),{ r:L[x].r||0 }); });
      t.steps[4]=Object.assign(blankCell(),{ r:t.steps[4].r||0 });
      t.cur=4; beginStep(t,cfg,4,at); beginLane(t,cfg,"a2",at); return "";
    }
    if(op.act==="no"){
      if(k!=="a3") return "bad";
      c.e=at; c.by=me.u; log("a3n",k);
      beginLane(t,cfg,"a2",at); L.a3=Object.assign(blankCell(),{ r:c.r||0 }); return "";
    }
    /* 8D 报告没传不能算收到（退回重写后要传新的，上一轮的不算）；效果验证由检验员确认（系统只数批，见 lots）：满 3 批记「验证通过」，没满记「人工确认」 */
    if(k==="a2" && !Object.keys(t.files||{}).some(s=>t.files[s].key==="a2" && fileR(t.files[s])===(c.r||1))) return "bad";
    if(k==="a4" && op.act!=="man") return "bad";
    const x = k==="b1" ? { q:pos(d.q) } : k==="b2" ? { q:pos(d.q), a:pos(d.a) } : k==="b3" ? { n:str(d.n,100), a:pos(d.a) } : k==="b4" ? { p:str(d.p,200) } : {};
    /* 数量、金额要大于 0，扣款单号必填（用户 2026-12-22） */
    if(("q" in x && !x.q) || ("a" in x && !x.a) || ("n" in x && !x.n)) return "bad";
    c.e=at; c.by=me.u; c.d=Object.assign({}, c.d, x);
    log(k==="a4"&&!lotsFull(t)?"a4m":k, k, Object.assign({},x)); if(k==="a4" && str(d.note)) log("note",k,{ t:str(d.note) });
    if(k==="a1") beginLane(t,cfg,"a2",at);
    if(k==="a2") beginLane(t,cfg,"a3",at);
    if(k==="a3"){ t.steps[3].e=at; t.steps[3].by=me.u; t.cur=5; beginStep(t,cfg,5,at); beginLane(t,cfg,"a4",at); }
    if(k==="a4") a4Done(rec,log,at);
    if(k==="b1"){ if(needDebit(t)) beginLane(t,cfg,"b2",at); else settle(rec,log,at); }
    if(k==="b2") beginLane(t,cfg,"b3",at);
    if(k==="b3") beginLane(t,cfg,"b4",at);
    if(k==="b4") settle(rec,log,at);
    return "";
  }
  function run(rec,t,op,cfg,me){
    const at0=+op.at||0;
    const log=(k,step,x)=>{ t.log.push({ t:at0, by:me.n||me.u||"", k, step, x:x||{} }); };
    const sys=(k,step,x)=>{ t.log.push({ t:at0, by:"", k, step, x:x||{} }); };
    if(op.k==="unlock"){
      if(me.role!=="admin") return "no";
      if(!rec.locked) return "same";
      if(t.status==="closed"||t.status==="void"){
        t.status = t.status==="void" ? "open" : (debitOpen(t) ? "qclosed" : "open");
        if(t.status==="open" && t.cur===5 && t.steps[4].e){
          /* 重新打开的是最后一步：再确认一次就能结案。来料单已数的批次留着，关单日期仍算原来那天（end0，用户 2026-12-22）；
             轮次加一，解锁之前没送到的旧操作不会算到这一轮 */
          if(isIqc(t)){ const a=t.lanes.a4; if(!t.end0 && t.log.some(l=>l.k==="closed"||l.k==="qclosed")) t.end0=Math.max(t.steps[4].e,(cell(t,ENG)||{}).e||0);
            a.e=0; a.by=""; a.r=(a.r||0)+1; t.steps[4].e=0; t.steps[4].r=(t.steps[4].r||0)+1; }
          else beginStep(t,cfg,5,at0);
        }
      }
      rec.locked=0; log("unlock",0); return "";
    }
    if(rec.locked || t.status==="void" || t.status==="closed") return "locked";
    if(op.k==="void"){
      if(me.role!=="admin") return "no";
      const w=str(op.w); if(!w) return "bad";
      t.voidWhy=w; log("void",0,{ w }); setStatus(rec,log,"void",at0); return "";
    }
    if(op.k==="cmt"){
      if(!mayCmt(t,me,cfg)) return "no";
      const w=str(op.w,500); if(!w) return "bad";
      log("cmt",0,{ t:w }); return "";
    }
    if(op.k==="file"){
      const f=op.f||{}, slot=String(op.slot||""), m=/^(p|nf)([sabe]\d)_[0-9a-z]+$/.exec(slot), k=m&&m[2];
      if(!k || !isKey(k) || slot.length>40) return "bad";
      if(!may(t,k,me)) return "no";
      t.files=t.files||{}; if(t.files[slot]) return "same";
      const cr=(cell(t,k)||{}).r||1, r=op.r>0&&op.r<cr ? Math.floor(op.r) : cr;      /* 记下是第几轮传的；上一轮传的晚到，仍算上一轮 */
      t.files[slot]={ n:str(f.n,200)||"file", key:k, by:me.u, at:at0, sz:pos(f.sz), img:m[1]==="p"?1:0, r };
      t.fseq=(t.fseq||0)+1; log("file",k,{ n:str(f.n,200) }); return "";
    }
    if(op.k==="delf"){
      const f=(t.files||{})[op.slot]; if(!f) return "same";
      if(!mayDel(t,f,me)) return "no";
      delete t.files[op.slot]; log("delf",f.key,{ n:f.n||"" }); return "";
    }
    if(op.k==="eng"){
      if(!mayEng(t,me)) return engOpen(t) ? "taken" : "no";
      const o=rule(cfg,t).eng, to=str(op.to,64)||o[0], w=str(op.w), old=cell(t,ENG); if(!to || !w) return "bad";
      if(((old&&old.r)||0)!==(+op.r||0)) return "taken";
      t.lanes=t.lanes||{}; const c=t.lanes[ENG]=old||blankCell();
      start(c, cfg.laneLim[ENG], [to, [o[1],o[0]].find(u=>u&&u!==to)], at0);      /* 当场换了人：原来的负责人当代理人 */
      c.d={ w, n:t.cur };      /* n = 在第几步加的，处理完以后留在那一步的卡片里 */
      log("eng",ENG,{ b:to, w }); return "";
    }
    /* 下面几种都针对一个开着的格子 */
    const k = op.k==="step" ? "s"+op.step : op.k==="lots" ? "a4" : String(op.key||"");
    if(!isKey(k)) return "bad";
    if(op.k==="lane" && k!==ENG && !LANES.includes(k)) return "bad";
    const c=cell(t,k);
    if(!isOpen(t,k) || (c.r||0)!==(+op.r||0)) return "taken";
    if(op.k!=="re" && !may(t,k,me)) return "no";      /* 改派有自己的判断（见下） */
    const at=Math.max(at0, c.s||0);      /* 两台设备的钟差几秒：完成时间不早于开始时间 */
    if(op.k==="step") return doStep(rec,op,cfg,me,log,at);
    if(op.k==="lane") return doLane(rec,op,cfg,me,log,at);
    if(op.k==="lots"){
      /* 系统只数批：连续 3 批合格 → 待确认，由检验员核对原来的问题没有再出现、点「验证通过」才关单
         （用户 2026-12-22，原来是自动打勾）；中间一批不合格从头数，待确认期间来了不合格的也一样 */
      const lots=(Array.isArray(op.lots)?op.lots:[]).slice(0,3).map(x=>str(x,64)), l=Array.isArray(op.l)?op.l:[];
      const prev=(c.d||{}).lots||[], ng=str(op.ng,64), png=(c.d||{}).ng||"";      /* ng = 最近一批不合格的记录 id */
      if(JSON.stringify(lots)===JSON.stringify(prev) && ng===png) return "same";
      /* 几台设备都在数：提交的人是在旧的数上算的（from 对不上）→ 不收，等他同步到最新再数，不然 2/3、3/3 来回改 */
      if(op.from!=null && op.from!==lotsKey(c)) return "same";
      c.d=Object.assign({}, c.d, { lots, ng });
      const cut=lots.length<prev.length || (ng!==png && prev.length>0);
      /* 新来了不合格批 / 已经数过的批次后来被改过、删掉：两种写法，别把后一种说成来了不合格批 */
      if(cut) sys(ng&&ng!==png ? "lotng" : "lotre","a4",ng&&ng!==png ? { l:str(op.nl,40) } : {});
      lots.forEach((id,i)=>{ if(prev[i]!==id) sys("lot","a4",{ l:str(l[i],40)||id, n:i+1 }); });
      if(lots.length>=3 && (prev.length<3 || cut)) sys("a4w","a4");
      return "";
    }
    if(op.k==="re"){
      if(qcKey(t,k)) return "bad";
      if(me.role!=="admin" && !isOwner(c,me)) return "no";
      const to=str(op.to,64), w=str(op.w); if(!to || !w || to===c.who) return "bad";
      const from=c.who; c.dep = c.dep===to ? from : (c.dep||from); c.who=to;
      log("re",k,{ k, a:from, b:to, w }); return "";
    }
    return "bad";
  }
  /* rec: { locked, ncr }。操作编号记在它写的第一条日志上（o），同一个操作重发不会执行两次 */
  function apply(rec,op,cfg,me){
    const t=rec&&rec.ncr;
    if(!t || !Array.isArray(t.steps) || !op || typeof op.id!=="string" || !/^[A-Za-z0-9_-]{1,64}$/.test(op.id)) return "bad";
    t.log=t.log||[];
    if(t.log.some(l=>l.o===op.id)) return "dup";
    const n0=t.log.length, why=run(rec,t,op,cfg,me);
    if(!why && t.log.length>n0) t.log[n0].o=op.id;
    return why;
  }
  return { cfgNorm, blankCell, cell, hasB, needDebit, lotsFull, a4Rdy, lotsKey, noDay, make, may, mayDel, fileR, mayCmt, mayEng, engOwner, isOpen, apply };
})();
/*==ncr-flow:end==*/
export { NCF };
