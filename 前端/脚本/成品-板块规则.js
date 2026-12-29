/* 成品检验：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
boardRules({
  types:{
    fqc:{
      /* the fqc record table (#frec) needs verdict/inspDate/inspector to list
         pass/fail without opening every report — keeping them on the lightweight
         meta row is what makes that list-building not have to pull every report's
         photo blobs into memory just to render a table of who passed */
      index(m,r,f){
        m.inspDate=(f.inspDate||"").trim();
        m.inspector=(f.inspector||"").trim();
        m.verdict=(r.checks||{}).verdict||"accept";
        m.desc=(f.desc||"").trim();
        m.mattress=(f.mattress||"").trim();
        m.hard=(f.hard||"").trim();    /* 软硬度：数据分析的「软硬度分布」要它 */
        m.nw=(f.nw||"").trim();        /* 净重：数据分析的 SPC 控制图要它（2026-12-19） */
        /* 判了拒收的检查项（pk1…fa9）：数据分析的「不合格项分析」要它 */
        m.ngItems=FQC_ITEM_KEYS.filter(k=>(r.checks||{})[k]==="reject");
      },
      auto:["inspDate"], photos:true,
      day:"inspDate"
    }
  },
  /* 检查项默认全是接受，改过任何一项（拒收 / 返工）就是有人用过（2026-12-29） */
  used:rec=>(rec.type||"fqc")==="fqc" && Object.values(rec.checks||{}).some(v=>v && v!=="accept"),
  open:()=>R,
  box:"#mod",
  badge:"#sync",
  reopen(rec){ R=rec; relabel(); paintAll(); },
  synced(){ if(!$("#mod").hidden) relabel(); },
  slot:s=>paintSlot(s),
  screens:{ fqc:{ view:".wrap", enter:id=>enterFqc(id), ready:()=>MOD_SHOWN, land:m=>{ fqcHead(m); frecShow(true); }, tabs:true } },
  list:"#frec",
  fit:["#frec .frec-wrap"],
  live:[{ view:"#frec", box:"#mod", on:"fqc", types:()=>["fqc","ncr"], span:()=>rangeSpan("#frec-range","#frec-date"), note:"#frec-scope", draw:()=>frecRender() },
    { view:"#fdash", box:"#mod", on:"fqc", types:()=>["fqc"], span:()=>["",""], note:"#fd-scope", draw:()=>fqcDashRender(), once:true }],
  row:{ table:"#frec-table", lock:"#lockbtn", load:id=>load(id, true), key:()=>"fqc" },
  pulled(rec, on, mark){
    if(on(R)){ R=rec; relabel(); paintAll(); }
    /* 成品原来没有这个标记，记录表（=落地屏）在同步后不会重画 */
    if((rec.type||"fqc")==="fqc") mark.list=true;
  },
  /* #frec 自己的 hidden 挡不住"人在首页"这种情况（祖先隐藏不会传染到 hidden
     属性上），所以还要看板块本身开着没有 */
  async redraw(mark){ if(mark.list && !$("#mod").hidden && !$("#frec").hidden) await frecRender(); }
});
