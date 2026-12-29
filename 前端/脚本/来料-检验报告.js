/* ── 来料检验报告（A4，用户 2026-11-20）─────────────────────────────────
   版式跟实验室 / 阻燃报告同一家族：同一套页眉，「一、二、三、四」分段，签名栏带质量部盖章和日期，
   页脚「第 1 页 共 1 页」。
     一、来料信息      批次信息两列对照，带报告编号
     二、检验依据      按物料类别 + 名称套的大类 / 小类标准（iqcStdOf），抽样和接收质量限照标准写
     三、检验项目及结果  序号 / 检验项目 / 参考标准 / 技术要求 / 检查数量 / 实测结果 / 结论 / 异常描述及处理
                      —— 「参考标准」= 标准编号 + 条款；「技术要求」= 检验员填的标准值 + 标准里的正负公差
     四、结论          批次判定，人工改判了写原判定和理由
     有照片时（用户 2026-12-07）在三和结论之间插「四、检验照片」，结论及第 2 页各段依次顺延一号
   不合格的批次多打一页（用户 2026-11-24，照他们的纸质单，文字一字不改）：
     五、处理意见      品质 / 生产 / 研发 / 采购 / PMC 会签，总经理意见
     六、供应商改善确认 原因分析 / 纠正措施 / 效果验证 / 备注
   都是空格子，打出来手写。人工改判成合格、但有检查项不合格的（让步接收）也打，那种正要会签。
   白纸黑字，不随界面语言变（I18N_SKIP_SEL 里有 .iqsheet）。 */
/* 印进报告的照片：本机有图的格子，按录入页的顺序（用户 2026-12-07：来料照片要印进报告） */
function iqcSheetPhotos(){
  if(!IR) return [];
  return iqPhotoKeys().filter(k=>IR.photos["iq_"+k]).map(k=>IQ_URLS[k]||(IQ_URLS[k]=URL.createObjectURL(IR.photos["iq_"+k])));
}
/* 主体（第 2 页之前）打出来占几页：页脚「第 x 页 共 y 页」要用。照片一多第 1 页就放不下了。
   打印样式都写在 @media print 里，屏幕上量不出来 —— 把那几条 .iqsheet 规则抄一份、挂到
   .iqmeas 上，按纸宽（A4 210 − 两边 @page 9mm = 192mm）排一遍量高度。一页可用高 297 − 18 = 279mm。 */
let IQ_MEAS_CSS=null;
function iqcMainPages(){
  const sh=$("#isheet"); if(!sh) return 1;
  if(!IQ_MEAS_CSS){
    const out=[];
    for(const ss of document.styleSheets){
      let rules; try{ rules=ss.cssRules; }catch(e){ continue; }
      for(const r of rules){
        if(!(r instanceof CSSMediaRule) || !/print/.test(r.conditionText||r.media.mediaText)) continue;
        for(const x of r.cssRules) if(x.selectorText && x.selectorText.includes("#iqc .iqsheet"))
          out.push(x.cssText.split("#iqc .iqsheet").join("#iqc .iqsheet.iqmeas"));
      }
    }
    IQ_MEAS_CSS=document.createElement("style"); IQ_MEAS_CSS.textContent=out.join("\n");
    document.head.appendChild(IQ_MEAS_CSS);
  }
  const keep=sh.style.cssText;
  sh.classList.add("iqmeas");
  sh.style.cssText="display:block;position:absolute;left:-10000px;top:0;width:192mm;visibility:hidden";
  const top=sh.getBoundingClientRect().top, p2=sh.querySelector(".iqp2");
  const px=(p2 ? p2.getBoundingClientRect().top : sh.getBoundingClientRect().bottom)-top;
  sh.classList.remove("iqmeas"); sh.style.cssText=keep;
  const mm=px/96*25.4;
  return Math.max(1, Math.ceil((mm-1)/279));
}
function iqcBuildSheet(){
  const f=IR.fields||{}, q=IR.iqc||{}, items=q.items||{};
  const s=iqcStdOf(IR);
  const v=iqcVerdict(IR), auto=iqcAutoVerdict(IR), ov=q.override||"";
  const kv=(a,b,c,d)=>'<tr><td class="k">'+a+'</td><td>'+esc(b||"")+'</td><td class="k">'+c+'</td><td>'+esc(d||"")+'</td></tr>';
  const res=r=>r==="reject"?'<span class="no">不合格</span>':r==="accept"?"合格":"";
  const W=(...a)=>'<colgroup>'+a.map(x=>'<col style="width:'+x+'%">').join('')+'</colgroup>';
  const ck=(on,t)=>(on?"☑":"☐")+" "+t;
  let n=0;
  const need=v==="reject" || auto==="reject", bad=[];      /* 要不要打第 2 页；bad = 不合格的那几排 */
  const body=IQC_ITEMS.map(it=>{
    const d=items[it.k]; if(!d || !d.on) return "";
    const rows=(Array.isArray(d.rows)&&d.rows.length) ? d.rows : [iqcBlankRow()];
    const req=s && s.it[it.k];                      /* [参考条款, 技术要求] */
    const ref=req ? esc(s.no)+'<br><small>'+esc(req[0])+'</small>' : (s ? esc(s.no) : "—");
    /* 技术要求 = 检验员填的标准值 + 标准公差。几排的标准值都一样就合并成一格 */
    const tech=std=>{
      const a=(std||"").trim(), b=req ? req[1] : "";
      if(a && b) return esc(a)+'<br><small>（'+esc(b)+'）</small>';
      return esc(a||b) || "—";
    };
    const sameStd=rows.every(r=>(r.std||"").trim()===(rows[0].std||"").trim());
    const span=rows.length;
    n++;
    rows.forEach(r=>{ if(r.result==="reject") bad.push(it.zh+
      ((r.std||"").trim() ? "（标准 "+r.std.trim()+"）" : "")+" "+[r.actual,r.remark].filter(Boolean).join("，")); });
    return rows.map((r,i)=>'<tr>'+
      (i===0 ? '<td class="c" rowspan="'+span+'">'+n+'</td>'+
               '<td rowspan="'+span+'">'+esc(it.zh)+'<br><small>'+esc(it.un)+'</small></td>'+
               '<td rowspan="'+span+'">'+ref+'</td>'+
               (sameStd ? '<td rowspan="'+span+'">'+tech(r.std)+'</td>' : '') : '')+
      (sameStd ? '' : '<td>'+tech(r.std)+'</td>')+
      '<td class="c">'+esc(r.qty||"")+'</td><td>'+esc(r.actual||"")+'</td>'+
      '<td class="c">'+res(r.result)+'</td>'+
      '<td>'+esc(r.remark||"")+(r.action ? (r.remark?'<br>':'')+'处理：'+esc(r.action) : '')+'</td></tr>').join("");
  }).join("");
  /* 公司表头，两页共用；第 2 页只要表头、不再印报告标题（用户 2026-11-24） */
  const hdr='<div class="iqhdr"><div class="lg"><img alt="" src="'+LAB_LOGO+'"></div>'+
      '<div class="tx"><h2>PT. Prestova Home Living Indonesia</h2>'+
        '<p>Jl. Sei Binti Komp. Latrade Industrial Park Blok E6-E8 Tanjung Uncang, Batam 29422</p>'+
        '<p><b>Tel : 0778 4099975</b></p></div><div class="vb"></div></div>';
  /* 有照片：四、检验照片，结论顺延成五（第 2 页的处理意见、供应商改善确认也跟着顺延）；没照片照旧 */
  const ph=iqcSheetPhotos(), hasPh=ph.length>0;
  const NUM=hasPh ? ["五","六","七"] : ["四","五","六"];
  let phRows="";
  for(let i=0;i<ph.length;i+=3){
    phRows+='<tr>'+[0,1,2].map(j=>{
      const u=ph[i+j];
      return u ? '<td><img alt="" src="'+u+'"><div class="cap">照片 '+(i+j+1)+'</div></td>' : '<td style="border:0"></td>';
    }).join("")+'</tr>';
  }
  $("#isheet").innerHTML=hdr+
    '<h1>来料检验报告</h1><p class="iqsub">INCOMING MATERIAL INSPECTION REPORT</p>'+
    '<table>'+W(15,35,15,35)+'<tbody>'+
      '<tr><td class="iqcat" colspan="4">一、来 料 信 息</td></tr>'+
      kv("报告编号",q.no,"进料日期",slashDate(f.date))+
      kv("供应商名称",f.supplier,"CONTAINER NO.",f.container)+
      kv("品号",f.code,"物料类别",f.cat)+
      kv("物料名称",f.name,"规格",f.spec)+
      kv("进料数量",[f.qty,f.unit].filter(Boolean).join(" "),"检验员",f.inspector)+
    '</tbody></table>'+
    '<table>'+W(100)+'<tbody>'+
      '<tr><td class="iqcat">二、检 验 依 据</td></tr>'+
      '<tr><td>检验依据：'+(s ? esc(iqcStdTitle(s)) : "—（该类物料无对应的大类 / 小类标准）")+'</td></tr>'+
      '<tr><td>抽样与判定：每个检查项按标准抽检（标准规定抽查数量 5），实际检查数量见下表；'+
        '接收质量限按标准 —— 致命、严重缺陷 0 收 1 退，轻微缺陷 1 收 2 退。</td></tr>'+
    '</tbody></table>'+
    '<table>'+W(5,11,14,22,7,14,8,19)+'<tbody>'+
      '<tr><td class="iqcat" colspan="8">三、检 验 项 目 及 结 果</td></tr>'+
      '<tr><th>序号</th><th>检验项目</th><th>参考标准</th><th>技术要求</th><th>检查数量</th><th>实测结果</th><th>结论</th><th>异常描述 / 处理</th></tr>'+
      (body || '<tr><td colspan="8" class="c">（没有勾选检查项）</td></tr>')+
    '</tbody></table>'+
    (hasPh ? '<table class="iqph">'+W(33.34,33.33,33.33)+'<tbody>'+
      '<tr><td class="iqcat" colspan="3">四、检 验 照 片</td></tr>'+phRows+
    '</tbody></table>' : '')+
    '<table>'+W(15,85)+'<tbody>'+
      '<tr><td class="iqcat" colspan="2">'+NUM[0]+'、结 论</td></tr>'+
      '<tr><td class="k">批次判定</td><td>'+ck(v==="accept","合格")+'　　'+ck(v==="reject","不合格")+
        (ov && ov!==auto ? '　　（人工改判，原自动判定：'+(auto==="reject"?"不合格":auto==="accept"?"合格":"—")+'）' : '')+'</td></tr>'+
      (ov && ov!==auto && q.why ? '<tr><td class="k">改判理由</td><td>'+esc(q.why)+'</td></tr>' : '')+
      /* 结论 / 反馈印在判定（和改判理由）后面（用户 2026-12-11）；录入页仍在判定上面 */
      (String(q.fb||"").trim() ? '<tr><td class="k">结论 / 反馈</td><td>'+esc(String(q.fb).trim())+'</td></tr>' : '')+
    '</tbody></table>'+
    '<table class="iqsig">'+W(32,32,36)+'<tbody><tr>'+
      '<td>检验：____________</td><td>审核：____________</td>'+
      '<td>批准：____________（质量部盖章）<br>日期：　　年　　月　　日</td>'+
    '</tr></tbody></table>'+
    '<div class="iqfoot">第 1 页 共 '+(need?2:1)+' 页</div>'+
    (need ? '<div class="iqp2">'+hdr+
      /* 两张纸要对得上：编号、供应商、物料再印一遍，不合格的几项抄过来 */
      '<table>'+W(15,35,15,35)+'<tbody>'+
        kv("报告编号",q.no,"供应商名称",f.supplier)+
        kv("物料名称",[f.code,f.name].filter(Boolean).join(" "),"进料数量",[f.qty,f.unit].filter(Boolean).join(" "))+
        /* 这两项系统里没有（含在制 / 在库的数要现场清点），印空格手写；单子上别的内容第 1 页都有 */
        kv("不良数量<br><small>（含在制/在库）</small>","","不良率","")+
        (bad.length ? '<tr><td class="k">不合格项</td><td colspan="3">'+esc(bad.map(x=>x.trim()).join("；"))+'</td></tr>' : '')+
      '</tbody></table>'+
      '<table class="iqcs">'+W(12,50,6,6,6,6,14)+'<tbody>'+
        '<tr><td class="iqcat" colspan="7" style="height:auto">'+NUM[1]+'、处 理 意 见</td></tr>'+
        '<tr><th>部门</th><th>相关部门会签意见</th><th>退<br>货</th><th>返<br>修</th><th>接<br>收</th><th>报<br>废</th><th>签名</th></tr>'+
        ["品质部","生产部","研发部","采购部","PMC"].map(x=>'<tr><td class="c">'+x+'</td>'+'<td></td>'.repeat(6)+'</tr>').join("")+
        '<tr><td class="gm" colspan="7">总经理意见（涉及接收或报废时需总经理签字同意）：<span>签名：</span></td></tr>'+
      '</tbody></table>'+
      '<table class="iqsp">'+W(12,88)+'<tbody>'+
        '<tr><td class="iqcat" colspan="2" style="height:auto">'+NUM[2]+'、供 应 商 改 善 确 认</td></tr>'+
        ["原因分析","纠正措施","效果验证"].map(x=>'<tr><td class="c">'+x+'</td><td></td></tr>').join("")+
        '<tr><td class="bz" colspan="2">备注：</td></tr>'+
      '</tbody></table>'+
      '<div class="iqfoot">第 2 页 共 2 页</div></div>' : '');
  /* 有照片时第 1 页可能放不下：量出主体实际占几页，页脚跟着改 */
  if(hasPh){
    const p1=iqcMainPages(), tot=p1+(need?1:0), ft=$("#isheet").querySelectorAll(".iqfoot");
    if(ft[0]) ft[0].textContent="第 "+p1+" 页 共 "+tot+" 页";
    if(ft[1]) ft[1].textContent="第 "+tot+" 页 共 "+tot+" 页";
  }
}
/* 报告编号：空着就按「进料日期 YYMMDD + 两位流水」编（跟实验室报告编号同一个格式），流水取同一天
   别的来料批次已经用掉的最大号 + 1，编好写回这一批。手填了就用手填的。
   联网时由服务器编（2026-12-23，worker.js apiIqcNo，只补空着的）：锁定以后检验员写不进去，原来打印时在
   页面上编的号存不下来，同一天的另一批又会编出同一个；各台设备各编各的也会撞。提交锁定时编一次，
   打印时还空着再编。没联网：还没锁定的按本机已有的往下编，锁定的先空着。观察者只看不写。 */
async function iqcEnsureNo(quiet){
  const rec=IR;
  if(!rec || isGhost(rec) || isViewer() || (rec.iqc.no||"").trim()) return;
  const id=rec.id; let why=null;
  if(SYNC.enabled && navigator.onLine){
    const fromServer=async()=>{
      /* 服务器上要先有手里这一版 */
      let a;
      for(let n=0;;n++){
        for(let i=0;;i++){
          await saveFlush(id); const cur=await dbGet(id);
          if(cur && cur.syncedAt>0 && cur.updatedAt===cur.syncedAt) break;
          if(!cur || i>1) return false;
          await syncNow();
        }
        a=await (await api("/api/iqcno/"+encodeURIComponent(id),{method:"POST"})).json();
        if(!a.no) return false;
        /* 等回包的工夫这一批又改过、存上去了：那一版的编号还是空的，把刚编的盖掉了，再编一次 */
        await saveFlush(id); const now=await dbGet(id);
        if(!now) return false;
        if((now.updatedAt||0)<a.updatedAt || (now.iqc.no||"").trim()) break;
        if(n>1) return false;
      }
      /* 服务器那版就是手里这一版加了编号，才把版本跟上；不是的话正常同步会拉回来 */
      const put=o=>{ if((o.iqc.no||"").trim()) return; o.iqc.no=a.no; if(a.prev && o.updatedAt===a.prev && o.syncedAt===a.prev) o.updatedAt=o.syncedAt=a.updatedAt; };
      await patchRec(id, put);
      if(IR && IR.id===id){ put(IR); $("#iq-no").value=IR.iqc.no; }
      return true;
    };
    if(await Promise.race([fromServer().catch(e=>{ why=e; return false; }), new Promise(r=>setTimeout(()=>r(false),15000))])) return;
  }
  if(!IR || IR.id!==id || (IR.iqc.no||"").trim()) return;
  if(IR.locked && !isAdmin()){ if(!quiet) toast(netFail(L3("报告编号未能生成。","Nomor laporan belum terbentuk.","The report number was not generated."), why || (SYNC.lost==="srv" ? {status:500} : null)), 6000); return; }
  if(quiet) return;
  const d=parseDMY(IR.fields.date) || new Date();
  const ymd=String(d.getFullYear()).slice(2)+String(d.getMonth()+1).padStart(2,"0")+String(d.getDate()).padStart(2,"0");
  let max=0;
  try{
    const day=IR.fields.date||"", iso=liveIso(day); if(iso) await liveNeed(["iqc"],iso,iso);
    const same=(await metaAll()).filter(m=>m.type==="iqc" && m.id!==id && (m.date||"")===day);
    for(const m of same){
      const r=await dbGet(m.id); const no=String(((r||{}).iqc||{}).no||"");
      if(no.startsWith(ymd)){ const k=parseInt(no.slice(ymd.length),10); if(k>max) max=k; }
    }
  }catch(e){}
  if(!IR || IR.id!==id || (IR.iqc.no||"").trim()) return;
  IR.iqc.no=ymd+String(max+1).padStart(2,"0");
  $("#iq-no").value=IR.iqc.no;
  iqcSave();
}
let IQ_TITLE_BEFORE_PRINT="";
/* 等照片那会儿（最多 20 秒）再点一次「打印报告」不重复开打印框 */
let IQ_PRINTING=false;
async function iqcPrint(){
  if(!IR || IQ_PRINTING) return;
  IQ_PRINTING=true;
  try{ await iqcPrintRun(); } finally{ IQ_PRINTING=false; }
}
async function iqcPrintRun(){
  const id=IR.id;
  if(!(IR.iqc.no||"").trim() && SYNC.enabled && navigator.onLine && !isGhost(IR) && !isViewer()) toast(tr("正在生成报告编号…"));
  await iqcEnsureNo();
  /* 等编号的工夫换到了别的批次 / 离开了来料：不打（跟下面等照片同一条） */
  if(!IR || IR.id!==id || $("#iqc").hidden) return;
  /* 服务器上有、本机还没下下来的照片先下（最多等 20 秒），不然报告里会少几张 */
  const miss=()=>iqPhotoKeys().filter(k=>!IR.photos["iq_"+k] && (IR.serverPhotos||{})["iq_"+k]).length;
  if(miss() && SYNC.enabled && !isGhost(IR)){
    toast(tr("正在下载照片…"));
    await Promise.race([hydratePhotos(IR.id).catch(()=>{}), new Promise(r=>setTimeout(r,20000))]);
    /* 等的工夫换到了别的批次 / 离开了来料：不打，免得印出另一批 */
    if(!IR || IR.id!==id || $("#iqc").hidden) return;
  }
  iqcBuildSheet();
  const left=miss();
  if(left) toast(tr("部分照片未能下载，报告中暂不包含"), 7000);
  /* 存 PDF 时浏览器拿 document.title 当默认文件名 */
  IQ_TITLE_BEFORE_PRINT=document.title;
  const f=IR.fields||{};
  document.title=["来料检验报告",IR.iqc.no,f.code,f.name].filter(Boolean).join(" ");
  /* 照片、logo 解码完再开打印，不然打印预览里可能是空白（跟装柜 / 实验室 / 1633 同一个函数） */
  await printWhenImgsReady($("#isheet"));
}
window.addEventListener("afterprint",()=>{ if(IQ_TITLE_BEFORE_PRINT){ document.title=IQ_TITLE_BEFORE_PRINT; IQ_TITLE_BEFORE_PRINT=""; } });
/* 不点按钮、直接 Ctrl+P 也要有内容（同防火那段） */
window.addEventListener("beforeprint",()=>{ if(IR && !$("#iqc").hidden && !$("#iqcv").hidden) iqcBuildSheet(); });
