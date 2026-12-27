/* ── modules (一级) ───────────────────────────────────────────────────
   Only `ready:true` modules have a form built. Adding one means writing its
   field/photo/check config — the engine below is shared. */
const MODULES=[
  { id:"lab",  zh:"实验室",   en:"Laboratory",         ready:true,
    reportZh:"实验室检验报告", desc:"海绵物性测试，每批上/中/下三支" },
  { id:"iqc",  zh:"来料检验", en:"Incoming Material",  ready:true,
    reportZh:"来料检验报告", desc:"面料、海绵、弹簧等来料到货抽检" },
  { id:"ipqc", zh:"制程检验", en:"In-Process",         ready:true,
    reportZh:"制程检验记录", desc:"各车间工序不良记录，现场录入" },
  { id:"fqc",  zh:"成品检验", en:"Finished Product",   ready:true,
    reportZh:"成品检查报告", desc:"每柜成品抽检，出 A4 两页报告" },
  { id:"oqc",  zh:"装柜检验", en:"Loading Inspection", ready:true,
    reportZh:"装柜检验记录", desc:"装柜现场核对与封柜记录，出提货清单" },
  { id:"cfr1633", zh:"阻燃检验", en:"16 CFR 1633", ready:true,
    reportZh:"16 CFR 1633 阻燃检验", desc:"成品阻燃测试，峰值热释放率/总热释放量",
    card:"16 CFR 1633 阻燃检验" }   /* card：首页板块卡片上的名字（用户 2026-11-14）；侧边栏地方窄，仍用 zh */
];
/* 板块图标 —— 全站唯一一处图标，只在首页用。
   24 视框、1.6 描边、fill:none、颜色一律 currentColor：跟着容器的字色走，
   深浅两个主题都不用另配一份，也不引入新的颜色 token。
   刻意不给每个板块配一种色 —— 评审定过「一个全部统一」，六种色的卡片是
   参考图那种「一堆第三方 App」的味道，不是一个质检系统该有的。 */
const MICONS={
  lab:'<path d="M9.2 3h5.6M10.4 3v6.1L5.3 17.6A2 2 0 0 0 7 20.6h10a2 2 0 0 0 1.7-3l-5.1-8.5V3"/><path d="M7.7 14.4h8.6"/>',
  iqc:'<path d="M3.5 13.2V19a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5.8"/><path d="M3.5 13.2h4.3l1.2 2.2h6l1.2-2.2h4.3"/><path d="M12 3v7.2"/><path d="m8.9 7.2 3.1 3 3.1-3"/>',
  ipqc:'<path d="M3.5 6.5h17M3.5 12h17M3.5 17.5h17"/><circle cx="9" cy="6.5" r="2.1"/><circle cx="15.5" cy="12" r="2.1"/><circle cx="8" cy="17.5" r="2.1"/>',
  fqc:'<path d="m20.5 7.8-8.5-4.6-8.5 4.6v8.4l8.5 4.6 8.5-4.6V7.8Z"/><path d="m3.5 7.8 8.5 4.7 8.5-4.7"/><path d="M12 12.5v8.3"/>',
  oqc:'<rect x="2.6" y="6" width="12.6" height="10.4" rx="1.4"/><path d="M15.2 9.6h3.6l2.6 2.9v3.9h-6.2"/><circle cx="7" cy="18.6" r="1.7"/><circle cx="17.6" cy="18.6" r="1.7"/>',
  /* 火焰只用一笔、而且左边留那个内卷的钩 —— 第一版画成了左右对称的外廓
     加一颗内芯，13px 的标签里看着就是一滴水。对称 = 水滴，不对称 + 卷边
     = 火，这个区别在小尺寸下才是决定性的。 */
  cfr1633:'<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4.1 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5Z"/>',
  /* 公告的铃铛。**不是板块** —— 借这张表只是为了共用同一套画法（24 视框 /
     1.6 描边 / currentColor），micon() 是查表不是遍历，多一个键不影响任何人。
     第一版画的是喇叭（号筒梯形 + 把手弧），在 15px 上那两笔糊成一团认不出
     是什么。铃铛的外廓是一笔连续的钟形、底下一道小弧，笔画少、轮廓整，
     小尺寸下才立得住 —— 跟火焰那个图标记的是同一条经验。 */
  notice:'<path d="M18 8.4a6 6 0 1 0-12 0c0 6.4-2.6 8.2-2.6 8.2h17.2S18 14.8 18 8.4Z"/>'+
         '<path d="M13.8 20.2a2 2 0 0 1-3.6 0"/>',
  /* 首页顶栏滚动公告用的喇叭（用户 2026-12-06：跟右上角公告按钮的铃铛区分开）。
     画成「扬声器 + 两道声波」，不画号筒：号筒那一版在 15px 上糊过（见上面铃铛的注释），
     扬声器是一个实心轮廓加两道弧，小尺寸下认得出。 */
  ticker:'<path d="M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z"/>'+
         '<path d="M15.6 9.2a4 4 0 0 1 0 5.6"/><path d="M18.4 6.4a8 8 0 0 1 0 11.2"/>'
};
/* sw：描边粗细。水印那枚要放大到 110px，1.6 的线在那个尺寸上会显得笨重，
   给 1.1 才是「淡淡一层」而不是「一个大图标」。
   认不出的板块直接返回空串，**不要吐一个空 <svg>** —— 空的照样占 12px 宽
   加 4px gap，标签里会多出一截莫名的缩进。最近报告那边对未知 type 本来就有
   || {zh:"?"} 的兜底，图标要跟它一个退法。 */
const micon = (id,sw) => !MICONS[id] ? '' :
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(sw||1.6)+'" '+
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+MICONS[id]+'</svg>';
const moduleById = id => MODULES.find(m=>m.id===id);
let CURRENT="fqc";
/* 记录表里「当前记录」那一行的高亮，只在**这次进板块后看过一条**时才标（用户 2026-10-08 定的）：
   高亮的用途是「从录入页退回记录表时找到刚才看到哪了」。进板块时程序会自动打开最近改过的
   那条，那条不是人点开的，不标 —— 原来标不标取决于记录表和自动打开谁先完成，六个板块
   有的标有的不标。判断「看过」用「切到过录入页」：查看、顶栏切换、新建、从首页最近报告
   点进来，都会进录入页；自动打开那条停在记录表，不会。进板块（enterModule）时清零。 */
const REC_SEEN={};
/* 在记录表里点选（固定）的那一条，按板块记（用户 2026-12-23：「点住固定的时候，有改动、统计图过来就取消了」）。
   原来只在页面上加个样式，表一重画（别的设备有改动同步过来、从数据分析切回来）就没了，提交 / 删除按钮却还可能亮着。
   进录入页、重新进板块、删掉这一条时清掉 */
const ROW_PICK={}, ROW_ACTS=[];      /* ROW_ACTS：各记录表「按钮跟着点选走」的核对函数，见 wireRowMark */
const rowCur=(key,id,cur)=>ROW_PICK[key] ? ROW_PICK[key]===id : !!(REC_SEEN[key] && cur && cur.id===id);
/* 进板块、删掉一条之后自动载入哪条：平时是最近改过的；等的这一会儿里人已经点选了一条，就载入那条，不抢 */
const rowNext=(key,mine)=>(mine.find(m=>m.id===ROW_PICK[key])||mine[0]).id;
const rowSeen=key=>{ REC_SEEN[key]=true; delete ROW_PICK[key]; };
const rowReset=key=>{ REC_SEEN[key]=false; delete ROW_PICK[key]; };
function rowUnpick(id){
  Object.keys(ROW_PICK).forEach(k=>{ if(ROW_PICK[k]===id) delete ROW_PICK[k]; });
  ROW_ACTS.forEach(f=>f());
}

