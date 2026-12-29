/* 结构示意图：给同步、页面切换用的规则，格式见「公共-板块规则」。图纸、生成任务、画图服务状态，都不是检验报告 */
boardRules({
  types:{ struct:{ notReport:true, openRec(){ location.hash="#/struct"; } }, structjob:{ notReport:true }, structagent:{ notReport:true } },
  keys:["structjob","structagent"],
  box:"#struct",
  badge:"#stsync",
  screens:{ struct:{
    view:"#stview", alt:"#stjobv", cur:()=>ST, go:(h,back)=>enterStruct(back), keepCur:true,
    snap:()=>!$("#stview").hidden && ST ? { view:"view", id:ST.id, list:ST_LIST, lang:ST_LANG, fmt:ST_FMT }
           : ST_LIST==="jobs" ? { view:"jobs", list:"jobs" } : null,
    resumed(){ stRender().catch(()=>{}); }
  } },
  list:"#strec",
  fit:["#strec .frec-wrap","#stjobs .frec-wrap"],
  pulled(rec, on, mark){
    if(rec.type!=="struct" && rec.type!=="structjob" && rec.type!=="structagent") return;
    mark.list=true;
    if(ST && ST.id===rec.id) mark.open=true;
  },
  async redraw(mark){
    if(!mark.list || $("#struct").hidden) return;
    await stRender();
    /* 正开着的那个型号被别的设备改过（补传 / 替换了文件）：重读一遍再画 */
    if(mark.open && ST && !$("#stview").hidden){
      const f=await dbGet(ST.id).catch(()=>null);
      if(f){ ST=f; stPaint(); }
    }
  }
});
