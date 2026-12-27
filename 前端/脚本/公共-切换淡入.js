/* ── 换板块时内容淡入（2026-12-27）────────────────────────────────────
   原来是先露出空壳、把空壳淡进来，记录表过几十到几百毫秒才忽然蹦出来（慢电脑接近一秒）。现在新板块的内容
   先不露出来，等表画好再整块淡入；最多等 SW_MAX，超时先露出来，表到了只淡表身。
   只管透明度，不碰 hidden：各板块怎么开、落在哪一屏照旧。 */
const SW_ROOTS=["#home","#mod","#lab","#iqc","#ipqc","#oqc","#cfr1633","#roll","#struct","#ncr"], SW_MAX=600;
let SW_TOK=0;
/* 正开着的记录表；开着的是录入页 / 数据分析就没有 */
function swList(root){
  return root.id==="ncr" ? root.querySelector(".nc-lwrap")
    : [...root.querySelectorAll("#frec,#irec,#iprec,#orec,#ftrec,#rlrec,#lsheetv,#strec")].find(e=>e.getClientRects().length) || null;
}
function swReady(root){
  if(root.id==="home") return true;
  if(root.id==="ncr" && NC_VIEW!=="list") return !!$("#ncbody").firstElementChild && !swList(root);      /* 开着单子 / 设置 */
  const v=swList(root); if(!v) return root.id!=="ncr";
  /* 每张表都是画的时候才有表身，空表也有；实验室「读取中…」那一行不算 */
  return !!v.querySelector("tbody:not(.ld)");
}
function swFade(els){ els.forEach(e=>{ if(e.animate) e.animate([{opacity:0},{opacity:1}],{duration:200,easing:"ease-out"}); }); }
function swWatch(root){
  const tok=++SW_TOK, t0=performance.now(); let late=false;
  SW_ROOTS.forEach(s=>$(s).classList.remove("sw-wait"));
  if(matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  root.classList.add("sw-wait");
  const show=()=>{ root.classList.remove("sw-wait"); swFade([...root.children].filter(e=>!e.matches(".bar,.hd-top") && e.getClientRects().length)); };
  const tick=()=>{
    if(tok!==SW_TOK) return;
    const ms=performance.now()-t0;
    if(swReady(root)){ if(!late) show(); else { const v=swList(root); if(v) swFade([...v.querySelectorAll("tbody")]); } return; }
    if(!late && ms>SW_MAX){ late=true; show(); }
    if(ms<5000) setTimeout(tick,16);
  };
  tick();
}
{ const obs=new MutationObserver(ms=>{ const r=ms.map(m=>m.target).filter(n=>!n.hidden && ms.some(m=>m.target===n && m.oldValue!==null)).pop(); if(r) swWatch(r); });
  SW_ROOTS.forEach(s=>obs.observe($(s),{attributes:true,attributeFilter:["hidden"],attributeOldValue:true})); }
SIDE_MQ.addEventListener("change",()=>{ sideOpen(false); sideRender(); setTimeout(()=>{ try{ heatWidthChanged(); }catch(err){} },60); });
/* sideInit() 在 boot() 开头调 —— 要用 tr()，词典在文件更后面才声明 */

/* 分段控件的滑块（样式见 .segnav .seg-ind）。不去改六个板块各自切 .cur 的那几行，
   而是盯着 class 变化：哪个按钮拿到 .cur，滑块就滑过去。所在板块刚从隐藏变显示时
   尺寸从 0 变成实际宽度，ResizeObserver 会补一次定位；第一次定位不带动画。 */
function segInit(){
  document.querySelectorAll(".segnav").forEach(nav=>{
    if(nav.querySelector(".seg-ind")) return;
    const ind=document.createElement("i");
    ind.className="seg-ind still"; ind.setAttribute("aria-hidden","true");
    nav.insertBefore(ind, nav.firstChild);
    nav.classList.add("has-ind");
    let placed=false;
    const place=()=>{
      const cur=nav.querySelector("button.cur:not([hidden])");
      if(!cur || !cur.offsetWidth){ ind.style.opacity="0"; return; }
      if(!placed) ind.classList.add("still");
      ind.style.opacity="1";
      ind.style.width=cur.offsetWidth+"px";
      ind.style.transform="translateX("+cur.offsetLeft+"px)";
      if(!placed){ placed=true; requestAnimationFrame(()=>requestAnimationFrame(()=>ind.classList.remove("still"))); }
    };
    new MutationObserver(place).observe(nav,{subtree:true,attributes:true,attributeFilter:["class","hidden"]});
    if(window.ResizeObserver) new ResizeObserver(()=>{ if(!nav.offsetWidth) placed=false; place(); }).observe(nav);
    place();
  });
}

