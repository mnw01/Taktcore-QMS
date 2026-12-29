/* 来料检验：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
boardRules({
  types:{
    iqc:{
      /* #irec (来料检验记录表) needs the same list-without-opening-every-report
         shape as #frec — date/inspector/verdict live on the meta row */
      index(m,r,f){
        m.date=(f.date||"").trim();
        m.inspector=(f.inspector||"").trim();
        m.cat=(f.cat||"").trim();
        m.verdict=iqcVerdict(r);
        m.override=(r.iqc||{}).override||"";
        /* SPC 控制图（2026-12-19）：物料名称 + 每个量测项一批一个数（见 iqcSpcSum），
           数据分析画图就不用逐条读整条记录 */
        m.name=(f.name||"").trim();
        m.spc=iqcSpcSum(r);
      },
      auto:["date","itemNo","po"], copyNo:true, photos:true      /* itemNo = 品号、po = 供应商（iqcSave） */
    },
    iqcmat:{ notReport:true }      /* 物料资料 */
  },
  keys:["iqc","mat"],
  open:()=>IR,
  box:"#iqc",
  badge:"#isync",
  async reopen(rec){ if(!$("#iqc").hidden) await iqcLoad(rec.id); },
  slot:s=>iqPaintSlot(s),
  screens:{ iqc:{ view:"#iqcv", enter:id=>enterIqc(id), land:()=>irecShow(true), tabs:true } },
  list:"#irec",
  fit:["#irec .irec-wrap","#imat .irec-wrap"],
  live:[{ view:"#irec", box:"#iqc", on:"iqc", types:()=>["iqc","ncr"], span:()=>rangeSpan("#irec-range","#irec-date"), note:"#irec-scope", draw:()=>irecRender() },
    { view:"#idash", box:"#iqc", on:"iqc", types:()=>["iqc","ncr"], span:()=>["",""], note:"#id-scope", draw:()=>idashRender(), once:true }],
  row:{ table:"#irec-table", lock:"#ilockbtn", load:id=>iqcLoad(id), key:()=>"iqc" },
  used(rec){
    const q=rec.iqc||{};
    /* 人工改判本身就是"人动过这条记录"，不能被空记录清理端走 */
    if((q.override||"").trim()) return true;
    /* 结论 / 反馈（2026-12-11）是人写的，写了就不是空记录 */
    if(String(q.fb||"").trim() || String(q.no||"").trim()) return true;      /* 报告编号填了也算（2026-12-29） */
    /* an iqc batch keeps its checklist outside `fields` too — any item switched
       on, or any value typed into one, means the inspector actually worked it */
    const its=q.items||{};
    return Object.keys(its).some(k=>{
      const it=its[k]||{};
      if(it.on) return true;
      /* rows[] 是现在的形状，扁平字段是 2026-08-10 之前的老记录 —— 两种都要看，
         不然没被打开归一化过的老记录会被当成空白清掉 */
      return (Array.isArray(it.rows) ? it.rows : [it]).some(r=>
        ["qty","std","actual","remark","action"].some(kk=>String((r||{})[kk]==null?"":r[kk]).trim()));
    });
  },
  async pulled(rec, on, mark){
    if($("#iqc").hidden) return;
    if(rec.id===IQC_MAT_ID && Array.isArray(rec.mat)){ IQC_MAT=rec.mat; iqcMatReindex(); iqcFillCatFilter(); imatCount(); if(!$("#imat").hidden) imatRender(); }
    else if(on(IR)) await iqcLoad(rec.id);
    else if(rec.type==="iqc") mark.list=true;
  },
  async redraw(mark){ if(mark.list && !$("#irec").hidden) await irecRender(); }
});
