$("#ntcadd").addEventListener("click",async()=>{
  if(!isAdmin()) return;
  const ta=$("#ntctext"), text=(ta.value||"").trim();
  if(!text){ toast(tr("请输入公告内容")); return; }
  if(ta.disabled) return;
  ta.disabled=true;      /* 取清单那一会儿别点两次发两条 */
  try{ await noticeEdit(list=>[{ id:uid(), text, at:Date.now() }].concat(list)); }finally{ ta.disabled=false; }
  ta.value="";
  /* 自己发的那条不该把自己的红点点亮 */
  noticeMarkRead(); noticeRender(); noticePaintBadge();
  toast(tr("公告已发布"));
});
$("#ntclist").addEventListener("click",async e=>{
  const b=e.target.closest("[data-ntcdel]"); if(!b || !isAdmin()) return;
  if(!(await uiConfirm(tr("确定删除该公告？"),{ok:tr("删除"),danger:true}))) return;
  await noticeEdit(list=>list.filter(n=>n.id!==b.dataset.ntcdel));
  noticeRender(); noticePaintBadge();
});
