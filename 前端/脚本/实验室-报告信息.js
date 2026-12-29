/* ── 实验室检验报告 ───────────────────────────────────────────────── */
const labRptNoDefault = l => (l.ymd||ymdToday())+(l.seq||"01");
function labReportDefaults(rpt){
  const p=rpt||LR.lab.rpt||{};
  const auto=labVerdict(LR);
  return {
    no:      rptNoOf(p, labRptNoDefault(LR.lab)) || labRptNoDefault(LR.lab),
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
   「改过」、默认值（检验日期、总判定）也被冻在打开那一刻。人改了某一格就只存那一格
   （labRptSet）—— 原来连同其余默认值一起存，之后再改品号 / 批号 / 测试日期，报告不跟着变，
   一张报告上两个品号（2026-12-29 审查第 2 条）。 */
function labPaintRpt(){
  if(!LR) return;
  const d=labReportDefaults();
  LRPT_FIELDS.forEach(([id,k])=>{ const el=$("#"+id); if(el && document.activeElement!==el) el.value=d[k]; });
  const w=$("#lr-overall-warn"), t=labOverallWarn(LR); w.textContent=t; w.hidden=!t;
}
/* 综合判定人工选过、跟现在的判定不一样：报告上注明「人工判定」（2026-12-29）。ovr = 人选的；没有它的是以前改别的格子时
   连带存下来的，分不清是不是人选的，不注明 */
const labOverallManual = rec => { const p=(rec.lab||{}).rpt||{}, o=p.overall; return p.ovr && o && o!==labVerdict(rec) ? o : ""; };
/* 报告上存的综合判定跟现在的判定一个合格一个不合格：提醒核对 */
function labOverallWarn(rec){
  const o=((rec.lab||{}).rpt||{}).overall, v=labVerdict(rec);
  if(!o || !((o==="不合格")!==(v==="不合格")) || (v!=="合格" && v!=="不合格") || o==="有条件通过") return "";
  return L3("报告上的综合判定为「"+o+"」，当前判定为「"+v+"」，请核对。",
    "Penilaian akhir di laporan: "+(o==="合格"?"OK":"NG")+". Penilaian saat ini: "+(v==="合格"?"OK":"NG")+". Mohon diperiksa.",
    "Overall result on the report is "+(o==="合格"?"OK":"NG")+", but the current result is "+(v==="合格"?"OK":"NG")+". Please check.");
}
/* 默认编号 = 批号日期 + 流水号，同一流水号不同机台会同号：打印、提交时重了就加 -2、-3（2026-12-29） */
const labRptNoNext = no => { const m=/^(.*)-(\d+)$/.exec(no); return m ? m[1]+"-"+(+m[2]+1) : no+"-2"; };
const labEnsureNo = (rec,locking) => rptNoEnsure(rec, rec.lab.rpt=rec.lab.rpt||{}, labRptNoDefault(rec.lab), labRptNoNext, ()=>{ if(LR===rec){ labPaintRpt(); labSave(); } else rptNoSave(rec); }, locking);
function labRptSet(k,v){
  if(!LR) return;
  const p=Object.assign({},LR.lab.rpt); delete p[k]; if(k==="no") delete p.noOf;
  if(v!==labReportDefaults(p)[k]) p[k]=v;      /* 跟默认值一样的不存，继续跟着批次走 */
  if(k==="overall"){ if(p.overall!=null) p.ovr=1; else delete p.ovr; }
  LR.lab.rpt=p; labSave();
  if(k==="overall") labPaintRpt();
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

