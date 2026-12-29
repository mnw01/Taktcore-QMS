const LAB_LOGO="data:image/png;base64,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";
/* 启动时先解码一份放着：直接 Ctrl+P 时 beforeprint 里重建报告没法等解码，靠这份缓存让 logo 当场就有 */
const LAB_LOGO_PRELOAD=new Image(); LAB_LOGO_PRELOAD.src=LAB_LOGO; if(LAB_LOGO_PRELOAD.decode) LAB_LOGO_PRELOAD.decode().catch(()=>{});
const KINDS=["来料","样品","小批量试产","中批量试产","成品"];
function labBuildSheet(){
  const d=labReportDefaults();      /* 没填的格子印默认值，跟屏幕上显示的一样 */
  const b=labBounds(LR.lab.model);
  const box=k=>'<span class="ck"><span class="cbx">'+(d.kind===k?"☑":"☐")+"</span> "+k+"</span>";
  const rows=LAB_ITEMS.map((it,n)=>{
    const bd=b?b[it.k]:null;
    let req="—";
    if(bd){
      if(it.k==="reb")      req="≥ "+bd.lo;
      else if(it.k==="cs")  req="≤ "+bd.hi+"%";
      else if(it.k==="den") req="±5%（"+bd.lo+" ~ "+bd.hi+"）";
      else if(it.k==="ifd") req="±10%（"+bd.lo+" ~ "+bd.hi+"）";
      else                  req=bd.std+" ±5";
    }
    const vals=LR.lab.v[it.k];
    const has=vals.some(x=>lnum(x)!=null);
    const txt=has ? vals.map((x,i)=>"①②③"[i]+(x||"—")).join(" ") : "—";
    let vd="—";
    if(bd&&has) vd = vals.some(x=>judgeVal(bd,x)==="no") ? "不合格" : "合格";
    return '<tr><td class="c">'+(n+1)+'</td><td>'+esc(it.rpt)+'</td><td>'+esc(it.ref)+
      '</td><td class="c">'+esc(req)+'</td><td>'+esc(txt)+'</td><td class="c">'+vd+'</td></tr>';
  });
  const f=LR.lab.fat;
  if(f.on){
    const ifdPct=fatIfdPct(f.i,(LR.lab.v.ifd||[])[f.at]);
    const hMax=fatHMaxOf(LR.lab.model), ifdMax=fatIfdMaxOf(LR.lab.model);
    const h=lnum(f.h), bad=(h!=null&&h>hMax)||(ifdPct!=null&&ifdPct>ifdMax);      /* 有一个没数据就不判合格（2026-12-29 审查第 3 条） */
    rows.push('<tr><td class="c">6</td><td>8 万次疲劳测试</td><td>ISO 3385:2014 / WI-QC-65</td>'+
      '<td class="c">H：≤'+hMax+'%<br>IFD：≤'+ifdMax+'%</td>'+
      '<td>H：'+esc(f.h||"—")+'%<br>IFD：'+(ifdPct!=null?r2(ifdPct)+"%":"—")+'</td>'+
      '<td class="c">'+(bad?"不合格":h!=null&&ifdPct!=null?"合格":"—")+'</td></tr>');
  }
  const W=(...a)=>'<colgroup>'+a.map(x=>'<col style="width:'+x+'%">').join('')+'</colgroup>';
  $("#lsheet").innerHTML=
  '<div class="lbpg">'+
    '<div class="lbhead">'+
      '<div class="lg"><img alt="" src="'+LAB_LOGO+'"></div>'+
      '<div class="tx">'+
        '<h1>PT. Prestova Home Living Indonesia</h1>'+
        '<p>Jl. Sei Binti Komp. Latrade Industrial Park Blok E6-E8 Tanjung Uncang, Batam 29422</p>'+
        '<p><b>Tel : 0778 4099975</b></p>'+
      '</div>'+
      '<div class="bar"></div>'+
    '</div>'+
    '<h2 class="ttl">实验室检验报告</h2>'+
    /* 表1 —— 模板列宽 26.5 / 60.9 / 26.5 / 60.9 mm */
    '<table class="lb">'+W(15.2,34.8,15.2,34.8)+'<tbody>'+
      '<tr><td class="k">报告编号</td><td>'+esc(d.no)+'</td>'+
          '<td class="k">检验类别</td><td>'+KINDS.map(box).join("")+'</td></tr>'+
      '<tr><td class="k">委托单位 /<br>供应商</td><td>'+esc(d.sup)+'</td>'+
          '<td class="k">物料名称</td><td>'+esc(d.mat)+'</td></tr>'+
      '<tr><td class="k">物料品号</td><td>'+esc(d.matNo)+'</td>'+
          '<td class="k">规格型号</td><td>'+esc(d.spec)+'</td></tr>'+
      '<tr><td class="k">抽样数量</td><td>'+esc(d.qty)+'</td>'+
          '<td class="k">抽样日期</td><td>'+esc(d.sdate)+'</td></tr>'+
      '<tr><td class="k">检验依据</td><td>'+esc(d.basis)+'</td>'+
          '<td class="k">检验日期</td><td>'+esc(d.idate)+'</td></tr>'+
      '<tr><td class="k">检验环境</td><td colspan="3">温度 　'+esc(d.temp)+'　 ℃　　　'+
          '相对湿度 　'+esc(d.rh)+'　 %RH</td></tr>'+
    '</tbody></table>'+
    /* 表2 —— 模板列宽 11.5 / 37.0 / 45.1 / 30.4 / 28.7 / 22.0 mm */
    '<table class="lb">'+W(6.6,21.2,25.8,17.4,16.4,12.6)+'<tbody>'+
      '<tr><td class="lbcat" colspan="6">检 验 项 目 及 结 果</td></tr>'+
      '<tr><th>序号</th><th>检验项目</th><th>参考标准 / 作业指导书</th>'+
      '<th>技术要求</th><th>实测结果</th><th>单项判定</th></tr>'+
      rows.join("")+
    '</tbody></table>'+
    '<p class="lbnote">注：检验项目依物料类别选做——海绵类物理性能引用 57～71 系列实验室作业指导书，'+
      '外送第三方项目（如 16 CFR 1632 / 1633 床垫阻燃）另附第三方报告。</p>'+
    /* 表3 / 表4 —— 模板里是两张独立的表。用户 2026-12-11：原「备注 / 说明」改名「结论 / 反馈」；
       打印件上排在综合判定后面（录入页排在判定前面） */
    '<table class="lb">'+W(19.2,80.8)+'<tbody><tr><td class="k">综合判定</td><td>'+
      ["合格","有条件通过","不合格"].map(k=>'<span class="ck"><span class="cbx">'+
        (d.overall===k?"☑":"☐")+'</span> '+(k==="有条件通过"?"有条件通过（附改善项及证据）":k)+
        '</span>').join(labOverallManual(LR)||LR.lab.override?"　":"　　")+(labOverallManual(LR)||LR.lab.override?"　（人工判定）":"")+
      '</td></tr></tbody></table>'+
    '<table class="lb lbremark">'+W(19.2,80.8)+'<tbody><tr><td class="k">结论 / 反馈</td><td>'+
      esc(d.remark)+'</td></tr></tbody></table>'+
    /* 表5 —— 单行下划线签名，模板列宽 55.9 / 55.9 / 62.8 mm */
    '<table class="lbsig">'+W(32,32,36)+'<tbody><tr>'+
      '<td>检验：____________</td>'+
      '<td>审核：____________</td>'+
      '<td>批准：____________（质量部盖章）<br>'+
      '<span class="ck">日期：　　年　　月　　日</span></td>'+
    '</tr></tbody></table>'+
    '<div class="lbfoot">第 1 页 共 1 页</div>'+
  '</div>';
}
/* 从浏览器菜单 / Ctrl+P 打印也按当前这一批重新生成（原来印的是上一次点按钮时那份，2026-12-29） */
window.addEventListener("beforeprint",()=>{ /* 停在记录表也重新生成：选中哪批印哪批（纸上原来留着上一批的，2026-12-29） */
  if($("#lab").hidden) return; if(LR && LR.lab.model && !isGhost(LR)){ rptPrinted(LR); labBuildSheet(); } else $("#lsheet").innerHTML=""; });
$("#lrpt-print").addEventListener("click",async()=>{
  /* 原来「出检验报告」那一步先拦「先选品名」，现在报告区常驻，拦在打印这一步 */
  if(!LR || !LR.lab.model){ toast(tr("请先选择品名")); return; }
  const rec=LR; await labEnsureNo(rec); if(LR!==rec) return;
  rptPrinted(rec); labBuildSheet(); printAs(["实验室检验报告",labReportDefaults().no,LR.lab.model], $("#lsheet"));
});

