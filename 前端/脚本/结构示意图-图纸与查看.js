/* ── 工艺：结构示意图：数据与界面 ───────────────────────────────────────
   按型号存定稿版结构示意图（mattress-structure-diagram 那个 skill 出的 PNG + PDF，
   中 / 印尼 / 英 / 阿拉伯语）。用户 2026-10-27 要的：侧边栏「工艺 → 结构示意图」。
     · 一个型号一条记录，type "struct"；文件放照片槽位 st_<语言>_<img|pdf>，跟防火的
       PDF 报告同一条路（photos 表按 content-type 原样存取，见 ftIsPdf 那段）。
     · 配置类：CFG_TYPES 里有它（不进统计 / 首页 / 空白清理，所有角色都同步下来），
       服务端 ADMIN_TYPES 里也有它（只有管理员能写记录、传文件）。删除走
       deleteEverywhere；服务端 DELETE 只按 id 拦配置记录，这里的 id 是 uid()。
     · 看的时候只拉当前这一个文件，不走 hydratePhotos —— 那个会把一个型号所有语言 ×
       两种格式一起下（一个型号 ~10MB），手机上看一张图没必要。拉下来的存本地，下次直接开。
     · 图不压缩：shrink() 会缩到 1400px，结构图上的小字就糊了。上限仍是 MAX_UPLOAD。 */
const ST_LANGS=["zh","id","en","ar"];
const ST_LANG_ZH={zh:"中文", id:"印尼语", en:"英文", ar:"阿拉伯语"};
/* 语言名、「图片」都是短词，不进全局词典（会把界面别处同样的字一起翻掉），在这里对照 */
const ST_LANG_ID={zh:"Mandarin", id:"Indonesia", en:"Inggris", ar:"Arab"};
const ST_LANG_EN={zh:"Chinese", id:"Indonesian", en:"English", ar:"Arabic"};
const ST_NAME_LANG={"中文":"zh","印尼语":"id","印尼文":"id","英文":"en","英语":"en","阿拉伯语":"ar","阿语":"ar"};
const stLangName = k => L3(ST_LANG_ZH, ST_LANG_ID, ST_LANG_EN)[k] || k;
const stImgWord  = () => L3("图片","Gambar","Image");
const stSlot  = (lang, fmt) => "st_"+lang+"_"+fmt;
const stModel = r => String((r && r.fields && r.fields.model) || "").trim();
/* 型号显示完整的（SN-2606M01523-12-Q-GJ，用户 2026-10-27 要的），但 skill 出的文件名只带
   短号（01523-12-Q）。所以「是不是同一个型号」按短号认，短号的取法跟 skill 一字不差：
   去掉开头「品牌-年月M」、去掉末尾 -GJ。加拿大版因此是 801-10-Q-CA，跟美国版 801-10-Q
   分开（工艺单里两张表都有，是两个产品）。本身就是短号的照原样。 */
function stCode(name){
  return String(name||"").trim().replace(/^[A-Z]{1,4}-\d{4}M/i,"").replace(/-GJ$/i,"").toUpperCase();
}
/* 新型号的完整名：文件名本身带了前缀就用它；只有短号的，去产品基础资料里找短号对得上的，
   正好一个才用（两个以上不猜，留短号，管理员在查看页改） */
function stFullName(name){
  const code=stCode(name);
  if(String(name).trim().toUpperCase()!==code) return String(name).trim();
  const hits=[...new Set((PMAT||[]).map(m=>String(m[0]||"").trim()).filter(m=>m && stCode(m)===code))];
  return hits.length===1 ? hits[0] : String(name).trim();
}
/* 完整型号就印在结构图左上角的标题里（「SN-2606M01523-12-Q-GJ 结构示意图」）。PNG 是纯图
   读不出来，PDF 里是真文字：skill 用 cairo 出 PDF，标题是页面内容流里**第一段** BT…ET，
   字是 2 字节字形号，靠同一文件里的 ToUnicode 表换回字符（每种字体一张表，挨个试，
   能解出型号的那张就是）。TJ 里的大负数是词间距，当空格。
   只认 cairo 这种排法，解不出就返回 ""，上层退回文件名 / 基础资料，不报错。
   注意别写正则的后行断言（?<!…）：老 iPhone 的 Safari 不认，整段脚本直接解析失败。 */
const ST_FULL_RE=/([A-Z]{1,4}-\d{3,5}M\d{3,6}-\d{1,3}-[A-Z]+(?:-[A-Z0-9]{1,6})*)(?![A-Za-z0-9])/;
const stLatin1 = u8 => { let s=""; for(let i=0;i<u8.length;i+=0x8000) s+=String.fromCharCode.apply(null, u8.subarray(i,i+0x8000)); return s; };
function stCmap(t){
  const map=new Map(), hex=h=>parseInt(h,16);
  const u16=h=>{ let o=""; for(let i=0;i+4<=h.length;i+=4) o+=String.fromCharCode(hex(h.substr(i,4))); return o; };
  t.replace(/beginbfchar([\s\S]*?)endbfchar/g,(_,b)=>b.replace(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g,(x,a,d)=>{ map.set(hex(a),u16(d)); return x; }));
  t.replace(/beginbfrange([\s\S]*?)endbfrange/g,(_,b)=>b.replace(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g,(x,lo,hi,d)=>{
    for(let c=hex(lo),k=0; c<=hex(hi) && k<4096; c++,k++) map.set(c, String.fromCharCode(hex(d)+k));
    return x;
  }));
  /* 编码宽度：cairo 的 Type0 字体是 2 字节（<0001>），Chrome 的 Type3 子集是 1 字节（<2F>） */
  const w=/<([0-9a-fA-F]+)>\s*<[0-9a-fA-F]+>/.exec(t.slice(t.indexOf("beginbf")));
  map.w = w && w[1].length<=2 ? 2 : 4;
  return map;
}
/* 两种出图方式都要认：
     · 云端 skill 用 cairo：Type0 字体，标题是一个 TJ 数组，字体资源压在对象流（ObjStm）里；
     · 本机画图服务用 Chrome 出 PDF（不装 cairo）：Type3 子集字体，一个字一条 Tj，
       一句话里中英文换好几个字体，每个字体一张 ToUnicode 表。
   所以按 PDF 的规矩走：建对象表（含对象流里的）→ 字体资源名 → 它的 ToUnicode 表，
   再把页面第一段 BT…ET 按「当前字体」逐个解码。 */
async function stPdfInfo(file){
  try{
    const u8=new Uint8Array(await file.arrayBuffer()), s=stLatin1(u8);
    const inflate=async b=>stLatin1(new Uint8Array(await new Response(
      new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()));
    /* 1. 对象表：编号 → 字典 + 流的起止 */
    const objs=new Map(), order=[];
    const re=/(\d+)\s+0\s+obj\b/g; let m;
    while((m=re.exec(s))){
      const at=m.index+m[0].length;
      const eo=s.indexOf("endobj", at); if(eo<0) break;
      const sm=/stream\r?\n/.exec(s.slice(at, eo));
      let o;
      if(sm && s.slice(at+sm.index-3, at+sm.index)!=="end"){
        const a=at+sm.index+sm[0].length; const b=s.indexOf("endstream", a); if(b<0) break;
        const e2=s.indexOf("endobj", b);
        re.lastIndex = e2<0 ? b : e2;
        o={ dict:s.slice(at, at+sm.index), st:[a,b] };
      }else{ o={ dict:s.slice(at, eo), st:null }; re.lastIndex=eo; }
      if(!objs.has(+m[1])){ objs.set(+m[1], o); order.push(+m[1]); }
    }
    /* 流的长度按字典里的 /Length 取（cairo 写成间接引用「/Length 5 0 R」）。
       不能拿「endstream 前去掉换行」来截：压缩数据自己就可能以 0x0A 结尾，多截一个字节就解不开。
       没有可用的 /Length 才退回那个办法，而且只去掉一个换行。 */
    const lenOf=o=>{
      const ind=/\/Length\s+(\d+)\s+0\s+R/.exec(o.dict);
      if(ind){ const r=objs.get(+ind[1]); const v=r && /^\s*(\d+)\s*$/.exec(r.dict); return v ? +v[1] : -1; }
      const d=/\/Length\s+(\d+)/.exec(o.dict); return d ? +d[1] : -1;
    };
    const streamOf=async n=>{
      const o=objs.get(n); if(!o || !o.st) return "";
      let [a,b]=o.st; const L=lenOf(o);
      if(L>=0 && a+L<=b) b=a+L;
      else{ if(s[b-1]==="\n") b--; if(s[b-1]==="\r") b--; }
      const raw=u8.subarray(a, b);
      try{ return /FlateDecode/.test(o.dict) ? await inflate(raw) : stLatin1(raw); }
      catch(e){ return ""; }   /* 一条流坏了只跳过它，别让整个解析失败 */
    };
    /* 2. 对象流里压着的对象（cairo 把字体资源放这里），只要字典 */
    for(const n of order){
      const o=objs.get(n); if(!/\/Type\s*\/ObjStm/.test(o.dict)) continue;
      const t=await streamOf(n);
      const N=+((/\/N\s+(\d+)/.exec(o.dict)||[])[1]||0), first=+((/\/First\s+(\d+)/.exec(o.dict)||[])[1]||0);
      const hdr=t.slice(0, first).trim().split(/\s+/).map(Number);
      for(let i=0;i<N;i++){
        const num=hdr[2*i], off=hdr[2*i+1], nxt=i+1<N ? hdr[2*i+3] : t.length-first;
        if(!objs.has(num)) objs.set(num, { dict:t.slice(first+off, first+nxt), st:null });
      }
    }
    /* 3. 字体资源名 → 字体对象（/Font << /F6 9 0 R … >>，或 /Font 15 0 R 间接一层） */
    const fontRef={};
    const takeFonts=d=>{ for(const x of d.matchAll(/\/([^\s\/<>\[\]()]+)\s+(\d+)\s+0\s+R/g)) if(!(x[1] in fontRef)) fontRef[x[1]]=+x[2]; };
    for(const o of objs.values()){
      const d=/\/Font\s*<<([\s\S]*?)>>/.exec(o.dict); if(d) takeFonts(d[1]);
      const ind=/\/Font\s+(\d+)\s+0\s+R/.exec(o.dict); if(ind && objs.get(+ind[1])) takeFonts(objs.get(+ind[1]).dict);
    }
    const cmaps={};
    for(const name in fontRef){
      const fo=objs.get(fontRef[name]); const tu=fo && /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(fo.dict);
      if(tu){ const t=await streamOf(+tu[1]); if(/begincmap/.test(t)) cmaps[name]=stCmap(t); }
    }
    /* 4. 页面内容流：文件里第一条带 BT…Tf 的、不是图片 / 字体程序的流 */
    let page="";
    for(const n of order){
      const o=objs.get(n); if(!o.st || /\/Subtype|\/Type\s*\/(ObjStm|XRef)/.test(o.dict)) continue;
      let t; try{ t=await streamOf(n); }catch(e){ continue; }
      if(/\bBT\s[\s\S]*?\bTf\b/.test(t)){ page=t; break; }
    }
    /* 5. 页面上每一段文字（BT…ET）逐个解码。<<…>> 是标记内容的属性（ActualText 之类），跳过。
       原来只解第一段（标题，取型号）；现在还要副标题「产品类型 …海绵床垫…」认类型（用户
       2026-10-28：记录表加类型）。段与段之间**不加分隔**直接接上：Chrome 出的 PDF 可能一个字
       一段，加了分隔标题就碎了。型号仍先认第一段，认不到再认全文。字体是图形状态，跨段沿用。 */
    let font="", last="", out="", inArr=false, first=null;
    for(const bt of page.matchAll(/\bBT\s([\s\S]*?)\bET\b/g)){
    if(first===null && out) first=out;
    for(const k of bt[1].matchAll(/<<[\s\S]*?>>|\/([^\s\/<>\[\]()]+)|<([0-9a-fA-F\s]*)>|(-?\d*\.?\d+)|(\[)|(\])|([A-Za-z'"]+)/g)){
      if(k[1]!=null){ last=k[1]; continue; }
      if(k[6]==="Tf"){ font=last; continue; }
      if(k[4]){ inArr=true; continue; }
      if(k[5]){ inArr=false; continue; }
      if(k[3]!=null){ if(inArr && +k[3]<-150) out+=" "; continue; }
      if(k[2]!=null){
        const cm=cmaps[font]; if(!cm) continue;
        const h=k[2].replace(/\s+/g,"");
        for(let i=0;i+cm.w<=h.length;i+=cm.w) out+=cm.get(parseInt(h.substr(i,cm.w),16))||"";
      }
    }
    }
    const f=ST_FULL_RE.exec(first===null ? out : first) || ST_FULL_RE.exec(out);
    return { model: f ? f[1] : "", kind: stKindFromText(out) };
  }catch(e){}
  return { model:"", kind:"" };
}
/* ── 类型：海绵床垫 / 弹簧床垫 ────────────────────────────────────────
   存在结构图记录的 fields.kind（"foam" / "spring"，空 = 还不知道）。三个来源：
     · 上传 PDF：副标题「产品类型 …」那一段（中文 / 印尼语 Jenis Produk / 英文 Product Type）；
       只看这一段 —— 弹簧床垫的图里照样有「护角海绵」「海绵芯」，看整页会判错。
     · 发布画图服务的任务：skill 判的结构 construction（cap / wrap 是海绵，pillow / tight 是弹簧）。
     · 管理员在详情里手选。
   老记录没有这个字段：管理员打开记录表时在后台读一遍它们的 PDF 补上（stKindBackfill）。 */
const ST_KINDS={ foam:"海绵床垫", spring:"弹簧床垫" };
const stKind = r => ((r && r.fields) || {}).kind || "";
const stKindLabel = k => k ? tr(ST_KINDS[k]) : "—";
function stKindFromText(t){
  /* 到「｜」为止，最多 40 个字 —— 段间没分隔，万一副标题没有「｜」也别一路读进正文 */
  const m=/(产品类型|Jenis\s*Produk|Product\s*Type)\s*([^｜|\n]{0,40})/i.exec(t||""); if(!m) return "";
  if(/弹簧|pegas|spring/i.test(m[2])) return "spring";
  if(/海绵|busa|foam/i.test(m[2])) return "foam";
  return "";
}
const stKindOfConstruction = c => /^(cap|wrap)/i.test(c||"") ? "foam" : /^(pillow|tight)/i.test(c||"") ? "spring" : "";
let ST=null, ST_LANG="zh", ST_FMT="img", ST_SEQ=0, ST_LIST_SEQ=0;
let ST_URLS={};     /* 当前这个型号已经做好的 object URL（按槽位），换型号 / 回列表时回收 */

/* 文件名认型号和语言：skill 出的是「01523-12-Q结构图-中文.png」。没写语言的当中文；
   浏览器重复下载加的「_1」「 (1)」也认。 */
function stParseName(name){
  const m=/^(.+?)\s*结构(?:示意)?图\s*[-_—–·\s]*(中文|印尼语|印尼文|英文|英语|阿拉伯语|阿语)?\s*(?:[-_\s]*\(?\d+\)?)?\.(png|jpe?g|pdf)$/i
    .exec(String(name||"").trim());
  if(!m) return null;
  const model=m[1].replace(/[-_\s]+$/,"").trim();
  if(!model) return null;
  return { model, lang:ST_NAME_LANG[m[2]||"中文"], fmt:/pdf/i.test(m[3]) ? "pdf" : "img" };
}
/* 这条记录手上有哪些文件：服务端清单 + 本机刚传还没推上去的，减去本机删了的 */
function stSlots(rec){
  const s=new Set(Object.keys(rec.serverPhotos||{}));
  Object.keys(rec.photos||{}).forEach(k=>{ if(rec.photos[k]) s.add(k); });
  Object.keys(rec.photoOps||{}).forEach(k=>{ if(rec.photoOps[k]==="del") s.delete(k); });
  return s;
}
const stHasLang = (s, l) => s.has(stSlot(l,"img")) || s.has(stSlot(l,"pdf"));
function stBlank(model){
  return { id:uid(), type:"struct", updatedAt:Date.now(), syncedAt:0,
           /* itemNo 镜像型号：老客户端的空白清理看到 itemNo 有值就不收 */
           fields:{ model, itemNo:model, po:"" }, locked:0,
           caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}, photosChecked:true };
}
function stRevokeAll(){
  Object.values(ST_URLS).forEach(u=>{ try{ URL.revokeObjectURL(u); }catch(e){} });
  ST_URLS={};
}

/* 取一个文件：本地有、且不比服务端旧就直接用；否则下这一个，存回本地 */
async function stBlob(id, slot){
  let rec=await dbGet(id); if(!rec) return null;
  const have=(rec.photos||{})[slot]||null;
  if((rec.photoOps||{})[slot] || !SYNC.enabled) return have;
  if(!rec.photosChecked){
    try{
      const full=await (await api("/api/report/"+encodeURIComponent(id))).json();
      rec.serverPhotos=photosOf(full.photos);
      await patchRec(id, cur=>{ cur.serverPhotos=rec.serverPhotos; cur.photosChecked=true; });
    }catch(e){ return have; }
  }
  const sv=(rec.serverPhotos||{})[slot];
  if(!sv) return have;
  const held=(rec.photoAt||{})[slot];
  if(have && (held==null || (sv.updatedAt||0)<=held)) return have;
  try{
    /* bigReply：结构图 PNG/PDF 1.3~1.8MB，2026-11-16 早上厂里网速实测 30~60 KB/s，普通 30 秒下不完 →
       下载失败就退回本地旧版，页面一直显示重画前的图、也不报错。头仍 30 秒，正文给到 180 秒。 */
    const b=await (await api(photoUrl(id, slot, sv.updatedAt), {bigReply:true})).blob();
    await patchRec(id, cur=>{
      if(cur.photoOps[slot]) return;
      cur.photos[slot]=b; cur.photoAt=cur.photoAt||{}; cur.photoAt[slot]=sv.updatedAt||0;
    });
    return b;
  }catch(e){ return have; }
}

/* 列表：一个型号一行，最新更新的在上面 */
/* 产品名称（用户 2026-11-26 要的一列，例「A品牌美国璀璨弹簧床垫14寸」）：工艺单表头里的品名，
   画图服务填在任务的 structjob.name，发布时抄到结构图记录的 fields.name。
   之前发布的记录没有这个字段：取最后一次发布到它的任务的名称，再没有就按短号找同型号的任务。
   手动上传、也没有任务的型号就空着。 */
async function stNames(recs){
  const jobs=await stLoadType("structjob").catch(()=>[]);
  const byTo=new Map(), byKey=new Map();
  jobs.map(r=>({ r, j:stJobOf(r) })).filter(x=>x.j.name)
      .sort((a,b)=>((a.j.publishedAt||a.r.updatedAt||0)-(b.j.publishedAt||b.r.updatedAt||0)))
      .forEach(({ r, j })=>{
        if(j.status==="published" && j.publishedTo) byTo.set(j.publishedTo, j.name);
        const k=stJobKey(r); if(k) byKey.set(k, j.name);
      });
  return new Map(recs.map(r=>[r.id, String((r.fields && r.fields.name) || byTo.get(r.id) || byKey.get(stCode(stModel(r))) || "").trim()]));
}
async function stRender(){
  stJobsRender().catch(e=>console.error("stJobsRender", e));
  const seq=++ST_LIST_SEQ;
  let ids=[];
  try{ ids=(await metaAll()).filter(m=>m.type==="struct").map(m=>m.id); }catch(e){}
  let recs=(await dbGetMany(ids).catch(()=>[])).filter(Boolean);
  if(seq!==ST_LIST_SEQ) return;
  const total=recs.length;
  const q=$("#strec-q").value.trim().toLowerCase(), kf=$("#strec-kind").value;
  if(q) recs=recs.filter(r=>stModel(r).toLowerCase().includes(q));
  if(kf) recs=recs.filter(r=> kf==="none" ? !stKind(r) : stKind(r)===kf);
  /* 最新的在上面，跟别的板块的记录表一样（用户 2026-10-27）。原来按短号排，找图靠上面的型号搜索框 */
  recs.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  stKindBackfill(recs).catch(()=>{});
  const slots=new Map(recs.map(r=>[r.id, stSlots(r)]));
  const names=await stNames(recs);
  if(seq!==ST_LIST_SEQ) return;
  const filtered = q || kf;
  $("#strec-scope").textContent = LATIN
    ? (filtered ? recs.length+" / "+total+" "+L3("","model",total===1?"model":"models") : total+" "+L3("","model",total===1?"model":"models"))
    : (filtered ? recs.length+" / 共 "+total+" 个型号" : "共 "+total+" 个型号");
  const rows=recs.map((r,i)=>{
    const s=slots.get(r.id);
    /* 语言合成一列，只写有哪几种（用户 2026-11-26：「下面显示什么语言就行了」），图片 / PDF 不再分开标 */
    const ls=ST_LANGS.filter(l=>stHasLang(s,l)).map(stLangName).join(P_LIST);
    const nm=names.get(r.id)||"";
    return '<tr data-row="'+esc(r.id)+'"'+(stMarked(r.id) ? ' class="cur"' : '')+'>'+
      '<td class="seq">'+(i+1)+'</td>'+
      '<td class="stmodel">'+esc(stModel(r))+'</td>'+
      '<td class="stname">'+(nm ? esc(nm) : '<span class="stnone">—</span>')+'</td>'+
      '<td class="stkind">'+esc(stKindLabel(stKind(r)))+'</td>'+
      '<td class="stlangs">'+(ls ? esc(ls) : '<span class="stnone">—</span>')+'</td>'+
      /* 带时分（用户 2026-11-17），跟生成任务列表的提交时间同一个格式 */
      '<td>'+recGoBtn(esc(r.updatedAt ? fmtDT(r.updatedAt) : ""))+'</td></tr>';
  }).join("");
  $("#strec-table").innerHTML='<thead><tr><th class="seq">序号</th><th>型号</th><th>产品名称</th><th>类型</th><th>语言</th>'+
    '<th>更新时间</th></tr></thead><tbody>'+
    (rows || '<tr><td class="frec-empty" colspan="6">'+(filtered ? '没有符合筛选的型号。' : '暂无结构示意图。')+'</td></tr>')+
    '</tbody>';
}

/* 三屏：rec 记录表（型号列表）/ jobs 生成任务 / view 详情。详情关掉回进来的那张表（ST_LIST），
   所以 stShow("back")；分段控件在详情页上也亮着来的那一格。 */
let ST_LIST="rec";
function stShow(view){
  if(view==="back") view=ST_LIST;
  if(view==="rec" || view==="jobs") ST_LIST=view;
  $("#strec").hidden = view!=="rec";
  $("#stjobv").hidden = view!=="jobs";
  $("#stview").hidden = view!=="view";
  $("#strecbtn").classList.toggle("cur", ST_LIST==="rec");
  $("#stjobbtn").classList.toggle("cur", ST_LIST==="jobs");
  backLevel("#stback", view==="rec");
  $("#st-redobox").hidden = true;
  if(view==="rec"){ stRevokeAll(); ST_SEQ++; $("#st-stage").innerHTML=""; }
}
async function stOpen(id, keep){
  const rec=await dbGet(id).catch(()=>null); if(!rec) return;
  if(!ST || ST.id!==rec.id) stRevokeAll();
  ST=rec;
  const s=stSlots(rec);
  /* 默认看跟界面同语言的那张，没有就看有的第一种；切板块回来（keep）接着看刚才那种语言 / 格式 */
  const want = keep && keep.lang || LANG;
  ST_LANG = stHasLang(s, want) ? want : (ST_LANGS.find(l=>stHasLang(s,l)) || want);
  ST_FMT  = keep && keep.fmt && s.has(stSlot(ST_LANG, keep.fmt)) ? keep.fmt : s.has(stSlot(ST_LANG,"img")) ? "img" : "pdf";
  stShow("view");
  window.scrollTo(0,0);
  stPaint();
}
function stPaint(){
  if(!ST) return;
  const s=stSlots(ST), job=stIsJob(ST);
  if(!stHasLang(s, ST_LANG)) ST_LANG=ST_LANGS.find(l=>stHasLang(s,l)) || ST_LANG;
  if(!s.has(stSlot(ST_LANG, ST_FMT))) ST_FMT = ST_FMT==="img" ? "pdf" : "img";
  /* 非管理员没有「新窗口打开」，手机又不在页面里画 PDF：手机上一律看图片版（2026-12-18 查过线上，
     每个语言都是 PNG + PDF 成对的，图片版内容一样） */
  if(stNoPdf() && s.has(stSlot(ST_LANG, "img"))) ST_FMT="img";
  /* 管理员看到的标题是个输入框：只传了 PNG、读不到完整型号的，在这里改（任务的型号由画图服务填，不在这改） */
  const editable=isAdmin() && !job;
  $("#st-model").textContent=job ? stJobTitle(ST) : stModel(ST);
  $("#st-model").hidden=editable;
  $("#st-model-in").hidden=!editable;
  if(editable && document.activeElement!==$("#st-model-in")) $("#st-model-in").value=stModel(ST);
  $("#st-sub").textContent = job ? stJobSub(ST)
    : (stKind(ST) ? stKindLabel(stKind(ST))+" · " : "")+L3("更新于 ","Diperbarui ","Updated ")+fmtD(new Date(ST.updatedAt||0));
  /* 类型只有管理员能改（结构图记录服务端只收管理员写）；任务那种不在这改，发布时带过去 */
  const ks=$("#st-kind");
  if(ks){ ks.hidden=!isAdmin() || job; if(!ks.hidden && document.activeElement!==ks) ks.value=stKind(ST); }
  stPaintJobInfo();
  const hasAny=ST_LANGS.some(l=>stHasLang(s,l));
  $(".sttools", $("#stview")).hidden = job && !hasAny;
  $("#st-tip").hidden = job && !hasAny;
  document.querySelectorAll("#st-lang [data-stlang]").forEach(b=>{
    const l=b.dataset.stlang;
    b.hidden=!stHasLang(s, l);
    b.textContent=stLangName(l);
    b.classList.toggle("cur", l===ST_LANG);
  });
  document.querySelectorAll("#st-fmt [data-stfmt]").forEach(b=>{
    const f=b.dataset.stfmt;
    if(f==="img") b.textContent=stImgWord();
    b.hidden = f==="pdf" && stNoPdf() && s.has(stSlot(ST_LANG, "img"));
    b.disabled=!s.has(stSlot(ST_LANG, f));
    b.classList.toggle("cur", f===ST_FMT);
  });
  $("#st-del").hidden=!isAdmin() || job;
  if(job && !hasAny){
    /* 还没出图（排队 / 在画 / 失败 / 已有）：画面上写清楚现在是什么情况 */
    ST_SEQ++;
    const st=stJobOf(ST).status;
    $("#st-stage").innerHTML='<div class="stmsg">'+esc(tr(
      st==="pending" ? "管理员批准后开始绘制。" :
      st==="queued" ? "排队中，等待画图服务处理。" :
      st==="running" ? "正在绘制，通常需要几分钟。" :
      st==="dup" ? "该型号已有结构图，未重复绘制。" :
      st==="failed" ? "绘制失败，原因见上方。" : "未生成图片。"))+'</div>';
    return;
  }
  stLoadFile();
}
async function stLoadFile(){
  const seq=++ST_SEQ, slot=stSlot(ST_LANG, ST_FMT), stage=$("#st-stage");
  const pdf = ST_FMT==="pdf";
  ST_PZ.reset();
  $("#st-tip").hidden = pdf;
  $("#st-dl").disabled = $("#st-open").disabled = true;
  let url=ST_URLS[slot];
  if(!url){
    stage.innerHTML='<div class="stmsg">'+esc(tr("正在载入…"))+'</div>';
    let blob=null;
    try{ blob=await stBlob(ST.id, slot); }catch(e){}
    if(seq!==ST_SEQ) return;
    if(!blob){
      /* 原来写「这个文件还没下载到这台设备，联网后再打开。」只能关掉重开；现在点一下就重下 */
      stage.innerHTML='<button type="button" class="stmsg" id="st-retry" title="'+esc(tr("点击重新加载"))+'">'+esc(tr("加载失败，请重试"))+'</button>';
      $("#st-retry").addEventListener("click",()=>{ if(seq===ST_SEQ) stLoadFile(); });
      return;
    }
    /* 类型钉死：服务端按上传时的 content-type 发回来，万一缺了，iframe 就不认 PDF */
    url=ST_URLS[slot]=URL.createObjectURL(new Blob([blob],{type: pdf ? "application/pdf" : (blob.type||"image/png")}));
  }
  if(seq!==ST_SEQ) return;
  $("#st-dl").disabled = $("#st-open").disabled = false;
  if(!pdf) stage.innerHTML='<img class="stimg" alt="" src="'+url+'">';
  /* 手机浏览器多半不在页面里画 PDF（安卓 Chrome 只给个空框），让人点「新窗口打开」 */
  else if(stPdfInline()) stage.innerHTML='<iframe class="stpdf" title="PDF" src="'+url+(isAdmin() ? "" : "#toolbar=0")+'"></iframe>';
  else stage.innerHTML='<div class="stmsg">'+esc(tr(isAdmin() ? "手机浏览器无法显示 PDF，请点击「新窗口打开」查看。" : "手机上无法显示 PDF，请在电脑上查看。"))+'</div>';
}
/* 能不能在页面里画 PDF：手机浏览器多半不行（安卓 Chrome 只给个空框） */
function stPdfInline(){ return matchMedia("(hover:hover) and (pointer:fine)").matches; }
/* 非管理员在手机上：没有「新窗口打开」，PDF 也画不出来，所以只给图片版 */
function stNoPdf(){ return !isAdmin() && !stPdfInline(); }
/* 下载用原来的文件名格式（中文语言名），跟 skill 出的、和别人发来的文件对得上 */
function stFileName(){
  const ext = ST_FMT==="pdf" ? "pdf" : "png";
  return stModel(ST)+"结构图-"+(ST_LANG_ZH[ST_LANG]||ST_LANG)+"."+ext;
}

