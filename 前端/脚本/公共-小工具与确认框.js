/* ── tiny helpers ─────────────────────────────────────────────────── */
const esc = s => String(s==null?"":s).replace(/[&<>"']/g,
  c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $  = (s,r)=> (r||document).querySelector(s);
const el = (t,c,h)=>{const n=document.createElement(t); if(c)n.className=c; if(h!=null)n.innerHTML=h; return n;};
/* 提示条：跟弹窗同一个位置（电脑顶部居中、手机底部）。鼠标停在上面不消失，移开重新计时；点一下收起。
   每次都重新放到最上层（popover）：弹窗开着时它跟弹窗在同一处，不这样会被弹窗盖住 */
let toastTimer, toastMs=2600;
const toastArm=()=>{ clearTimeout(toastTimer); toastTimer=setTimeout(()=>$("#toast").classList.remove("on"), toastMs); };
function toast(msg,ms){
  const t=$("#toast");
  if(t.showPopover) try{ if(t.matches(":popover-open")) t.hidePopover(); t.showPopover(); }catch(e){}
  t.textContent=msg; t.classList.add("on");
  toastMs=ms||2600; toastArm();
}
$("#toast").addEventListener("mouseenter",()=>clearTimeout(toastTimer));
$("#toast").addEventListener("mouseleave",toastArm);
$("#toast").addEventListener("click",e=>{ clearTimeout(toastTimer); e.currentTarget.classList.remove("on"); });
/* 弹窗开着时，弹窗以外的元素收不到鼠标（提示条也算），点上去会落到它下面的弹窗上：按坐标认，效果跟上面三条一样 */
const toastAt=e=>{ const t=$("#toast"); if(!t.classList.contains("on") || !document.querySelector("dialog[open]") || !matchMedia("(hover:hover)").matches) return false;
  const r=t.getBoundingClientRect(); return e.clientX>=r.left && e.clientX<=r.right && e.clientY>=r.top && e.clientY<=r.bottom; };
let toastHeld=false;
document.addEventListener("mousemove",e=>{ const on=toastAt(e); if(on===toastHeld) return; toastHeld=on; if(on) clearTimeout(toastTimer); else toastArm(); },true);
["mousedown","click"].forEach(n=>document.addEventListener(n,e=>{ if(!toastAt(e)) return; e.preventDefault(); e.stopPropagation();
  if(n==="click"){ clearTimeout(toastTimer); toastHeld=false; $("#toast").classList.remove("on"); } },true));
/* 线条图标：24 格、1.7 线宽，跟侧边栏图标同一画法；颜色跟文字走（currentColor） */
const UI_SVG=p=>'<svg class="uico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';
const UI_ICO={
  cam:  UI_SVG('<path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.2l1.5-2h6.6l1.5 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><circle cx="12" cy="12.8" r="3.4"/>'),
  doc:  UI_SVG('<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4"/>'),
  plus: UI_SVG('<path d="M12 5.5v13M5.5 12h13"/>')
};
/* ── 确认 / 提示对话框（2026-12-04 换掉浏览器自带的 confirm / alert / prompt）──────
   uiConfirm(msg,{title,ok,danger}) → Promise<boolean>
   uiAlert(msg)                     → Promise<true>
   uiPrompt(title,{value,placeholder}) → Promise<string|null>（取消 = null，同原生 prompt）
   另可给：node 说明下面接的内容 · no 取消键的字 · onOk 点确定只做这件事，框不关（同步状态用）
   没给 title 时，msg 第一行里的第一个问号之前当标题、后面当说明（「确定删除该报告？照片将一并删除…」）；
   第一行没有问号就第一行当标题。一次只开一个，后来的排队。
   浏览器没有 <dialog>（很老的安卓自带浏览器）时退回原生框。
   **改成 await 之后，等用户点的这段时间里同步可能把当前那份记录换成新对象** —— 原生 confirm
   会卡住整个页面，不会有这事。所以 lockAsk / photoDropOne 多收一个 cur()，点完确认回来
   发现已经不是同一个对象就当取消，不往旧对象上写。 */
let UID_Q=Promise.resolve();
function uiDialog(o){
  const run=()=>new Promise(res=>{
    const d=$("#uidlg");
    if(!d || typeof d.showModal!=="function"){
      const t=(o.title ? o.title+"\n\n" : "")+(o.msg||"")+(o.node ? [...o.node.querySelectorAll("p,li")].map(x=>[...(x.children.length ? x.children : [x])].map(y=>y.textContent).join(" · ")).join("\n") : "");
      const v=o.kind==="alert" ? (alert(t), true) : o.kind==="prompt" ? prompt(t, o.value||"") : confirm(t);
      if(v && o.onOk) o.onOk();
      res(v); return;
    }
    let title=o.title||"", msg=String(o.msg||"");
    if(!title){
      const m=/^([^\n]*?[？?])\s*([\s\S]+)$/.exec(msg) || /^([^\n]*)\n+([\s\S]+)$/.exec(msg);
      if(m){ title=m[1]; msg=m[2]; } else { title=msg; msg=""; }
    }
    msg=msg.trim();
    d.classList.toggle("danger", !!o.danger); d.dataset.kind=o.kind;
    $(".ud-t",d).textContent=title;
    const m=$(".ud-m",d); m.textContent=msg; if(o.node) m.append(o.node); m.hidden=!msg && !o.node;
    const inp=$(".ud-in",d); inp.hidden=o.kind!=="prompt"; inp.value=o.value||""; inp.placeholder=o.placeholder||"";
    const no=$(".ud-no",d), ok=$(".ud-ok",d);
    no.hidden=o.kind==="alert"; no.textContent=o.no || tr("取消");
    ok.textContent=o.ok || tr("确定");
    let val=false;
    const done=v=>{ val=v; if(d.open) d.close(); };
    no.onclick=()=>done(false); $(".ud-x",d).onclick=()=>done(o.kind==="alert");
    $("form",d).onsubmit=e=>{ e.preventDefault(); o.onOk ? o.onOk() : done(true); };
    d.onclick=e=>{ if(e.target===d) done(o.kind==="alert"); };       /* 点框外 = 取消（提示框 = 知道了） */
    d.onkeydown=e=>{ if(e.key==="Escape") e.stopPropagation(); };      /* 别让底下的问答面板 / 账号浮层也跟着关 */
    d.onclose=()=>{ d.onclose=null; res(o.kind==="prompt" ? (val ? inp.value : null) : o.kind==="alert" ? true : !!val); };
    d.showModal();
    (o.kind==="prompt" ? inp : o.danger ? no : ok).focus();
  });
  return (UID_Q=UID_Q.then(run,run));
}
const uiConfirm=(msg,o)=>uiDialog(Object.assign({kind:"confirm",msg},o||{}));
const uiAlert=(msg,o)=>uiDialog(Object.assign({kind:"alert",msg},o||{}));
const uiPrompt=(title,o)=>uiDialog(Object.assign({kind:"prompt",title},o||{}));
function today(){
  const d=new Date(), p=n=>String(n).padStart(2,"0");
  return p(d.getDate())+"/"+p(d.getMonth()+1)+"/"+d.getFullYear();
}

