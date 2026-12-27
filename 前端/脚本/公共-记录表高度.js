/* 记录表这类表格框的高度上限按实际位置算（用户 2026-11-29：「记录表底部留空不一样…都改成和实验室一样」）。
   CSS 的 --recmaxh 是「屏幕高 - 固定值」的估算，筛选栏随窗口宽度折成两行时卡片头部变高，框一顶满
   整页就超出屏幕、多出页面滚动条（1280×720 下成品、来料、制程超 37～57px）。
   电脑上（宽于 760px）改成：上限 = 屏幕底 - 框顶实际位置 - 框下面卡片的内边距 - REC_GAP，
   顶满时卡片底都离屏幕底约 5px（实验室原来就是这样）；记录表、物料 / 产品资料、标准表都算（用户：「标准表物料成品资料也要」）。最少 300px，跟 CSS 的 min-height 一样。
   手机上照旧用 CSS（底部还有提交条，整页本来就要滚）。卡片尺寸变了（切页面、行数变、筛选栏折行）
   和窗口缩放时重算；算出来一样就不写，免得 ResizeObserver 来回触发。 */
const REC_WRAPS=["#frec .frec-wrap","#ftrec .frec-wrap","#ftret .frec-wrap","#rlrec .frec-wrap","#strec .frec-wrap","#stjobs .frec-wrap","#irec .irec-wrap","#imat .irec-wrap",
                 "#iprec .iprec-wrap","#ipmat .iprec-wrap","#orec .orec-wrap","#lrec-wrap","#lstd .lstdwrap","#ncr .nc-lw"];
const REC_GAP=4;   /* 上面取整会多出约 1px，实际留空 5px，跟实验室原来一样 */
function recFit(){
  const wide=innerWidth>760;
  REC_WRAPS.forEach(sel=>{
    const w=document.querySelector(sel); if(!w) return;
    if(!wide){ if(w.style.maxHeight) w.style.maxHeight=""; return; }
    if(!w.offsetParent) return;
    const card=w.closest(".frec-card,.irec-card,.iprec-card,.orec-card,.lcard,.nc-card");
    const r=w.getBoundingClientRect(), below=card ? Math.max(0, card.getBoundingClientRect().bottom - r.bottom) : 0;
    const v=Math.max(300, Math.floor(innerHeight - (r.top + scrollY) - below - REC_GAP))+"px";
    if(w.style.maxHeight!==v) w.style.maxHeight=v;
  });
}
let REC_FIT_RAF=0;
const recFitSoon=()=>{ if(REC_FIT_RAF) return; REC_FIT_RAF=requestAnimationFrame(()=>{ REC_FIT_RAF=0; recFit(); }); };
addEventListener("resize",recFitSoon);
if(window.ResizeObserver){
  const ro=new ResizeObserver(recFitSoon);
  REC_WRAPS.forEach(sel=>{ const w=document.querySelector(sel); const c=w && w.closest(".frec-card,.irec-card,.iprec-card,.orec-card,.lcard"); if(c) ro.observe(c); });
}
