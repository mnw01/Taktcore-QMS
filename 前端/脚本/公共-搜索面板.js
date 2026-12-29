/* ── 搜索面板 Ctrl+K（2026-12-26，照 ERPNext 的搜索框）──────────────────────
   页面（左侧菜单各项 + 各板块的标签页）和检验 / 测试 / 不合格单记录：本机的马上出，同时去服务器翻全部记录补上（liveFind）。只查索引里的字段
   （品号、PO、柜号、供应商、批号、检验员、日期 …），不读照片；空格隔开的几段都要对上。 */
const CK={ rows:[], at:0, pages:[], recs:null, timer:0, srv:null };
const ckNorm=s=>String(s).toLowerCase();
/* 2026-11-03、2026/11/3、2026-11 这种写法换成记录里的 03/11/2026；不是日期返回空 */
const ckDay=p=>{ const m=/^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?$/.exec(p); return m ? (m[3] ? m[3].padStart(2,"0")+"/" : "/")+m[2].padStart(2,"0")+"/"+m[1] : ""; };
function ckPages(){
  const out=[];
  document.querySelectorAll("#snbody .sn-item[data-sn]").forEach(b=>{
    const k=b.dataset.sn; if(k==="find" || k==="lang") return;
    const name=b.querySelector(".sn-tx").textContent, ic=b.querySelector(".sn-ic").innerHTML.replace(/rbw\d+/g,"rbwck");
    const scr=SCREENS[k]||{}, root=scr.box, tabs=scr.tabs;
    out.push({ ic, t:name, s:"", go:()=>{
      /* 已经在这个板块里（数据分析、开着记录）：地址没变，点菜单不会动，改点它的第一个标签 */
      if(tabs && SIDE_CUR===k && !$(root).hidden){ $(root+" > .bar .segnav button").click(); window.scrollTo(0,0); return; }
      (b.isConnected ? b : $('#snbody [data-sn="'+k+'"]')).click();
    } });
    if(!tabs) return;
    if(scr.bar) scr.bar();
    document.querySelectorAll(root+" > .bar .segnav button").forEach((x,i)=>{
      if(!i) return;      /* 第一个标签就是记录表，跟板块本身是同一页 */
      if(scr.noTab ? scr.noTab(x) : x.hidden) return;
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
const ckRecs=async()=>(await metaAll()).filter(m=>typeRule(m.type).find || !CFG_TYPES.includes(m.type)).map(ckRec).filter(Boolean);
/* 索引行 → 搜索用的一行 */
function ckRec(m){
    const r=typeRule(m.type), f=r.find ? r.find(m) : null, nm=f ? "" : typeName(m.type), zh=f ? f.name : nm && tr(nm); if(!zh) return null;
    /* 表上填的日期；没填就不显示，不拿最后修改日充数 */
    const d=f ? f.day : reportDate(m), day=d ? String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0")+"/"+d.getFullYear() : "";
    const t=f ? f.title : r.title ? r.title(m).filter(Boolean).join(" · ")||tr("未命名") : pickLabel(m);
    const ex=f ? f.extra : m.name||m.desc||m.videoNo||m.seal||"", st=f ? f.st : "";
    /* vals：整个字段正好等于输入的排最前（扫码 N-100 不能先开 N-1001） */
    const vals=Object.keys(m).filter(k=>typeof m[k]==="string" && m[k] && k!=="id" && k!=="type" && k!=="verdict").map(k=>ckNorm(m[k]).trim()).concat(ckNorm(t), f ? f.vals.map(v=>ckNorm(v).trim()) : []);
    const more=f ? f.more.filter(Boolean).map(ckNorm) : [];
    const hay=vals.concat(more,ckNorm(ex),ckNorm(zh),day).join(" \u0001 ");
    return { id:m.id, type:m.type, t, s:[zh,st,day,ex].filter(Boolean).join(" · "), hay, vals, tl:ckNorm(t), at:m.updatedAt||0 };
}
const ckParts=q=>q.split(/\s+/).filter(Boolean).map(p=>[p,ckDay(p)]);
/* 停手 0.25 秒才去服务器问；CK.srv = 现在这句话问到哪一步了：{ q, wait, rows, more, why } */
function ckAsk(){
  clearTimeout(CK.askT);
  const q=ckNorm($("#ck-q").value.trim());
  if(CK.srv && CK.srv.q===q) return;
  CK.srv=null; if(!q || !LIVE_ON.find || !liveReady()) return;
  const me=CK.srv={ q, wait:true, rows:[] };
  CK.askT=setTimeout(async()=>{
    const r=await liveFind(ckParts(q)); if(CK.srv!==me) return;
    Object.assign(me,{ wait:false, rows:(r.rows||[]).map(ckRec).filter(Boolean), more:r.more, why:r.why });
    if(!$("#cmdk").open) return;
    ckRender(false,true); if(CK.enter && !CK.wait){ CK.enter=false; ckGo(0); }
  },250);
}
function ckRender(slow, keep){
  clearTimeout(CK.timer); CK.timer=0;
  const q=ckNorm($("#ck-q").value.trim()), parts=ckParts(q), srv=CK.srv && CK.srv.q===q ? CK.srv : null, hit=h=>parts.every(([p,d])=>h.includes(p) || (d && h.includes(d)));
  const pages=q ? CK.pages.filter(p=>hit(ckNorm(p.t+" "+p.s))) : [];      /* 没输入就只有输入框：菜单侧边栏里都有，不再列一遍（用户 2026-12-27） */
  let recs=[], more=false;
  if(q && CK.recs){
    /* 本机、服务器都有的，用较新的那一份；本机改了没传的时间更晚，自然是本机的 */
    const by=new Map(CK.recs.map(r=>[r.id,r])); (srv ? srv.rows : []).forEach(r=>{ const o=by.get(r.id); if(!o || r.at>o.at) by.set(r.id,r); });
    const all=[...by.values()].filter(r=>hit(r.hay)); more=all.length>30 || !!(srv && srv.more); recs=all.sort((a,b)=>(b.vals.includes(q)-a.vals.includes(q)) || (b.tl.startsWith(q)-a.tl.startsWith(q)) || (b.at-a.at)).slice(0,30)
    .map(r=>({ ic:typeIcon(r.type), t:r.t, s:r.s, go:()=>askOpenRec(r.id).then(()=>window.scrollTo(0,0)) })); }
  const at0=keep ? CK.at : 0;      /* 只是记录读完了、字没变：上下键选到哪一行就留在哪一行 */
  CK.rows=pages.concat(recs); CK.wait=!!q && (!CK.recs || (!recs.length && !!srv && srv.wait));
  const off=!srv || !srv.why || srv.why==="off" ? "" : '<div class="ck-more" role="presentation">'+esc(liveOff(srv.why,"仅搜索本机记录","hanya mencari catatan di perangkat ini","searching records on this device only"))+'</div>';
  const list=$("#ck-list"), h0=list.offsetHeight;
  /* 索引一般几十毫秒就读完：先不动，免得「正在读取」一闪而过；真读得久才显示 */
  if(CK.wait && !CK.rows.length && !slow){ list.querySelectorAll(".ck-row").forEach(x=>x.classList.remove("on")); CK.timer=setTimeout(()=>ckRender(true),400); return; }
  $("#ck-q").setAttribute("aria-expanded",String(!!q));
  list.hidden=!q; list.innerHTML=!q ? "" : CK.rows.length ? CK.rows.map((r,i)=>'<button type="button" class="ck-row'+(i?'':' on')+'" role="option" id="ckr'+i+'" aria-selected="'+(!i)+'" tabindex="-1" data-ck="'+i+'"><span class="ck-ic">'+r.ic+'</span><b>'+esc(r.t)+'</b><small>'+esc(r.s)+'</small><kbd>↵</kbd></button>').join("")+(more ? '<div class="ck-more" role="presentation">'+esc(L3("还有更多","Masih ada lagi","More results"))+'</div>' : "")+off
    : '<div class="ck-no">'+esc(q && CK.wait ? L3("正在读取记录…","Memuat data…","Loading records…") : L3("没有匹配的结果","Tidak ada hasil","No matching results"))+'</div>'+off;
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
  CK.pages=ckPages(); CK.recs=null; CK.srv=null; CK.enter=false; CK.open=(CK.open||0)+1; ckRender(); d.showModal(); $("#ck-q").focus();
  const n=CK.open; setTimeout(()=>{ if(d.open && n===CK.open) ckLoad(); },260);      /* 整理一万多条索引要占一会儿，等弹出动画走完；先打了字就马上读 */
}
function ckLoad(){
  if(CK.recs || CK.loading===CK.open) return;
  const d=$("#cmdk"), n=CK.loading=CK.open;
  const mine=()=>n===CK.open && d.open;
  ckRecs().then(r=>{ if(!mine()) return; CK.recs=r; if($("#ck-q").value.trim()){ ckRender(false,true); if(CK.enter && !CK.wait){ CK.enter=false; ckGo(0); } } })
    .catch(e=>{ console.error("ckRecs",e); if(!mine() || CK.recs) return; CK.loading=0; CK.enter=false;      /* 再打字会重读一次 */
      if($("#ck-q").value.trim() && !CK.rows.length){ clearTimeout(CK.timer); $("#ck-list").hidden=false; $("#ck-list").innerHTML='<div class="ck-no">'+esc(L3("读取记录失败，请重试","Gagal memuat data, coba lagi","Could not load records, please try again"))+'</div>'; } });
}
const ckClose=()=>{ const d=$("#cmdk"); if(d.open) d.close(); };
function ckGo(i){ const r=CK.rows[i]; if(!r) return; ckClose(); pmClose(); iqcSuggClose(); r.go(); }      /* 关掉后焦点回到原来那一格，会把它的候选下拉又带出来 */
$("#cmdk").addEventListener("close",()=>{ clearTimeout(CK.askT); CK.srv=null; CK.recs=null; CK.rows=[]; });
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
$("#ck-q").addEventListener("input",()=>{ ckLoad(); ckAsk(); CK.enter=false; clearTimeout(CK.timer); CK.timer=setTimeout(()=>ckRender(),50); });
document.addEventListener("keydown",e=>{
  if(!(e.ctrlKey||e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase()!=="k") return;
  e.preventDefault();
  if($("#cmdk").open) ckClose();
  else if(!document.querySelector("#acctwrap:not([hidden]),#ntcwrap:not([hidden]),#lightbox:not([hidden])")) ckOpen();
});

