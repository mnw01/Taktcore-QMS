/* ── 打印件 ───────────────────────────────────────────────────────────── */
function rlBuildSheet(){
  const rec=RL, sp=ROLL_SPEC[rec.type], f=rec.fields, r=rec.roll, eu=rec.type==="rolleu", cr=rec.type==="comprec";
  const E=x=>esc(x==null||x===""?"":String(x));
  const W=(...a)=>{ const t=a.reduce((x,y)=>x+y,0); return '<colgroup>'+a.map(x=>'<col style="width:'+(x/t*100).toFixed(2)+'%">').join('')+'</colgroup>'; };
  const ck=(on,t)=>'<span class="ck"><span class="cbx">'+(on?"☑":"☐")+'</span>'+t+'</span>';
  const bl=(v,n)=>v!==""&&v!=null ? E(v) : "_".repeat(n||4);
  const d=s=>E(slashDate(s||""));
  /* 照片直接印在对应阶段的格子里，不另附图（用户 2026-12-17）。只印本机有的（打开记录时已从服务器拉下来） */
  const pimg=g=>{ const u=rlGroupSlots(g).filter(sk=>rec.photos[sk]).map(sk=>RL_URLS[sk]||(RL_URLS[sk]=URL.createObjectURL(rec.photos[sk])));
    return u.length ? '<div class="pim">'+u.map(x=>'<img alt="" src="'+x+'">').join("")+'</div>' : ""; };
  let h='<div class="rlhdr"><div class="lg"><img alt="" src="'+LAB_LOGO+'"></div>'+
    '<div class="tx"><h1>PT. Prestova Home Living Indonesia</h1>'+
    '<p>Jl. Sei Binti Komp. Latrade Industrial Park Blok E6-E8 Tanjung Uncang, Batam 29422</p><p><b>Tel :</b> 0778 4099975</p></div>'+
    '<div class="fbar"></div></div>'+
    '<h2 class="ttl">'+E(sp.title)+'</h2><p class="ver">版本：'+E(sp.ver||"A/0（新编）")+'　测试日期：'+d(f.testDate)+'</p>';
  h+='<h3>一、样品信息</h3><table class="rb">'+W(18,32,18,32)+'<tbody>'+
    '<tr><td class="k">品号 / SKU</td><td>'+E(f.sku)+'</td><td class="k">床垫类型</td><td>'+E(f.mtype)+'</td></tr>'+
    '<tr><td class="k">规格（cm）</td><td>'+E(f.size)+'</td><td class="k">生产日期</td><td>'+d(f.prodDate)+'</td></tr>'+
    '<tr><td class="k">样品编号</td><td>'+E(f.sampleNo)+'</td><td class="k">测试员</td><td>'+E(f.inspector)+'</td></tr>'+
    '<tr><td class="k">测试目的</td><td colspan="3">'+ROLL_PURPOSE.map(p=>ck(f.purpose===p,p)).join("")+'</td></tr>'+
    '</tbody></table>';
  if(cr) h+=crSheetBody(rec,E,W,pimg);
  else if(!eu){
    h+='<h3>二、测试条件</h3><table class="rb">'+W(16,34,16,34)+'<tbody>'+
      '<tr><td class="k">设备 / 编号</td><td>'+ROLL_EQUIP+'</td><td class="k">滚压速度</td><td>'+ROLL_SPEED+'</td></tr>'+
      '<tr><td class="k">测试环境</td><td>'+bl(r.envT)+' ℃ / '+bl(r.envRH)+' %RH</td><td class="k">状态调节</td><td>'+ROLL_COND+'</td></tr>'+
      '<tr><td class="k">滚筒</td><td>六角形 36 in / 240 lb</td><td class="k">压盘</td><td>Ø344 ± 5 mm</td></tr>'+
      '<tr><td class="k">循环次数</td><td colspan="3">100,000</td></tr>'+
      '</tbody></table>'+
      '<p class="np">测量程序：预压 2 次至 778 N（250 mm/min），静置 6 min；以 4.4 N 定高度基准，50 mm/min 压至 778 N，每 12.5 mm 记录载荷。</p>'+
      '<p class="np">测点位置：按标准第 6.7.2 条，King / Queen 在 1/4 宽、1/2 长处；其他尺寸按原文。</p>';
    h+='<h3>三、测试过程</h3><table class="rb">'+W(17,15,24,44)+'<tbody><tr><th>阶段</th><th>静置</th><th>外观异常</th><th>照片</th></tr>'+
      sp.stages.map((s,i)=>'<tr><td class="c">'+E(s[1])+'</td><td class="c">'+E(s[2])+'</td><td>'+E(r["ap_"+s[0]])+'</td><td class="c">'+pimg(sp.pg[i][0])+'</td></tr>').join("")+
      '</tbody></table>';
  }else{
    h+='<h3>二、测试条件</h3><table class="rb">'+W(16,34,16,34)+'<tbody>'+
      '<tr><td class="k">设备 / 编号</td><td>'+ROLL_EQUIP+'</td><td class="k">滚压速度</td><td>'+ROLL_SPEED+'</td></tr>'+
      '<tr><td class="k">测试环境</td><td>'+bl(r.envT)+' ℃ / '+bl(r.envRH)+' %RH</td><td class="k">状态调节</td><td>'+ROLL_COND+'</td></tr>'+
      '<tr><td class="k">滚筒</td><td colspan="3">140 kg（1400 ± 7 N），长 1000 mm</td></tr>'+
      '<tr><td class="k">循环次数</td><td colspan="3">100 + 29,900 = 30,000 次</td></tr>'+
      '</tbody></table>';
    const ap=[["ab","测试前"],["a100","预滚 100 次后"],["a30k","30,000 次后"]];
    h+='<h3>三、外观检查</h3><table class="rb">'+W(28,24,24,24)+'<tbody><tr><th>检查项目</th>'+ap.map(a=>'<th>'+a[1]+'</th>').join("")+'</tr>'+
      sp.apItems.map((it,i)=>'<tr><td>'+E(it)+'</td>'+(i===0 ? ap.map(a=>'<td class="c" rowspan="'+sp.apItems.length+'">'+
        E(r["apn_"+a[0]])+pimg(a[0])+'</td>').join("") : "")+'</tr>').join("")+
      '</tbody></table>';
  }
  /* 测量表 */
  const grid=(pre,title,rowsCalc)=>{
    const g=rlGrid(rec,pre), n=sp.pts.length, sg=!(eu && pre==="h");
    return '<h3>'+title+'</h3><table class="rb">'+W(24,...Array(n+1).fill(76/(n+1)))+'<tbody><tr><th>阶段</th>'+sp.pts.map(p=>'<th>'+E(p)+'</th>').join("")+'<th>平均</th></tr>'+
      sp.stages.map(s=>'<tr><td class="c">'+E(s[1])+'</td>'+g.val[s[0]].map(v=>'<td class="c">'+E(v==null?"":rlR2(v))+'</td>').join("")+
        '<td class="c">'+E(rlTxt(g.avg[s[0]]))+'</td></tr>').join("")+
      rowsCalc.map(([k,lbl])=>'<tr><td class="c">'+E(lbl)+'</td>'+g[k].map(v=>'<td class="c">'+E(rlTxt(v,sg))+'</td>').join("")+
        '<td class="c">'+E(rlTxt(k==="chg"?g.chgAvg:g.pctAvg,sg))+'</td></tr>').join("")+
      '</tbody></table>';
  };
  if(cr){ /* 二～五已在 crSheetBody */ }
  else if(!eu){
    h+=grid("h","四、高度测量（cm）",[["chg","变化量"],["pct","变化率 %"]]);
    h+=grid("s","五、软硬度测量",[["chg","变化量"],["pct","变化率 %"]]);
  }else{
    h+=grid("h","四、高度测量（cm）",[["chg","高度损失 h₀ − h₁"],["pct","损失率 %"]]);
    const hd=rlHard(rec);
    h+='<h3>五、软硬度测量</h3><table class="rb">'+W(18,17,15,18,32)+'<tbody><tr><th>阶段</th><th>硬度值 H（N/mm）</th><th>软硬等级 Hs</th><th>备注</th><th>照片</th></tr>'+
      '<tr><td class="c">100 次后（基准）</td><td class="c">'+E(r.H_0)+'</td><td class="c">'+E(r.Hs_0)+'</td><td>'+E(r.sn_0)+'</td><td class="c">'+pimg("s0")+'</td></tr>'+
      '<tr><td class="c">30,000 次后</td><td class="c">'+E(r.H_1)+'</td><td class="c">'+E(r.Hs_1)+'</td><td>'+E(r.sn_1)+'</td><td class="c">'+pimg("s1")+'</td></tr>'+
      '<tr><td class="c">变化量</td><td class="c">'+E(rlTxt(hd.dH,true))+'</td><td class="c">'+E(rlTxt(hd.dS,true))+'</td><td></td><td></td></tr>'+
      '<tr><td class="c">变化率 %</td><td class="c">'+E(rlTxt(hd.pH,true))+'</td><td class="c">'+E(rlTxt(hd.pS,true))+'</td><td></td><td></td></tr>'+
      '</tbody></table>';
  }
  /* 判定 */
  const basisOpts = sp.basis.map(k=>[k,E(k)]);
  const v=rlVerdict(rec);
  /* 判定这段（标题 + 依据 + 表）整块不拆页，免得标题留在上一页底下 */
  h+='<div class="blk"><h3>六、判定</h3><p class="np" style="margin:0 0 1.2mm">判定依据：'+basisOpts.map(([k,t])=>ck(r.basis===k,t)).join("")+'</p>'+
    '<table class="rb">'+W(18,34,24,24)+'<tbody><tr><th>项目</th><th>允许值</th><th>实测</th><th>结论</th></tr>'+
    rlItems(rec).map(it=>'<tr><td class="c">'+E(it.name)+'</td><td class="c">'+E(it.allow)+'</td><td class="c">'+E(it.act)+'</td><td class="c">'+
      ck(it.fin==="OK","OK")+ck(it.fin==="NG","NG")+'</td></tr>').join("")+
    '<tr><td class="c"><b>综合结论</b></td><td colspan="3">'+ck(v==="合格","合格")+ck(v==="不合格","不合格")+ck(v==="仅记录","仅记录")+'</td></tr>'+
    '<tr><td class="c"><b>备注</b></td><td colspan="3">'+E(r.remark)+'</td></tr>'+
    '</tbody></table>'+
    /* 末尾签字：测试 / 审核 / 批准（用户 2026-12-17：「打印报告下面都要加上测试审核批准」）。
       测试带上样品信息里的测试员，审核、批准留空手签；跟判定在同一块里，不会单独掉到下一页 */
    '<div class="sig"><span>测试：<u>'+E(f.inspector)+'</u></span><span>审核：<u></u></span><span>批准：<u></u></span></div><p class="sigd">（质量部盖章）　日期：　　年　　月　　日</p></div>';
  $("#rlsheet").innerHTML=h;
}
/* 压缩恢复的打印件二～五部分；照片照样印在对应格子里（尺寸恢复那张印在该阶段下面一行） */
function crSheetBody(rec,E,W,pimg){
  const r=rec.roll, c=crCalc(rec), pt=[0,1,2,3,4,5,6,7];
  let h='<h3>二、压缩与存放</h3><table class="rb">'+W(16,34,16,34)+'<tbody>'+
    '<tr><td class="k">存放条件</td><td>'+E(r.store)+'</td><td class="k">检验器具</td><td>卷尺</td></tr>'+
    '<tr><td class="k">检验要求</td><td colspan="3">产品整体结构测量</td></tr>'+
    '</tbody></table><p class="np">备注：'+E(CR_NOTE)+'</p>';
  h+='<h3>三、尺寸恢复（cm）</h3><table class="rb">'+W(15,8,8,...Array(8).fill(7.6),12)+'<tbody>'+
    '<tr><th rowspan="2">阶段</th><th colspan="2">产品</th><th colspan="8">高度</th><th rowspan="2">平均恢复率 %</th></tr>'+
    '<tr><th>长</th><th>宽</th>'+pt.map(i=>'<th>点位 '+(i+1)+'</th>').join("")+'</tr>'+
    CR_ST.map(([s,lbl])=>{
      const LW='<td class="c">'+E(r["L_"+s])+'</td><td class="c">'+E(r["W_"+s])+'</td>';
      if(s==="0") return '<tr><td class="c">'+lbl+'</td>'+LW+'<td class="c" colspan="8">'+E(r.H_0)+'</td><td class="c">/</td></tr>';
      const ph=pimg("r"+s);
      return '<tr><td class="c">'+lbl+'</td>'+LW+pt.map(i=>'<td class="c">'+E(r["H_"+s+"_"+i])+'</td>').join("")+
        '<td class="c">'+E(crPct(c.rate[s]))+'</td></tr>'+
        (ph ? '<tr><td class="c">照片</td><td class="c" colspan="11">'+ph+'</td></tr>' : '');
    }).join("")+'</tbody></table>';
  h+='<h3>四、软硬度（欧标）</h3><table class="rb">'+W(38,38,24)+'<tbody><tr><th>测试曲线</th><th>测试报告</th><th>软硬度等级</th></tr>'+
    '<tr><td class="c">'+pimg("hc1")+'</td><td class="c">'+pimg("hr1")+'</td><td class="c">'+E(r.hs_1)+'</td></tr>'+
    '</tbody></table>';
  h+='<h3>五、压陷力值</h3><table class="rb">'+W(32,17,17,17,17)+'<tbody><tr><th>测试报告</th><th>压陷 25% 力值（N）</th><th>压陷 40% 力值（N）</th><th>压陷 65% 力值（N）</th><th>压陷比（65% ÷ 25%）</th></tr>'+
    '<tr><td class="c">'+pimg("ic1")+'</td>'+["25","40","65"].map(p=>'<td class="c">'+E(r["f"+p+"_1"])+'</td>').join("")+
      '<td class="c">'+E(c.sf[1]==null||!isFinite(c.sf[1]) ? "" : c.sf[1].toFixed(2))+'</td></tr>'+
    '</tbody></table>';
  return h;
}
let RL_TITLE_BEFORE_PRINT="";
let RL_PRINTING=false;
async function rlPrint(){
  if(!RL || RL_PRINTING) return;
  /* 服务器上有、本机还没下下来的照片先下（最多等 20 秒），不然报告里会少几张（同来料 iqcPrintRun；2026-12-18 审查） */
  const id=RL.id;
  const miss=()=>Object.keys(RL.serverPhotos||{}).filter(sk=>sk.startsWith("rl_") && !RL.photos[sk] && RL.photoOps[sk]!=="del").length;
  RL_PRINTING=true;
  try{
    if(miss() && SYNC.enabled && !isGhost(RL)){
      toast(tr("正在下载照片…"));
      await Promise.race([hydratePhotos(RL.id).catch(()=>{}), new Promise(r=>setTimeout(r,20000))]);
      if(!RL || RL.id!==id || $("#roll").hidden || $("#rlentryv").hidden) return;
    }
  }finally{ RL_PRINTING=false; }
  if(miss()) toast(tr("部分照片未能下载，报告中暂不包含"), 7000);
  rlBuildSheet();
  RL_TITLE_BEFORE_PRINT=document.title;
  document.title=ROLL_SPEC[RL.type].zh+"报告-"+(RL.fields.sku||"")+(RL.fields.sampleNo?"-"+RL.fields.sampleNo:"");
  printWhenImgsReady($("#rlsheet"));
}
window.addEventListener("beforeprint",()=>{ if(RL && !$("#roll").hidden && !$("#rlentryv").hidden) rlBuildSheet(); });
window.addEventListener("afterprint",()=>{ if(RL_TITLE_BEFORE_PRINT){ document.title=RL_TITLE_BEFORE_PRINT; RL_TITLE_BEFORE_PRINT=""; } });
/* ── 滚压测试：结束 */

