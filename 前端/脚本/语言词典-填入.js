/* 照片格里的「拍照 / 相册」要单独刷一遍。两个原因叠在一起让它翻不过来：
     · 这两个按钮是 mount() 在脚本执行早期建的，那时 I18N 还是空 Map
       （本函数才往里填），建的时候 tr() 只能原样返回中文；
     · 它们长在打印用的那个 A4 容器里，而那个容器是 I18N_SKIP_SEL 里
       故意跳过的打印区（A4 单据的中英双行不能翻），所以 i18nStart() 那遍
       DOM 替换也不会碰它们。
   打印时这两个键本来就 display:none，翻了不影响单据。 */
function i18nPhotoBtns(){
  if(LANG==="zh") return;
  document.querySelectorAll(".pcam > span:last-child").forEach(n=>{ n.textContent=tr("拍照"); });
  document.querySelectorAll(".padd > span:last-child").forEach(n=>{ n.textContent=tr("相册"); });
}
function i18nFillDomain(){
  /* 英语：一张以中文为键的表就够了（车间、工序、不良描述、SIP 都已收在 I18N_EN 里，工序不分车间同一个译法） */
  if(LANG==="en"){ for(const k in I18N_EN) I18N.set(k,I18N_EN[k]); return; }
  for(const k in I18N_ID) I18N.set(k,I18N_ID[k]);
  /* 车间：弹簧床垫车间 → Spring */
  IPQC_WS.forEach(w=>{ if(w.id) I18N.set(w.zh,w.id); });
  /* 不良描述：同一句在不同工序下的印尼语是一致的（导入时校验过没有冲突），
     所以可以摊平成一张表 */
  for(const k in IPQC_DEFECTS)
    IPQC_DEFECTS[k].forEach(d=>{ if(d[1] && !I18N.has(d[0])) I18N.set(d[0],d[1]); });
}

