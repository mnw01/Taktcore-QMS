/* ── 录入页：按标准画卡片 ─────────────────────────────────────────────── */
const rlE=s=>esc(s==null?"":String(s));
function rlIn(attr,key,o){
  o=o||{};
  return '<input '+attr+'="'+key+'"'+(o.type?' type="'+o.type+'"':'')+(o.num?' inputmode="decimal"':'')+
    (o.ph?' placeholder="'+rlE(tr(o.ph))+'"':'')+(o.pm?' data-pm="model" autocomplete="off"':'')+(o.rt?' data-pm="retain" autocomplete="off"':'')+
    (o.aria?' aria-label="'+rlE(o.aria)+'"':'')+(o.date?' data-rdate':'')+'>';
}
const rlK =(k,o)=>rlIn("data-rk",k,o);
const rlFd=(k,o)=>rlIn("data-rf",k,o);
function rlSel(attr,key,opts,blank){
  return '<select '+attr+'="'+key+'">'+(blank!=null?'<option value="">'+rlE(tr(blank))+'</option>':'')+
    opts.map(v=>'<option value="'+rlE(v)+'">'+rlE(tr(v))+'</option>').join("")+'</select>';
}
const rlF  =(lbl,ctl,cls)=>'<label class="rlfield'+(cls?" "+cls:"")+'"><span>'+rlE(tr(lbl))+'</span>'+ctl+'</label>';
const rlFix=(lbl,txt,cls)=>'<div class="rlfield'+(cls?" "+cls:"")+'"><span>'+rlE(tr(lbl))+'</span><div class="rlstd">'+rlE(tr(txt))+'</div></div>';
const rlUnit=(...a)=>'<div class="rlunit">'+a.join("")+'</div>';
const rlI=t=>'<i>'+rlE(tr(t))+'</i>';
const rlB=t=>'<b>'+rlE(t)+'</b>';
const rlCard=(h,body,extra)=>'<section class="rlcard"><h2>'+rlE(tr(h))+(extra||"")+'</h2>'+body+'</section>';

function rlCardSample(){
  return rlCard("一、样品信息",
    '<div class="rlhead">'+
      /* 样品编号放第一格，就在这一格里从留样清单选（用户 2026-12-17：「已经有样品编号了，挪到前面就行了」）。
         选中的那件同时记进 fields.retainId，清单靠它算；手改成别的编号就断开，见 rlOnEdit */
      rlF("样品编号", rlFd("sampleNo",{rt:1,ph:"输入 SKU 选择"}))+
      rlF("品号 / SKU", rlFd("sku",{pm:1}))+
      rlF("床垫类型", rlSel("data-rf","mtype",RL_MTYPE,"—"))+
      rlF("规格（cm）", rlFd("size"))+
      rlF("生产日期", rlFd("prodDate",{type:"date",date:1}))+
      rlF("测试员", rlFd("inspector"))+   /* 原「送样人」，用户 2026-12-17 改：三个板块都叫测试员，判定卡片底下的签名格去掉 */
      rlF("测试目的", rlSel("data-rf","purpose",ROLL_PURPOSE,"—"))+
      rlF("测试日期", rlFd("testDate",{type:"date",date:1}))+
    '</div>',
    '<button type="button" class="plx" id="rle-close" title="关闭" data-lockok>✕</button>');
}
/* 一张测量表：阶段 × 测点，末列平均；下面两行是现算的变化 */
function rlGridTable(pre, rowsCalc){
  const sp=ROLL_SPEC[RL_KIND];
  return '<div class="rltw"><table class="rltbl rlgrid" data-rlgrid="'+pre+'"><thead><tr><th>'+rlE(tr("阶段"))+'</th>'+
    sp.pts.map(p=>'<th>'+rlE(tr(p))+'</th>').join("")+'<th>'+rlE(tr("平均"))+'</th></tr></thead><tbody>'+
    sp.stages.map(s=>'<tr><td class="st">'+rlE(tr(s[1]))+'</td>'+
      sp.pts.map((p,i)=>'<td class="num">'+rlK(pre+"_"+s[0]+"_"+i,{num:1,aria:tr(s[1])+" · "+tr(p)})+'</td>').join("")+
      '<td class="cv" data-rc="'+pre+'_avg_'+s[0]+'"></td></tr>').join("")+
    rowsCalc.map(([k,lbl])=>'<tr class="calc"><td class="st">'+rlE(tr(lbl))+'</td>'+
      sp.pts.map((p,i)=>'<td class="cv" data-rc="'+pre+'_'+k+'_'+i+'"></td>').join("")+
      '<td class="cv" data-rc="'+pre+'_'+k+'_avg"></td></tr>').join("")+
    '</tbody></table></div>';
}
function rlCardJudge(){
  const sp=ROLL_SPEC[RL_KIND], eu=RL_KIND==="rolleu", cr=RL_KIND==="comprec";
  const lim=(k,u)=>'<span class="rlallow">≤ '+rlK(k,{num:1})+' '+rlE(u)+'</span>';
  /* 允许高度损失跟测出来的高度同一个单位，cm（用户 2026-12-18：测试要填的尺寸高度都改 cm；
     存储键仍叫 lim_hmm，改名要迁数据，不改） */
  const allowH='<span class="rlallow">≤ '+rlK("lim_hmm",{num:1})+' cm '+L3("或","atau","or")+' ≤ '+rlK("lim_hpct",{num:1})+' %</span>';
  const jsel=k=>'<select data-rk="'+k+'"><option value="">'+rlE(tr("自动"))+'</option><option value="OK">OK</option><option value="NG">NG</option></select>';
  const row=(name,allow,act,k)=>'<tr><td class="st">'+rlE(tr(name))+'</td><td>'+allow+'</td><td class="cv" data-rc="act_'+k+'">'+act+'</td><td>'+jsel(k)+'</td></tr>';
  return rlCard("六、判定",
    '<div class="rlhead">'+
      rlF("判定依据", rlSel("data-rk","basis",sp.basis,"—"))+
    '</div>'+
    '<div class="rltw" style="margin-top:12px"><table class="rltbl rljd"><thead><tr><th>'+rlE(tr("项目"))+'</th><th>'+rlE(tr("允许值"))+
      '</th><th>'+rlE(tr("实测"))+'</th><th>'+rlE(tr("结论"))+'</th></tr></thead><tbody>'+
      (cr ? row("72 小时恢复率",'<span class="rlallow">≥ '+rlK("lim_rec",{num:1})+' %</span>',"","j_r") :
      row("高度损失",allowH,"","j_h")+
      (eu ? row("硬度值变化",lim("lim_s","%"),"","j_s")+row("软硬等级变化",lim("lim_hs",L3("级","tingkat","grade")),"","j_hs")
          : row("压入量变化",lim("lim_s","%"),"","j_s"))+
      '<tr><td class="st">'+rlE(tr("外观"))+'</td><td class="fix">'+rlE(tr("无破损、无开线、无弹簧外露"))+'</td><td>'+
        rlK("ap",{ph:"实测外观，如：无异常"})+'</td><td><select data-rk="j_ap"><option value="">—</option><option value="OK">OK</option><option value="NG">NG</option></select></td></tr>')+
    '</tbody></table></div>'+
    '<div class="rlverd"><span>'+rlE(tr("综合结论"))+'</span><b id="rl-verdict" class="na">—</b>'+
      '<select data-rk="concl" aria-label="'+rlE(tr("综合结论"))+'"><option value="">'+rlE(tr("自动判定"))+'</option>'+
      ["合格","不合格","仅记录"].map(v=>'<option value="'+v+'">'+rlE(tr(v))+'</option>').join("")+'</select></div>'+
    /* 原来这里是测试员 / 审核（压缩恢复叫测试人 / 监督人），用户 2026-12-17 改成备注；测试员挪到样品信息 */
    '<div class="rlhead" style="margin-top:12px">'+rlF("备注", rlK("remark"), "wide")+'</div>'+
    '<p class="rlnote">'+rlE(tr(cr ? "允许值填了才自动判 OK / NG；结论列选了 OK / NG 以选的为准。"
                                 : "允许值填了才自动判 OK / NG；高度损失两个都填时两个都要满足。结论列选了 OK / NG 以选的为准。"))+'</p>',
    '<button type="button" class="rlprt" id="rlprint" data-lockok>'+rlE(tr("打印报告 / 存 PDF"))+'</button>');
}
function rlCardsUS(){
  const sp=ROLL_SPEC.rollus;
  return rlCardSample()+
  rlCard("二、测试条件",
    /* 第一行是要填的，第二行是定死的（用户 2026-12-17：「要填的放上面，默认定死的放下面第二行」） */
    '<div class="rlhead">'+
      '<div class="rlfield rlenv"><span>'+rlE(tr("测试环境"))+'</span>'+rlUnit(rlK("envT",{num:1}),rlI("℃"),rlK("envRH",{num:1}),rlI("%RH"))+'</div>'+
    '</div>'+
    '<div class="rlhead rlfixrow">'+
      rlFix("设备 / 编号",ROLL_EQUIP)+
      rlFix("滚压速度",ROLL_SPEED)+
      rlFix("滚筒","六角形 36 in / 240 lb")+
      rlFix("循环次数","100,000")+
      rlFix("状态调节",ROLL_COND)+
      rlFix("压盘","Ø344 ± 5 mm")+
    '</div>'+
    '<p class="rlnote"><b>'+rlE(tr("测量程序"))+P_COLON+'</b>'+rlE(tr("预压 2 次至 778 N（250 mm/min），静置 6 min；以 4.4 N 定高度基准，50 mm/min 压至 778 N，每 12.5 mm 记录载荷。"))+'</p>'+
    '<p class="rlnote"><b>'+rlE(tr("测点位置"))+P_COLON+'</b>'+rlE(tr("按标准第 6.7.2 条，King / Queen 在 1/4 宽、1/2 长处；其他尺寸按原文。"))+'</p>')+
  rlCard("三、测试过程",
    /* 照片跟阶段放在同一行（用户 2026-12-17：「测试过程照片和阶段放一起，照片不要另外再单独放」） */
    '<div class="rltw"><table class="rltbl rlproc"><thead><tr><th>'+rlE(tr("阶段"))+'</th><th>'+rlE(tr("静置"))+'</th><th>'+rlE(tr("外观异常"))+'</th><th>'+rlE(tr("照片"))+'</th></tr></thead><tbody>'+
      sp.stages.map((s,i)=>'<tr><td class="st">'+rlE(tr(s[1]))+'</td><td class="fix">'+rlE(tr(s[2]))+'</td><td class="ap">'+rlK("ap_"+s[0],{ph:"无异常可留空"})+'</td>'+
        '<td class="ph"><div class="rlphotos" data-rlg="'+sp.pg[i][0]+'"></div></td></tr>').join("")+
    '</tbody></table></div>')+
  rlCard("四、高度测量", rlGridTable("h",[["chg","变化量"],["pct","变化率 %"]]), ' <span class="rlhint">'+rlE(tr("单位 cm；变化量 = 100,000 次后 − 测试前"))+'</span>')+
  rlCard("五、软硬度测量", rlGridTable("s",[["chg","变化量"],["pct","变化率 %"]]), ' <span class="rlhint">'+rlE(tr("变化量 = 100,000 次后 − 测试前"))+'</span>')+
  rlCardJudge();
}
function rlCardsEU(){
  const sp=ROLL_SPEC.rolleu;
  return rlCardSample()+
  rlCard("二、测试条件",
    '<div class="rlhead">'+
      '<div class="rlfield rlenv"><span>'+rlE(tr("测试环境"))+'</span>'+rlUnit(rlK("envT",{num:1}),rlI("℃"),rlK("envRH",{num:1}),rlI("%RH"))+'</div>'+
    '</div>'+
    '<div class="rlhead rlfixrow">'+
      rlFix("设备 / 编号",ROLL_EQUIP)+
      rlFix("滚压速度",ROLL_SPEED)+
      rlFix("滚筒","140 kg（1400 ± 7 N），长 1000 mm")+
      rlFix("循环次数","100 + 29,900 = 30,000 次")+
      rlFix("状态调节",ROLL_COND)+
    '</div>')+
  rlCard("三、外观检查",
    '<p class="rlnote" style="margin:0 0 6px"><b>'+rlE(tr("检查项目"))+P_COLON+'</b>'+sp.apItems.map(x=>rlE(tr(x))).join(P_SEMI)+'</p>'+
    [["ab","测试前"],["a100","预滚 100 次后"],["a30k","30,000 次后"]].map(([g,lbl])=>
      '<div class="rlpgrp"><div class="rlpg-h">'+rlE(tr(lbl))+rlK("apn_"+g,{ph:"异常说明（无则留空）"})+'</div><div class="rlphotos" data-rlg="'+g+'"></div></div>').join(""))+
  rlCard("四、高度测量", rlGridTable("h",[["chg","高度损失 h₀ − h₁"],["pct","损失率 %"]]), ' <span class="rlhint">'+rlE(tr("单位 cm"))+'</span>')+
  rlCard("五、软硬度测量",
    '<div class="rltw"><table class="rltbl rlproc"><thead><tr><th>'+rlE(tr("阶段"))+'</th><th>'+rlE(tr("硬度值 H（N/mm）"))+'</th><th>'+rlE(tr("软硬等级 Hs"))+'</th><th>'+rlE(tr("备注"))+'</th><th>'+rlE(tr("照片"))+'</th></tr></thead><tbody>'+
      '<tr><td class="st">'+rlE(tr("100 次后（基准）"))+'</td><td class="num">'+rlK("H_0",{num:1})+'</td><td class="num">'+rlK("Hs_0",{num:1})+'</td><td class="ap">'+rlK("sn_0")+'</td><td class="ph"><div class="rlphotos" data-rlg="s0"></div></td></tr>'+
      '<tr><td class="st">'+rlE(tr("30,000 次后"))+'</td><td class="num">'+rlK("H_1",{num:1})+'</td><td class="num">'+rlK("Hs_1",{num:1})+'</td><td class="ap">'+rlK("sn_1")+'</td><td class="ph"><div class="rlphotos" data-rlg="s1"></div></td></tr>'+
      '<tr class="calc"><td class="st">'+rlE(tr("变化量"))+'</td><td class="cv" data-rc="dH"></td><td class="cv" data-rc="dS"></td><td></td><td></td></tr>'+
      '<tr class="calc"><td class="st">'+rlE(tr("变化率 %"))+'</td><td class="cv" data-rc="pH"></td><td class="cv" data-rc="pS"></td><td></td><td></td></tr>'+
    '</tbody></table></div>')+
  rlCardJudge();
}
function rlCardsCR(){
  const pt=[0,1,2,3,4,5,6,7];
  const thc=t=>'<th class="c">'+rlE(tr(t))+'</th>';
  const rows=CR_ST.map(([s,lbl])=>{
    const a=tr(lbl)+" · ";
    const LW='<td class="num">'+rlK("L_"+s,{num:1,aria:a+tr("长")})+'</td><td class="num">'+rlK("W_"+s,{num:1,aria:a+tr("宽")})+'</td>';
    if(s==="0") return '<tr><td class="st">'+rlE(tr(lbl))+'</td>'+LW+'<td class="num h0" colspan="8">'+rlK("H_0",{num:1,aria:a+tr("高")})+'</td><td class="cv">/</td></tr>';
    /* 照片放在该阶段紧下面一行（单独一列会把表撑出屏幕要左右滑） */
    return '<tr><td class="st">'+rlE(tr(lbl))+'</td>'+LW+
      pt.map(i=>'<td class="num">'+rlK("H_"+s+"_"+i,{num:1,aria:a+tr("点位")+" "+(i+1)})+'</td>').join("")+
      '<td class="cv" data-rc="rate_'+s+'"></td></tr>'+
      '<tr class="phr"><td class="st">'+rlE(tr("照片"))+'</td><td class="ph" colspan="11"><div class="rlphotos" data-rlg="r'+s+'"></div></td></tr>';
  }).join("");
  const ph=g=>'<td class="ph"><div class="rlphotos" data-rlg="'+g+'"></div></td>';
  return rlCardSample()+
  rlCard("二、压缩与存放",
    /* 卷包日期、解压日期、送测部门三格删了（用户 2026-12-17）；旧记录里填过的值还在数据里，只是不显示、不打印。
       只剩存放条件一格，单独一行会被拉满，跟检验要求、检验器具并成一行三格 */
    '<div class="rlhead">'+
      rlF("存放条件", rlSel("data-rk","store",CR_STORE,"—"))+rlFix("检验要求","产品整体结构测量")+rlFix("检验器具","卷尺")+
    '</div>'+
    '<p class="rlnote"><b>'+rlE(tr("备注"))+P_COLON+'</b>'+rlE(tr(CR_NOTE))+'</p>')+
  rlCard("三、尺寸恢复",
    '<div class="rltw"><table class="rltbl rlproc crrec"><thead>'+
      '<tr><th rowspan="2">'+rlE(tr("阶段"))+'</th><th class="c" colspan="2">'+rlE(tr("产品（cm）"))+'</th><th class="c" colspan="8">'+rlE(tr("高度（cm）"))+
      '</th><th class="c" rowspan="2">'+rlE(tr("平均恢复率 %"))+'</th></tr>'+
      '<tr>'+thc("长")+thc("宽")+pt.map(i=>'<th class="c">'+rlE(tr("点位"))+' '+(i+1)+'</th>').join("")+'</tr>'+
    '</thead><tbody>'+rows+'</tbody></table></div>',
    ' <span class="rlhint">'+rlE(tr("平均恢复率 = 8 个点位平均高度 ÷ 压缩前高度"))+'</span>')+
  rlCard("四、软硬度（欧标）",
    '<div class="rltw"><table class="rltbl rlproc"><thead><tr><th>'+rlE(tr("测试曲线"))+'</th><th>'+rlE(tr("测试报告"))+'</th>'+thc("软硬度等级")+'</tr></thead><tbody>'+
      '<tr>'+ph("hc1")+ph("hr1")+'<td class="num">'+rlK("hs_1",{num:1,aria:tr("软硬度等级")})+'</td></tr>'+
    '</tbody></table></div>')+
  rlCard("五、压陷力值",
    '<div class="rltw"><table class="rltbl rlproc"><thead><tr><th>'+rlE(tr("测试报告"))+'</th>'+
      thc("压陷 25% 力值（N）")+thc("压陷 40% 力值（N）")+thc("压陷 65% 力值（N）")+thc("压陷比（65% ÷ 25%）")+'</tr></thead><tbody>'+
      '<tr>'+ph("ic1")+["25","40","65"].map(p=>'<td class="num">'+rlK("f"+p+"_1",{num:1,aria:p+"%"})+'</td>').join("")+
        '<td class="cv" data-rc="sf_1"></td></tr>'+
    '</tbody></table></div>')+
  rlCardJudge();
}
let RL_BUILT="";
function rlBuildCards(){
  if(RL_BUILT===RL_KIND) return;
  /* 打开记录时 qActsPlace 把操作组（提交并锁定 / 删除）挪进了这里的卡片标题，
     换标准重画前先挪回记录表那边，不然跟着 innerHTML 一起没了，之后每次切屏都报错 */
  const acts=$("#rlacts"); if(acts && $("#rlcards").contains(acts)) $("#rlnew").parentNode.appendChild(acts);
  $("#rlcards").innerHTML = RL_KIND==="rolleu" ? rlCardsEU() : RL_KIND==="comprec" ? rlCardsCR() : rlCardsUS();
  RL_BUILT=RL_KIND;
  $("#rle-close").addEventListener("click",()=>rlShow("rec"));
  $("#rlprint").addEventListener("click",rlPrint);
}

/* ── 画 / 存 ──────────────────────────────────────────────────────────── */
function rlPaintAll(){
  if(!RL) return;
  rlBuildCards();
  const f=RL.fields, r=RL.roll;
  $("#rlcards").querySelectorAll("[data-rf],[data-rk]").forEach(el=>{
    const isF="rf" in el.dataset, k=isF?el.dataset.rf:el.dataset.rk, v=(isF?f:r)[k];
    el.value = "rdate" in el.dataset ? toDateInput(v||"") : (v==null?"":v);
  });
  rlPaintCalc();
  rlPaintPhotos();
  rlPaintLock();
  rlRelabel();
}
function rlPaintCalc(){
  if(!RL) return;
  const put=(k,t,cls)=>{ const n=$('#rlcards [data-rc="'+k+'"]'); if(n){ n.textContent=t; n.className="cv"+(cls?" "+cls:""); } };
  if(RL.type==="comprec"){
    const c=crCalc(RL);
    CR_ST.slice(1).forEach(([s])=>put("rate_"+s, crPct(c.rate[s])));
    put("sf_1", c.sf[1]==null||!isFinite(c.sf[1]) ? "" : c.sf[1].toFixed(2));
  }
  else ["h","s"].forEach(pre=>{
    if(RL.type==="rolleu" && pre==="s") return;
    const g=rlGrid(RL,pre); if(!g) return;
    g.st.forEach(s=>put(pre+"_avg_"+s, rlTxt(g.avg[s])));
    /* 欧标高度那张是「损失」，h₀ − h₁ 本来就是正数，不带正负号；其余是变化量，带号 */
    const sg = !(RL.type==="rolleu" && pre==="h");
    g.chg.forEach((v,i)=>put(pre+"_chg_"+i, rlTxt(v,sg)));
    g.pct.forEach((v,i)=>put(pre+"_pct_"+i, rlTxt(v,sg)));
    put(pre+"_chg_avg", rlTxt(g.chgAvg,sg)); put(pre+"_pct_avg", rlTxt(g.pctAvg,sg));
  });
  if(RL.type==="rolleu"){
    const hd=rlHard(RL);
    put("dH",rlTxt(hd.dH,true)); put("pH",rlTxt(hd.pH,true)); put("dS",rlTxt(hd.dS,true)); put("pS",rlTxt(hd.pS,true));
  }
  rlItems(RL).forEach(it=>{
    if(it.k!=="j_ap") put("act_"+it.k, (LATIN ? (it.act||"").replace(" 级"," "+L3("","tingkat","grade")) : it.act)||"—", it.auto==="NG"?"rlng":it.auto==="OK"?"rlok":"");
    const sel=$('#rlcards select[data-rk="'+it.k+'"]');
    if(sel && it.k!=="j_ap") sel.options[0].textContent = tr("自动")+(it.auto?" · "+it.auto:"");
  });
  const auto=rlVerdictAuto(RL), v=rlVerdict(RL), b=$("#rl-verdict");
  if(b){ b.textContent = v ? tr(v) : tr("未判定"); b.className = v==="合格"?"ok":v==="不合格"?"ng":"na"; }
  const cs=$('#rlcards select[data-rk="concl"]');
  if(cs) cs.options[0].textContent = tr("自动判定")+(auto?" · "+tr(auto):"");
}
function rlSave(){
  if(!RL) return;
  RL.fields.itemNo=RL.fields.sku||"";
  RL.fields.po=RL.fields.sampleNo||"";
  RL.updatedAt=recStamp(RL);
  return saveSoon(RL, 400, async()=>{
    rlRelabel(); scheduleSync();
    if(!$("#rlrec").hidden) await rlrecRender();
  });
}
function rlPickLabel(r){
  const f=r.fields||r;
  const a=(f.sku||f.itemNo||"").trim()||tr("未命名");
  const b=(f.sampleNo||f.po||"").trim();
  return a+(b?" · "+b:"");
}
function rlRelabel(){ if(!RL) return; const lb=$("#rlacts-sel"); if(lb) lb.textContent=rlPickLabel(RL); }
function rlPaintLock(){ if(RL) paintLockUI(RL, "#rlentryv", "#rllockbtn", "#rllockbar"); }

/* 录入：委托在 #rlentryv 上（卡片按标准重画，不逐个绑）。锁定 / 观察者由 lockGate 在捕获阶段先拦掉 */
function rlOnEdit(e){
  const el=e.target; if(!RL || !el.matches) return;
  if(!el.matches("[data-rf],[data-rk]")) return;
  const isF="rf" in el.dataset, k=isF?el.dataset.rf:el.dataset.rk;
  const v = "rdate" in el.dataset ? fromDateInput(el.value) : el.value;
  const bag = isF ? RL.fields : RL.roll;
  if((bag[k]==null?"":bag[k])===v) return;
  bag[k]=v;
  /* 样品编号兼作留样编号：跟清单里某件的编号一致才算选了那件，改成别的就不再占着它 */
  if(isF && k==="sampleNo") { const it=rtFind(String(v).trim()); RL.fields.retainId = it && !rtOff(it, RL.id) ? it.id : ""; }
  rlPaintCalc(); rlSave();
}
$("#rlentryv").addEventListener("input",rlOnEdit);
$("#rlentryv").addEventListener("change",rlOnEdit);
/* 选了一件留样：品号、床垫类型、规格（cm）、样品编号（= 留样编号）一起带出来 */
$("#rlentryv").addEventListener("pmpick",e=>{
  const t=e.target;
  if(!RL || RL.locked || !t.matches || !t.matches('[data-rf="sampleNo"]')) return;
  const it=rtFind(((e.detail||{}).item||[])[0]); if(!it) return;
  const f=RL.fields;
  f.retainId=it.id; f.sku=it.sku; f.sampleNo=it.id;
  if(RL_MTYPE.indexOf(it.type)>=0) f.mtype=it.type;
  const cm=rtSizeCm(it); if(cm) f.size=cm;
  ["sku","sampleNo","mtype","size"].forEach(k=>{ const n=$('#rlcards [data-rf="'+k+'"]'); if(n) n.value=f[k]||""; });
  rlSave();
});

/* ── 照片 ─────────────────────────────────────────────────────────────── */
const rlSlotGroup = sk => { const m=/^rl_([a-z0-9]+)-/.exec(sk); return m ? m[1] : ""; };
function rlGroupSlots(g){
  if(!RL) return [];
  const all=new Set(Object.keys(RL.photos||{}).concat(Object.keys(RL.serverPhotos||{})));
  return [...all].filter(sk=>rlSlotGroup(sk)===g && (RL.photos[sk] || (RL.serverPhotos||{})[sk]) && RL.photoOps[sk]!=="del").sort();
}
function rlMakeBox(g, sk){
  const box=document.createElement("div");
  box.className="rlpbox"; box.dataset.rlslot=sk||""; box.dataset.rlg=g;
  box.title = sk ? tr("点击查看") : tr("点击上传或拖入照片");
  box.innerHTML='<img alt=""><span class="rlplabel">'+UI_ICO.cam+'<span>'+esc(tr(sk?"照片":"添加照片"))+'</span></span>'+
    (sk?'<button type="button" class="rlpdel" title="'+esc(tr("删除照片"))+'">✕</button>':'');
  return box;
}
function rlPaintBox(box){
  const sk=box.dataset.rlslot; if(!sk) return;
  const blob=RL.photos[sk];
  paintPhotoWait(box, RL, sk);
  if(blob){
    const url=RL_URLS[sk]||(RL_URLS[sk]=URL.createObjectURL(blob));
    $("img",box).src=url; box.classList.add("has");
  }else{ $("img",box).removeAttribute("src"); box.classList.remove("has"); }
}
function rlPaintPhotos(){
  if(!RL) return;
  $("#rlcards").querySelectorAll(".rlphotos[data-rlg]").forEach(wrap=>{
    const g=wrap.dataset.rlg;
    wrap.innerHTML="";
    rlGroupSlots(g).forEach(sk=>{ const b=rlMakeBox(g,sk); wrap.appendChild(b); rlPaintBox(b); });
    if(!RL.locked && !isViewer()) wrap.appendChild(rlMakeBox(g,""));
  });
}
function rlPaintSlot(slot){
  if(!RL) return;
  const box=$('#rlcards .rlpbox[data-rlslot="'+CSS.escape(slot)+'"]');
  if(!box) return rlPaintPhotos();
  rlPaintBox(box);
}
function rlLbOpen(sk){
  const cells=[...document.querySelectorAll("#rlcards .rlpbox.has")];
  const sp=ROLL_SPEC[RL.type]||{pg:[]};
  lbShow(cells.map(b=>{ const p=sp.pg.find(x=>x[0]===b.dataset.rlg); return { src:$("img",b).getAttribute("src"), cap:tr(p?p[1]:"照片") }; }),
         cells.findIndex(b=>b.dataset.rlslot===sk));
}
let rlPendingGroup=null;
async function rlTakeFile(g, f){
  if(!RL || RL.locked || isViewer() || !f || !f.type.startsWith("image/")) return;
  const id=RL.id;
  try{
    const blob=await shrink(f);
    /* 压缩要一会儿：这期间换了记录 / 锁上了，就不往当前这条里塞（原来会存进另一条） */
    if(!RL || RL.id!==id || RL.locked) return photoGone();
    if(blob.size>MAX_UPLOAD) throw new Error("too_big:"+blob.size);
    const sk="rl_"+g+"-"+Date.now().toString(36);
    RL.photos[sk]=blob; RL.photoOps[sk]="put";
    rlPaintPhotos(); rlSave();
  }catch(err){ toast(ftFileErr(err), 7000); }
}
$("#rlcards").addEventListener("click",e=>{
  const box=e.target.closest(".rlpbox"); if(!box || !RL) return;
  const sk=box.dataset.rlslot;
  if(e.target.closest(".rlpdel")){
    e.stopPropagation();
    if(RL.locked || isViewer() || !sk) return;
    delete RL.photos[sk]; RL.photoOps[sk]="del"; delete RL.serverPhotos[sk];
    rlSetURL(sk,null); rlPaintPhotos(); rlSave();
    return;
  }
  if(box.classList.contains("has")) return rlLbOpen(sk);
  if(sk || RL.locked) return;     /* 服务器上有、还在下的格子不当空格子用；空格子才是上传入口 */
  rlPendingGroup=box.dataset.rlg;
  $("#rlpick").value=""; $("#rlpick").click();
});
$("#rlpick").addEventListener("change",async e=>{
  const fs=[...(e.target.files||[])], g=rlPendingGroup, id=RL&&RL.id; rlPendingGroup=null;
  for(const f of fs){ if(!RL || RL.id!==id) break; await rlTakeFile(g,f); }
});
$("#rlpick").multiple=true;
$("#rlcards").addEventListener("dragover",e=>{ const b=e.target.closest(".rlpbox"); if(!b||!RL||RL.locked||isViewer()) return; e.preventDefault(); b.classList.add("dragover"); });
$("#rlcards").addEventListener("dragleave",e=>{ const b=e.target.closest(".rlpbox"); if(b) b.classList.remove("dragover"); });
$("#rlcards").addEventListener("drop",async e=>{
  const b=e.target.closest(".rlpbox"); if(!b) return;
  e.preventDefault(); b.classList.remove("dragover");
  if(!RL||RL.locked||isViewer()||DRAG_INSIDE) return;
  const id=RL.id;
  for(const f of [...e.dataTransfer.files]){ if(!RL || RL.id!==id) break; await rlTakeFile(b.dataset.rlg,f); }
});

/* ── 载入 / 切屏 ─────────────────────────────────────────────────────── */
let RL_TOK=0;   /* enterRoll 每进来一次加一，见那里的注释 */
async function rlLoad(id, skipPhotos){
  const rec=await recRead(id);
  /* 读的时候已经切到另一个标准了：这条不是当前屏的，不接 */
  if(rec && rec.type && rec.type!==RL_KIND) return;
  rlClearURLs();
  RL=rlNorm(rec||rlBlank(RL_KIND));
  rlPaintAll();
  if(!skipPhotos && SYNC.enabled) hydratePhotos(RL.id);
}
function rlNone(){ RL=ghost(rlBlank(RL_KIND)); rlPaintAll(); rlShow("rec"); }
function rlShow(view){
  if(view==="entry" && isGhost(RL)) return;
  if(view==="entry") rowSeen(RL_KIND);
  $("#rlentryv").hidden = view!=="entry";
  $("#rlrec").hidden = view!=="rec";
  $("#rldash").hidden = view!=="dash";
  $("#rlrecbtn").classList.toggle("cur", view==="rec"||view==="entry");
  $("#rldashbtn").classList.toggle("cur", view==="dash");
  $("#rllockbtn").hidden = view!=="entry" || isViewer();
  qActsPlace("#rlacts", view==="rec", view==="entry", "#rlnew", "#rle-close");
  if(view==="rec"){ rlrecDefaultRange(); rlrecRender(); }
  if(view==="dash") rldashRender();
  if(view==="entry" && RL && RL.id && SYNC.enabled) hydratePhotos(RL.id);
}
function rlPaintHead(){
  const sp=ROLL_SPEC[RL_KIND];
  $("#rlbrand").textContent=tr(sp.zh);
  $("#rlmark").innerHTML=rlSvg(RL_KIND,1.6).replace("<svg ",'<svg class="q-bic" ');
  $("#rlmark").parentNode.title=tr(sp.zh)+(sp.std?" · "+sp.std:"");
  $("#rldashbtn").hidden = RL_KIND!=="comprec";
  crStoreFill($("#rlrec-store")).closest("label").hidden = RL_KIND!=="comprec";      /* 存放条件只有压缩恢复有 */
  const h=$("#rlrec-h2"); if(h && h.firstChild) h.firstChild.textContent=tr(sp.zh)+" ";
}
async function enterRoll(kind, back){
  const sp=ROLL_SPEC[kind]; if(!sp) return showHome();
  /* 几个测试板块共用这张表：换了板块先清空，免得露出上一个板块的记录；本来就开着这一屏的也走一遍淡入 */
  if(RL_KIND!==kind) $("#rlrec-table").innerHTML="";
  const again=RL_KIND!==kind && !$("#roll").hidden;
  CURRENT=kind; RL_KIND=kind;
  ["#home","#mod","#lab","#iqc","#oqc","#ipqc","#cfr1633","#struct","#ncr"].forEach(s=>{ $(s).hidden=true; });
  $("#roll").hidden=false;
  sideSync(kind);
  rowReset(kind);
  rlPaintHead();
  document.title=tr("荣升家居 · "+sp.zh);
  const rid = back && back.view==="entry" ? back.id : null;
  /* 美标 / 欧标共用这一屏：切过来先把表单按这个标准重画、落在记录表，再读记录。
     原来先 await pmLoad() 才读，读的这段时间屏上还是上一个标准的表单；来回快切时
     慢的那次还会把 RL 改回去（用户 2026-12-17：「点板块切换里面的表不跟着变」）。
     现在产品资料不等（只给品号候选用），每个 await 之后核对还是不是这一次进来的。 */
  const tok=++RL_TOK;
  if(!RL || RL.type!==kind) RL=ghost(rlBlank(kind));
  rlPaintAll();
  rlShow("rec");
  if(again) swWatch($("#roll"));      /* 要等落在记录表再看：还开着记录时没有表可等，会先露出空表 */
  pmLoad().catch(()=>{});
  rtLoad().then(()=>rtRefreshUse()).catch(()=>{});   /* 留样编号的候选 */
  try{
    if(rid){ await rlLoad(rid); if(tok!==RL_TOK) return; if(RL && RL.id===rid) rlShow("entry"); }
    else{
      const mine=(await metaAll()).filter(m=>m.type===kind).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
      if(tok!==RL_TOK) return;
      if(mine.length) await rlLoad(rowNext(RL_KIND,mine), true); else rlNone();
    }
  }catch(e){ if(tok===RL_TOK) rlNone(); }
  if(tok!==RL_TOK) return;
  if(!$("#rlrec").hidden) await rlrecRender();
  if(rid) viewRestoreScroll(back);
  paintSync(); scheduleSync(300);
}

$("#rlsync").addEventListener("click",()=>{ SYNC.err=null; syncNow(); });
$("#rlrecbtn").addEventListener("click",()=>rlShow("rec"));
$("#rlnew").addEventListener("click",async()=>{
  RL=rlBlank(RL_KIND);
  rlClearURLs(); rlPaintAll(); await dbPut(RL);
  rlShow("entry");
  toast(tr("新记录已建"));
});
$("#rldel").addEventListener("click",async()=>{
  if(!RL) return;
  if(!(await uiConfirm(tr(RL_KIND==="comprec" ? "确定删除该压缩恢复测试记录？此操作不可撤销。" : "确定删除该滚压测试记录？此操作不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(RL);
  const mine=(await metaAll()).filter(m=>m.type===RL_KIND).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(mine.length) await rlLoad(rowNext(RL_KIND,mine), true); else rlNone();
  if(!$("#rlrec").hidden) await rlrecRender();
  toast(tr("已删除"));
});
$("#rllockbtn").addEventListener("click",async()=>{
  if(!(await lockAsk(RL, "", ()=>RL))) return;
  rlSave(); rlPaintLock(); rlPaintPhotos();
});
lockGate("#rlentryv", ()=>!!(RL && RL.locked));

