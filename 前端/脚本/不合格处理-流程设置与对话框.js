/* ── 流程设置 ── */
function ncPersonSel(attr, val, jobs, dis){
  void jobs;   /* 不按岗位筛：用户管理里的账号都能选（岗位只是这一步的名字） */
  const ps=ncDir().slice().sort((a,b)=>String(a.n).localeCompare(String(b.n)));
  const dup=p=>ps.some(q=>q!==p && q.n===p.n);   /* 重名才带上账号 */
  /* 名单里没有的：账号停用了（名单是刚从服务器拿的才敢这么说，离线时可能只是旧名单） */
  const extra = val && !ps.some(p=>p.u===val) ? '<option value="'+esc(val)+'" selected>'+esc(ncName(val)+(NC_DIR_AT?ncT("offAcc"):""))+'</option>' : '';
  return '<select class="nc-in" '+attr+(dis?' disabled':'')+'><option value="">—</option>'+extra+ps.map(p=>'<option value="'+esc(p.u)+'"'+(p.u===val?' selected':'')+'>'+esc(p.n)+(dup(p)?' · '+esc(p.u):'')+'</option>').join("")+'</select>';
}
function ncSetHtml(){
  const c=NC_CFG_ED||NCCFG, ad=isAdmin(), dis=!ad;
  const auto='<section class="nc-card"><h3>'+esc(ncT("setAuto"))+'</h3><div class="nc-radios">'+
    '<label class="nc-chk'+(c.auto.on?' nc-on':'')+'"><input type="checkbox" data-ncset="auto.on"'+(c.auto.on?' checked':'')+(dis?' disabled':'')+'>'+esc(ncT("setAutoOn"))+'</label>'+
    NC_SRC_TYPES.map(s=>'<label><input type="checkbox" data-ncset="auto.src" value="'+s+'"'+(c.auto.srcs.includes(s)?' checked':'')+(dis||!c.auto.on?' disabled':'')+'>'+esc(ncT("src_"+s))+'</label>').join("")+'</div></section>';
  const lim='<section class="nc-card"><h3>'+esc(ncT("setLim"))+'</h3><div class="nc-sublbl">'+esc(ncT("setLimTx"))+'</div><div class="nc-limrow">'+
    [1,2,3,4,5].map(n=>'<label class="nc-fld"><span>'+n+' '+esc(ncT("s"+n))+'</span><input class="nc-in" type="number" min="1" data-ncset="lim.'+(n-1)+'" value="'+c.lim[n-1]+'"'+(dis?' disabled':'')+'></label>').join("")+
      '<label class="nc-fld"><span>'+esc(ncT("e1"))+'</span><input class="nc-in" type="number" min="1" data-ncset="lane.e1" value="'+c.laneLim.e1+'"'+(dis?' disabled':'')+'></label></div>'+
    '<div class="nc-sublbl nc-mt">'+esc(ncT("setLaneLim"))+'</div><div class="nc-limrow">'+["a1","a2","a3","b1","b2","b3"].map(k=>'<label class="nc-fld"><span>'+esc(ncT(k))+'</span><input class="nc-in" type="number" min="1" data-ncset="lane.'+k+'" value="'+c.laneLim[k]+'"'+(dis?' disabled':'')+'></label>').join("")+'</div>'+
    '<div class="nc-grid2 nc-mt"><label class="nc-fld"><span>'+esc(ncT("setEscX"))+'</span><input class="nc-in" type="number" min="1" step="0.5" data-ncset="escX" value="'+c.escX+'"'+(dis?' disabled':'')+'></label>'+
    '<label class="nc-fld"><span>'+esc(ncT("setMgr"))+'</span>'+ncPersonSel('data-ncset="mgr"',c.mgr,["mgr","sup"],dis)+'</label></div>'+
    (ad?'<div class="nc-act nc-actsep"><span class="nc-sp"></span><button type="button" class="nc-btn nc-pri" data-ncact="savecfg">'+esc(ncT("save"))+'</button></div>':'')+'</section>';
  const rules='<section class="nc-card"><h3>'+esc(ncT("setWho"))+'</h3><div class="nc-tw"><table class="nc-t nc-cfg"><thead><tr><th>'+esc(ncT("th_src"))+'</th><th>'+esc(ncT("th_area"))+'</th><th>'+esc(ncT("th_s2"))+'<span class="nc-sub">'+esc(ncT("owner"))+' / '+esc(ncT("deputy"))+'</span></th><th>'+esc(ncT("th_s3"))+'<span class="nc-sub">'+esc(ncT("owner"))+' / '+esc(ncT("deputy"))+'</span></th><th>'+esc(ncT("th_s4"))+'<span class="nc-sub">'+esc(ncT("owner"))+' / '+esc(ncT("deputy"))+'</span></th><th>'+esc(ncT("e1"))+'<span class="nc-sub">'+esc(ncT("owner"))+' / '+esc(ncT("deputy"))+'</span></th><th></th></tr></thead><tbody>'+
    c.rules.map((r,i)=>'<tr><td><select class="nc-in" data-ncset="r.'+i+'.src"'+(dis?' disabled':'')+'>'+["*"].concat(NC_SRC_ALL).map(s=>'<option value="'+s+'"'+(r.src===s?' selected':'')+'>'+esc(s==="*"?ncT("all"):ncT("src_"+s))+'</option>').join("")+'</select></td>'+
      '<td><input class="nc-in" data-ncset="r.'+i+'.where" value="'+esc(r.where==="*"?"":r.where)+'" placeholder="'+esc(ncT("all"))+'"'+(dis?' disabled':'')+' list="ncwhere"></td>'+
      '<td><div class="nc-pair">'+ncPersonSel('data-ncset="r.'+i+'.s2.0"',r.s2[0],["qc"],dis)+ncPersonSel('data-ncset="r.'+i+'.s2.1"',r.s2[1],["qc"],dis)+'</div></td>'+
      '<td><div class="nc-pair">'+ncPersonSel('data-ncset="r.'+i+'.s3.0"',r.s3[0],["sup","mgr"],dis)+ncPersonSel('data-ncset="r.'+i+'.s3.1"',r.s3[1],["sup","mgr"],dis)+'</div></td>'+
      '<td><div class="nc-pair">'+ncPersonSel('data-ncset="r.'+i+'.s4.0"',r.s4[0],["eng","sup","pur"],dis)+ncPersonSel('data-ncset="r.'+i+'.s4.1"',r.s4[1],["eng","sup","pur"],dis)+'</div></td>'+
      '<td><div class="nc-pair">'+ncPersonSel('data-ncset="r.'+i+'.eng.0"',r.eng[0],["eng"],dis)+ncPersonSel('data-ncset="r.'+i+'.eng.1"',r.eng[1],["eng"],dis)+'</div></td>'+
      '<td>'+(ad&&c.rules.length>1?'<button type="button" class="nc-btn nc-sm nc-ghost" data-ncset-del="r.'+i+'" aria-label="'+esc(ncT("del"))+'">'+ncSvg("x",2)+'</button>':'')+'</td></tr>').join("")+
    '</tbody></table></div><datalist id="ncwhere">'+ncWhereList().map(w=>'<option value="'+esc(w)+'">').join("")+'</datalist>'+(ad?'<button type="button" class="nc-btn nc-mt" data-ncact="addr">'+esc(ncT("addRow"))+'</button>':'')+'</section>';
  const sup='<section class="nc-card"><h3>'+esc(ncT("setSup"))+'</h3><div class="nc-tw"><table class="nc-t nc-cfg"><thead><tr><th></th><th>'+esc(ncT("owner"))+'</th><th>'+esc(ncT("deputy"))+'</th></tr></thead><tbody>'+
    ["a1","a2","a3","b1","b2","b3","b4"].map(k=>{ const jobs=k==="a3"?["sup","mgr"]:[NC_LANE_JOB[k]]; return '<tr><td>'+esc(ncT(k))+' <span class="nc-sub">'+esc(ncJobName(NC_LANE_JOB[k]))+'</span></td><td>'+ncPersonSel('data-ncset="sup.'+k+'.0"',c.sup[k][0],jobs,dis)+'</td><td>'+ncPersonSel('data-ncset="sup.'+k+'.1"',c.sup[k][1],jobs,dis)+'</td></tr>'; }).join("")+
    '</tbody></table></div></section>';
  return '<div class="nc-wrap">'+(ad?'':'<p class="nc-banner">'+esc(ncT("setAdmin"))+'</p>')+auto+rules+sup+lim+'</div>';
}
function ncWhereList(){
  const s=new Set();
  try{ IPQC_WS.forEach(w=>s.add(w.zh)); }catch(e){}
  Object.values(NC_KIND).forEach(a=>a.forEach(w=>s.add(w)));
  NC_ALL.forEach(r=>{ if(r.ncr.where) s.add(r.ncr.where); });
  return [...s];
}
async function ncLoadUsers(){
  await ncDirLoad(true);
}
function ncSetField(path, el){
  const c=ncCfgEdit(), v=el.type==="checkbox" ? el.checked : el.value, p=path.split(".");
  if(p[0]==="auto"){
    if(p[1]==="on") c.auto.on=v;
    if(p[1]==="src"){ const s=el.value; c.auto.srcs=c.auto.srcs.filter(x=>x!==s); if(v) c.auto.srcs.push(s); }
  }
  if(p[0]==="lim"||p[0]==="lane"||p[0]==="escX"){
    /* 清空、填 0：恢复默认值（原来会悄悄存成 1 小时） */
    const df=ncCfgNorm({}); let n=ncNum(v);
    if(!(n>0)){ n=p[0]==="lim"?df.lim[+p[1]]:p[0]==="lane"?df.laneLim[p[1]]:df.escX; toast(ncT("needLim")); }
    n=Math.max(1,n); el.value=n;
    if(p[0]==="lim") c.lim[+p[1]]=n; else if(p[0]==="lane") c.laneLim[p[1]]=n; else c.escX=n;
  }
  if(p[0]==="mgr") c.mgr=v;
  if(p[0]==="r"){ const r=c.rules[+p[1]]; if(p[2]==="src") r.src=v; if(p[2]==="where") r.where=String(v).trim()||"*"; if(p[2]==="s2"||p[2]==="s3"||p[2]==="s4"||p[2]==="eng") r[p[2]][+p[3]]=v; }
  if(p[0]==="sup") c.sup[p[1]][+p[2]]=v;
}

/* ── 对话框（#ncrdlg）── */
/* 很旧的手机浏览器没有 <dialog> 的开关方法：用 open 属性自己开关（样式见 #ncrdlg.nc-old） */
function ncDlgShow(d){ if(typeof d.showModal==="function"){ if(!d.open) d.showModal(); } else { d.classList.add("nc-old"); d.setAttribute("open",""); } }
$("#ncrdlg").addEventListener("close",()=>pmClose());
function ncDlgHide(d){ if(typeof d.close==="function") d.close(); else d.removeAttribute("open"); }
function ncDlg(html, onOk){
  pmClose();      /* 候选弹层可能还挂在对话框里，换内容之前先收回去 */
  const d=$("#ncrdlg"); d.innerHTML='<form method="dialog" class="nc-dbox">'+
    html.replace("</h4>",'<button type="button" class="nc-dx" data-ncx aria-label="'+tr("关闭")+'">✕</button></h4>')+'</form>';      /* 关闭在固定的标题栏里，内容滚动时不跟着走 */
  const f=$("form",d); let busy=false;
  /* 提交过程中再点一次不算：手动开单连点两次会开出两张 */
  f.onsubmit=async e=>{ e.preventDefault(); if(busy) return; busy=true;
    const ok=f.querySelector("button:not([type=button])"); if(ok) ok.disabled=true;
    let done=false;
    try{ done=await onOk(f)!==false; if(done) ncDlgHide(d); }
    catch(err){ console.error("ncDlg", err); toast(tr("保存失败，存储空间可能已满")); }
    finally{ if(!done){ busy=false; if(ok) ok.disabled=false; } } };      /* 成了就不再放开：框收起的那一下还能点到，会开出两张 */
  f.querySelectorAll("[data-ncx]").forEach(b=>b.onclick=()=>ncDlgHide(d));
  let down=false; d.onmousedown=e=>{ down=e.target===d; };      /* 选候选、拖选文字时在空白处松开，不关对话框 */
  d.onclick=e=>{ if(e.target===d && down) ncDlgHide(d); };
  ncDlgShow(d);
  const first=f.querySelector("input:not([type=hidden]),select,textarea"); if(first) first.focus();
}
function ncDlgImg(url, name){
  const d=$("#ncrdlg");
  d.innerHTML='<div class="nc-dimg"><img src="'+url+'" alt="'+esc(name)+'"><button type="button" class="nc-btn nc-sm" data-ncx>'+ncSvg("x",2)+'</button></div>';
  d.querySelector("[data-ncx]").onclick=()=>ncDlgHide(d);
  d.onclick=()=>ncDlgHide(d);
  ncDlgShow(d);
}
function ncDlgVoid(){
  const rid=NC.id;
  ncDlg('<h4>'+esc(ncT("dlgVoidT"))+'</h4><p>'+esc(ncT("dlgVoidP"))+'</p><textarea name="w" placeholder="'+esc(ncT("dlgVoidPh"))+'"></textarea>'+
    '<div class="nc-drow"><button type="button" class="nc-btn" data-ncx>'+esc(ncT("cancel"))+'</button><button class="nc-btn nc-pri nc-dangerfill">'+esc(ncT("dlgVoidOk"))+'</button></div>', async f=>{
    const w=f.w.value.trim(); if(!w){ toast(ncT("needWhy")); return false; }
    if(!NC || NC.id!==rid) return;
    await ncAct({ k:"void", w }); ncRender();
  });
}
/* 作废后重新开单（用户 2026-12-22：中途不回退，「错了就作废重来」）：登记内容取检验记录现在的样子（可能改过了），
   记录找不到、手动开的单就照抄原单。记录 id 由原单推出来：两个人同时点，开出来的是同一张 */
function ncDlgReopen(){
  const rid=NC.id;
  ncDlg('<h4>'+esc(ncT("reopenT"))+'</h4><p>'+esc(ncT("reopenP"))+'</p>'+
    '<div class="nc-drow"><button type="button" class="nc-btn" data-ncx>'+esc(ncT("cancel"))+'</button><button class="nc-btn nc-pri">'+esc(ncT("reopenB"))+'</button></div>', async()=>{
    const old=await dbGet(rid); if(!old || !old.ncr || old.ncr.status!=="void") return;
    const o=old.ncr, m=/^(.*)_re(\d+)$/.exec(rid); let id=(m?m[1]:rid).slice(0,58)+"_re"+(m?+m[2]+1:2);
    let has=await dbGet(id).catch(()=>null);
    if(has && (has.ncr||{}).prev!==rid){ has=null; id="ncm"+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }   /* 编号太长被截断后跟别的单撞上 */
    if(!has){
      const src=o.srcId ? await dbGet(o.srcId).catch(()=>null) : null;
      const base={ src:o.src, where:o.where, proc:o.proc, model:o.model, def:o.def, qty:o.qty, lot:o.lot };
      /* 检验记录上没有的（空的、只有「来料检验 NG」这种默认文字）不盖掉原单上已经写好的 */
      if(src && src.type==="oqc" && !PMAT.length) await pmLoad();
      const info=src?ncSrcInfo(src):{}; Object.keys(info).forEach(k=>{ if(!info[k] || (k==="def" && NC_DEF_NONE.test(info[k]))) delete info[k]; });
      const rec=ncMake(Object.assign(base, info, { id, srcId:o.srcId, srcType:o.srcType, sev:o.sev, by:o.by, at:Date.now(), auto:0, prev:rid, prevNo:o.no, prevBy:ncMe().n||ME() }));
      rec.ncBy=ncWho();
      try{ await dbPut(rec); }catch(e){ toast(tr("保存失败，存储空间可能已满")); return false; }
      scheduleSync(300); toast(ncOpened(rec.ncr));
    }
    await ncLoadAll(); ncOpen(id);
  });
}
/* 添加工艺处理：负责人默认取流程设置里的，也可以当场换人 */
function ncDlgEng(){
  const t=NC.ncr, rid=NC.id, def=NCF.engOwner(t,NCCFG), r=((t.lanes||{}).e1||{}).r||0;
  ncDlg('<h4>'+esc(ncT("engB"))+'</h4>'+
    '<label class="nc-fld"><span>'+esc(ncT("owner"))+'</span>'+ncPersonSel('name="to"',def,["eng"],false)+'</label>'+
    '<label class="nc-fld"><span>'+esc(ncT("engW"))+'</span><textarea name="w"></textarea></label>'+
    '<div class="nc-drow"><button type="button" class="nc-btn" data-ncx>'+esc(ncT("cancel"))+'</button><button class="nc-btn nc-pri">'+esc(ncT("engB"))+'</button></div>', async f=>{
    const to=f.to.value, w=f.w.value.trim(); if(!to || !w){ toast(ncT("needEngW")); return false; }
    if(!NC || NC.id!==rid || (((NC.ncr.lanes||{}).e1||{}).r||0)!==r) return;
    await ncAct({ k:"eng", key:"e1", to, w }); ncRender();
  });
}
function ncDlgReassign(){
  const t=NC.ncr, rid=NC.id, ks=ncReassignable(t); if(!ks.length) return;
  const opts=ks.map(k=>'<option value="'+k+'">'+esc(ncCellName(t,k))+'</option>').join("");
  const people=()=>ncDir().slice().sort((a,b)=>String(a.n).localeCompare(String(b.n)));   /* 用户管理里的账号都能选 */
  const paint=(f)=>{ const k=f.k.value, c=ncCell(t,k), ps=people(k);
    f.to.innerHTML=ps.length ? ps.map(p=>'<option value="'+esc(p.u)+'"'+(p.u===c.who?' disabled':'')+'>'+esc(p.n)+' · '+esc(p.u)+'</option>').join("") : '<option value="">'+esc(ncT("noPeople"))+'</option>';
    const first=[...f.to.options].find(o=>!o.disabled); if(first) f.to.value=first.value; };
  ncDlg('<h4>'+esc(ncT("reassign"))+'</h4>'+
    (ks.length>1?'<label class="nc-fld"><span>'+esc(ncT("curStep"))+'</span><select class="nc-in" name="k">'+opts+'</select></label>':'<input type="hidden" name="k" value="'+ks[0]+'">')+
    '<label class="nc-fld"><span>'+esc(ncT("dlgReTo"))+'</span><select class="nc-in" name="to"></select></label>'+
    '<label class="nc-fld"><span>'+esc(ncT("why"))+'</span><textarea name="w"></textarea></label>'+
    '<div class="nc-drow"><button type="button" class="nc-btn" data-ncx>'+esc(ncT("cancel"))+'</button><button class="nc-btn nc-pri">'+esc(ncT("dlgReOk"))+'</button></div>', async f=>{
    const k=f.k.value, to=f.to.value, w=f.w.value.trim();
    if(!to) return false;
    if(!w){ toast(ncT("needWhy")); return false; }
    if(!NC || NC.id!==rid) return;
    await ncAct({ k:"re", key:k, to, w }); ncRender();
  });
  const f=$("#ncrdlg form"); if(f.k.tagName==="SELECT") f.k.onchange=()=>paint(f); paint(f);
}
/* 手动开单（用户 2026-12-23）：车间、工序直接选；供应商手填；型号 / 物料按基础资料模糊匹配；抽检 / 全检直接选。
   来源是来料的填供应商 + 物料，成品、装柜、阻燃选类型（NC_KIND），实验室只填型号（NC_LAB_AT），其他来源选车间 + 工序。每一格各自留着值，来源换来换去不会清掉。 */
const ncMatLabel=m=>[m[2],m[0]].filter(Boolean).join(" · ");      /* 跟自动开单写的一样：品名 · 品号 */
const ncPmHit=(q,a)=>{ const t=a.filter(Boolean).join(" ").toLowerCase(); return q.every(w=>t.includes(w)); };
/* 用过的供应商：来料记录和处理单里出现过的，常用的排前面 */
function ncSupNames(){
  const m=new Map(), add=w=>{ w=String(w||"").trim(); if(w) m.set(w,(m.get(w)||0)+1); };
  NC_IQC_METAS.forEach(x=>add(x.po)); NC_ALL.forEach(r=>{ if(r.ncr.src==="iqc") add(r.ncr.where); });
  return [...m.entries()].sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
}
/* 候选：ncsup 供应商 / ncmat 物料 / nclab 实验室标准表的品号 / ncmodel 型号在前、物料在后。空格隔开的几段都要对得上，不用按顺序 */
function ncPmRows(kind, val){
  const q=String(val||"").trim().toLowerCase().split(/\s+/).filter(Boolean), out=[]; if(!q.length) return out;
  const take=(list,row)=>{ for(const m of list){ if(out.length>=PM_LIMIT) return; const r=row(m); if(ncPmHit(q,r)) out.push(r); } };
  if(kind==="ncsup") take(ncSupNames(), w=>[w]);
  else if(kind==="nclab") take(LAB_STD, s=>[String(s.m||"")]);
  else{
    if(kind==="ncmodel") take(PMAT, m=>m);
    take(IQC_MAT, m=>[ncMatLabel(m),m[1],m[3]]);
  }
  return out;
}
/* 填的正好是基础资料里的一项（选出来的，或者只打了品号）→ 那一项；自己写的 → null */
function ncMatOf(v){ const m=IQC_MAT_BY_CODE[v.split(" · ").pop()]; return m && (v===m[0] || v===ncMatLabel(m)) ? m : null; }
async function ncDlgNew(){
  await Promise.all([pmLoad(), loadIqcMat(), labNgOf([]).catch(()=>{})]);      /* labNgOf([])：只为把标准表读进来，同 ncLoadAll */
  const OTHER='<option value="__other">'+esc(tr("其它…（手动输入）"))+'</option>', NONE='<option value="">—</option>';
  const sups=ncSupNames();
  /* 流程设置里给别的地方（例如仓库）单独指定了负责人的，也能直接选到 */
  const extra=[...new Set((NCCFG.rules||[]).filter(r=>r.src!=="iqc" && r.src!=="lab" && !NC_KIND[r.src] && r.where && r.where!=="*").map(r=>r.where))].filter(w=>!IPQC_WS.some(x=>x.zh===w) && !sups.includes(w) && !Object.values(NC_KIND).some(a=>a.includes(w)));
  const fld=(k,name,body,wide)=>'<label class="nc-fld'+(wide?' nc-wide':'')+'" data-ncn="'+name+'"><span>'+esc(ncT(k))+'</span>'+body+'</label>';
  const inp=(name,pm)=>'<input class="nc-in" name="'+name+'"'+(pm?' data-pm="'+pm+'"':'')+' autocomplete="off">';
  ncDlg('<h4>'+esc(ncT("dlgNewT"))+'</h4>'+
    '<div class="nc-grid2"><label class="nc-fld"><span>'+esc(ncT("f_src"))+'</span><select class="nc-in" name="src">'+NC_SRC_ALL.map(s=>'<option value="'+s+'">'+esc(ncT("src_"+s))+'</option>').join("")+'</select></label>'+
    '<label class="nc-fld"><span>'+esc(ncT("sev"))+'</span><select class="nc-in" name="sev"><option value="minor">'+esc(ncT("sev_minor"))+'</option><option value="major">'+esc(ncT("sev_major"))+'</option></select></label>'+
    fld("f_sup","sup",inp("sup","ncsup"),true)+
    fld("f_type","ty",'<select class="nc-in" name="ty"></select>'+inp("tyx"),true)+
    fld("f_ws","ws",'<select class="nc-in" name="ws">'+NONE+IPQC_WS.filter(w=>!w.off).map(w=>'<option value="'+esc(w.zh)+'">'+esc(ipPair([w.zh,w.id,w.en]))+'</option>').join("")+extra.map(w=>'<option value="'+esc(w)+'">'+esc(tr(w))+'</option>').join("")+OTHER+'</select>'+inp("wsx"))+
    fld("f_proc","pr",'<select class="nc-in" name="pr"></select>'+inp("prx"))+
    fld("f_mat","mat",inp("mat","ncmat"))+
    fld("f_model","model",inp("model","ncmodel"))+
    '<label class="nc-fld"><span>'+esc(ncT("f_qty"))+'</span><input class="nc-in" name="qty" type="number" min="0" step="any" inputmode="decimal"></label></div>'+
    '<label class="nc-fld"><span>'+esc(ncT("f_def"))+'</span><textarea name="def"></textarea></label>'+
    '<div class="nc-fld" role="radiogroup" aria-label="'+esc(ncT("f_chk"))+'"><span>'+esc(ncT("f_chk"))+'</span><div class="nc-two">'+
      Object.keys(NC_LOT).map(k=>'<label class="nc-opt"><input type="radio" name="lot" value="'+k+'"><span>'+esc(ncT(NC_LOT[k]))+'</span></label>').join("")+'</div></div>'+
    '<div class="nc-drow"><button type="button" class="nc-btn" data-ncx>'+esc(ncT("cancel"))+'</button><button class="nc-btn nc-pri">'+esc(ncT("dlgNewOk"))+'</button></div>', async f=>{
    const v=n=>f[n].value.trim(), def=v("def"), qty=ncNum(f.qty.value), src=f.src.value;
    let where, proc, model;
    if(src==="iqc"){
      /* 供应商评分按名称归类：大小写不同的按用过的写法存；物料带上类别，跟自动开的来料单一样 */
      const w=v("sup"), m=ncMatOf(v("mat")); where=ncSupNames().find(x=>x.toLowerCase()===w.toLowerCase())||w;
      model=m?ncMatLabel(m):v("mat"); proc=m?m[1]||"":"";
    }else if(NC_KIND[src]){
      where=f.ty.value==="__other"?v("tyx"):f.ty.value; proc=""; model=v("model");
    }else if(src==="lab"){
      where=NC_LAB_AT.where; proc=NC_LAB_AT.proc; model=v("model");
    }else{
      const ox=f.ws.value==="__other"; where=ox?v("wsx"):f.ws.value;
      proc=ox||f.pr.value==="__other" ? v("prx") : f.pr.value; model=v("model");
    }
    if(!where || !def || !qty){ toast(ncT("needNew")); return false; }
    const now=Date.now();
    const id="ncm"+now.toString(36)+Math.random().toString(36).slice(2,6);
    const rec=ncMake({ id, src, where, proc, model, def, qty, lot:f.lot.value||"", sev:f.sev.value,
                       by:{ u:ME(), n:(WHO&&(WHO.name||WHO.username))||"", x:ROLE!=="qc"?1:0 }, at:now, auto:0 });
    rec.ncBy=ncWho();
    await dbPut(rec); scheduleSync(300);
    await ncLoadAll();
    toast(ncOpened(rec.ncr));
    ncOpen(id);
  });
  const f=$("#ncrdlg form"), cell=n=>f.querySelector('[data-ncn="'+n+'"]');
  const procs=()=>{ const w=IPQC_WS.find(x=>x.zh===f.ws.value), old=f.pr.value;
    f.pr.innerHTML=NONE+(w?w.procs.filter(p=>!p[3]).map(p=>'<option value="'+esc(p[0])+'">'+esc(ipPair(p))+'</option>').join(""):"")+(f.ws.value?OTHER:"");
    f.pr.value=[...f.pr.options].some(o=>o.value===old)?old:""; };
  const kinds=()=>{ const a=NC_KIND[f.src.value]; if(!a) return; const old=f.ty.value;
    f.ty.innerHTML=NONE+a.map(w=>'<option value="'+w+'">'+esc(tr(w))+'</option>').join("")+OTHER; f.ty.value=old==="__other"||a.includes(old)?old:""; };
  const paint=()=>{ const q=f.src.value==="iqc", ty=!!NC_KIND[f.src.value], lab=f.src.value==="lab", ox=f.ws.value==="__other";
    ["sup","mat"].forEach(n=>{ cell(n).hidden=!q; }); cell("model").hidden=q; cell("ty").hidden=!ty; ["ws","pr"].forEach(n=>{ cell(n).hidden=q||ty||lab; });
    f.model.dataset.pm=lab?"nclab":"ncmodel";
    f.tyx.hidden=f.ty.value!=="__other";
    f.wsx.hidden=!ox; f.pr.hidden=ox; f.prx.hidden=!(ox||f.pr.value==="__other"); };
  f.src.onchange=()=>{ kinds(); paint(); }; f.ty.onchange=()=>{ paint(); if(f.ty.value==="__other") f.tyx.focus(); };
  f.ws.onchange=()=>{ procs(); paint(); if(f.ws.value==="__other") f.wsx.focus(); };
  f.pr.onchange=()=>{ paint(); if(f.pr.value==="__other") f.prx.focus(); };
  procs(); paint();
}

