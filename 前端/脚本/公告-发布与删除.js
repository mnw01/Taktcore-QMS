$("#ntcadd").addEventListener("click",async()=>{
  if(!isAdmin()) return;
  const ta=$("#ntctext"), text=(ta.value||"").trim();
  if(!text){ toast(tr("请输入公告内容")); return; }
  if(ta.disabled) return;
  ta.disabled=true;      /* 取清单那一会儿别点两次发两条 */
  let ok=false;
  try{ ok=await noticeEdit(list=>[{ id:uid(), text, at:Date.now() }].concat(list)); }finally{ ta.disabled=false; }
  if(!ok) return;      /* 本机都没存进去，已经提示过；写好的字留着 */
  ta.value="";
  /* 自己发的那条不该把自己的红点点亮 */
  noticeMarkRead(); noticeRender(); noticePaintBadge();
  /* 服务器收到了才说已发布（2026-12-29）：原来断网也说已发布，别人其实看不到 */
  if(await upCfgSent(NOTICE_ID)) toast(tr("公告已发布"));
  else toast(L3("公告尚未发布，已保存在本设备，系统将自动上传。","Pengumuman belum diterbitkan, sudah tersimpan di perangkat ini. Sistem akan mengunggahnya otomatis.","The announcement is not published yet. It is saved on this device and will upload automatically."), 6000);
});
$("#ntclist").addEventListener("click",async e=>{
  const b=e.target.closest("[data-ntcdel]"); if(!b || !isAdmin()) return;
  if(!(await uiConfirm(tr("确定删除该公告？"),{ok:tr("删除"),danger:true}))) return;
  const ok=await noticeEdit(list=>list.filter(n=>n.id!==b.dataset.ntcdel));
  noticeRender(); noticePaintBadge();
  if(ok && !(await upCfgSent(NOTICE_ID))) toast(upCfgKept(), 6000);
});
