/* 测试板块（压缩恢复、美标 / 欧标滚压）：给建索引、判断空记录、同步用的规则，格式见「公共-板块规则」。三种记录同一套 */
const ROLL_RULE={
  index(m,r){ rlMeta(m, r); },      /* 记录表要的品号 / 客户 / 结论等，见 rlMeta */
  /* itemNo / po 是品号、样品编号的镜像（见 rlSave）；purpose 新建时默认「留样」 */
  auto:["testDate","itemNo","po","purpose"], photos:true
};
boardRules({
  types:{ comprec:ROLL_RULE, rollus:ROLL_RULE, rolleu:ROLL_RULE },
  keys:["roll"],
  open:()=>RL,
  used:rec=>rlHasData(rec),      /* 测量值、条件都在 rec.roll 里 */
  async pulled(rec, on, mark){
    if($("#roll").hidden) return;
    if(on(RL)) await rlLoad(rec.id);
    else if(rec.type===RL_KIND) mark.list=true;
  },
  async redraw(mark){ if(mark.list && !$("#roll").hidden && !$("#rlrec").hidden) await rlrecRender(); }
});
