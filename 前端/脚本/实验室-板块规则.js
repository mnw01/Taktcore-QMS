/* 实验室：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
boardRules({
  types:{
    lab:{
      /* 实验室记录表按**批号里的日期**归月、品号下拉要列全部品号 —— 这两样进索引，
         打开记录表就只用读日期范围里的那几批，不用把一千多批全读一遍 */
      index(m,r){
        m.ymd=String((r.lab||{}).ymd||"");
        m.model=(r.lab||{}).model||"";
        const l=r.lab||{}; m.rptNo=rptNoOf(l.rpt,labRptNoDefault(l))||(r.locked?labRptNoDefault(l):"");   /* 查重号用，见 rptNoEnsure */
      },
      /* itemNo = 品号、po = 批号（labSave）。批号的 ymd/line/seq 是从上一批带过来的，证明不了人用过 */
      auto:["testDate","itemNo","po"], copyNo:true, photos:true,
      day:"testDate",
      ngOf:metas=>labNgOf(metas),      /* 判定要拿标准表算，索引行里没有 */
      title:m=>[m.model||m.itemNo, m.po||m.ymd],
      rpt:{ of:r=>{ const l=r.lab=r.lab||{}; return l.rpt=l.rpt||{}; }, base:r=>labRptNoDefault(r.lab||{}), next:no=>labRptNoNext(no) }
    },
    labstd:{ notReport:true }      /* 品号标准表 */
  },
  keys:["lab","std"],
  open:()=>LR,
  box:"#lab",
  badge:"#lsync",
  async reopen(rec){ if(!$("#lab").hidden) await labLoad(rec.id); },
  slot:s=>lphPaintSlot(s),
  screens:{ lab:{ view:"#lab .lwrap", enter:id=>enterLab(id), land:()=>labShow("sheet"), tabs:true } },
  async boot(metas){
    const n=await migrateLabIds(metas);
    if(n) toast(n+" "+tr("条历史记录的编号已修复，可正常上传"));
  },
  list:"#lsheetv",
  fit:["#lrec-wrap","#lstd .lstdwrap"],
  live:[{ view:"#lsheetv", box:"#lab", on:"lab", types:()=>["lab","ncr"], span:()=>rangeSpan("#lrec-range","#lrec-date"), note:"#lrec-scope", draw:()=>labSheetLoad() },
    { view:"#ldash", box:"#lab", on:"lab", types:()=>["lab"], span:()=>["",""], note:"#ld-scope", draw:()=>labDashLoad(), once:true }],
  row:{ table:"#lrec-table", lock:"#llockbtn", load:id=>labLoad(id), key:()=>"lab" },
  /* a lab batch keeps its numbers outside `fields`; any reading protects it.
     品号要人选（新批次不带上一批的），选了、填了报告信息、人工改判过，都不是空记录（2026-12-29 审查第 7 条） */
  used(rec){
    const l=rec.lab||{}, lv=l.v||{}, lf=l.fat||{}, p=l.rpt||{};
    if([l.model,l.override,l.why].concat(Object.values(p)).some(x=>String(x==null?"":x).trim())) return true;
    return Object.keys(lv).some(k=>(lv[k]||[]).some(x=>String(x==null?"":x).trim())) ||
           !!(String(lf.h||"").trim() || String(lf.i||"").trim());
  },
  async pulled(rec, on, mark){
    /* 标准表不管停在哪一屏都换上：首页的不合格数也按它算（2026-12-29） */
    if(rec.id===LAB_STD_ID){
      if(!Array.isArray(rec.std)) return;
      LAB_STD=rec.std; LAB_STD_SEEDED=false; LAB_STD_DIRTY=false;
      if(!$("#lab").hidden && LR) labPaintAll();
      return;
    }
    if($("#lab").hidden) return;
    if(on(LR)){ await labLoad(rec.id); mark.list=true; }
    else if(rec.type==="lab") mark.list=true;
  },
  async redraw(mark){
    if(!mark.list) return;
    await labRefreshList();
    /* 测试表画的是 LAB_SHEET，打开时读一次 —— 不重读就还是旧数据。品号下拉
       一并重建（labSheetLoad 里），新品号才选得到。 */
    if(!$("#lsheetv").hidden) await labSheetLoad();
  }
});
