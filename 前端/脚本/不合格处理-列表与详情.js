/* ── 画界面 ─────────────────────────────────────────────────────────── */
function ncPaintBar(){
  const tabs=[["list","list"],["dash","bars"],["set","gear"]];
  $("#ncbrand").textContent=ncT("ncr");
  /* 只画一次、之后只切 .cur：滑块（segInit 插的 .seg-ind）也在这里面，整段重写会把它冲掉 */
  const nav=$("#ncseg");
  if(!nav.querySelector("[data-nctab]")) nav.insertAdjacentHTML("beforeend", tabs.map(([k,ic])=>'<button type="button" data-nctab="'+k+'">'+
    '<svg class="q-tic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+NC_IC[ic]+'</svg>'+esc(ncT(k))+'</button>').join(""));
  const on=NC_VIEW==="det" ? "list" : NC_VIEW;
  nav.querySelectorAll("[data-nctab]").forEach(b=>b.classList.toggle("cur", b.dataset.nctab===on));
}
let NC_MARK="";                /* 记录表里选中的那一行（重画后高亮还在）*/
let NC_LTOP={f:"",y:0};      /* 记录表滚到哪了：同步重画、看完单子返回都停在原处，换了筛选才回到顶 */
function ncRender(){
  if($("#ncr").hidden) return;
  ncPaintBar();
  const body=$("#ncbody"), lw=body.querySelector(".nc-lw"); if(lw && lw.offsetParent) NC_LTOP.y=lw.scrollTop;
  if(NC_VIEW==="det" && NC) body.innerHTML=ncDetHtml();
  else if(NC_VIEW==="dash") body.innerHTML=ncDashHtml();
  else if(NC_VIEW==="set") body.innerHTML=ncSetHtml();
  else {
    NC_VIEW="list"; body.innerHTML=ncListHtml(); recFit();
    const f=JSON.stringify(NC_F), w=body.querySelector(".nc-lw");
    if(NC_LTOP.f!==f) NC_LTOP={f,y:0};
    if(w) w.scrollTop=NC_LTOP.y;
  }
  if(NC_VIEW==="dash"){ ncMonDraw(); ncRingDraw(); } else NC_MONSIG=NC_RINGSIG="";
}

/* 列表上的小零件 */
function ncMini(t){
  let bars=""; for(let n=1;n<=5;n++) bars+='<i class="'+(t.status==="void" ? "" : "nc-"+ncStepCls(t,n))+'"></i>';
  if(t.status==="void") return '<div class="nc-mini"><div class="nc-mbars">'+bars+'</div><div class="nc-mlb">'+esc(ncT("voided"))+'</div></div>';
  if(t.status==="closed") return '<div class="nc-mini nc-mdone"><div class="nc-mbars">'+bars+'</div><div class="nc-mlb">'+esc(ncT("done5"))+' · '+esc(ncDur(ncTotal(t)))+'</div></div>';
  if(t.status==="qclosed") return '<div class="nc-mini nc-mdone"><div class="nc-mbars">'+bars+'</div><div class="nc-mlb">'+esc(ncT("qdone"))+' · <span class="nc-am">'+esc(ncDebitTx(t))+'</span></div></div>';
  return '<div class="nc-mini"><div class="nc-mbars">'+bars+'</div><div class="nc-mlb"><b>'+t.cur+'/5</b>'+esc(ncStepName(t,t.cur))+(t.cur===5&&ncA4Rdy(t)?' · <span class="nc-am">'+esc(ncT("a4wait"))+'</span>':'')+(ncEngOpen(t)?' · <span class="nc-am">'+esc(ncT("e1"))+'</span>':'')+(ncHasB(t)?' · <span class="nc-am">'+esc(ncDebitTx(t))+'</span>':'')+'</div></div>';
}
function ncElCell(t){
  const b=ncLateB(t);
  if(t.status!=="open" && !b) return '<span class="nc-el">—</span>';
  let c;
  if(b) c=t.lanes[b];
  else if(ncLaneDrivenStep(t,t.cur)){
    const k=NC_LANE_A.find(k=>t.lanes&&t.lanes[k]&&t.lanes[k].s&&!t.lanes[k].e);
    if(!k && !ncEngOpen(t)) return '<span class="nc-el">—</span>';
    if(k==="a4") return '<span class="nc-el">'+(((t.lanes.a4.d||{}).lots||[]).length)+'/3<small>'+esc(ncT(ncA4Rdy(t)?"a4wait":"a4"))+'</small></span>';
    c=t.lanes[k||"e1"];
    if(!ncLate(c) && ncLate(ncStep4(t))) c=ncStep4(t);      /* 小步没超、整步超了：显示整步的，不然整行标红却看不出超了多少 */
  } else c=t.steps[t.cur-1];
  if(!c || !c.s) return '<span class="nc-el">—</span>';
  const el=Date.now()-c.s, lim=(c.lim||0)*NC_H, late=lim && el>lim;
  return '<span class="nc-el'+(late?' nc-late':'')+'">'+esc(ncDur(el))+'<small>'+esc((b?ncLaneNm(t,b)+" · ":"")+(late ? ncT("over",{h:ncDur(el-lim)}) : lim ? ncT("limit",{h:ncLimTx(c.lim)}) : ""))+'</small></span>';
}
const ncSrcTag=t=>'<span class="nc-tag'+(t.src==="iqc"?' nc-blue':'')+'">'+esc(ncT("src_"+(NCT["src_"+t.src]?t.src:"other")))+'</span>';
const ncOkSrc=t=>/^(open|qclosed)$/.test(t.status) && !!t.srcId && NC_SRC_OK.has(t.srcId);
const ncSrcChg=t=>/^(open|qclosed)$/.test(t.status) && !!t.auto && !ncOkSrc(t) && NC_SRC_CHG.get(t.srcId) || "";
const ncOkTag=t=>ncOkSrc(t) || ncSrcChg(t) ? ' <span class="nc-tag nc-blue">'+esc(ncT(ncOkSrc(t) ? "srcOkT" : ncSrcChg(t)==="gone" ? "srcDelT" : "srcChgT"))+'</span>' : '';
const ncSevTag=t=>t.sev==="major" ? '<span class="nc-tag nc-red">'+esc(ncT("sev_major"))+'</span>' : '';
function ncOwnerHtml(t){
  const o=ncCurOwner(t); if(!o) return "—";
  return (o.who ? esc(ncName(o.who)) : (o.job==="sys" ? esc(ncT("sys")) : '<span class="nc-sub0">—</span>'))+' <span class="nc-sub">'+esc(ncJobName(o.job))+'</span>';
}
function ncFiltered(){
  const q=NC_F.q.trim().toLowerCase(), [from,to]=ncRangeWin(NC_F.range,NC_F.date);
  return NC_ALL.filter(r=>{
    const t=r.ncr;
    if(NC_F.src && (t.src!==NC_F.src)) return false;
    if((t.at||0)<from || (t.at||0)>=to) return false;
    if(NC_F.mine){ if(!ncMine(t)) return false; }
    else if(NC_F.st!=="all" && t.status!==NC_F.st) return false;
    if(NC_F.step && String(t.cur)!==NC_F.step) return false;
    if(q && ![t.no,t.model,t.def,t.where,t.proc].concat(LANG==="zh"?[]:[ncDefTx(t),tr(t.where||""),tr(t.proc||""),ncProcTx(t)]).join(" ").toLowerCase().includes(q)) return false;
    return true;
  }).sort((a,b)=>{
    const rk=x=>({open:0,qclosed:1,closed:2,void:3})[x.ncr.status]||0;
    if(rk(a)!==rk(b)) return rk(a)-rk(b);
    if(a.ncr.status==="open"){ const la=ncTLate(a.ncr), lb=ncTLate(b.ncr); if(la!==lb) return la?-1:1; return (a.ncr.at||0)-(b.ncr.at||0); }
    return (b.ncr.at||0)-(a.ncr.at||0);
  });
}
function ncListHtml(){
  const rows=ncFiltered();
  const mine=NC_ALL.filter(r=>ncMine(r.ncr)).length;
  const tbl='<div class="nc-tw nc-lw"><table class="nc-t"><thead><tr><th class="nc-seq">'+esc(ncT("th_seq"))+'</th><th>'+esc(ncT("th_id"))+'</th><th>'+esc(ncT("th_where"))+'</th><th>'+esc(ncT("th_model"))+'</th><th>'+esc(ncT("th_def"))+'</th><th class="nc-num">'+esc(ncT("th_qty"))+'</th><th>'+esc(ncT("th_prog"))+'</th><th>'+esc(ncT("th_el"))+'</th><th>'+esc(ncT("th_who"))+'</th></tr></thead><tbody>'+
    (rows.length ? rows.map((r,i)=>{ const t=r.ncr;
      return '<tr class="nc-row'+(ncTLate(t)?' nc-rlate':'')+(NC_MARK===r.id?' nc-cur':'')+'" data-row="'+esc(r.id)+'"><td class="nc-seq">'+(i+1)+'</td><td><span class="nc-id">'+esc(ncNo(t))+(ncMine(t)?' <span class="nc-me" title="'+esc(ncT("kMine"))+'"></span>':'')+'</span><span class="nc-sub">'+ncSrcTag(t)+' '+ncFmtT(t.at)+'</span></td>'+
        '<td>'+esc(t.where?tr(t.where):"—")+'<span class="nc-sub">'+esc(t.proc?ncProcTx(t):"")+'</span></td><td>'+esc(t.model||"—")+'</td>'+
        '<td class="nc-def">'+esc(ncDefTx(t)||"—")+' '+ncSevTag(t)+ncOkTag(t)+(t.status==="open"&&ncTEsc(t)?' <span class="nc-tag nc-red">'+ncSvg("tri",2)+esc(ncT("escTag"))+'</span>':'')+'</td>'+
        '<td class="nc-num">'+(t.qty||"—")+'</td><td>'+ncMini(t)+'</td><td>'+ncElCell(t)+'</td><td>'+ncOwnerHtml(t)+'</td></tr>'; }).join("")
      : '<tr><td colspan="9" class="nc-empty">'+esc(ncT("empty"))+'</td></tr>')+'</tbody></table></div>';
  const cards='<div class="nc-cards">'+(rows.length ? rows.map((r,i)=>{ const t=r.ncr;
    return '<button type="button" class="nc-mc'+(ncTLate(t)?' nc-rlate':'')+'" data-ncopen="'+esc(r.id)+'"><span class="nc-mtop"><span class="nc-seq">'+(i+1)+'</span><span class="nc-id">'+esc(ncNo(t))+(ncMine(t)?' <span class="nc-me"></span>':'')+'</span>'+ncSrcTag(t)+ncSevTag(t)+ncElCell(t)+'</span>'+
      '<span class="nc-mdf">'+esc(ncDefTx(t)||"—")+(t.qty?' · '+t.qty+' '+esc(ncT("pcs")):'')+ncOkTag(t)+'</span><span class="nc-mmeta">'+esc([t.where?tr(t.where):"",t.proc?ncProcTx(t):"",t.model].filter(Boolean).join(" · "))+'</span>'+ncMini(t)+'</button>'; }).join("")
    : '<div class="nc-card nc-empty">'+esc(ncT("empty"))+'</div>')+'</div>';
  const canNew=isAdmin()||ROLE==="qc";
  return '<div class="nc-wrap nc-lwrap">'+
    '<section class="nc-card"><div class="nc-head nc-lhead"><h2>'+esc(ncT("ncr"))+'<small>'+rows.length+' '+esc(ncT("zhang"))+'</small></h2>'+
    /* 按钮紧跟标题，跟其他板块的记录表一样（用户 2026-12-22） */
    (canNew?'<button type="button" class="recnew" data-ncact="new">'+esc(ncT("newNcr"))+'</button>':'')+(isAdmin()?'<button type="button" class="recbtn" data-ncact="csv">'+esc(ncT("exportCsv"))+'</button>':'')+'</div>'+
    '<div class="nc-bar"><label class="nc-f"><span>'+esc(ncT("f_src"))+'</span><select id="ncfsrc">'+[["","all"]].concat(NC_SRC_ALL.map(k=>[k,"src_"+k])).map(o=>'<option value="'+o[0]+'"'+(NC_F.src===o[0]?' selected':'')+'>'+esc(ncT(o[1]))+'</option>').join("")+'</select></label><label class="nc-f"><span>'+esc(tr("范围"))+'</span><select id="ncfrange">'+NC_RANGES.map(o=>'<option value="'+o[0]+'"'+(NC_F.range===o[0]?' selected':'')+'>'+esc(tr(o[1]))+'</option>').join("")+'</select></label>'+
    '<label class="nc-f"><span>'+esc(ncT("f_open"))+'</span><input type="date" id="ncfdate" value="'+esc(NC_F.date||toDateInput(today()))+'"></label><label class="nc-f"><span>'+esc(ncT("status"))+'</span><select id="ncfst"'+(NC_F.mine?' disabled':'')+'>'+["open","qclosed","closed","void","all"].map(s=>'<option value="'+s+'"'+(NC_F.st===s?' selected':'')+'>'+esc(ncT("st_"+s))+'</option>').join("")+'</select></label>'+
    '<label class="nc-f"><span>'+esc(ncT("curStep"))+'</span><select id="ncfstep"><option value="">'+esc(ncT("all"))+'</option>'+[1,2,3,4,5].map(i=>'<option value="'+i+'"'+(NC_F.step===String(i)?' selected':'')+'>'+i+' '+esc(ncT("s"+i))+'</option>').join("")+'</select></label>'+
    '<label class="nc-f nc-wide"><span>'+esc(ncT("search"))+'</span><input id="ncfq" type="search" placeholder="'+esc(ncT("searchPh"))+'" value="'+esc(NC_F.q)+'" autocomplete="off"></label>'+
    /* 「只看待我处理」跟「清除筛选」固定在第二行，屏幕多宽都不挤进上面那排（用户 2026-12-22） */
    '<div class="nc-bar2">'+(WHO?'<label class="nc-chk'+(NC_F.mine?' nc-on':'')+'"><input type="checkbox" id="ncfmine"'+(NC_F.mine?' checked':'')+'>'+esc(ncT("onlyMine"))+(mine?'<b class="nc-cnt">'+mine+'</b>':'')+'</label>':'')+'<button type="button" class="recbtn" data-ncact="clr">'+esc(tr("清除筛选"))+'</button></div></div>'+
    tbl+cards+'</section></div>';
}
/* 真正结案的那一刻（「全部结案」后面的用时） */
const ncEndAt=t=>{ const L=(t.log||[]).filter(x=>x.k==="closed"), l=t.end0&&L.find(x=>x.t>=t.end0)||L.pop(); return l?l.t:(t.steps[4].e||0); };      /* 来料单解锁后重新确认的，仍算原来那天（end0，用户 2026-12-22） */
/* 统计用的关单时间，没关的回 0。来料单固定算品质关单那天，扣款拖多久都不变（用户 2026-12-22）—— 原来扣款走完会改算到
   那个月，已经报出去的数会变；有工艺处理的，工艺做完才算品质关单。工厂内部的单要等报废出库、真正结案才算 */
const ncEngLate=t=>{ const e=((t.lanes||{}).e1||{}).e||0; return t.end0 && e>t.end0 ? 0 : e; };      /* 结案后才加的工艺处理不改原来的日期 */
function ncClosedAt(t){ if(t.status!=="closed" && !(t.status==="qclosed" && ncIsIqc(t))) return 0; return ncIsIqc(t) ? Math.max(t.end0||t.steps[4].e||0, ncEngLate(t)) : ncEndAt(t); }

/* 日志文字 */
/* 原因分类：一张单可以有几个（数组）；早先存的单个值也认 */
const ncCats=v=>NC_CAUSES.filter(c=>[].concat(v||[]).includes(c));
const ncCauseName=v=>ncCats(v).map(c=>ncT("c_"+c)).join(LATIN?", ":"、") || "—";
const ncDispTx=(d,claim)=>["rework","conc","ret","scrap"].filter(k=>d&&d[k]).map(k=>ncT("d_"+k)+" "+d[k]).join(" · ")+(claim?" · "+ncT("claim")+" "+ncUsd(claim):"");
function ncLogText(l){
  const x=l.x||{};
  switch(l.k){
    case "reg": return esc(ncT("L_reg",{w:x.w || (x.p!=null ? ncT("L_reopen",{n:ncNoOf(NC&&NC.ncr.prev,x.p)}) : x.a ? ncT("L_auto") : ncT("L_manual"))}));
    case "tag": return esc(ncT("L_tag",{loc:ncT(x.loc||"loc1")}));
    case "rev": return esc(ncT("L_rev",{d:ncDispTx(x.disp,x.claim)})+(x.sev ? " · "+ncT("sev")+(LATIN?": ":"：")+(x.sev0?ncT("sev_"+x.sev0)+" → ":"")+ncT("sev_"+x.sev) : ""));
    case "cause": return esc(ncT("L_cause",{c:ncCauseName(x.c),t:x.t||""}));
    case "fix": return esc(ncT("L_fix",{t:x.t||""})+(x.due ? " · "+ncT("due")+" "+x.due : ""));
    case "note": return esc(ncT("L_note",{t:x.t||""}));
    case "cmt": return '<span class="nc-cmtx">'+esc(ncT("L_cmt",{t:x.t||""}))+'</span>';
    case "file": return esc(ncT("L_file",{n:x.n||""}));
    case "delf": return esc(ncT("L_delf",{n:x.n||""}));
    case "re": return esc(ncT("L_re",{s:x.k&&NC ? ncCellName(NC.ncr,x.k) : (x.s||""),a:ncName(x.a)||"—",b:ncName(x.b)||"—",w:x.w||""}));
    case "eng": return esc(ncT("L_eng",{b:ncName(x.b)||"—",w:x.w||""}));
    case "e1": return esc(ncT("L_e1",{t:x.t||""}));
    case "void": return esc(ncT("L_void",{w:x.w||""}));
    case "void0": return "";
    case "lot": return esc(ncT("L_lot",{l:x.l||"",n:x.n||""}));
    case "lotng": return esc(ncT("L_lotng",{l:x.l||""}));
    case "b1": return esc(ncT("L_b1",{q:x.q||0,d:(NC&&NC.ncr&&ncOutNames(NC.ncr))||ncT("d_ret")}));
    case "qclosed": return esc(ncT(NC && NC.ncr && !NCF.needDebit(NC.ncr) ? "L_qclosed2" : "L_qclosed"));
    case "b2": return esc(ncT("L_b2",{q:x.q||0,a:ncUsd(x.a)}));
    case "b3": return esc(ncT("L_b3",{n:x.n||"",a:ncUsd(x.a)}));
    case "b4": return esc(ncT("L_b4",{p:x.p||""}));
    default: return NCT["L_"+l.k] ? esc(ncT("L_"+l.k)) : esc(l.k);
  }
}
const NC_LOG_IC={reg:"doc",tag:"tag",rev:"gavel",cause:"search",fix:"pen",ver:"shield",back4:"tri",file:"clip",delf:"x",re:"swap",void:"x",a1:"mail",a2:"doc",a2n:"bell",a3:"shield",a3n:"tri",a4:"check",a4m:"check",a4w:"bell",a4n:"tri",lot:"check",lotng:"tri",lotre:"swap",b1:"truck",b2:"calc",b3:"coin",b4:"coin",closed:"check",qclosed:"check",note:"pen",eng:"eng",e1:"check",unlock:"lock"};
function ncLogLi(l){
  const tx=ncLogText(l); if(!tx) return "";
  const bad=/^(back4|a3n|a4n|lotng|void)$/.test(l.k);
  return '<li class="'+(bad?"nc-lbad":"")+'"><span class="nc-li">'+ncSvg(NC_LOG_IC[l.k]||"doc",1.6)+'</span><span class="nc-ltx">'+tx+'<small>'+esc(l.by||ncT("sys"))+'</small></span><time class="nc-ltt">'+ncFmtT(l.t)+ncRecv(l)+'</time></li>';
}
/* 离线做的、联网后才到的：把服务器收到的时间也写出来 */
const ncRecv=l=>l.rt ? '<small>'+esc(ncT("recvAt",{t:ncFmtT(l.rt)}))+'</small>' : '';

/* ── 详情 ── */
/* 进行中那一步的进度圈：走了时限的几成（至少露一小段，看得出是进行中） */
function ncRing(frac){
  const C=2*Math.PI*19.5;
  return '<svg class="nc-ring" viewBox="0 0 42 42" aria-hidden="true"><circle class="nc-rbg" cx="21" cy="21" r="19.5"/><circle class="nc-rfg" cx="21" cy="21" r="19.5" stroke-dasharray="'+(C*Math.min(1,Math.max(.08,frac))).toFixed(1)+' '+C.toFixed(1)+'"/></svg>';
}
/* 供应商跟进每一步走了几成：效果验证数批，月底付款从开始算到当月月底，其他按各自时限 */
function ncLaneFrac(k,c,now){
  if(k==="a4") return ((c.d||{}).lots||[]).length/3;
  const s=new Date(c.s), all=c.lim ? c.lim*NC_H : k==="b4" ? +new Date(s.getFullYear(),s.getMonth()+1,1)-c.s : 0;
  return all ? (now-c.s)/all : 0;
}
function ncStepper(t){
  return '<div class="nc-steps" role="tablist">'+t.steps.map((s,i)=>{
    const n=i+1, cls=ncStepCls(t,n), sel=(typeof NC_SEL==="number" ? NC_SEL : t.cur)===n;
    let inner, tm="";
    if(cls==="d"){ inner=ncSvg("check",2.2); tm=s.s&&s.e?ncDurS(s.e-s.s):""; }
    else if(cls==="c"||cls==="x"){
      const el=s.s?Date.now()-s.s:0, lim=(s.lim||0)*NC_H;
      const frac = n===5&&ncIsIqc(t) ? (((t.lanes&&t.lanes.a4&&t.lanes.a4.d||{}).lots||[]).length/3) : lim ? Math.min(1,el/lim) : .1;
      inner=ncRing(cls==="x"?1:frac)+'<span class="nc-dn">'+n+'</span>';
      tm=s.s?ncDurS(el):"";
    } else inner=ncSvg(NC_STEP_IC[i],1.6);
    const limT = ncIsIqc(t)&&n===5 ? "3 "+ncT("lots") : s.lim ? ncT("limit",{h:ncLimTx(s.lim)}) : ncT("limit",{h:ncLimTx(ncIsIqc(t)&&n===4 ? NCCFG.laneLim.a1+NCCFG.laneLim.a2+NCCFG.laneLim.a3 : NCCFG.lim[i])});
    return '<button type="button" class="nc-st nc-'+cls+(sel?' nc-sel':'')+'" data-ncstep="'+n+'" role="tab" aria-selected="'+sel+'"><span class="nc-dot">'+inner+'</span><span class="nc-nm">'+esc(ncStepName(t,n))+'</span>'+
      (tm?'<span class="nc-tm">'+tm+'</span>':'')+'<span class="nc-lim">'+esc(limT)+'</span></button>';
  }).join("")+'</div>';
}
const ncDraft=key=>NC_DRAFT[NC.id+"|"+key]||(NC_DRAFT[NC.id+"|"+key]={});
function ncStepForm(t,n){
  const d=ncDraft("s"+n);
  if(n===2) return '<div class="nc-form" data-ncform="s2"><div class="nc-grid2">'+
    '<label class="nc-chk'+(d.tag?' nc-on':'')+'"><input type="checkbox" data-nd="tag"'+(d.tag?' checked':'')+'>'+esc(ncT("isoTag"))+'</label>'+
    '<label class="nc-fld"><span>'+esc(ncT("isoLoc"))+'</span><select class="nc-in" data-nd="loc">'+["loc1","loc2","loc3"].map(k=>'<option value="'+k+'"'+((d.loc||"loc1")===k?' selected':'')+'>'+esc(ncT(k))+'</option>').join("")+'</select></label>'+
    '<label class="nc-fld"><span>'+esc(ncT("f_qty"))+'</span><input class="nc-in" type="number" min="0" step="any" inputmode="decimal" data-nd="qty" value="'+esc(d.qty!=null?d.qty:(t.qty||""))+'"></label></div>'+
    '<label class="nc-fld"><span>'+esc(ncT("note"))+'</span><textarea data-nd="note">'+esc(d.note||"")+'</textarea></label></div>';
  if(n===3){
    const keys=["rework","conc","ret","scrap"], sum=ncSum(keys.map(k=>d[k])), must=ncNum(d.ret)>0;      /* 来料退货必须扣款（用户 2026-12-22）：填了退货数量就勾上、不能取消 */
    return '<div class="nc-form" data-ncform="s3"><div class="nc-lbl">'+esc(ncT("sev"))+'</div><div class="nc-radios">'+["minor","major"].map(v=>'<label><input type="radio" name="ncsev" data-nd="sev" value="'+v+'"'+(d.sev===v?' checked':'')+'>'+esc(ncT("sev_"+v))+'</label>').join("")+'</div><div class="nc-lbl">'+esc(ncT("dispT"))+'</div><div class="nc-grid4">'+keys.map(k=>{
      const off=k==="ret" && !ncIsIqc(t);
      return '<label class="nc-disp'+(off?' nc-off':'')+'"><span>'+esc(ncT("d_"+k))+'</span><input class="nc-in" type="number" min="0" step="any" inputmode="decimal" data-nd="'+k+'" value="'+esc(d[k]||"")+'" placeholder="0"'+(off?' disabled':'')+'><small>'+esc(off?ncT("retOnly"):k==="conc"?ncT("concNeed"):"")+'</small></label>';
    }).join("")+'</div><div class="nc-sum '+(ncEq(sum,t.qty||0)?'nc-ok':sum?'nc-no':'')+'" data-ncsum>'+ncT("sumIs",{a:'<b>'+sum+'</b>',b:'<b>'+(t.qty||0)+'</b>'})+'</div>'+
      (ncIsIqc(t) ? '<div class="nc-grid2"><label class="nc-chk'+(d.claimOn||must?' nc-on':'')+(must?' nc-fix':'')+'"><input type="checkbox" data-nd="claimOn"'+(d.claimOn||must?' checked':'')+(must?' disabled':'')+'>'+esc(ncT("claim"))+'</label>'+
        '<label class="nc-fld"><span>'+esc(ncT("claimAmt"))+'</span><input class="nc-in" type="text" inputmode="decimal" autocomplete="off" data-nd="claim" value="'+esc(d.claim||"")+'" placeholder="0"></label></div>' : '')+
      '<label class="nc-fld"><span>'+esc(ncT("note"))+'</span><textarea data-nd="note">'+esc(d.note||"")+'</textarea></label></div>';
  }
  if(n===4) return '<div class="nc-form" data-ncform="s4"><div class="nc-lbl">'+esc(ncT("causeCat"))+'</div><div class="nc-radios nc-cats">'+
    NC_CAUSES.map(c=>'<label><input type="checkbox" data-ncat="'+c+'"'+(ncCats(d.cat).includes(c)?' checked':'')+'>'+esc(ncCauseName(c))+'</label>').join("")+'</div>'+
    '<label class="nc-fld"><span>'+esc(ncT("causeTx"))+'</span><textarea data-nd="cause">'+esc(d.cause||"")+'</textarea></label>'+
    '<label class="nc-fld"><span>'+esc(ncT("fixTx"))+'</span><textarea data-nd="fix">'+esc(d.fix||"")+'</textarea></label>'+
    '<div class="nc-grid2"><label class="nc-fld"><span>'+esc(ncT("due"))+'</span><input class="nc-in" type="date" data-nd="due" value="'+esc(d.due||ncFmtD(Date.now()+3*86400e3))+'"></label></div></div>';
  if(n===5) return '<div class="nc-form" data-ncform="s5"><div class="nc-lbl">'+esc(ncT("verRes"))+'</div><div class="nc-radios">'+
    '<label><input type="radio" name="ncver" data-nd="ver" value="ok"'+(d.ver!=="no"?' checked':'')+'>'+esc(ncT("verOk"))+'</label>'+
    '<label><input type="radio" name="ncver" data-nd="ver" value="no"'+(d.ver==="no"?' checked':'')+'>'+esc(ncT("verNo"))+'</label></div>'+
    '<label class="nc-fld"><span>'+esc(ncT("note"))+'</span><textarea data-nd="note">'+esc(d.note||"")+'</textarea></label></div>';
  return "";
}
function ncOwnerLine(t,key){
  const c=ncCell(t,key), job=ncCellJob(t,key);
  if(ncAnyQc(t,key) || (key==="s2" && ncNoOwner(c))) return esc(ncJobName("qc"))+(t.by&&t.by.n&&key!=="s1"?' · '+esc(ncT("f_by"))+' '+esc(t.by.n):'');
  if(job==="sys") return esc(ncT("job_sys"));
  return (c&&c.who ? esc(ncName(c.who))+' · ' : '')+esc(ncJobName(job))+(c&&c.dep?' · '+esc(ncT("deputy"))+' '+esc(ncName(c.dep)):'');
}
function ncEscLine(t,key){
  const c=ncCell(t,key); if(!c || !c.s || c.e || !c.lim) return "";
  if(ncEsc(c)) return '<div class="nc-esc nc-escbad">'+ncSvg("tri",1.8)+esc(ncT(NCCFG.mgr?"autoEsc":"autoEsc0",{n:NCCFG.escX}))+(NCCFG.mgr?' · '+esc(ncName(NCCFG.mgr)):'')+'</div>';
  if(ncLate(c)) return '<div class="nc-esc nc-escbad">'+ncSvg("bell",1.8)+esc(c.dep?ncT("remindDep",{p:ncName(c.dep)}):ncT("kLate"))+'</div>';
  return "";
}
/* 这一步在等谁。来料第 4 / 5 步看 8D 那条线走到哪一格 */
function ncWaitTx(t,n){
  if(!ncLaneDrivenStep(t,n)) return ncT("waiting",{r:ncJobName(ncStepJob(t,n))});
  const k=NC_LANE_A.find(k=>{ const c=(t.lanes||{})[k]; return c && c.s && !c.e; });
  if(!k) return ncEngOpen(t) ? ncT("e1")+" · "+ncT("waiting",{r:ncJobName("eng")}) : ncStepName(t,n);
  if(k==="a4" && ncA4Rdy(t)) return ncT("a4wait")+" · "+ncT("waiting",{r:ncJobName("qc")});
  return k==="a4" ? ncT("a4")+" "+(((t.lanes.a4.d||{}).lots||[]).length)+"/3" : ncT(k)+" · "+ncT("waiting",{r:ncJobName(NC_LANE_JOB[k])});
}
function ncStepPanel(t){
  const n=typeof NC_SEL==="number" ? NC_SEL : Math.min(t.cur,5), s=t.steps[n-1], cls=ncStepCls(t,n), key="s"+n;
  const tm = s.s ? (s.e ? ncDur(s.e-s.s) : ncDur(Date.now()-s.s)) : "";
  const late=!s.e && ncLate(s);
  const logs=(t.log||[]).filter(l=>String(l.step)===String(n) || (n===4&&ncIsIqc(t)&&/^a/.test(String(l.step))) || (n===5&&ncIsIqc(t)&&l.step==="a4"));
  let body='<ul class="nc-log">'+logs.map(ncLogLi).join("")+
    (cls==="c"||cls==="x" ? '<li class="nc-lwait"><span class="nc-li"><span class="nc-spin"></span></span><span class="nc-ltx">'+esc(ncWaitTx(t,n))+'</span><span></span></li>' : '')+
    (cls==="p" ? '<li class="nc-lwait"><span class="nc-li"></span><span class="nc-ltx">'+esc(ncT("notStarted"))+'</span><span></span></li>' : '')+'</ul>';
  body+=ncEngBox(t,n);
  const canDo=ncCanCell(t,key);
  const a4do=n===5 && ncA4Rdy(t) && ncCanCell(t,"a4");
  if(a4do) body+='<div class="nc-form" data-ncform="a4"><label class="nc-fld"><span>'+esc(ncT("note"))+'</span><textarea data-nd="note">'+esc(ncDraft("a4").note||"")+'</textarea></label></div>';
  if(canDo && n>=2) body+=ncStepForm(t,n);
  else if((cls==="c"||cls==="x") && !ncLaneDrivenStep(t,n) && !s.who && !s.dep && ncStepJob(t,n)!=="qc") body+='<p class="nc-note">'+esc(ncT("noOwner"))+'</p>';
  if(s.s) body+='<div data-ncfbox="'+key+'">'+ncFilesHtml(t,key)+'</div>';
  if(cls==="c"||cls==="x") body+=ncEscLine(t,key);
  return '<section class="nc-card nc-sd"><div class="nc-sdtop"><b>'+n+' · '+esc(ncStepName(t,n))+'</b><span class="nc-who">'+ncOwnerLine(t,key)+'</span>'+
    (tm?'<span class="nc-sdtm'+(late?' nc-late':'')+'">'+esc(tm)+(s.lim&&!s.e?' / '+esc(ncT("limit",{h:ncLimTx(s.lim)})):'')+'</span>':'')+'</div>'+body+ncActs(t)+'</section>';
}
/* 来料两条线 */
function ncLaneCell(t,k){
  const c=(t.lanes||{})[k]||ncBlankCell();
  const cut=t.status==="void" && !c.e, sel=!!c.s && NC_SEL===k;      /* 作废的单：没做完的那一步不再走时间、不标进行中 */
  const cls=c.e ? "d" : c.s && !cut ? (k!=="a4"&&ncLate(c)?"x":"c") : "p";
  const tm=c.s && !cut ? (k==="a4"&&!c.e ? (((c.d||{}).lots||[]).length)+"/3" : ncDurS((c.e||Date.now())-c.s)) : "";
  const lim=k==="a4" ? (c.s&&!c.e&&ncA4Rdy(t) ? ncT("a4wait") : "3 "+ncT("lots")) : k==="b4" ? ncT("monthEnd") : ncT("limit",{h:ncLimTx(c.lim||NCCFG.laneLim[k])});
  const who=k==="a4" ? ncJobName(ncCellJob(t,k)) : (c.who ? ncName(c.who)+" · " : "")+ncJobName(NC_LANE_JOB[k]);
  const d=c.d||{};
  let inf="";
  if(k==="b1"&&d.q) inf=d.q+" "+ncT("pcs");
  if(k==="b2"&&d.q) inf=d.q+" "+ncT("pcs")+" · "+ncUsd(d.a);
  if(k==="b3"&&d.n) inf=d.n+" · "+ncUsd(d.a);
  if(k==="b4"&&d.p) inf=d.p;
  const nf=ncFilesOf(t,k).length;
  return '<button type="button" class="nc-ls nc-'+cls+(sel?' nc-sel':'')+(k==="b1"&&ncLaneB(t).length===1?' nc-end':'')+'" data-nclane="'+k+'"'+(c.s?' aria-expanded="'+sel+'"':' aria-disabled="true"')+'><span class="nc-ld">'+(cls==="d"?ncSvg("check",2.2):(cls==="p"?"":ncRing(cls==="x"?1:ncLaneFrac(k,c,Date.now())))+ncSvg(NC_LANE_IC[k],1.6))+'</span>'+
    '<span class="nc-lt"><b>'+esc(ncLaneNm(t,k))+'</b><small>'+esc(who)+'</small>'+(inf?'<small class="nc-inf">'+esc(inf)+'</small>':'')+'</span>'+
    '<span class="nc-lm'+(cls==="x"?' nc-late':'')+'">'+esc(tm)+'<small>'+esc(lim)+'</small>'+(nf?'<small class="nc-lf">'+ncSvg("clip",1.6)+nf+'</small>':'')+'</span></button>';
}
function ncLaneForm(t,k){
  const d=ncDraft(k), c=t.lanes[k];
  const fld=(key,lab,type,val)=>'<label class="nc-fld"><span>'+esc(ncT(lab))+'</span><input class="nc-in" type="'+(type==="usd"?"text":type)+'"'+(type==="number"?' min="0" step="any" inputmode="decimal"':type==="usd"?' inputmode="decimal" autocomplete="off"':'')+' data-nd="'+key+'" value="'+esc(d[key]!=null?d[key]:val)+'"></label>';
  let f="";
  if(k==="a1") f='<button type="button" class="nc-btn nc-pri" data-nclanedo="a1">'+esc(ncT("a1do"))+'</button>';
  if(k==="a2") f='<button type="button" class="nc-btn" data-nclanedo="a2" data-ncla="nudge">'+ncSvg("bell",1.6)+esc(ncT("a2nudge"))+'</button><button type="button" class="nc-btn nc-pri" data-nclanedo="a2">'+esc(ncT("a2do"))+'</button>';
  if(k==="a3") f='<button type="button" class="nc-btn nc-danger" data-nclanedo="a3" data-ncla="no">'+esc(ncT("a3no"))+'</button><button type="button" class="nc-btn nc-pri" data-nclanedo="a3">'+esc(ncT("a3ok"))+'</button>';
  if(k==="a4") f='<button type="button" class="nc-btn" data-nclanedo="a4" data-ncla="man">'+esc(ncT("a4man"))+'</button>';
  if(k==="b1") f=fld("q","qtyC","number",ncSum([(t.disp||{}).ret,(t.disp||{}).scrap])||"")+'<button type="button" class="nc-btn nc-pri" data-nclanedo="b1">'+esc(ncT("outDo",{d:ncOutNames(t)}))+'</button>';
  if(k==="b2") f=fld("q","qtyC","number",ncSum([((t.lanes.b1||{}).d||{}).q,(t.disp||{}).rework,(t.disp||{}).conc])||"")+fld("a","amt","usd",ncUsdIn(t.claim))+'<button type="button" class="nc-btn nc-pri" data-nclanedo="b2">'+esc(ncT("b2do"))+'</button>';
  if(k==="b3") f=fld("n","shufu","text","")+fld("a","amt","usd",ncUsdIn((t.lanes.b2.d||{}).a||t.claim))+'<button type="button" class="nc-btn nc-pri" data-nclanedo="b3">'+esc(ncT("b3do"))+'</button>';
  if(k==="b4") f=fld("p","payRun","text","")+'<button type="button" class="nc-btn nc-pri" data-nclanedo="b4">'+esc(ncT("b4do"))+'</button>';
  void c;
  return '<div class="nc-lact" data-ncform="'+k+'">'+f+'</div>';
}
function ncLanePanel(t,k){
  const c=(t.lanes||{})[k]; if(!c || !c.s) return "";
  const logs=(t.log||[]).filter(l=>l.step===k);
  const i=(k[0]==="b" ? ncLaneB(t) : NC_LANE_A).indexOf(k);
  let h='<div class="nc-lpanel'+(c.e?' nc-d':'')+(k[1]==="4"||(k==="b1"&&ncLaneB(t).length===1)?' nc-last':'')+'" style="--i:'+i+'"><div class="nc-sdtop"><b>'+esc(ncLaneNm(t,k))+'</b><span class="nc-who">'+ncOwnerLine(t,k)+'</span></div>';
  if(logs.length) h+='<ul class="nc-log">'+logs.map(ncLogLi).join("")+'</ul>';
  if(k==="a4"){
    const lots=(c.d||{}).lots||[];
    if(!c.e && !t.srcId && t.status==="open") h+='<p class="nc-note">'+esc(ncT("noSrcLot"))+'</p>';
    h+='<div class="nc-lots">'+[0,1,2].map(i=>'<span class="nc-lot'+(i<lots.length?' nc-ok':'')+'">'+(i<lots.length?ncSvg("check",2.2):(i+1))+'</span>').join("")+'</div>';
  }
  if(k==="a4" && ncA4Rdy(t)){}      /* 满 3 批：「验证通过 / 验证无效」在上面第 5 步的卡片里，见 ncActs */
  else if(ncCanCell(t,k)) h+=ncLaneForm(t,k);
  else if(!c.e && k!=="a4" && !c.who && !c.dep) h+='<p class="nc-note">'+esc(ncT("noOwner"))+'</p>';
  h+='<div data-ncfbox="'+k+'">'+ncFilesHtml(t,k)+'</div>';
  if(!c.e && k!=="a4" && t.status!=="void") h+=ncEscLine(t,k);
  return h+'</div>';
}
function ncLanesCard(t){
  const iqc=ncIsIqc(t); if(!t.lanes || (iqc ? !t.lanes.a1 : !ncHasB(t))) return "";
  /* 点开哪一步，明细就在哪条线里展开（用户 2026-12-22：不要都跑到退货扣款下面去） */
  const sel=NC_SEL && /^[ab]/.test(String(NC_SEL)) ? NC_SEL : null;
  const lane=(ks,nm,ic)=>'<div class="nc-trk">'+(nm?'<div class="nc-lh">'+ncSvg(ic,1.6)+'<b>'+esc(nm)+'</b></div>':'')+'<div class="nc-lsteps">'+ks.map(k=>ncLaneCell(t,k)+(k===sel ? ncLanePanel(t,k) : "")).join("")+'</div></div>';
  if(!iqc) return '<section class="nc-card"><h3>'+esc(ncLaneBName(t))+'</h3>'+lane(ncLaneB(t))+'</section>';      /* 工厂内部的不合格：没有供应商，只有报废出库 */
  return '<section class="nc-card"><h3>'+esc(ncT("laneT"))+'</h3>'+lane(NC_LANE_A,ncT("laneA"),"doc")+
    (ncHasB(t) ? lane(ncLaneB(t),ncLaneBName(t),NCF.needDebit(t)?"coin":"truck") : '')+'</section>';
}
/* 工艺处理：放在步骤卡片里的一块（用户 2026-12-22：「不应该单独开一张卡片」），加了才有。
   没处理完时跟着当前那一步走，处理完留在添加它的那一步 */
function ncEngBox(t,n){
  const c=(t.lanes||{}).e1; if(!c || !c.s) return "";
  const at=Math.min(ncEngOpen(t)&&t.status==="open" ? t.cur : ((c.d||{}).n||t.cur),5); if(at!==n) return "";
  const late=ncLate(c), can=ncCanCell(t,"e1"), d=ncDraft("e1"), cut=t.status!=="open"&&!c.e;
  return '<div class="nc-lane nc-eng"><div class="nc-sdtop"><b>'+esc(ncT("e1"))+'</b><span class="nc-who">'+ncOwnerLine(t,"e1")+'</span>'+
    (cut?'':'<span class="nc-sdtm'+(late?' nc-late':'')+'">'+esc(ncDur((c.e||Date.now())-c.s))+(c.lim&&!c.e?' / '+esc(ncT("limit",{h:ncLimTx(c.lim)})):'')+'</span>')+'</div>'+
    '<ul class="nc-log">'+(t.log||[]).filter(l=>l.step==="e1").map(ncLogLi).join("")+
      (c.e||cut?'':'<li class="nc-lwait"><span class="nc-li"><span class="nc-spin"></span></span><span class="nc-ltx">'+esc(ncT("waiting",{r:ncJobName("eng")}))+'</span><span></span></li>')+'</ul>'+
    (can?'<div class="nc-form" data-ncform="e1"><label class="nc-fld"><span>'+esc(ncT("engT"))+'</span><textarea data-nd="t">'+esc(d.t||"")+'</textarea></label></div>':'')+
    '<div data-ncfbox="e1">'+ncFilesHtml(t,"e1")+'</div>'+(cut?'':ncEscLine(t,"e1"))+
    (can?'<div class="nc-act"><span class="nc-sp"></span><button type="button" class="nc-btn nc-pri" data-ncact="engdo">'+esc(ncT("engDo"))+'</button></div>':'')+'</div>';
}
const ncNextOf=id=>NC_ALL.find(r=>r.ncr.prev===id);
/* 步骤卡片最下面一排（用户 2026-12-22）：改派、作废在左，「提交并锁定」在右，不单独占一张卡片 */
function ncActs(t){
  const n=t.cur, key="s"+n, left=[]; let right="";
  /* 点开的是别的步骤（已提交的、还没到的）：一个按钮都不给 —— 这排按钮管的都是当前这一步 / 整张单，
     摆在已提交的步骤下面会让人以为那一步还能改派、还能加工艺（用户 2026-12-22 指出） */
  if(typeof NC_SEL==="number" && NC_SEL!==n) return "";
  if(ncReassignable(t).length) left.push('<button type="button" class="nc-btn" data-ncact="re">'+ncSvg("swap",1.6)+esc(ncT("reassign"))+'</button>');
  if(!NC.locked && ncCanWrite() && NCF.mayEng(t,ncMe())) left.push('<button type="button" class="nc-btn" data-ncact="eng">'+ncSvg("eng",1.6)+esc(ncT("engB"))+'</button>');
  if(isAdmin() && t.status!=="void" && t.status!=="closed") left.push('<button type="button" class="nc-btn nc-danger" data-ncact="void">'+esc(ncT("voidB"))+'</button>');
  /* 作废的单：重新开一张从头来；已经重开过的不再给按钮，也不能再解除锁定（不然同一件事有两张单在走） */
  const redone=t.status==="void" && ncNextOf(NC.id);
  if(isAdmin() && t.status==="void" && !redone) right='<button type="button" class="nc-btn nc-pri" data-ncact="reopen">'+esc(ncT("reopenB"))+'</button>';
  if(isAdmin() && NC.locked && !redone) left.push('<button type="button" class="nc-btn" data-ncact="unlock">'+ncSvg("lock",1.6)+esc(ncT("unlockB"))+'</button>');
  if(n===5 && ncA4Rdy(t) && ncCanCell(t,"a4"))
    right='<button type="button" class="nc-btn nc-danger" data-nclanedo="a4" data-ncla="no">'+esc(ncT("a4no"))+'</button><button type="button" class="nc-btn nc-pri" data-nclanedo="a4" data-ncla="man">'+esc(ncT("a4ok"))+'</button>';
  if(t.status==="open" && !ncLaneDrivenStep(t,n) && ncCanCell(t,key) && n>=2)
    right='<button type="button" class="nc-btn nc-pri" data-ncact="step">'+esc(ncT("doStep"))+'</button>';
  return left.length||right ? '<div class="nc-act">'+left.join("")+'<span class="nc-sp"></span>'+right+'</div>' : "";
}
/* 能改派的格子：主流程当前那步（隔离标识可以，另外几个 QC 步骤没有负责人、不用改派）和开着的线上格子，我是负责人 / 代理人 / 管理员 */
function ncReassignable(t){
  if(NC.locked && !isAdmin()) return [];
  return ncOpenCells(t).filter(k=>{
    if(k==="a4") return false;
    if(ncCellJob(t,k)==="sys" || ncAnyQc(t,k)) return false;
    const c=ncCell(t,k), me=ME();
    return isAdmin() || (me && (c.who===me || c.dep===me || (NCCFG.mgr===me)));
  });
}
/* 操作记录上面的评论框：这张单的处理人员都能写，锁定后不显示 */
const ncCanCmt=t=>!NC.locked && t.status!=="void" && t.status!=="closed" && ncCanWrite() && NCF.mayCmt(t, ncMe(), NCCFG);
function ncCmtForm(t){
  if(!ncCanCmt(t)) return "";
  return '<div class="nc-cmt" data-ncform="cmt"><textarea data-nd="w" rows="1" maxlength="500" placeholder="'+esc(ncT("cmtPh"))+'" aria-label="'+esc(ncT("cmtPh"))+'">'+esc(ncDraft("cmt").w||"")+'</textarea>'+
    '<button type="button" class="nc-btn" data-ncact="cmt">'+esc(ncT("cmtB"))+'</button></div>';
}
async function ncCmtSend(btn){
  const id=NC.id, box=btn.closest("[data-ncform]"), w=$("textarea",box).value.trim();
  if(!w){ $("textarea",box).focus(); return; }
  btn.disabled=true;
  if(await ncAct({ k:"cmt", w })) delete NC_DRAFT[id+"|cmt"];
  ncRender();
}
function ncDetHtml(){
  const t=NC.ncr;
  const pill = t.status==="void" ? '<span class="nc-pill nc-grey">'+esc(ncT("voided"))+'</span>'
    : t.status==="closed" ? '<span class="nc-pill nc-green">'+esc(ncT("done5"))+' · '+esc(ncDur(ncTotal(t)))+'</span>'
    : t.status==="qclosed" ? '<span class="nc-pill nc-amber">'+esc(ncT("qdone"))+'</span>'
    : '<span class="nc-pill'+(ncTLate(t)?' nc-red':'')+'">'+esc(ncT("inProg",{a:t.cur}))+'</span>';
  const banner = t.status==="void" ? ncT("voidMsg",{w:t.voidWhy||""}) : "";
  const src=t.srcId ? '<button type="button" class="nc-link" data-ncsrc-open="'+esc(t.srcId)+'"><span class="nc-lic">'+ncSvg("link",1.6)+'</span><span><b>'+esc(ncT("linked"))+'</b><small>'+esc(tr((moduleById(t.srcType)||{}).zh||t.srcType||""))+'</small></span><span class="nc-go">'+esc(ncT("openRec"))+' →</span></button>' : '';
  const nx=ncNextOf(NC.id), go=(id,no,k)=>'<div class="nc-gap"></div><button type="button" class="nc-link" data-ncopen="'+esc(id)+'"><span class="nc-lic">'+ncSvg("ncr",1.6)+'</span><span><b>'+esc(no)+'</b><small>'+esc(ncT(k))+'</small></span><span class="nc-go">'+esc(ncT("openRec"))+' →</span></button>';
  const rel=(t.prev?go(t.prev,ncNoOf(t.prev,t.prevNo),"prevT"):"")+(nx?go(nx.id,ncNo(nx.ncr),"nextT"):"");
  const kv=[["f_src",ncT("src_"+(NCT["src_"+t.src]?t.src:"other"))],[NC_KIND[t.src]?"f_type":"f_where",t.where?tr(t.where):"—"],["f_proc",t.proc?ncProcTx(t):""],["f_model",t.model],["f_def",ncDefTx(t)],
            ["f_qty",(t.qty||"—")+""],NC_LOT[t.lot]?["f_chk",ncT(NC_LOT[t.lot])]:["f_lot",t.lot],["sev",ncT(t.sev==="major"?"sev_major":"sev_minor")],["f_by",t.by&&t.by.n||ncName(t.by&&t.by.u)],["f_found",ncFmtT(t.at)]].filter(x=>x[1]);
  const dispCard = t.disp ? '<section class="nc-card"><h3>'+esc(ncT("dispT"))+'</h3><div class="nc-bars2">'+["rework","conc","ret","scrap"].map(k=>{
      const v=t.disp[k]||0, w=t.qty?Math.round(v/t.qty*100):0;
      return '<div class="nc-br"><span class="nc-bk">'+esc(ncT("d_"+k))+'</span><span class="nc-btr"><i class="nc-v'+NC_DISP_C[k]+'" style="width:'+w+'%"></i></span><span class="nc-bv">'+v+'</span></div>'; }).join("")+
      (t.claim?'<div class="nc-br nc-brw"><span class="nc-bk">'+esc(ncT("claim"))+'</span><span class="nc-bv">'+esc(ncUsd(t.claim))+'</span></div>':'')+'</div></section>' : '';
  return '<div class="nc-wrap">'+
    '<div class="nc-det"><div class="nc-col">'+
      '<section class="nc-card nc-top"><button type="button" class="plx" data-ncact="back" title="'+esc(ncT("close"))+'" aria-label="'+esc(ncT("close"))+'">✕</button><div class="nc-hd"><span class="nc-tile">'+ncSvg("ncr",1.6)+'</span><span class="nc-tt"><b>'+esc(ncNo(t))+'</b><span>'+esc([t.where?tr(t.where):"",t.proc?ncProcTx(t):"",ncDefTx(t)].filter(Boolean).join(" · "))+'</span></span>'+
        '<span class="nc-pills">'+ncSrcTag(t)+ncSevTag(t)+(t.status==="open"&&ncTEsc(t)?'<span class="nc-tag nc-red">'+ncSvg("tri",2)+esc(ncT("escTag"))+'</span>':'')+pill+'</span></div>'+
        (banner?'<p class="nc-banner">'+esc(banner)+'</p>':'')+(NC.locked&&t.status!=="void"&&t.status!=="closed"?'<p class="nc-banner">'+esc(ncT("lockedMsg"))+'</p>':'')+(ncOkSrc(t)||ncSrcChg(t)?'<p class="nc-banner">'+esc(ncT(ncOkSrc(t)?"srcOk":ncSrcChg(t)==="gone"?"srcDel":"srcChg"))+'</p>':'')+
        ncStepper(t)+'</section>'+
      ncStepPanel(t)+ncLanesCard(t)+
    '</div><div class="nc-col">'+
      '<section class="nc-card"><h3>'+esc(ncT("ncInfo"))+'</h3><dl class="nc-kv">'+kv.map(([k,v])=>'<dt>'+esc(ncT(k))+'</dt><dd>'+esc(v)+'</dd>').join("")+'</dl>'+(src?'<div class="nc-gap"></div>'+src:'')+rel+'</section>'+
      dispCard+
      '<section class="nc-card"><h3>'+esc(ncT("hist"))+'</h3>'+ncCmtForm(t)+'<ul class="nc-hist">'+(t.log||[]).slice().reverse().map(l=>{ const tx=ncLogText(l); return tx?'<li><time>'+ncFmtT(l.t)+ncRecv(l)+'</time><span>'+tx+' <small>· '+esc(l.by||ncT("sys"))+'</small></span></li>':''; }).join("")+'</ul></section>'+
    '</div></div></div>';
}

