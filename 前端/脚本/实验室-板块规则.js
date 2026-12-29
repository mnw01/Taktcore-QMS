/* 实验室：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
boardRules({
  types:{
    lab:{
      /* 实验室记录表按**批号里的日期**归月、品号下拉要列全部品号 —— 这两样进索引，
         打开记录表就只用读日期范围里的那几批，不用把一千多批全读一遍 */
      index(m,r){
        m.ymd=String((r.lab||{}).ymd||"");
        m.model=(r.lab||{}).model||"";
      },
      /* itemNo = 品号、po = 批号（labSave）。批号的 ymd/line/seq 是从上一批带过来的，证明不了人用过 */
      auto:["testDate","itemNo","po"], copyNo:true, photos:true,
      day:"testDate",
      ngOf:metas=>labNgOf(metas),      /* 判定要拿标准表算，索引行里没有 */
      title:m=>[m.model||m.itemNo, m.po||m.ymd]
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
    if(n) toast(n+" "+tr("条历史记录已修复编号，现在可以同步了"));
  },
  list:"#lsheetv",
  fit:["#lrec-wrap","#lstd .lstdwrap"],
  row:{ table:"#lrec-table", lock:"#llockbtn", load:id=>labLoad(id), key:()=>"lab" },
  /* a lab batch keeps its numbers outside `fields`; any reading protects it */
  used(rec){
    const lv=(rec.lab||{}).v||{}, lf=(rec.lab||{}).fat||{};
    return Object.keys(lv).some(k=>(lv[k]||[]).some(x=>String(x==null?"":x).trim())) ||
           !!(String(lf.h||"").trim() || String(lf.i||"").trim());
  },
  async pulled(rec, on, mark){
    if($("#lab").hidden) return;
    if(rec.id===LAB_STD_ID && Array.isArray(rec.std)){ LAB_STD=rec.std; LAB_STD_SEEDED=false; LAB_STD_DIRTY=false; labPaintAll(); }
    else if(on(LR)){ await labLoad(rec.id); mark.list=true; }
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
