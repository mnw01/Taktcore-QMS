$("#ntcadd").addEventListener("click",async()=>{
  if(!isAdmin()) return;
  const ta=$("#ntctext"), text=(ta.value||"").trim();
  if(!text){ toast(tr("请输入公告内容")); return; }
  const list=[{ id:uid(), text, at:Date.now() }].concat(NOTICES);
  await noticeSave(list);
  ta.value="";
  /* 自己发的那条不该把自己的红点点亮 */
  noticeMarkRead(); noticeRender(); noticePaintBadge();
  toast(tr("公告已发布"));
});
$("#ntclist").addEventListener("click",async e=>{
  const b=e.target.closest("[data-ntcdel]"); if(!b || !isAdmin()) return;
  if(!(await uiConfirm(tr("确定删除该公告？"),{ok:tr("删除"),danger:true}))) return;
  await noticeSave(NOTICES.filter(n=>n.id!==b.dataset.ntcdel));
  noticeRender(); noticePaintBadge();
});
