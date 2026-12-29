/* ── 进出 ── */
async function enterNcr(){
  showBox("#ncr");
  /* 切走再回来：开着的那张单照旧开着；数据分析、流程设置落回记录表，跟其他板块一样（见 LAST_VIEW）。
     设置里有没保存的改动就留在设置页 */
  if(NC_VIEW==="dash" || (NC_VIEW==="set" && !NC_CFG_ED)) NC_VIEW="list";
  sideSync("ncr");
  document.title=tr("荣升家居")+" · "+ncT("ncr");
  await ncCfgLoad();
  await ncLoadAll();
  try{ NC_IQC_METAS=(await metaAll()).filter(m=>m.type==="iqc"); }catch(e){}
  if(NC_VIEW==="det" && NC){ const f=await dbGet(NC.id).catch(()=>null); if(f&&f.ncr) NC=f; else NC_VIEW="list"; }
  if(NC_VIEW==="det" && !NC) NC_VIEW="list";
  ncRender();
  liveOpen("#ncr"); liveSee("#ncr");
  if(NC_VIEW==="det" && NC) hydratePhotos(NC.id);
  ncDirLoad();      /* 名单在后台取，不挡界面 */
  paintSync(); scheduleSync(300);
}
async function ncOpen(id){
  const r=await dbGet(id).catch(()=>null);
  if(!r || !r.ncr) return;
  NC_MARK=id;
  if(location.hash!=="#/ncr"){ NC=r; NC_VIEW="det"; NC_SEL=null; location.hash="#/ncr"; return; }
  NC=r; NC_VIEW="det"; NC_SEL=null; NC_URLS={};
  ncRender(); window.scrollTo(0,0);
  hydratePhotos(id);
}
/* 别的板块点「不合格单」/ 首页清单 → 打开处理单 */
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-ncgo]"); if(!b) return;
  e.preventDefault(); e.stopPropagation();
  ncOpen(b.dataset.ncgo);
},true);
/* 打开来源检验记录：跟「切回来停在原来那一屏」同一条路（LAST_VIEW → route → enterModule(id, reportId)） */
async function ncOpenSrc(id){
  const r=await recGet(id); if(!r){ toast(ncT("srcGone"),5000); return; }
  const ty=r.type||"fqc";
  /* 标题用那个板块自己的（存 PDF 的文件名也是它），不能用现在这一页的「不合格处理」 */
  LAST_VIEW[ty]={ view:"entry", id, y:0, title:(LAST_VIEW[ty]||{}).title || tr("荣升家居")+" · "+tr((moduleById(ty)||{}).zh||"") };
  location.hash="#/"+ty;
}

/* ── 事件（委托在 #ncr 上）── */
$("#ncr").addEventListener("dblclick",e=>{
  if(e.target.closest("button,a,input,select,textarea,label")) return;
  const rw=e.target.closest("tr.nc-row"); if(!rw) return;
  try{ window.getSelection().removeAllRanges(); }catch(err){}
  ncOpen(rw.dataset.row);
});
$("#ncr").addEventListener("click",async e=>{
  const tab=e.target.closest("[data-nctab]");
  if(tab){ NC_VIEW=tab.dataset.nctab; NC_SEL=null; if(NC_VIEW==="list") await ncLoadAll(); ncRender(); if(NC_VIEW==="set") ncLoadUsers(); return; }
  const op=e.target.closest("[data-ncopen]"); if(op){ ncOpen(op.dataset.ncopen); return; }
  /* 单击一行只选中，双击才打开 —— 跟其他板块的记录表一样（见 wireRowMark）；不设「查看」列（用户 2026-12-22） */
  const rw=e.target.closest("tr.nc-row");
  if(rw){ NC_MARK=rw.dataset.row; document.querySelectorAll("#ncr tr.nc-row").forEach(x=>x.classList.toggle("nc-cur", x===rw)); return; }
  const so=e.target.closest("[data-ncsrc-open]"); if(so){ ncOpenSrc(so.dataset.ncsrcOpen); return; }
  const st=e.target.closest("[data-ncstep]"); if(st){ const n=+st.dataset.ncstep; NC_SEL = n===NC.ncr.cur ? null : n; ncRender(); return; }
  const ln=e.target.closest("[data-nclane]"); if(ln){ const k=ln.dataset.nclane; if(NC.ncr.lanes&&NC.ncr.lanes[k]&&NC.ncr.lanes[k].s){ 
    /* 上面那条线的明细收起来时下面会整体上移：点的那一格留在手指底下 */
    const y=ln.getBoundingClientRect().top; NC_SEL=NC_SEL===k?null:k; ncRender();
    const el=$('#ncr [data-nclane="'+k+'"]'); if(el){ const d=el.getBoundingClientRect().top-y; if(Math.abs(d)>1) window.scrollBy(0,d); el.focus({preventScroll:true}); } } return; }
  const fa=e.target.closest("[data-ncadd]");
  if(fa){ NC_FILE_KEY=fa.dataset.nckey; const p=fa.dataset.ncadd==="img"?$("#ncimgpick"):$("#ncfilepick"); p.value=""; p.click(); return; }
  const fo=e.target.closest("[data-ncfopen]"); if(fo){ ncOpenFile(fo.dataset.ncfopen); return; }
  const fd=e.target.closest("[data-ncfdel]"); if(fd){ ncDelFile(fd.dataset.ncfdel); return; }
  const ld=e.target.closest("[data-nclanedo]");
  if(ld){
    const k=ld.dataset.nclanedo, act=ld.dataset.ncla||"ok", t=NC.ncr;
    if(!ncCanCell(t,k)){ toast(ncT("act_taken"),6000); ncRender(); return; }
    const d=Object.assign({}, ncDraft(k));
    const box=ld.closest("[data-ncform]");
    if(box) box.querySelectorAll("[data-nd]").forEach(i=>{ d[i.dataset.nd]=i.value; });
    /* 退回重写以后要传新的报告，上一轮的不算（跟 NCF 一致） */
    if(k==="a2" && act==="ok" && !ncFilesOf(t,"a2").some(s=>NCF.fileR(t.files[s])===(ncCell(t,"a2").r||1))){ toast(ncT("a2need")); return; }
    if(/^b[123]$/.test(k)){
      d.q=ncNum(d.q)||0; d.a=ncUsdNum(d.a); d.n=String(d.n||"").trim();
      if(k!=="b3" && !(d.q>0)){ toast(ncT("needQtyC")); return; }
      if(k==="b3" && !d.n){ toast(ncT("needNo")); return; }
      if(k!=="b1"){
        if(!(d.a>0)){ toast(ncT("needAmt")); return; }
        const rid=NC.id; if(!(await uiConfirm(ncT("amtOk",{a:ncUsd(d.a)}),{ok:ncT("b2do")})) || !NC || NC.id!==rid) return;
      }
    }
    ncLaneDo(k, act, d); return;
  }
  const a=e.target.closest("[data-ncact]"); if(!a) return;
  const act=a.dataset.ncact;
  if(act==="back"){ NC_VIEW="list"; NC_SEL=null; await ncLoadAll(); ncRender(); window.scrollTo(0,0); return; }
  if(act==="new"){ ncDlgNew(); return; }
  if(act==="csv"){ if(isAdmin()) liveExport("#ncr", async local=>{ await ncLoadAll(); ncCsv(local); }); return; }
  if(act==="clr"){ NC_F=Object.assign({},NC_F0); ncRender(); return; }
  if(act==="dclr"){ NC_D=Object.assign({},NC_D0); ncRender(); return; }
  if(act==="re"){ ncDlgReassign(); return; }
  if(act==="void"){ ncDlgVoid(); return; }
  if(act==="reopen"){ if(isAdmin() && NC) ncDlgReopen(); return; }
  if(act==="cmt"){ ncCmtSend(a); return; }
  if(act==="unlock"){
    if(!isAdmin() || !NC) return;
    await ncAct({ k:"unlock" }); ncRender(); return;
  }
  if(act==="step"){ ncSubmitStep(); return; }
  if(act==="savecfg"){
    if(!NC_CFG_ED){ toast(ncT("cfgSaved")); return; }      /* 没改过 */
    a.disabled=true;
    let r=""; try{ r=await ncCfgSave(); }finally{ a.disabled=false; }
    if(NC_VIEW==="set") ncRender();
    /* 服务器收到了才说已保存：原来断网也说已保存，别的设备其实还是旧设置（2026-12-29） */
    if(r){ const up=await upCfgSent(NC_CFG_ID); toast(up ? ncT(r==="merged"?"cfgMerged":"cfgSaved") : upCfgKept(), up && r!=="merged" ? undefined : 6000); }
    return;
  }
  if(act==="addr"){ ncCfgEdit().rules.push({src:"ipqc",where:"*",s2:["",""],s3:["",""],s4:["",""],eng:["",""]}); ncRender(); return; }
  if(act==="eng"){ ncDlgEng(); return; }
  if(act==="engdo"){
    const w=$("#ncbody [data-ncform=e1] textarea").value.trim(); if(!w){ toast(ncT("needEngT")); return; }
    ncLaneDo("e1","ok",{ t:w }); return;
  }
});
$("#ncr").addEventListener("click",e=>{
  const d=e.target.closest("[data-ncset-del]"); if(!d || !isAdmin()) return;
  const [k,i]=d.dataset.ncsetDel.split(".");
  if(k==="r") ncCfgEdit().rules.splice(+i,1);
  ncRender();
});
$("#ncr").addEventListener("input",e=>{
  const t=e.target;
  if(t.id==="ncfq"){ NC_F.q=t.value; clearTimeout(ncr_qTimer); ncr_qTimer=setTimeout(()=>{ if(!document.contains(t)) return; const pos=t.selectionStart; ncRender(); const n=$("#"+t.id); if(n){ n.focus(); try{ n.setSelectionRange(pos,pos); }catch(err){} } },250); return; }
  if(t.dataset.ncat && NC){ ncDraft("s4").cat=ncCatPick(t.closest("[data-ncform]")); return; }
  const nd=t.closest("[data-nd]");
  if(nd && NC){
    const box=nd.closest("[data-ncform]"); if(!box) return;
    const d=ncDraft(box.dataset.ncform);
    d[nd.dataset.nd] = nd.type==="checkbox" ? nd.checked : nd.value;
    if(box.dataset.ncform==="s3"){
      const s=$("[data-ncsum]",box);
      if(s){ const sum=ncSum(["rework","conc","ret","scrap"].map(k=>d[k])), q=NC.ncr.qty||0;
        s.className="nc-sum "+(ncEq(sum,q)?"nc-ok":sum?"nc-no":""); s.innerHTML=ncT("sumIs",{a:'<b>'+sum+'</b>',b:'<b>'+q+'</b>'}); }
      const ck=$('[data-nd="claimOn"]',box);
      if(ck && nd!==ck){ const must=ncNum(d.ret)>0, l=ck.closest(".nc-chk"); ck.disabled=must; ck.checked=must||!!d.claimOn; l.classList.toggle("nc-on",ck.checked); l.classList.toggle("nc-fix",must); }
    }
    if(nd.type==="checkbox"){ const l=nd.closest(".nc-chk"); if(l) l.classList.toggle("nc-on", nd.checked); }
  }
});
let ncr_qTimer=null;
$("#ncr").addEventListener("change",e=>{
  const t=e.target;
  if(t.id==="ncfsrc"){ NC_F.src=t.value; ncRender(); return; }
  if(t.id==="ncfrange"){ NC_F.range=t.value; ncRender(); return; }
  /* 范围是「全部」时选日期 = 想看那一天 */
  if(t.id==="ncfdate"){ NC_F.date=t.value; if(t.value && NC_F.range==="all") NC_F.range="day"; ncRender(); return; }
  if(t.id==="ncdrange"){ NC_D.range=t.value; ncRender(); return; }
  if(t.id==="ncddate"){ NC_D.date=t.value; ncRender(); return; }
  if(t.id==="ncdsrc"){ NC_D.src=t.value; ncRender(); return; }
  if(t.id==="ncdwhere"){ NC_D.where=t.value; ncRender(); return; }
  if(t.id==="ncfst"){ NC_F.st=t.value; ncRender(); return; }
  if(t.id==="ncfstep"){ NC_F.step=t.value; ncRender(); return; }
  if(t.id==="ncfmine"){ NC_F.mine=t.checked; ncRender(); return; }
  if(t.dataset.ncset && isAdmin()){ ncSetField(t.dataset.ncset, t); if(t.type==="checkbox"||t.tagName==="SELECT") ncRender(); return; }
  const nd=t.closest("[data-nd]");
  if(nd && NC){ const box=nd.closest("[data-ncform]"); if(box){ const d=ncDraft(box.dataset.ncform); d[nd.dataset.nd]=nd.type==="checkbox"?nd.checked:nd.value; } }
});
const ncCatPick=box=>[...box.querySelectorAll("[data-ncat]:checked")].map(i=>i.dataset.ncat);
function ncSubmitStep(){
  const t=NC.ncr, n=t.cur;
  const box=document.querySelector('#ncr [data-ncform="s'+n+'"]');
  /* 填表这会儿别人已经把这一步做完了：屏幕上还是旧的那张表 */
  if(!box || !ncCanCell(t,"s"+n)){ toast(ncT("act_taken"),6000); ncRender(); return; }
  const d=Object.assign({}, ncDraft("s"+n));
  if(box) box.querySelectorAll("[data-nd]").forEach(i=>{ if(i.type==="radio"){ if(i.checked) d[i.dataset.nd]=i.value; } else d[i.dataset.nd]=i.type==="checkbox"?i.checked:i.value; });
  if(n===2){ if(!d.tag){ toast(ncT("needTag")); return; } d.qty=ncNum(d.qty!=null?d.qty:t.qty); if(!d.qty){ toast(ncT("needQty")); return; } }
  if(n===3){
    if(!d.sev){ toast(ncT("needSev")); return; }
    ["rework","conc","ret","scrap"].forEach(k=>d[k]=ncNum(d[k]));
    if(!ncIsIqc(t)) d.ret=0;
    if(!ncEq(ncSum([d.rework,d.conc,d.ret,d.scrap]),t.qty||0)){ toast(ncT("needSum")); return; }
    d.claimOn=!!d.claimOn; const c0=String(d.claim||""); d.claim=ncUsdNum(c0);
    if(d.claimOn && !d.claim && /[1-9]/.test(c0)){ toast(ncT("needAmt")); return; }      /* 填了但认不出来：别悄悄记成 0 */
  }
  if(n===4){ d.cat=ncCatPick(box); if(!d.cat.length || !String(d.cause||"").trim() || !String(d.fix||"").trim()){ toast(ncT("needCause")); return; } d.cause=d.cause.trim(); d.fix=d.fix.trim(); }
  if(n===5){ d.ver=d.ver||"ok"; }
  if(d.note) d.note=String(d.note).trim();
  ncDoStep(n,d);
}
$("#ncimgpick").addEventListener("change",e=>{ const fs=[...e.target.files]; if(fs.length) ncAddFiles(NC_FILE_KEY, fs, true); });
$("#ncfilepick").addEventListener("change",e=>{ const fs=[...e.target.files]; if(fs.length) ncAddFiles(NC_FILE_KEY, fs, false); });

/* 导出明细：当前筛选下的处理单，一张一行 */
function ncCsv(local){
  if(!isAdmin()) return;      /* 导出明细只给管理员（用户 2026-12-22） */
  const rows=ncFiltered(); if(!rows.length){ toast(ncT("empty")+(local?local.say:""), local?9000:0); return; }
  const head=[ncT("th_id"),ncT("f_src"),ncT("th_where"),ncT("f_proc"),ncT("th_model"),ncT("th_def"),ncT("f_qty"),ncT("sev"),ncT("status"),ncT("curStep"),ncT("f_found"),ncT("f_by"),
              ncT("d_rework"),ncT("d_conc"),ncT("d_ret"),ncT("d_scrap"),ncT("claimAmt"),ncT("causeCat"),ncT("causeTx"),ncT("fixTx")];
  const out=[head].concat(rows.map(r=>{ const t=r.ncr, d=t.disp||{}, s4=(t.steps[3].d||{});
    return [ncNo(t),ncT("src_"+(NCT["src_"+t.src]?t.src:"other")),t.where,t.proc,t.model,t.def,t.qty,ncT(t.sev==="major"?"sev_major":"sev_minor"),ncT("st_"+t.status),t.status==="open"?t.cur+" "+ncStepName(t,t.cur):"",
            ncFmtD(t.at)+" "+ncFmtT(t.at).slice(6),(t.by&&t.by.n)||"",d.rework||0,d.conc||0,d.ret||0,d.scrap||0,t.claim||0,ncCats(s4.cat).length?ncCauseName(s4.cat):"",s4.cause||"",s4.fix||""]; }));
  /* 开头是 = + - @ 的文字，Excel 会当公式执行：前面加一个单引号；纯数字不动 */
  const csv=out.map(r=>r.map(c=>{ let v=String(c==null?"":c); if(/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v="'"+v; return /[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }).join(",")).join("\r\n");
  const a=el("a"); a.href=URL.createObjectURL(new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"}));
  a.download=ncT("ncr")+"-"+ncFmtD(Date.now())+(local?local.name:"")+".csv"; document.body.appendChild(a); a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1500);
  toast(rows.length+" "+tr("条记录")+L3("已导出"," diekspor"," exported")+(local?local.say:""), local?9000:0);
}

/* ── 别的页面上的入口 ── */
/* 检验（六个板块）、测试（三个板块）记录表的「状态」「处理」两列（用户 2026-12-22 定，取代原来的「查看」按钮和制程的「不合格单」列；
   先是合在一列，看过之后改成各占一列）：
   · 状态：「已提交 ›」/「未提交 ›」点开记录 —— 手机上双击不可靠，这里必须留一个能点的入口；
   · 处理：不合格（ng）并且开过处理单的显示走到哪一步，点开处理单；其余是「—」。测试板块不开处理单，没有这一列。
   attr 是各板块自己认的属性名（data-rpt / data-iprpt / data-orpt），打开逻辑还在各板块原来的监听里 */
function recStCell(id, locked, attr){
  const wait=locked && UP_HELD.has(id);      /* 提交了、服务器还没收到：不写「已提交」 */
  return recGoBtn(esc(wait ? L3("待上传","Belum diunggah","To upload") : tr(locked?"已提交":"未提交")), attr+'="'+esc(id)+'"', wait?" s2":locked?" s1":" s0");
}
/* 带「›」的打开按钮，所有记录表共用；结构示意图两张表接在最后一列（更新时间 / 状态）后面（用户 2026-12-27：「就像其他记录表那种统一一样的」） */
function recGoBtn(inner, attr, cls){
  return '<button type="button" class="recst-b'+(cls||"")+'"'+(attr?' '+attr:'')+' title="'+esc(tr("查看"))+'">'+inner+'<span class="recst-a" aria-hidden="true">›</span></button>';
}
/* 表头走 ncT：词典里的「处理」是报告上另一个意思（Proses / Action） */
function recHdTh(at){ return '<th'+(at||"")+'>'+esc(ncT("thHandle"))+'</th>'; }
/* 后来改判合格、处理单还没关的：标签照样留着，不然看不出还有单在走（ncRecPill 判断） */
function recHdCell(id, ng){ return '<span class="recst-n" data-nch="'+esc(id)+'"'+(ng?' data-ncng="1"':'')+'>'+ncRecPill(id,ng)+'</span>'; }
function ncRecPill(id, ng){
  const x=NC_BY_SRC.get(id); if(!x || (!ng && !/^(open|qclosed)$/.test(x.t.status))) return "";
  const t=x.t, late=ncTLate(t), b=ncLateB(t);
  const cls=t.status==="closed"?" ok":t.status==="void"?"":late?" no":" wait";
  const tx=b?ncLaneNm(t,b):t.status==="closed"?ncT("done5"):t.status==="qclosed"?ncT("qdone"):t.status==="void"?ncT("voided"):ncStepName(t,t.cur)+" "+(t.cur===5&&ncA4Rdy(t)?ncT("a4wait"):t.cur+"/5");
  return '<button type="button" class="recst-p'+cls+'" data-ncgo="'+esc(x.id)+'" title="'+esc(ncNo(t))+'">'+esc(tx)+(late?'<i> · </i><span>'+esc(ncT("kLate"))+'</span>':'')+'</button>';
}
/* 处理单有变化：只换记录表里那几个小标签，不重画整张表（重画会丢滚动位置和选中行） */
function ncPaintPills(){
  document.querySelectorAll("[data-nch]").forEach(h=>{
    const w=document.createElement("span"); w.innerHTML=ncRecPill(h.dataset.nch, !!h.dataset.ncng);
    if(w.innerHTML!==h.innerHTML) h.innerHTML=w.innerHTML;
  });
}
/* ── 不合格处理：数据与界面结束 */


