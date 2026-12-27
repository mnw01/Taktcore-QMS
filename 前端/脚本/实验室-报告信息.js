/* ── 实验室检验报告 ───────────────────────────────────────────────── */
function labReportDefaults(){
  const p=LR.lab.rpt||{};
  const s=labStdOf(LR.lab.model);
  const auto=labVerdict(LR);
  return {
    no:      p.no      || (LR.lab.ymd||ymdToday())+(LR.lab.seq||"01"),
    kind:    p.kind    || "样品",
    sup:     p.sup     || "",
    mat:     p.mat     || "",
    matNo:   p.matNo   || LR.lab.model || "",
    spec:    p.spec    || "",
    qty:     p.qty     || "3 片",
    /* 抽样日期默认是检验日期前一天（8/11 检验，抽样默认 8/10）——跟批号本来
       就默认测试日期前一天是同一个道理：海绵头一天裁，第二天测 */
    sdate:   p.sdate   || (()=>{
      const t=parseDMY(LR.fields.testDate);
      if(!t) return slashDate(LR.fields.testDate);
      t.setDate(t.getDate()-1);
      return slashDate(fmtD(t));
    })(),
    basis:   p.basis   || "《海绵性能测试标准》",
    idate:   p.idate   || slashDate(LR.fields.testDate),
    temp:    p.temp    || "",
    rh:      p.rh      || "",
    overall: p.overall!=null ? p.overall : (auto==="合格"||auto==="不合格" ? auto : ""),      /* 没有标准 / 还没判定的留空，不默认合格 */
    remark:  p.remark  || ""
  };
}
const LRPT_FIELDS=[["lr-no","no"],["lr-kind","kind"],["lr-sup","sup"],["lr-mat","mat"],
  ["lr-no2","matNo"],["lr-spec","spec"],["lr-qty","qty"],["lr-sdate","sdate"],
  ["lr-basis","basis"],["lr-idate","idate"],["lr-temp","temp"],["lr-rh","rh"],
  ["lr-overall","overall"],["lr-remark","remark"]];
/* 检验报告信息常态显示（用户 2026-11-20 去掉了「出检验报告」按钮和 ✕），所以每次画这一批
   都要把它填上 —— labPaintAll 里调。**只显示默认值，不写回 LR.lab.rpt**：原来是点「出检验
   报告」那一刻才把默认值落进记录，现在每画一次都落的话，一条只是打开看看的批次也会被写成
   「改过」、默认值（检验日期、总判定）也被冻在打开那一刻。人真的改了某一格，才连同其余默认
   值一起落进记录（labRptSet），跟原来点开再改的结果一样。 */
function labPaintRpt(){
  if(!LR) return;
  const d=labReportDefaults();
  LRPT_FIELDS.forEach(([id,k])=>{ const el=$("#"+id); if(el && document.activeElement!==el) el.value=d[k]; });
}
function labRptSet(k,v){
  if(!LR) return;
  const d=labReportDefaults();        /* 已存的值优先、空的补默认值（见 labReportDefaults） */
  if((LR.lab.rpt||{}).overall==null) delete d.overall;      /* 综合判定没人选过就不落，继续跟着实测值 */
  LR.lab.rpt=d; LR.lab.rpt[k]=v; labSave();
}
LRPT_FIELDS.forEach(([id,k])=>{
  $("#"+id).addEventListener("input",e=>labRptSet(k,e.target.value));
  $("#"+id).addEventListener("change",e=>labRptSet(k,e.target.value));
  $("#"+id).addEventListener("blur",()=>setTimeout(labPaintRpt,0));      /* 清空的格子离开后显示回默认值，跟打印的一样 */
});
$(".lstep",$("#lrpt")).addEventListener("click",e=>{
  const b=e.target.closest("[data-rno]"); if(!b) return;
  const cur=$("#lr-no").value.trim();
  const m=/^(\d{6})(\d{2})$/.exec(cur);
  if(!m){ toast(tr("报告编号须为 8 位：年月日 + 流水号")); return; }
  const n=Math.max(1,Math.min(99,parseInt(m[2],10)+(+b.dataset.rno)));
  $("#lr-no").value=m[1]+String(n).padStart(2,"0");
  labRptSet("no", $("#lr-no").value);
});

