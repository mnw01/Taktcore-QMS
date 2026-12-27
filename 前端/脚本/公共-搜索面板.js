/* ── 搜索面板 Ctrl+K（2026-12-26，照 ERPNext 的搜索框）──────────────────────
   页面（左侧菜单各项 + 各板块的标签页）和本机已同步的检验 / 测试 / 不合格单记录。只查索引里的字段
   （品号、PO、柜号、供应商、批号、检验员、日期 …），不读照片；空格隔开的几段都要对上。 */
const CK={ rows:[], at:0, pages:[], recs:null, timer:0 };
const ckNorm=s=>String(s).toLowerCase();
/* 2026-11-03、2026/11/3、2026-11 这种写法换成记录里的 03/11/2026；不是日期返回空 */
const ckDay=p=>{ const m=/^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?$/.exec(p); return m ? (m[3] ? m[3].padStart(2,"0")+"/" : "/")+m[2].padStart(2,"0")+"/"+m[1] : ""; };
function ckPages(){
  const out=[];
  document.querySelectorAll("#snbody .sn-item[data-sn]").forEach(b=>{
    const k=b.dataset.sn; if(k==="find" || k==="lang") return;
    const name=b.querySelector(".sn-tx").textContent, ic=b.querySelector(".sn-ic").innerHTML.replace(/rbw\d+/g,"rbwck");
    const root=k==="fqc" ? "#mod" : ROLL_SPEC[k] ? "#roll" : "#"+k, tabs=/^(lab|iqc|ipqc|fqc|oqc|cfr1633|rollus|rolleu|comprec|ncr)$/.test(k);
    out.push({ ic, t:name, s:"", go:()=>{
      /* 已经在这个板块里（数据分析、开着记录）：地址没变，点菜单不会动，改点它的第一个标签 */
      if(tabs && SIDE_CUR===k && !$(root).hidden){ $(root+" > .bar .segnav button").click(); window.scrollTo(0,0); return; }
      (b.isConnected ? b : $('#snbody [data-sn="'+k+'"]')).click();
    } });
    if(!tabs) return;
    if(k==="ncr") ncPaintBar();      /* 它的标签进过一次板块才画 */
    document.querySelectorAll(root+" > .bar .segnav button").forEach((x,i)=>{
      if(!i) return;      /* 第一个标签就是记录表，跟板块本身是同一页 */
      /* 三个测试板块共用一条顶栏，「数据分析」只有压缩恢复有；hidden 是上次进的那个板块留下的，不能照它判断 */
      if(ROLL_SPEC[k] ? k!=="comprec" : x.hidden) return;
      const lb=(x.childNodes.length ? [...x.childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join("") : x.textContent).trim();
      if(lb && !out.some(p=>p.t===name && p.s===lb)) out.push({ ic, t:name, s:lb, go:()=>ckTab(k, root, x) });
    });
  });
  return out;
}
/* 先进板块，等它整个打开完再点那个标签：进板块最后一步会落在记录表，点早了会被盖回去 */
function ckTab(k, root, btn){
  const click=()=>{ if(SIDE_CUR===k && btn.isConnected && !btn.hidden) btn.click(); };
  if(!$(root).hidden && SIDE_CUR===k){ click(); return; }
  addEventListener("hashchange",()=>ROUTING.then(click),{once:true});
  location.hash="#/"+k;
}
async function ckRecs(){
  const ncs={}; NC_ALL.forEach(r=>{ ncs[r.id]=r; });
  return (await metaAll()).filter(m=>m.type==="ncr" || !CFG_TYPES.includes(m.type)).map(m=>{
    const mod=moduleById(m.type), roll=ROLL_SPEC[m.type], nc=m.type==="ncr" ? ncs[m.id] : null;
    const zh=m.type==="ncr" ? ncT("ncr") : roll ? tr(roll.zh) : mod ? tr(mod.zh) : ""; if(!zh) return null;
    const nt=nc && nc.ncr;
    /* 处理单看开单日，其余看表上填的日期；没填就不显示，不拿最后修改日充数 */
    const d=m.type==="ncr" ? (nt && nt.at ? new Date(nt.at) : null) : reportDate(m), day=d ? String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0")+"/"+d.getFullYear() : "";
    const t=m.type==="ncr" ? ((m.nc||{}).no || (nt ? ncNo(nt) : "NCR")) : roll ? [m.sku,m.sampleNo].filter(Boolean).join(" · ")||tr("未命名")
          : m.type==="cfr1633" ? m.sku||tr("未命名") : m.type==="oqc" ? [m.container,m.podi].filter(Boolean).join(" · ")||tr("未命名")
          : m.type==="lab" ? [m.model||m.itemNo,m.po||m.ymd].filter(Boolean).join(" · ")||tr("未命名") : pickLabel(m);
    const ex=m.type==="ncr" ? (nt ? [nt.model,nt.where?tr(nt.where):""].filter(Boolean).join(" · ") : "") : m.name||m.desc||m.videoNo||m.seal||"";
    const st=nt && nt.status && nt.status!=="open" ? ncT("st_"+nt.status) : "";      /* 作废 / 关闭的标出来，跟列表的「状态」筛选同一个词 */
    /* vals：整个字段正好等于输入的排最前（扫码 N-100 不能先开 N-1001） */
    const vals=Object.keys(m).filter(k=>typeof m[k]==="string" && m[k] && k!=="id" && k!=="type" && k!=="verdict").map(k=>ckNorm(m[k]).trim()).concat(ckNorm(t), nt && nt.model ? ckNorm(nt.model).trim() : []);
    const more=nt ? [nt.def,nt.where,nt.proc,nt.lot,ncDefTx(nt),tr(nt.where||""),tr(nt.proc||""),st].filter(Boolean).map(ckNorm) : [];      /* 跟处理单列表的搜索同一个口径 */
    const hay=vals.concat(more,ckNorm(ex),ckNorm(zh),day).join(" \u0001 ");
    return { id:m.id, type:m.type, t, s:[zh,st,day,ex].filter(Boolean).join(" · "), hay, vals, tl:ckNorm(t), at:m.updatedAt||0 };
  }).filter(Boolean);
}
const ckIcon=type=>type==="ncr" ? sideSvg("ncr") : ROLL_SPEC[type] ? rlSvg(type) : micon(type);
function ckRender(slow, keep){
  clearTimeout(CK.timer); CK.timer=0;
  const q=ckNorm($("#ck-q").value.trim()), parts=q.split(/\s+/).filter(Boolean).map(p=>[p,ckDay(p)]), hit=h=>parts.every(([p,d])=>h.includes(p) || (d && h.includes(d)));
  const pages=q ? CK.pages.filter(p=>hit(ckNorm(p.t+" "+p.s))) : [];      /* 没输入就只有输入框：菜单侧边栏里都有，不再列一遍（用户 2026-12-27） */
  let recs=[], more=false;
  if(q && CK.recs){ const all=CK.recs.filter(r=>hit(r.hay)); more=all.length>30; recs=all.sort((a,b)=>(b.vals.includes(q)-a.vals.includes(q)) || (b.tl.startsWith(q)-a.tl.startsWith(q)) || (b.at-a.at)).slice(0,30)
    .map(r=>({ ic:ckIcon(r.type), t:r.t, s:r.s, go:()=>askOpenRec(r.id).then(()=>window.scrollTo(0,0)) })); }
  const at0=keep ? CK.at : 0;      /* 只是记录读完了、字没变：上下键选到哪一行就留在哪一行 */
  CK.rows=pages.concat(recs); CK.wait=!!q && !CK.recs;
  const list=$("#ck-list"), h0=list.offsetHeight;
  /* 索引一般几十毫秒就读完：先不动，免得「正在读取」一闪而过；真读得久才显示 */
  if(CK.wait && !CK.rows.length && !slow){ list.querySelectorAll(".ck-row").forEach(x=>x.classList.remove("on")); CK.timer=setTimeout(()=>ckRender(true),400); return; }
  $("#ck-q").setAttribute("aria-expanded",String(!!q));
  list.hidden=!q; list.innerHTML=!q ? "" : CK.rows.length ? CK.rows.map((r,i)=>'<button type="button" class="ck-row'+(i?'':' on')+'" role="option" id="ckr'+i+'" aria-selected="'+(!i)+'" tabindex="-1" data-ck="'+i+'"><span class="ck-ic">'+r.ic+'</span><b>'+esc(r.t)+'</b><small>'+esc(r.s)+'</small><kbd>↵</kbd></button>').join("")+(more ? '<div class="ck-more" role="presentation">'+esc(L3("还有更多","Masih ada lagi","More results"))+'</div>' : "")
    : '<div class="ck-no">'+esc(q && !CK.recs ? L3("正在读取记录…","Memuat data…","Loading records…") : L3("没有匹配的结果","Tidak ada hasil","No matching results"))+'</div>';
  if(!keep) list.scrollTop=0;
  ckMark(Math.max(0,Math.min(at0,CK.rows.length-1)));
  /* 结果多了少了，面板高度平着变过去 */
  if(list.getAnimations) list.getAnimations().forEach(a=>a.cancel());      /* 先停掉上一次的，不然量到的是半路的高度 */
  const h1=list.offsetHeight;
  if($("#cmdk").open && h0!==h1 && !list.hidden && list.animate && !matchMedia("(prefers-reduced-motion:reduce)").matches){
    list.animate([{height:h0+"px",paddingTop:h0?"":"0",paddingBottom:h0?"":"0",overflow:"hidden"},{height:h1+"px",overflow:"hidden"}],{duration:160,easing:"ease-out"});
  }
}
function ckMark(i){
  CK.at=i;
  $("#ck-list").querySelectorAll(".ck-row").forEach((x,n)=>{ x.classList.toggle("on",n===i); x.setAttribute("aria-selected",String(n===i)); });
  const x=$("#ck-list").querySelector(".ck-row.on"); if(x) $("#ck-q").setAttribute("aria-activedescendant",x.id); else $("#ck-q").removeAttribute("aria-activedescendant");
  return x;
}
function ckOpen(){
  const d=$("#cmdk"); if(typeof d.showModal!=="function" || document.querySelector("dialog[open]")) return;
  sideOpen(false); pmClose();
  $("#ck-q").value=""; $("#ck-q").placeholder=L3("搜索板块、品号、PO、单号","Cari menu, nomor item, PO, dokumen","Search pages, item no., PO, doc no.");
  CK.pages=ckPages(); CK.recs=null; CK.enter=false; CK.open=(CK.open||0)+1; ckRender(); d.showModal(); $("#ck-q").focus();
  const n=CK.open; setTimeout(()=>{ if(d.open && n===CK.open) ckLoad(); },260);      /* 整理一万多条索引要占一会儿，等弹出动画走完；先打了字就马上读 */
}
function ckLoad(){
  if(CK.recs || CK.loading===CK.open) return;
  const d=$("#cmdk"), n=CK.loading=CK.open;
  const mine=()=>n===CK.open && d.open;
  ckRecs().then(r=>{ if(!mine()) return; CK.recs=r; if($("#ck-q").value.trim()){ ckRender(false,true); if(CK.enter) ckGo(0); } })
    .catch(e=>{ console.error("ckRecs",e); if(!mine() || CK.recs) return; CK.loading=0; CK.enter=false;      /* 再打字会重读一次 */
      if($("#ck-q").value.trim() && !CK.rows.length){ clearTimeout(CK.timer); $("#ck-list").hidden=false; $("#ck-list").innerHTML='<div class="ck-no">'+esc(L3("读取记录失败，请重试","Gagal memuat data, coba lagi","Could not load records, please try again"))+'</div>'; } });
}
const ckClose=()=>{ const d=$("#cmdk"); if(d.open) d.close(); };
function ckGo(i){ const r=CK.rows[i]; if(!r) return; ckClose(); pmClose(); iqcSuggClose(); r.go(); }      /* 关掉后焦点回到原来那一格，会把它的候选下拉又带出来 */
$("#cmdk").addEventListener("close",()=>{ CK.recs=null; CK.rows=[]; });
$("#cmdk").addEventListener("mousedown",e=>{ if(e.target.id==="cmdk") ckClose(); });
$("#cmdk").addEventListener("click",e=>{ const b=e.target.closest("[data-ck]"); if(b) ckGo(+b.dataset.ck); });
$("#cmdk").addEventListener("mousemove",e=>{ const b=e.target.closest("[data-ck]"); if(b && +b.dataset.ck!==CK.at) ckMark(+b.dataset.ck); });
$("#cmdk").addEventListener("keydown",e=>{
  if(e.isComposing) return;
  if(e.key==="Escape"){ e.stopPropagation(); return; }      /* 只关搜索，不连后面的问答面板一起关 */
  /* 扫码枪输完马上带回车：列表还是上一次的，先按现在的字重画；记录还没读出来就等读完再打开 */
  if(CK.timer && /^(Enter|Arrow(Up|Down))$/.test(e.key)){ ckLoad(); ckRender(); }
  const n=CK.rows.length;
  if((e.key==="ArrowDown" || e.key==="ArrowUp") && n){ e.preventDefault(); const x=ckMark((CK.at+(e.key==="ArrowDown"?1:n-1))%n); if(x) x.scrollIntoView({block:"nearest"}); }
  else if(e.key==="Enter"){ e.preventDefault(); if(CK.wait && !n) CK.enter=true; else ckGo(CK.at); }
});
$("#ck-q").addEventListener("input",()=>{ ckLoad(); CK.enter=false; clearTimeout(CK.timer); CK.timer=setTimeout(()=>ckRender(),50); });
document.addEventListener("keydown",e=>{
  if(!(e.ctrlKey||e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase()!=="k") return;
  e.preventDefault();
  if($("#cmdk").open) ckClose();
  else if(!document.querySelector("#acctwrap:not([hidden]),#ntcwrap:not([hidden]),#lightbox:not([hidden])")) ckOpen();
});

