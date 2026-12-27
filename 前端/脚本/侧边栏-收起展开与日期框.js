document.addEventListener("click",e=>{
  if(e.target.closest("[data-snmenu]")) sideOpen(true);
});
/* 日期框点哪儿都弹日期选择（用户 2026-11-21：原来只有点右边那个小日历图标才弹，太难点）。
   全页一处挂在 document 上，各板块 36 个日期框不用一个个改；只读 / 禁用的不弹。
   用 mousedown + preventDefault：不让光标进到「年 / 月 / 日」数字段里（用户：一点就选中
   2026 去改数字，跟旁边的下拉框不一样），只弹日历。键盘 Tab 进去照样能直接打字。
   只管**鼠标**：手机点日期框系统本来就弹选择器，触屏之后补发的那个 mousedown 不拦，
   不然安卓上会弹两次——靠紧挨着的 pointerdown 记下是不是鼠标。 */
let PT_LAST="";
document.addEventListener("pointerdown",e=>{ PT_LAST=e.pointerType||""; },true);
document.addEventListener("mousedown",e=>{
  const el=e.target;
  if(e.button!==0 || PT_LAST!=="mouse") return;
  if(!(el instanceof HTMLInputElement) || !/^(date|month|week|time|datetime-local)$/.test(el.type)) return;
  if(el.readOnly || el.disabled || typeof el.showPicker!=="function") return;
  e.preventDefault();
  try{ el.showPicker(); }catch(err){}
});
$("#snshade").addEventListener("click",()=>sideOpen(false));
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && $("#sidenav").classList.contains("open")) sideOpen(false); });
$("#sidenav").addEventListener("click",e=>{
  const b=e.target.closest("[data-sn]"); if(!b) return;
  const k=b.dataset.sn;
  if(k==="theme"){ themeSet(themeNow()==="dark"?"light":"dark"); return; }
  /* 语言：打开一个小菜单（不关抽屉，菜单就长在侧边栏里） */
  if(k==="lang"){ sideLangMenu(!SN_LANG_MENU || SN_LANG_MENU.hidden); return; }
  if(k==="toggle"){
    try{ localStorage.setItem(SIDE_MINI_KEY, sideMini()?"0":"1"); }catch(err){}
    sideToggle();
    return;
  }
  sideOpen(false);
  /* 「系统」那几项点的是原来首页右上角那组按钮（藏在侧边栏底部），逻辑一行不改 */
  if(k==="find"){ ckOpen(); return; }
  if(k==="notice"){ $("#ntcbtn").click(); return; }
  if(k==="ask"){ askOpen(); return; }
  if(k==="logout"){ $("#logout").click(); return; }
  if(k==="pw"){ acctOpen("pw"); return; }
  if(k==="users"){ acctOpen("users"); return; }
  if(k==="cal"){
    if(SIDE_GO){ SIDE_GO=""; sideMark(); }      /* 刚点过别的板块还没打开：以这一次为准 */
    /* 日历顺手选中角标那一天，右边分布就是那天各板块的不合格 */
    if(!$("#home").hidden){ if(SIDE_NG_DAY && HEAT_LAST_ROWS){ HEAT_SEL=SIDE_NG_DAY; renderHeat(HEAT_LAST_ROWS); } $("#hheat").scrollIntoView({behavior:"smooth",block:"center"}); return; }
    SIDE_TO_CAL=true; location.hash="#/"; return;
  }
  const h = k==="home" ? "#/" : "#/"+k;
  if(b.classList.contains("on")){ location.hash=h; return; }
  /* 底色在点下去那一刻就滑，画出第一帧再开板块。连点两项时只认最后一项 */
  SIDE_GO=k; SIDE_GO_SET=false; sideMark();
  afterFrame(()=>{ if(SIDE_GO!==k) return; SIDE_GO_SET=true; if(location.hash===h) SIDE_GO=""; location.hash=h; if(!SIDE_GO) sideMark(); });
});
/* 收起 / 展开（2026-12-27 重做，用户：「收起展开还是生硬」）。
   原来生硬在三处：小标题一下变成细线，下面的菜单整体跳一截；退出、主题几个按钮直接换位置；
   右边的大表每一帧都要重排，一帧几十毫秒。
   现在：新版面一次排好，侧边栏的宽度、小标题高度、按钮位置从旧的量值平滑播到新的；
   右边内容交给浏览器的画面过渡，不逐帧重排（不支持的浏览器仍用 body 的 padding 过渡）。 */
const SIDE_MOVE={duration:220,easing:"cubic-bezier(.4,0,.2,1)"};
let SIDE_VT=0, SIDE_RUN=[];
function sideSnap(){
  const nav=$("#sidenav"), P=["height","paddingTop","paddingBottom","marginTop","marginRight","marginBottom","marginLeft","borderTopWidth"];
  const pick=(e,ks)=>{ const c=getComputedStyle(e), o={}; ks.forEach(k=>{ o[k]=c[k]; }); return o; };
  return { w:nav.offsetWidth, mini:nav.classList.contains("mini"),
    secs:[...nav.querySelectorAll(".sn-body .sn-sec")].map(e=>({e, box:pick(e,P), tx:pick(e,["fontSize","lineHeight","color","borderTopColor"])})),
    rows:[...nav.querySelectorAll(".sn-item")].map(e=>({e, h:e.offsetHeight})),
    boxes:[...nav.querySelectorAll(".sn-me,.sn-bottom")].map(e=>({e, h:e.offsetHeight,
      btns:[...e.querySelectorAll(".sn-btn")].map(b=>{ const r=b.getBoundingClientRect(), p=e.getBoundingClientRect(); return {b, x:r.left-p.left, y:r.top-p.top}; }) })) };
}
function sidePlay(a,b){
  const go=(e,from,to)=>{ SIDE_RUN.push(e.animate([from,to],SIDE_MOVE)); };
  go($("#sidenav"),{width:a.w+"px"},{width:b.w+"px"});
  a.secs.forEach((o,i)=>{ const n=b.secs[i]; if(!n || n.e!==o.e) return;
    /* 小标题：字号不变、颜色淡掉，高度收成细线（反过来同理） */
    const full=(a.mini?n:o).tx, line=(a.mini?o:n).tx.borderTopColor, fix={fontSize:full.fontSize,lineHeight:full.lineHeight,borderTopStyle:"solid",borderTopColor:line};
    go(o.e,{...o.box,...fix,color:a.mini?"transparent":full.color},{...n.box,...fix,color:a.mini?full.color:"transparent"}); });
  a.rows.forEach((o,i)=>{ const n=b.rows[i]; if(n && n.e===o.e && n.h!==o.h) go(o.e,{height:o.h+"px"},{height:n.h+"px"}); });
  a.boxes.forEach((o,i)=>{ const n=b.boxes[i]; if(!n || n.e!==o.e) return;
    const H=x=>({height:x.h+"px",flexBasis:x.h+"px",minHeight:"0"});
    go(o.e,H(o),H(n));
    o.btns.forEach((q,j)=>{ const t=n.btns[j]; if(t) go(q.b,{transform:"translate("+(q.x-t.x)+"px,"+(q.y-t.y)+"px)"},{transform:"none"}); }); });
}
function sideToggle(){
  const root=SW_ROOTS.map(x=>$(x)).find(e=>e && !e.hidden), H=document.documentElement;
  const swap=()=>{ const a=sideSnap(); SIDE_RUN.splice(0).forEach(x=>x.cancel()); sideRender(); return [a,sideSnap()]; };      /* 连点两次：从眼前的位置接着走，先停掉上一次，不然量到的终点是半路 */
  const late=()=>setTimeout(()=>{ try{ heatWidthChanged(); }catch(e){} }, 260);
  if(!H.animate || matchMedia("(prefers-reduced-motion:reduce)").matches){ sideRender(); late(); return; }
  if(!document.startViewTransition || !root){ const r=swap(); sidePlay(r[0],r[1]); late(); return; }
  const n=++SIDE_VT, tag=[[root,"qc-main"],[$("#askwrap"),"qc-ask"],[$("#updbar"),"qc-upd"],[$("#toast"),"qc-toast"]];
  const clear=()=>{ if(n!==SIDE_VT) return; tag.forEach(([e])=>{ e.style.viewTransitionName=""; }); H.classList.remove("side-vt"); };
  tag.forEach(([e,v])=>{ e.style.viewTransitionName=e.hidden?"":v; }); H.classList.add("side-vt");
  let r=null;
  const vt=document.startViewTransition(()=>{ r=swap(); try{ heatFit(); }catch(e){} });
  vt.ready.then(()=>sidePlay(r[0],r[1])).catch(()=>{});      /* 页面在后台时浏览器会跳过：版面已经换好，不播就是了 */
  vt.finished.then(clear,clear);
}
/* 侧边栏宽度变了（收起 / 展开、横竖屏）：底色跟着量一次 */
if(window.ResizeObserver) new ResizeObserver(()=>sideMark()).observe($("#snbody"));

