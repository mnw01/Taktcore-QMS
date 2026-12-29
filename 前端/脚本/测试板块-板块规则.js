/* 测试板块（压缩恢复、美标 / 欧标滚压）：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」。三种记录同一套 */
const ROLL_RULE={
  index(m,r){ rlMeta(m, r); },      /* 记录表要的品号 / 客户 / 结论等，见 rlMeta */
  /* itemNo / po 是品号、样品编号的镜像（见 rlSave）；purpose 新建时默认「留样」 */
  auto:["testDate","itemNo","po","purpose"], photos:true,
  day:"testDate", noStats:true,
  name:t=>ROLL_SPEC[t].zh, icon:(t,sw)=>rlSvg(t,sw),
  title:m=>[m.sku, m.sampleNo],
  openRec(id,t){ snapView(); history.replaceState(null,"","#/"+t); return enterRoll(t,{ view:"entry", id }); }
};
/* 三个板块共用一个页面，现在画的是哪个看 RL_KIND */
const rollScreen=k=>({ view:"#rlentryv", cur:()=>RL && RL.type===k ? RL : null, on:()=>RL_KIND===k, go:(h,back)=>enterRoll(h,back),
  tabs:true, noTab:()=>k!=="comprec" });      /* 「数据分析」只有压缩恢复有；标签的 hidden 是上次进的那个板块留下的，不能照它判断 */
boardRules({
  types:{ comprec:ROLL_RULE, rollus:ROLL_RULE, rolleu:ROLL_RULE },
  keys:["roll"],
  open:()=>RL,
  box:"#roll",
  badge:"#rlsync",
  async reopen(rec){ if(!$("#roll").hidden) await rlLoad(rec.id); },
  slot:s=>rlPaintSlot(s),
  screens:{ comprec:rollScreen("comprec"), rollus:rollScreen("rollus"), rolleu:rollScreen("rolleu") },
  list:"#rlrec",
  fit:["#rlrec .frec-wrap"],
  live:[{ view:"#rlrec", box:"#roll", on:"roll", types:()=>[RL_KIND], span:()=>rangeSpan("#rlrec-range","#rlrec-date"), note:"#rlrec-scope", draw:()=>rlrecRender() },
    { view:"#rldash", box:"#roll", on:"roll", types:()=>[RL_KIND], span:()=>["",""], note:"#rld-scope", draw:()=>rldashRender(), once:true }],
  row:{ table:"#rlrec-table", lock:"#rllockbtn", load:id=>rlLoad(id, true), key:()=>RL_KIND },
  used:rec=>rlHasData(rec),      /* 测量值、条件都在 rec.roll 里 */
  async pulled(rec, on, mark){
    if($("#roll").hidden) return;
    if(on(RL)) await rlLoad(rec.id);
    else if(rec.type===RL_KIND) mark.list=true;
  },
  async redraw(mark){ if(mark.list && !$("#roll").hidden && !$("#rlrec").hidden) await rlrecRender(); }
});
