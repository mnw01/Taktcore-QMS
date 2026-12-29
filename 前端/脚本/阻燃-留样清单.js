/* ── 阻燃检验：留样清单 ─────────────────────────────────────────────────
   用户 2026-12-17：每月的《留样筛选结果.xlsx》导进来，阻燃和三个测试板块按留样编号
   选样、自动带出品号 / 类型 / 尺寸，清单这边就能看出每件留样做过哪些测试。
     · 一条配置记录 __retain（type "retain"，数据在 rec.retain.items）。跟产品资料一个
       规矩：只有管理员能导入（服务端 ADMIN_TYPES），所有角色都同步下来（CFG_TYPES）。
     · **每件实物一个留样编号**「年月-序号」，如 2612-05；留样数量大于 1 的拆成
       2612-05-1、2612-05-2。同一个 SKU 每个月都可能留，按 SKU 选分不清是哪一件，
       所以选的是编号（实物贴编号，用户确认现场能做到）。
     · 「做过什么测试」不写回清单，现算：哪几条记录的 fields.retainId 指着它（meta 索引里有）。
       几个人同时测也不会互相覆盖清单；测试记录删了，那件自动回到可选。
     · 阻燃一件烧两面、一面一条记录：被阻燃记录选满两次才整行划掉，哪个板块都不能再选
       （用户 2026-12-24：「规则改成选两次就划掉」；原来选一次就划掉，第 2 面没法选）。
       滚压、压缩恢复可以叠加在同一件上（用户确认）。
     · 测试时间（立即 / 2个月 / 6个月）照表里那三列，到期月 = 留样月 + 0 / 2 / 6。
     · 重导同一个月：同一 SKU 沿用原来的编号，类型 / 尺寸 / 原因 / 测试时间按表更新
       （用户 2026-12-24），表里没了的件也留着。
     · 管理员可以填备注手动划掉一件（用户 2026-12-26），记在那件的 off:{note,by,at}：跟烧满两面的
       一样整行划掉、收在最下面、哪个板块都不能再选，也不算到期；「恢复」就去掉 off。
       已经选了它的测试记录不受影响。 */
const RT_ID="__retain";
let RT=[];        /* [{id, ym:"2026-12", sku, type, size, reason, remark, n, of, plan, due, off}] */
let RT_USE={};    /* 留样编号 → [{type, id, testDate, locked}]，从 meta 索引现算 */
const RT_PLAN_M={"立即":0,"2个月":2,"6个月":6};
const rtTypeZh = t => t==="cfr1633" ? "阻燃检验" : ((ROLL_SPEC[t]||{}).zh || t);
const rtYm = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
const rtYmAdd = (ym,k) => { const a=ym.split("-").map(Number); return rtYm(new Date(a[0], a[1]-1+k, 1)); };
const rtFind = id => RT.find(x=>x.id===id);
async function rtLoad(){
  let rec=null; try{ rec=await dbGet(RT_ID); }catch(e){}
  RT=rtNorm((rec && rec.retain && Array.isArray(rec.retain.items)) ? rec.retain.items : []);
  return RT;
}
async function rtRefreshUse(){
  const map={};
  (await metaAll()).forEach(m=>{
    const k=String(m.retainId||"").trim();
    if(!k || (m.type!=="cfr1633" && !ROLL_SPEC[m.type])) return;
    RT_HAD.add(m.id+"|"+k);
    (map[k]=map[k]||[]).push({ type:m.type, id:m.id, testDate:m.testDate||"", locked:m.locked });
  });
  RT_USE=map;
  return map;
}
/* 这件被哪几条阻燃记录用掉了。exceptId = 正在编辑的那条：它自己选的不算「已被别人烧掉」 */
const RT_BURN=2;   /* 选满几次阻燃算用完 */
const rtFireUses = (id, exceptId) => (RT_USE[id]||[]).filter(u=>u.type==="cfr1633" && u.id!==exceptId);
/* 不能再选：管理员手动划掉的，或者被别的阻燃记录选满两次的。划掉之前就选了它的那条记录（exceptId）
   照样能用它：在样品编号框里多打一个字再删掉，不能就此跟那件脱开 */
const RT_HAD=new Set();   /* 「记录|留样编号」：这次打开页面以来见过的选用关系 */
const rtOff = (it, exceptId) => !!it.off && !RT_HAD.has(exceptId+"|"+it.id);
const rtGone = (it, exceptId) => rtOff(it, exceptId) || rtFireUses(it.id, exceptId).length>=RT_BURN;
/* 尺寸：导入时从产品资料补；当时资料里没有、后来补导了的，显示时再查一次 */
function rtSpec(it){
  if(it.size) return it.size;
  const m=PMAT_BY_M[it.sku] || PMAT_BY_M[it.sku+"-GJ"];
  return m ? String(m[1]||"") : "";
}
/* 测试板块的「规格（cm）」：产品资料是「宽*长*高 cm」，那边要「长×宽×高」cm（pmSize3 返回 [宽,长,高]）。
   原来换算成 mm，2026-12-18 用户要求测试里填的尺寸高度都用 cm，这里就不再乘 10 */
function rtSizeCm(it){
  const z=pmSize3(String(rtSpec(it)).replace(/cm/ig,""));
  if(!z) return "";
  const cm=x=>String(Math.round(x*100)/100);
  return cm(z[1])+"×"+cm(z[0])+"×"+cm(z[2]);
}
/* 留样编号下拉的候选：去掉已划掉的，按到期月、编号排 */
function rtPickRows(inp){
  const cur = inp.closest("#cfr1633") ? FT : RL, curId = cur ? cur.id : "";
  return RT.filter(it=>!rtGone(it, curId))
    .sort((a,b)=>(a.due||"9999-99").localeCompare(b.due||"9999-99") || a.id.localeCompare(b.id,"en",{numeric:true}))
    .map(it=>{
      const done=[...new Set((RT_USE[it.id]||[]).filter(u=>u.id!==curId).map(u=>tr(rtTypeZh(u.type))))];
      return [it.id, it.sku, [tr(it.type||""), it.plan ? tr(it.plan)+" "+(it.due||"") : "",
                             done.length ? tr("已做")+P_COLON+done.join(P_LIST) : ""].filter(Boolean).join(" · ")];
    });
}

/* 读表：表头认「工厂SKU」「留样原因」两列就算找到，其余列有就用。
   表里大部分列用不上（用户：只要 SKU、产品类型、尺寸、留样原因、留样数量，另加测试时间）。 */
function rtFromXlsx(book, fname){
  const sheet=Object.values(book)[0]||[];
  const want={ sku:["工厂SKU","SKU","型号SKU","型号","品号"], sys:["系统品号"],
    type:["产品分类","产品类型","床垫类型","产品分类2"], size:["尺寸","规格"],
    reason:["留样原因"], qty:["留样数量"],
    p0:["立即测试"], p2:["2个月测试"], p6:["6个月测试"] };
  let hr=-1, col={};
  for(let rn=0; rn<sheet.length && hr<0; rn++){
    const row=sheet[rn]; if(!row) continue;
    const at={};
    row.forEach((v,ci)=>{ const k=oqNormHdr(v); if(k && at[k]==null) at[k]=ci; });
    const c={};
    Object.keys(want).forEach(k=>{ for(const h of want[k]){ const ci=at[oqNormHdr(h)]; if(ci!=null){ c[k]=ci; break; } } });
    if(c.sku!=null && c.reason!=null){ hr=rn; col=c; }
  }
  if(hr<0) throw new Error(tr("未找到表头（须包含「工厂SKU」「留样原因」两列）"));
  const cell=(row,k)=> col[k]==null ? "" : String(row[col[k]]==null?"":row[col[k]]).trim();
  const yes=v=>!!v && v!=="0";
  const groups=[];
  for(let rn=hr+1; rn<sheet.length; rn++){
    const row=sheet[rn]; if(!row) continue;
    const sku=cell(row,"sku"); if(!sku) continue;
    let qty=1;
    if(col.qty!=null){ qty=Math.round(Number(cell(row,"qty"))||0); if(qty<=0) continue; }
    const plan = yes(cell(row,"p0")) ? "立即" : yes(cell(row,"p2")) ? "2个月" : yes(cell(row,"p6")) ? "6个月" : "";
    groups.push({ sku, sys:cell(row,"sys"), type:cell(row,"type"), size:cell(row,"size"),
                  reason:cell(row,"reason"), qty, plan });
  }
  /* 留样月**只认文件名**「26年12月份…」（用户 2026-12-17：「识别文件名不行吗」）。
     原来认不出时退回去取「业务交期月份」最多的那个月 —— 12 月那张表里 11、12 月混着，猜错了
     会把整张表并进别的月，两个月都有的 SKU 被当成已导过、静默跳过。认不出就不导，让人改文件名。 */
  const fm=/(\d{2,4})\s*年\s*(\d{1,2})\s*月/.exec(fname||"");
  if(!fm || +fm[2]<1 || +fm[2]>12) throw new Error(tr("文件名未包含留样月份，请将文件名改为「26年12月份留样筛选结果」的格式后重新导入"));
  let y=+fm[1]; if(y<100) y+=2000;
  const ym=y+"-"+String(+fm[2]).padStart(2,"0");
  return { ym, groups };
}
/* 产品类型只有两种，筛选和各测试板块的下拉都按这两个词认。表里写过「弹簧-独立袋」「弹簧-大芯网」，
   也写过「2513」这种认不出的 —— 后者看产品资料，资料里也没有才原样留着（用户 2026-12-24） */
function rtTypeNorm(t, pm){
  const k=s=>/弹簧/.test(s) ? "弹簧床垫" : /海绵/.test(s) ? "海绵床垫" : "";
  t=String(t||"");
  return k(t) || k(String(pm && pm[2] || "")) || t || String(pm && pm[2] || "");
}
/* 尺寸统一成产品资料的写法「宽*长*高cm」。27 年 1 月那张表写的是「长*宽*高」（203.00*152.00*35.00），
   照抄的话 rtSizeCm 带到测试板块里长宽是反的。床垫的长不小于宽，第一个数更大就是写反了 */
function rtSizeNorm(s){
  const z=pmSize3(String(s||"").replace(/cm/ig,"")); if(!z) return String(s||"");
  const n=x=>String(Math.round(x*100)/100);
  return n(Math.min(z[0],z[1]))+"*"+n(Math.max(z[0],z[1]))+"*"+n(z[2])+"cm";
}
const rtPm = (sku, sys) => PMAT_BY_M[sku] || (sys && PMAT_BY_M[sys]) || PMAT_BY_M[sku+"-GJ"] || null;
/* 早先导进来的件也按同一口径看：26 年 8 月有 1 件存的是「弹簧-独立袋」，那份表现在没有「留样原因」列、
   导不了第二次。只在读出来时归一，不单独写库；下次导入存清单时跟着存进去 */
const rtNorm = items => items.map(it=>{
  const type=rtTypeNorm(it.type, rtPm(it.sku)), size=rtSizeNorm(it.size);
  return type===(it.type||"") && size===(it.size||"") ? it : { ...it, type, size };
});
/* 把一个月的表并进清单 —— **增量**（用户 2026-12-17：「每次导入做成增量型的，原有的不清空」）。
   已有的件编号不变、一件不删；表里多出来的件追加进去：同一个月同一 SKU 已经有 k 件，
   表里写 n 件，就补 n-k 件。对应上的已有件按表更新类型 / 尺寸 / 原因 / 测试时间，去掉早先
   导进来的备注（用户 2026-12-24）；表里那一格是空的就留原值。
   编号 = 年月(YYMM)-序号[-件号]，序号接着这个月已有的最大号往下排。
   返回 { items, added, updated }：新加的件数、内容有变的件数。不改传进来的 RT。 */
function rtMerge(ym, groups){
  const code=ym.slice(2,4)+ym.slice(5,7);
  const out=RT.slice(), ids=new Set(out.map(it=>it.id));
  const bySku={};
  out.filter(it=>it.ym===ym).forEach(it=>{ (bySku[it.sku]=bySku[it.sku]||[]).push(it); });
  const seqOf=id=>{ const m=/^\d{4}-(\d+)/.exec(id); return m ? +m[1] : 0; };
  let next=out.filter(it=>it.ym===ym).reduce((mx,it)=>Math.max(mx,seqOf(it.id)),0), added=0, updated=0;
  /* 每行对应上的已有件，用掉就不再给同 SKU 的下一行。先认测试时间也一样的 ——
     同一 SKU 分两行、行序换了的话，不会把两件实物的测试时间对调 */
  const take=(g,n,same)=>{ const a=bySku[g.sku]||[], r=[];
    for(let i=0; i<a.length && r.length<n; ) (!same || a[i].plan===g.plan) ? r.push(a.splice(i,1)[0]) : i++;
    return r; };
  const got=groups.map(g=>take(g,g.qty,true));
  groups.forEach((g,gi)=>got[gi].push(...take(g,g.qty-got[gi].length,false)));
  groups.forEach((g,gi)=>{
    const have=got[gi];
    const pm=rtPm(g.sku, g.sys);
    const type=rtTypeNorm(g.type,pm), size=rtSizeNorm(g.size || (pm ? pm[1] : ""));
    have.forEach(it=>{
      const plan=g.plan||it.plan, to={ type:type||it.type, size:size||it.size, reason:g.reason||it.reason, plan,
        due:plan ? rtYmAdd(ym, RT_PLAN_M[plan]) : "" };
      if(!it.remark && Object.keys(to).every(k=>(it[k]||"")===(to[k]||""))) return;
      const nu={ ...it, ...to }; delete nu.remark;
      out[out.indexOf(it)]=nu; updated++;
    });
    const extra=g.qty-have.length;
    if(extra<=0) return;
    const seq=++next;
    for(let k=1; k<=extra; k++){
      let id=code+"-"+String(seq).padStart(2,"0")+(extra>1 ? "-"+k : "");
      while(ids.has(id)) id+="'";   /* 理论上撞不到，撞了也别让两件共用一个编号 */
      ids.add(id); added++;
      out.push({ id, ym, sku:g.sku, type, size, reason:g.reason,
                 n:k, of:extra, plan:g.plan, due:g.plan ? rtYmAdd(ym, RT_PLAN_M[g.plan]) : "" });
    }
  });
  return { items:out, added, updated };
}
async function rtSave(items){
  const rec={ id:RT_ID, type:"retain", updatedAt:Date.now(), fields:{}, retain:{ items },
              syncedAt:0, photoOps:{}, serverPhotos:{}, caps:{}, flags:{}, fits:{}, photos:{} };
  try{ const old=await dbGet(RT_ID); if(old){ rec.syncedAt=old.syncedAt||0; rec.updatedAt=recStamp(old); } }catch(e){}
  rec.updatedAt=Math.max(rec.updatedAt, RT_AT+1);   /* 上一版是钟快的电脑存的，也要比它新，不然服务器当旧的拒收 */
  await dbPut(rec); RT=items; scheduleSync(300);
}

/* 改清单之前先拿到最新的一份放进 RT，拿不到返回 false。清单是整条记录覆盖式同步，拿旧的改完推上去
   会把别人改的（导入的别的月、划掉的件）整批冲掉（2026-12-18 / 2026-12-26 审查）：
     · 本机上一次改动还没传完（连着划几件时常有）→ 先等它传完，传不上去就不让改；
     · 服务器那份的回包可能是上一次改动传到之前读的，比本机还旧 → 比版本，旧的不用。 */
let RT_AT=0;      /* RT 依据的是哪一版 */
let RT_WHY="";    /* rtPull 没拿到的原因，直接给人看 */
async function rtPull(){
  /* 服务器回得慢：先说一声在读，别让人以为没点到（2026-12-29） */
  let told=false; const tm=setTimeout(()=>{ told=true; toast(L3("正在读取最新清单…","Memuat daftar terbaru…","Loading the latest list…"), 60000); }, 300);
  try{ return await rtPullRun(); } finally{ clearTimeout(tm); if(told) $("#toast").classList.remove("on"); }
}
async function rtPullRun(){
  const get=()=>dbGet(RT_ID).catch(()=>null), dirty=r=>!!r && (r.updatedAt||0)!==(r.syncedAt||0);
  for(let k=0; k<4; k++){
    if(dirty(await get())){ await Promise.resolve(syncNow()).catch(()=>{}); continue; }
    let srv; try{ srv=((await (await api("/api/reports?ids="+encodeURIComponent(RT_ID))).json()).reports||[])[0]; }catch(e){ RT_WHY=netWhy(e); return false; }
    const cur=await get(); if(dirty(cur)) continue;
    const at=(cur && cur.updatedAt)||0, use=srv && srv.payload && (srv.updatedAt||0)>=at;
    RT=rtNorm((((use ? srv.payload : cur)||{}).retain||{}).items||[]);
    RT_AT=use ? srv.updatedAt : at;
    return true;
  }
  /* 上一次改动一直传不上去 */
  RT_WHY=!navigator.onLine || SYNC.lost ? netWhy(SYNC.lost==="srv" ? {status:500} : null) : L3("上一次修改正在上传，请稍后重试。","Perubahan sebelumnya masih diunggah. Coba lagi nanti.","The previous change is still uploading. Please try again later.");
  return false;
}
/* 手动划掉（note = 备注）/ 恢复（note = null）一件 */
async function rtStrike(id, note){
  if(!(await rtPull())){ toast(L3("留样清单未修改。","Daftar sampel simpan belum diubah. ","The retained sample list was not changed. ")+RT_WHY, 5000); return false; }
  if(!rtFind(id)) return false;
  await rtSave(RT.map(it=>{
    if(it.id!==id) return it;
    const nu={ ...it }; delete nu.off;
    if(note!=null) nu.off={ note, by:(WHO && (WHO.name||WHO.username))||"", at:Date.now() };
    return nu;
  }));
  return true;
}

let RT_TOK=0;
/* 划掉的（阻燃选满两次、管理员手动划掉）那几件：排在最下面、默认收起，点「显示更多」才列出来（用户 2026-12-18）。
   状态筛选选了「已做阻燃」时照常全部列出，不收 */
let RT_BURN_OPEN=false;
/* wantYm：导入完要跳到的月份。下拉的选项要在下面重建后才有这个月，先赋 value 会落空（2026-12-18 审查） */
async function rtRender(wantYm){
  const tok=++RT_TOK;
  await rtLoad(); await rtRefreshUse();
  if(tok!==RT_TOK) return;   /* 打字筛选时连着触发，只画最后一次 */
  $("#ftret-import").hidden=!isAdmin();
  const ymSel=$("#ftret-ym"), curYm=typeof wantYm==="string" ? wantYm : ymSel.value;
  const yms=[...new Set(RT.map(it=>it.ym))].sort().reverse();
  ymSel.innerHTML='<option value="">'+esc(tr("全部"))+'</option>'+yms.map(y=>'<option value="'+esc(y)+'">'+esc(y)+'</option>').join("");
  if(yms.indexOf(curYm)>=0) ymSel.value=curYm;
  const q=$("#ftret-q").value.trim().toLowerCase(), ym=ymSel.value, ty=$("#ftret-type").value,
        pl=$("#ftret-plan").value, st=$("#ftret-st").value, now=rtYm(new Date());
  const stat=it=>{ const u=RT_USE[it.id]||[]; return { u, fire:u.filter(x=>x.type==="cfr1633"),
    /* due = 到了该测的月份还没测（含本月）；late = 该测的月份已经过去了，只有这种标红。
       导入当天「立即」那批全是本月到期，一片红反而看不出哪件真拖了 */
    due:!u.length && !it.off && !!it.due && it.due<=now, late:!u.length && !it.off && !!it.due && it.due<now }; };
  const all=RT.slice().sort((a,b)=>b.ym.localeCompare(a.ym) || a.id.localeCompare(b.id,"en",{numeric:true}));
  const rows=all.filter(it=>{
    if(ym && it.ym!==ym) return false;
    if(ty && it.type!==ty) return false;
    if(pl && it.plan!==pl) return false;
    if(q && !(it.sku.toLowerCase().includes(q) || it.id.toLowerCase().includes(q))) return false;
    if(st){
      const s=stat(it);
      if(st==="todo" && (s.u.length || it.off)) return false;
      if(st==="due" && !s.due) return false;
      if(st==="done" && !s.u.length) return false;
      if(st==="fire" && !s.fire.length) return false;
    }
    return true;
  });
  const nDone=all.filter(it=>(RT_USE[it.id]||[]).length).length, nFire=all.filter(it=>stat(it).fire.length).length;
  $("#ftret-scope").textContent = !all.length ? "" :
    (rows.length<all.length ? rows.length+" / " : "")+all.length+" "+tr("件")+" · "+tr("已测试")+" "+nDone+" · "+tr("已做阻燃")+" "+nFire;
  const tbl=$("#ftret-table");
  if(!all.length){
    tbl.innerHTML='<tbody><tr><td class="frec-empty" colspan="9">'+esc(tr("尚未导入留样清单。"))+(isAdmin()?(LATIN?" ":"")+esc(tr("请点击右上角「导入 Excel 表」导入。")):"")+'</td></tr></tbody>';
    return;
  }
  if(!rows.length){
    tbl.innerHTML='<tbody><tr><td class="frec-empty" colspan="9">'+esc(tr("没有符合条件的留样。"))+'</td></tr></tbody>';
    return;
  }
  const live=rows.filter(it=>!rtGone(it)), burnt=rows.filter(it=>rtGone(it)), adm=isAdmin(),
        fold=st!=="fire" && burnt.length>0 && live.length>0;
  const shown=fold && !RT_BURN_OPEN ? live : live.concat(burnt);
  const th=(t,c)=>'<th'+(c?' class="'+c+'"':'')+'>'+esc(tr(t))+'</th>';
  tbl.classList.toggle("rtadm",adm);
  tbl.innerHTML='<thead><tr>'+th("序号","seq")+th("样品编号")+th("SKU")+th("产品类型")+th("尺寸")+th("留样原因")+
    th("留样数量","num")+th("测试时间")+th("测试")+(adm?th("操作"):"")+'</tr></thead><tbody>'+
    shown.map((it,i)=>{
      const s=stat(it);
      /* 测试：做过的测试（阻燃排最前），点一下打开那条记录。表里的「备注」不读也不显示
         （用户 2026-12-24：列名改成「测试」） */
      const uses=s.u.slice().sort((a,b)=>(a.type==="cfr1633"?0:1)-(b.type==="cfr1633"?0:1) || String(a.testDate).localeCompare(String(b.testDate)));
      const note=uses.map(u=>'<button type="button" class="rtlink'+(u.type==="cfr1633"?" fire":"")+'" data-rtt="'+esc(u.type)+'" data-rti="'+esc(u.id)+'">'+
          esc(tr(rtTypeZh(u.type)))+(u.testDate ? " "+esc(recDateTxt(u.testDate)) : "")+'</button>').join("")+
        (s.fire.length>RT_BURN ? '<span class="rtdup">'+esc(tr("重复选用"))+'</span>' : "")+
        (it.off ? '<span class="rtoff" title="'+esc([it.off.by, it.off.at ? new Date(it.off.at).toLocaleDateString("en-GB") : ""].filter(Boolean).join(" · "))+'">'+esc(tr("备注")+P_COLON+(it.off.note||""))+'</span>' : "");
      const due = it.plan ? esc(tr(it.plan))+(it.due ? " · "+esc(it.due) : "")+(s.late ? " · "+esc(tr("已逾期")) : s.due ? " · "+esc(tr("本月到期")) : "") : "—";
      return '<tr'+(rtGone(it) ? ' class="rtburn"' : '')+'>'+
        '<td class="seq">'+(i+1)+'</td>'+
        '<td class="rtid">'+esc(it.id)+'</td>'+
        '<td class="rtsku">'+esc(it.sku)+'</td>'+
        '<td>'+esc(it.type ? tr(it.type) : "—")+'</td>'+
        '<td>'+esc(rtSpec(it)||"—")+'</td>'+
        '<td>'+esc(it.reason||"—")+'</td>'+
        '<td class="num">'+(it.of>1 ? it.n+" / "+it.of : "1")+'</td>'+
        '<td class="rtdue'+(s.late ? " warn" : "")+'">'+due+'</td>'+
        '<td class="rtnc"><div class="rtnote">'+(note||"—")+'</div></td>'+
        /* 烧满两面的本来就划掉了，不用再划 */
        (adm ? '<td class="rtact">'+(it.off || !rtGone(it) ? '<button type="button" class="recbtn" data-rtoff="'+esc(it.id)+'">'+esc(tr(it.off?"恢复":"划掉"))+'</button>' : "")+'</td>' : "")+'</tr>';
    }).join("")+
    (fold ? '<tr class="rtmore"><td colspan="'+(adm?10:9)+'"><button type="button" id="ftret-more">'+esc(tr(RT_BURN_OPEN?"收起":"显示更多"))+'</button></td></tr>' : '')+
    '</tbody>';
}
["ftret-ym","ftret-type","ftret-plan","ftret-st"].forEach(id=>$("#"+id).addEventListener("change",rtRender));
$("#ftret-q").addEventListener("input",rtRender);
$("#ftret-clear").addEventListener("click",()=>{
  ["ftret-ym","ftret-type","ftret-plan","ftret-st","ftret-q"].forEach(id=>{ $("#"+id).value=""; });
  rtRender();
});
$("#ftret-table").addEventListener("click",async e=>{
  if(e.target.closest("#ftret-more")){ RT_BURN_OPEN=!RT_BURN_OPEN; rtRender(); return; }
  const o=e.target.closest("[data-rtoff]");
  if(o){
    const id=o.dataset.rtoff, it=rtFind(id); if(!it || !isAdmin()) return;
    const name=id+" · "+it.sku;
    let note=null;
    if(it.off){ if(!(await uiConfirm(name,{ title:tr("恢复这件留样？"), ok:tr("恢复") }))) return; }
    else{
      note=await uiDialog({ kind:"prompt", title:tr("划掉这件留样"), msg:name, placeholder:tr("备注"), ok:tr("划掉") });
      if(note==null) return;
      note=note.trim(); if(!note){ toast(tr("请填写备注")); return; }
    }
    if(await rtStrike(id,note)){ toast(tr(note==null?"已恢复":"已划掉")+P_COLON+id); rtRender(); }
    return;
  }
  const b=e.target.closest(".rtlink"); if(!b) return;
  const t=b.dataset.rtt, id=b.dataset.rti;
  snapView();      /* 现在停在留样清单：不记的话，再点「阻燃检验」会打开更早看的那条 */
  history.replaceState(null,"","#/"+t);
  if(ROLL_SPEC[t]) return enterRoll(t,{ view:"entry", id });
  await enterModule(t,id);
});
$("#ftret-import").addEventListener("click",()=>{ if(isAdmin()) $("#ftretpick").click(); });
$("#ftretpick").addEventListener("change",async e=>{
  const file=e.target.files && e.target.files[0]; e.target.value="";
  if(!file) return;
  if(!/\.xlsx$/i.test(file.name)){ toast(tr("请选择 .xlsx 文件")); return; }
  try{
    toast(tr("正在读取表格…"));
    const r=rtFromXlsx(await readXlsx(await file.arrayBuffer()), file.name);
    if(!r.groups.length){ toast(tr("表格中未读取到留样数据")); return; }
    await rtLoad(); await rtRefreshUse();
    if(!(await rtPull())){ toast(L3("留样清单未导入。","Daftar sampel simpan belum diimpor. ","The retained sample list was not imported. ")+RT_WHY, 5000); return; }
    const pcs=r.groups.reduce((n,g)=>n+g.qty,0), m=rtMerge(r.ym, r.groups);
    if(!m.added && !m.updated){ toast(tr("表格中的留样均已在清单中，无新增或更新")); return; }
    const msg=tr("留样月份")+P_COLON+r.ym+P_SEMI+"SKU "+r.groups.length+P_SEMI+tr("件数")+" "+pcs+P_SEMI+tr("新增")+" "+m.added+P_SEMI+tr("更新")+" "+m.updated+(LATIN?". ":"。")+
      tr("已有样品的编号和测试记录不变。");
    if(!(await uiConfirm(msg,{ title:tr("导入留样清单？"), ok:tr("导入") }))) return;
    /* 等人点「导入」的这段时间里别人可能改过清单：重新拿一次再并 */
    if(!(await rtPull())){ toast(L3("留样清单未导入。","Daftar sampel simpan belum diimpor. ","The retained sample list was not imported. ")+RT_WHY, 5000); return; }
    await rtSave(rtMerge(r.ym, r.groups).items);
    toast(tr("留样清单已导入")+P_COLON+r.ym+" · "+tr("新增")+" "+m.added+" · "+tr("更新")+" "+m.updated);
    rtRender(r.ym);
  }catch(err){ toast(tr("读取失败：")+(err && err.message || err)); }
});
/* 阻燃录入：选了一件留样 → 型号、产品类型跟着它（明确挑了一件，覆盖式填） */
$("#ft-retain").addEventListener("pmpick",e=>{
  if(!FT || FT.locked) return;
  const it=rtFind(((e.detail||{}).item||[])[0]); if(!it) return;
  FT.fields.retainId=it.id; FT.fields.sku=it.sku;
  if([...$("#ft-prodtype").options].some(o=>o.value===it.type)) FT.fields.productType=it.type;
  ftPaintAll(); ftSave();
});

