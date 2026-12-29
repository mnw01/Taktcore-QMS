/* ── 制程检验：车间 / 工序 / 不良描述可以配置（2026-12-28）──────────────
   管理员在「工序设置」里改，存成一条配置记录 __ipqccat（类型 ipqccat），跟着同步发到所有设备。
   没存过就用「制程-工序与不良项目」里那份内置目录，跟原来完全一样。

   · 记录里存的是中文名，所以**存过的中文名不能改、也不能删**，只能停用：改了名，以前的记录就跟新名字对不上，
     筛选和分析会拆成两份。停用的不再出现在录入的选项里，筛选、分析和以前的记录照旧。译文随时可以改。
   · 读到新目录后原地换掉 IPQC_WS / IPQC_DEFECTS / IPQC_ALL_PROCS 的内容，用到它们的地方不用改。
     车间多了 en、off 两项；工序、不良是 [中文, 印尼语, 英语, 停用]，前两位的位置没变。 */
const IPQC_CAT_ID="__ipqccat";
const ipqcCatRow=(zh,id,en,off)=>({ zh, id:id||"", en:en||"", off:off?1:0 });
/* 现在用着的目录 → 存储格式 */
function ipqcCatNow(){
  return { ws:IPQC_WS.map(w=>Object.assign(ipqcCatRow(w.zh,w.id,w.en,w.off),{
    procs:w.procs.map(p=>Object.assign(ipqcCatRow(p[0],p[1],p[2],p[3]),{
      defs:(IPQC_DEFECTS[w.zh+"|"+p[0]]||[]).map(d=>ipqcCatRow(d[0],d[1],d[2],d[3])) })) })) };
}
/* 内置目录里每一条的印尼语：管理员改过的译文才需要盖掉词典里那份 */
const IPQC_CAT_ID0=(()=>{ const m=new Map(); ipqcCatNow().ws.forEach(w=>{ m.set(w.zh,w.id); w.procs.forEach(p=>p.defs.forEach(d=>m.set(w.zh+"|"+p.zh+"|"+d.zh,d.id))); }); return m; })();
/* 内置目录里有哪些中文名；目录往词典里写过哪些（中文 → 原来的译文，原来没有是 undefined） */
const IPQC_CAT_ZH0=new Set(ipqcCatNow().ws.flatMap(w=>[w.zh,...w.procs.flatMap(p=>[p.zh,...p.defs.map(d=>d.zh)])])), IPQC_CAT_PUT=new Map();
/* 能不能用：能用回 ""，不能用回原因。服务端按同样的规则再查一遍（qc-worker/src/ipqc-catalog.js） */
function ipqcCatCheck(cat){
  const lv=[L3("车间","Bengkel","Workshop"),L3("工序","Proses","Process"),L3("不良描述","Deskripsi NG","Defect")];
  const list=(a,k,max,at)=>{
    if(!Array.isArray(a)) return at+lv[k];
    if(a.length>max) return at+lv[k]+L3("太多，最多 "," terlalu banyak, maksimal ",": too many, at most ")+max;
    const seen=new Set();
    for(let i=0;i<a.length;i++){
      const x=a[i]||{}, zh=x.zh, no=at+lv[k]+" "+(i+1)+P_COLON;
      if(typeof zh!=="string" || !zh.trim()) return no+L3("请填写中文名","isi nama Mandarin","enter the Chinese name");
      if([zh,x.id,x.en].some(v=>v!=null && (typeof v!=="string" || v.length>160))) return no+L3("名称过长","nama terlalu panjang","name is too long");
      if(k<2 && zh.includes("|")) return no+L3("名称不能包含竖线 |","nama tidak boleh memakai |","the name cannot contain |");
      if(zh!==zh.trim() || seen.has(zh)) return no+L3("名字重复：","nama ganda: ","duplicate name: ")+zh;
      seen.add(zh);
      const sub=k===0 ? list(x.procs,1,80,zh+" · ") : k===1 ? list(x.defs,2,600,at+zh+" · ") : "";
      if(sub) return sub;
    }
    return "";
  };
  if(!cat || typeof cat!=="object") return lv[0];
  return list(cat.ws,0,40,"") ||
    (cat.ws.some(w=>!w.off && w.procs.some(p=>!p.off)) ? "" : L3("至少要留一个启用的车间和工序","Minimal satu bengkel dan proses harus aktif","Keep at least one workshop and process in use"));
}
function ipqcCatApply(cat){
  if(ipqcCatCheck(cat)) return false;      /* 残缺的不用，继续用手上这份 */
  IPQC_WS.splice(0,IPQC_WS.length,...cat.ws.map(w=>({ zh:w.zh, id:w.id||"", en:w.en||"", off:!!w.off, procs:w.procs.map(p=>[p.zh,p.id||"",p.en||"",!!p.off]) })));
  Object.keys(IPQC_DEFECTS).forEach(k=>{ delete IPQC_DEFECTS[k]; });
  cat.ws.forEach(w=>w.procs.forEach(p=>{ IPQC_DEFECTS[w.zh+"|"+p.zh]=p.defs.map(d=>[d.zh,d.id||"",d.en||"",!!d.off]); }));
  IPQC_ALL_PROCS.splice(0,IPQC_ALL_PROCS.length,...new Set(IPQC_WS.flatMap(w=>w.procs.map(p=>p[0]))));
  /* 词典（首页、搜索、不良排行这些不分车间的地方要查）：先还原上一次写进去的，再把新加的、改过译文的补进去。
     词典一个中文名只有一个译文：几处同名的译文不一样，就留着原来那条，不能让一个车间的译文串到别的车间。
     跟界面上别的词重名的不动，免得把别处的字也改了 */
  IPQC_CAT_PUT.forEach((v,k)=>{ if(v===undefined) I18N.delete(k); else I18N.set(k,v); }); IPQC_CAT_PUT.clear();
  if(LANG!=="en" && LANG!=="id") return true;
  const words=new Map(), add=(x,key)=>{
    const had=I18N.has(x.zh); if(had && !IPQC_CAT_ZH0.has(x.zh)) return;
    const v=(LANG==="en" ? x.en : x.id)||"", o=words.get(x.zh)||{ had, vals:new Set(), changed:!had }; words.set(x.zh,o);
    if(v || had) o.vals.add(v || I18N.get(x.zh));
    if(v && (LANG==="en" || IPQC_CAT_ID0.get(key)!==v)) o.changed=true;
  };
  cat.ws.forEach(w=>{ add(w,w.zh); w.procs.forEach(p=>{ if(LANG==="en") add(p);      /* 工序的印尼语跟车间有关，不进词典，见 tProc */
    p.defs.forEach(d=>add(d,w.zh+"|"+p.zh+"|"+d.zh)); }); });
  words.forEach((o,zh)=>{ if(o.changed && o.vals.size && (o.vals.size===1 || !o.had)){ IPQC_CAT_PUT.set(zh,I18N.get(zh)); I18N.set(zh,[...o.vals][0]); } });
  return true;
}
/* 现在用着哪一版（0 = 内置目录） */
let IPQC_CAT_AT=0;
/* 内容跟版本号对得上才算数。同一个浏览器开着旧页面时，它同步过这条但不认识内容：版本号换成最新的，内容却是空的、
   或者还是上一版的。拿这样的底来改，一存就把别人刚存的盖掉，所以内容里另带一份版本号（at）来核对 */
const ipqcCatFull=rec=>!!(rec && rec.ipqccat && (rec.ipqccat.at==null || rec.ipqccat.at===rec.updatedAt));
function ipqcCatUse(rec){
  if(!ipqcCatFull(rec) || !ipqcCatApply(rec.ipqccat)) return false;
  IPQC_CAT_AT=rec.updatedAt||0; return true;
}
/* 本机存着的那份读进来。没存过就什么都不动 */
async function ipqcCatLoad(){ ipqcCatUse(await dbGet(IPQC_CAT_ID).catch(()=>null)); }
/* 同一个浏览器的另一个标签页存了、或先拉到了新的一份：本机库是共用的，这边跟着换 */
async function ipqcCatCatch(){
  const rec=await dbGet(IPQC_CAT_ID).catch(()=>null);
  if(rec && (rec.updatedAt||0)!==IPQC_CAT_AT) ipqcCatPulled(rec);
}
/* 同步拉回来新的一份：选项当场换掉。正点着的那一格不打断，离开以后再换；设置页手上没存的改动留着 */
const IPQC_LATE={ ws:false, df:false };
function ipqcCatPulled(rec){
  if(!ipqcCatUse(rec)) return;
  tabTell(rec);
  if($("#ipqc").hidden) return;
  ipqcFillFilters();
  if(!$("#iprec").hidden) iprecRender();
  if(PR){ IPQC_LATE.ws=IPQC_LATE.df=true; ipqcCatPaint(document.activeElement); }
  if(!$("#ipset").hidden && !CATD.dirty) ipqcSetReset().catch(()=>{});
}
function ipqcCatPaint(at){
  if(IPQC_LATE.ws && !(at && /^ip-(ws|proc)$/.test(at.id))){ IPQC_LATE.ws=false; ipqcFillWsProc(); }
  if(IPQC_LATE.df && !(at && $("#ip-defects").contains(at))){ IPQC_LATE.df=false; ipqcPaintDefects(); }
}
$("#ipqcv").addEventListener("focusout",e=>{ if((IPQC_LATE.ws||IPQC_LATE.df) && PR) setTimeout(()=>ipqcCatPaint(document.activeElement),300); });      /* 等这一下点击走完再换：iPhone 上按钮不拿焦点，马上重画会让正点着的那一下落空 */

/* ── 工序设置页（只给管理员）── */
/* 草稿：cat 正在改的内容，was 改之前的样子，at 从哪一版改起，w / p 选中的车间、工序，
   tried 上一次往服务器存的是哪一版（回包丢了，其实存进去了，靠它认出来） */
const CATD={ cat:null, was:null, at:0, tried:0, dirty:false, w:0, p:0 };
/* 本机这份能不能拿来改：内容对得上版本（见 ipqcCatFull）；本机没有的，要同步成功过才知道服务器上真的没有 */
const ipqcSetReady=rec=>rec ? ipqcCatFull(rec) : !SYNC.enabled || !!SYNC.at;
/* 内容对不上版本的，增量同步不会再给一遍，直接去取 */
async function ipqcSetFetch(){
  const old=await dbGet(IPQC_CAT_ID);
  if(!old || ipqcCatFull(old)) return;
  const full=await (await api("/api/report/"+IPQC_CAT_ID)).json(); if((full.payload||{}).ipqccat) await dbPut(adoptServer(full,old,IPQC_CAT_ID));
}
async function ipqcSetReset(){
  const rec=await dbGet(IPQC_CAT_ID).catch(()=>null);
  if(!ipqcSetReady(rec)){
    CATD.cat=CATD.was=null; CATD.dirty=false; ipqcSetRender();
    if(ipqcSetReset.busy) return;
    ipqcSetReset.busy=true;
    try{ await syncNow(); await ipqcSetFetch(); }catch(e){} finally{ ipqcSetReset.busy=false; }
    if(!CATD.cat && ipqcSetReady(await dbGet(IPQC_CAT_ID).catch(()=>null))) await ipqcSetReset();
    return;
  }
  ipqcCatUse(rec);
  CATD.cat=ipqcCatNow(); CATD.was=ipqcCatNow(); CATD.at=(rec && rec.updatedAt)||0; CATD.dirty=false;
  CATD.cat.ws.forEach(w=>{ w._k=1; w.procs.forEach(p=>{ p._k=1; p.defs.forEach(d=>{ d._k=1; }); }); });      /* _k：存过的，中文名锁住 */
  CATD.w=Math.min(CATD.w,CATD.cat.ws.length-1); CATD.p=Math.min(CATD.p,Math.max(0,CATD.cat.ws[CATD.w].procs.length-1));
  ipqcSetRender();
}
/* 设置页停在「正在读取」，后来同步上了：接着打开 */
async function ipqcSetWake(){
  if($("#ipqc").hidden || $("#ipset").hidden || CATD.cat || ipqcSetReset.busy) return;
  if(ipqcSetReady(await dbGet(IPQC_CAT_ID).catch(()=>null))) await ipqcSetReset();
}
/* 新加的名字跟别的只差空格、全角半角、大小写：存进去就改不了也删不掉，记录会拆成两份，所以先拦下来。
   服务端按同样的规则再查一遍（ipqc-catalog.js 的 sameName） */
const ipqcSame=s=>String(s||"").normalize("NFKC").replace(/[\s\u200b-\u200d\u2060\ufeff]/g,"").toLowerCase();
function ipqcSetLike(list,kids){
  for(const x of list){
    const y=!x._k && list.find(v=>v!==x && ipqcSame(v.zh)===ipqcSame(x.zh));
    if(y) return L3("「"+x.zh+"」跟「"+y.zh+"」只差空格、全角半角或大小写，请换个名字，或用已有的那个。","\""+x.zh+"\" hampir sama dengan \""+y.zh+"\" (hanya beda spasi, lebar huruf, atau huruf besar/kecil). Ganti namanya atau pakai yang sudah ada.","\""+x.zh+"\" differs from \""+y.zh+"\" only by spaces, character width or capitals. Use another name or the existing one.");
    const s=kids.length ? ipqcSetLike(x[kids[0]],kids.slice(1)) : ""; if(s) return s;
  }
  return "";
}
/* 我改的时候别人先存了：在最新那份上，把我新加的、改过的补上去（两边改了同一格的，用我的）。顺序跟最新那份走 */
function ipqcSetMerge(was,mine,now){
  const next={ws:"procs",procs:"defs"};
  const go=(k,a,m,l)=>m.forEach(x=>{
    const o=a.find(y=>y.zh===x.zh), t=x.zh.trim() && l.find(y=>y.zh===x.zh.trim());
    if(!t){ l.push(x); return; }
    ["id","en","off"].forEach(f=>{ if(o ? x[f]!==o[f] : x[f]) t[f]=x[f]; });
    if(next[k]) go(next[k],o?o[next[k]]:[],x[next[k]],t[next[k]]);
  });
  go("ws",was.ws,mine.ws,now.ws);
}
const ipqcSetList=k=>{ const w=CATD.cat.ws[CATD.w]; return k==="ws" ? CATD.cat.ws : k==="pr" ? (w?w.procs:[]) : ((w && w.procs[CATD.p])||{defs:[]}).defs; };
function ipqcSetTable(k,title,add){
  const list=ipqcSetList(k), cur=k==="ws"?CATD.w:k==="pr"?CATD.p:-1;
  const inp=(i,f,v,ro,ph)=>'<input data-ipset="'+k+'.'+i+'.'+f+'" value="'+esc(v||"")+'" title="'+esc(v||"")+'"'+(ro?' readonly tabindex="-1"':'')+(ph?' placeholder="'+esc(ph)+'"':'')+' maxlength="160" autocomplete="off" aria-label="'+esc(f==="zh"?L3("中文","Mandarin","Chinese"):f==="id"?L3("印尼语","Indonesia","Indonesian"):L3("英语","Inggris","English"))+'">';
  const btn=(i,a,t,tip,dis)=>'<button type="button" class="ipset-b" data-ipset-act="'+a+'" data-k="'+k+'" data-i="'+i+'" title="'+esc(tip)+'" aria-label="'+esc(tip)+'"'+(dis?' disabled':'')+'>'+t+'</button>';
  return '<div class="ipset-h"><h3>'+esc(title)+'</h3><button type="button" class="recbtn" data-ipset-act="add" data-k="'+k+'">＋ '+esc(add)+'</button></div>'+
    '<div class="ipset-w"><table class="iprec-table ipset-t"><thead><tr><th class="seq">'+esc(L3("序号","No.","No."))+'</th><th>'+esc(L3("中文","Mandarin","Chinese"))+'</th><th>'+esc(L3("印尼语","Indonesia","Indonesian"))+'</th><th>'+esc(L3("英语","Inggris","English"))+'</th><th>'+esc(L3("状态","Status","Status"))+'</th><th></th></tr></thead><tbody>'+
    (list.length ? list.map((x,i)=>'<tr data-ipset-row="'+k+'.'+i+'" class="'+(i===cur?"cur ":"")+(x.off?"off":"")+'"><td class="seq">'+(i+1)+'</td><td>'+inp(i,"zh",x.zh,x._k)+'</td><td>'+inp(i,"id",x.id)+'</td><td>'+inp(i,"en",x.en,false,I18N_EN[x.zh]||"")+'</td>'+
      '<td>'+(x._k ? btn(i,"off",esc(x.off?L3("已停用","Nonaktif","Off"):L3("启用","Aktif","On")),x.off?L3("点击重新启用","Klik untuk mengaktifkan","Click to turn on"):L3("点击停用","Klik untuk menonaktifkan","Click to turn off"))
                   : btn(i,"del",esc(L3("删除","Hapus","Delete")),L3("删除此行（尚未保存）","Hapus baris ini (belum disimpan)","Delete this unsaved row")))+'</td>'+
      '<td class="ipset-mv">'+btn(i,"up","↑",L3("上移","Naik","Move up"),!i)+btn(i,"dn","↓",L3("下移","Turun","Move down"),i===list.length-1)+'</td></tr>').join("")
      : '<tr><td class="iprec-empty" colspan="6">'+esc(L3("暂无内容，请点击右上角新增。","Belum ada isi. Klik tombol tambah di kanan atas.","No entries yet. Use the add button at top right."))+'</td></tr>')+'</tbody></table></div>';
}
/* 重画以后，还是同一张表的停在原来滚到的地方 */
function ipqcSetRender(){
  const boxes=()=>["#ipset-ws","#ipset-pr","#ipset-df"].map(x=>$(x).querySelector(".ipset-w")), top=boxes().map(b=>b?b.scrollTop:0), was=ipqcSetRender.at||{};
  ipqcSetDraw();
  const w=CATD.cat && CATD.cat.ws[CATD.w], p=w && w.procs[CATD.p]; ipqcSetRender.at={w,p};
  const same=[true, w===was.w, w===was.w && p===was.p]; boxes().forEach((b,i)=>{ if(b && same[i]) b.scrollTop=top[i]; });
}
function ipqcSetDraw(){
  if(!CATD.cat){
    $("#ipset-ws").innerHTML='<div class="iprec-empty">'+esc(L3("正在从服务器读取现在的设置，请保持联网。","Memuat pengaturan dari server, pastikan terhubung internet.","Loading the current settings from the server. Stay online."))+'</div>';
    $("#ipset-pr").innerHTML=$("#ipset-df").innerHTML=""; ipqcSetState(); return;
  }
  const w=CATD.cat.ws[CATD.w], p=w && w.procs[CATD.p];
  $("#ipset-ws").innerHTML=ipqcSetTable("ws",L3("车间","Bengkel","Workshops"),L3("新增车间","Tambah bengkel","Add workshop"));
  $("#ipset-pr").innerHTML=w ? ipqcSetTable("pr",L3("工序","Proses","Processes")+P_COLON+(ipPair([w.zh,w.id,w.en])||"—"),L3("新增工序","Tambah proses","Add process")) : "";
  $("#ipset-df").innerHTML=p ? ipqcSetTable("df",L3("不良描述","Deskripsi NG","Defects")+P_COLON+(ipPair([p.zh,p.id,p.en])||"—"),L3("新增不良描述","Tambah deskripsi NG","Add defect")) : "";
  ipqcSetState();
}
function ipqcSetState(){
  $("#ipset-scope").textContent=CATD.dirty ? L3("有修改，尚未保存","Ada perubahan yang belum disimpan","Unsaved changes") : "";
  $("#ipset-save").disabled=$("#ipset-undo").disabled=!CATD.dirty;
}
const ipqcSetDirty=()=>{ CATD.dirty=true; ipqcSetState(); };
/* 保存要联网：先跟服务器对一次，再直接存到服务器，收下了才写进本机。不走平常「先存本机、慢慢上传」那条路：
   没传成的留在本机，别人可能先改过，或者换了检验员登录，这份就再也传不上去，还说不清丢了什么（2026-12-28 审查）。
   没存成的，改动都还在页面上。保存这一会儿整页锁住，免得接着打的字没存进去。 */
async function ipqcSetSave(){
  if(!isAdmin() || !CATD.dirty || !CATD.cat) return;
  const box=$("#ipset");
  box.inert=true; $("#ipset-save").disabled=true;
  try{ await ipqcSetSave1(); }finally{ box.inert=false; ipqcSetState(); }
}
async function ipqcSetSave1(){
  const clean=x=>ipqcCatRow(String(x.zh||"").trim(),String(x.id||"").trim(),String(x.en||"").trim(),x.off);
  const cat={ ws:CATD.cat.ws.map(w=>Object.assign(clean(w),{ procs:w.procs.map(p=>Object.assign(clean(p),{ defs:p.defs.map(clean) })) })) };
  const why=ipqcCatCheck(cat)||ipqcSetLike(CATD.cat.ws,["procs","defs"]); if(why){ toast(why); return; }
  /* 服务器有回复但报错的，不说成没有联网 */
  const offline=e=>toast((e ? e.status : navigator.onLine && SYNC.lost==="srv") ? L3("服务器异常，设置尚未保存。请稍后再次点击「保存」。","Server mengalami gangguan, pengaturan belum disimpan. Klik Simpan lagi beberapa saat kemudian.","Server error. The settings are not saved. Click Save again later.") : L3("服务器连接失败，设置尚未保存。请联网后再次点击「保存」。","Koneksi ke server gagal, pengaturan belum disimpan. Sambungkan ke internet, lalu klik Simpan lagi.","Server connection failed. The settings are not saved. Connect to the internet, then click Save again."),6000);
  const synced=async()=>{ if(!SYNC.enabled) return true; if(!navigator.onLine) return false; try{ await syncNow(); }catch(e){ return false; } return !SYNC.err; };
  if(!(await synced())){ offline(); return; }
  await ipqcSetFetch().catch(()=>{});
  const old=await dbGet(IPQC_CAT_ID).catch(()=>null);
  if(!ipqcSetReady(old)){ offline(); return; }
  const done=async()=>{ await ipqcSetReset(); ipqcFillFilters(); toast(tr("已保存")); };
  if(((old && old.updatedAt)||0)!==CATD.at){
    /* 上一次其实存进去了，只是没收到回音 */
    const mine=!!old && old.updatedAt===CATD.tried;
    if(mine && JSON.stringify(old.ipqccat.ws)===JSON.stringify(cat.ws)){ await done(); return; }
    await ipqcSetTheirs(mine && old.ipqccat); return;
  }
  cat.base=(old && old.syncedAt)||0;      /* 服务器按它核对：库里已经不是这一版就不收 */
  const rec={ id:IPQC_CAT_ID, type:"ipqccat", updatedAt:recStamp(old||{}), fields:{}, ipqccat:cat, syncedAt:0,
              photoOps:{}, serverPhotos:{}, caps:{}, flags:{}, fits:{}, photos:{} };
  cat.at=rec.updatedAt;
  if(SYNC.enabled){
    CATD.tried=rec.updatedAt;
    let res;
    try{ res=await (await api("/api/report/"+IPQC_CAT_ID,{ method:"PUT", headers:{"content-type":"application/json"}, body:JSON.stringify({ type:rec.type, updatedAt:rec.updatedAt, payload:payloadOf(rec) }) })).json(); }
    catch(e){
      if(!e || e.status!==403){ offline(e||{}); return; }
      toast(e.info && (e.info.need==="admin" || e.info.role==="viewer") ? L3("您的账号已不是管理员，工序设置未保存。","Akun Anda bukan lagi admin, pengaturan proses tidak disimpan.","Your account is no longer an administrator. The settings were not saved.")
        : L3("服务器未接受此次设置，尚未保存。请刷新页面后重新修改。","Server tidak menerima pengaturan ini, belum disimpan. Muat ulang halaman, lalu ubah kembali.","The server did not accept these settings. They are not saved. Reload the page and make the changes again."),6000);
      return;
    }
    if(res.status==="clock_skew"){ toast(L3("本设备时间不准确，设置尚未保存。请将日期和时间设为自动，再点击「保存」。","Waktu perangkat ini tidak tepat, pengaturan belum disimpan. Atur tanggal dan waktu ke otomatis, lalu klik Simpan lagi.","The time on this device is incorrect. The settings are not saved. Set the date and time to automatic, then click Save again."),6000); return; }
    if(res.status!=="saved"){ await synced(); await ipqcSetTheirs(); return; }      /* 就差这一会儿，别人先存进去了 */
    rec.syncedAt=rec.updatedAt;
  }
  try{ const now=await dbGet(IPQC_CAT_ID); if(!now || (now.updatedAt||0)<rec.updatedAt) await dbPut(rec); }
  catch(e){ if(!SYNC.enabled){ toast(L3("工序设置保存失败","Gagal menyimpan pengaturan proses","Could not save the process settings")); return; } }
  await done(); tabTell(rec);
}
/* 别的管理员先存了：换成最新那份，把我这次的改动合上去，让人看过再存 */
async function ipqcSetTheirs(sent){      /* sent：其实是我上一次存进去的那份（回包丢了），之后又改了 */
  const mine=CATD.cat, was=sent||CATD.was;
  await ipqcSetReset(); if(!CATD.cat) return;
  ipqcSetMerge(was,mine,CATD.cat); CATD.dirty=true; ipqcSetRender();
  if(sent){ await uiAlert(L3("上一次保存已成功，但未收到服务器确认。此后的修改尚未保存，请核对后再次点击「保存」。","Penyimpanan sebelumnya berhasil, tetapi konfirmasi server tidak diterima. Perubahan setelahnya belum disimpan. Periksa, lalu klik Simpan lagi.","The previous save succeeded, but the server's confirmation was not received. Later changes are not saved. Check them, then click Save again."),{ok:L3("知道了","Mengerti","OK")}); return; }
  await uiAlert(L3("其他管理员刚修改过工序设置。系统已载入最新内容，并合并您本次的修改，排列顺序以最新内容为准。目前尚未保存，请核对后再次点击「保存」。","Admin lain baru saja mengubah pengaturan ini. Isi terbaru sudah dimuat dan digabungkan dengan perubahan Anda; urutannya mengikuti isi terbaru. Belum disimpan. Periksa, lalu klik Simpan lagi.","Another administrator has just changed these settings. The latest version has been loaded and merged with your changes, in the latest order. Nothing is saved yet. Check it, then click Save again."),{ok:L3("知道了","Mengerti","OK")});
}
$("#psettab").lastChild.textContent=L3("工序设置","Pengaturan proses","Process settings");
$("#ipset-h").textContent=L3("工序设置","Pengaturan proses","Process settings");
$("#ipset-save").textContent=L3("保存","Simpan","Save");
$("#ipset-undo").textContent=L3("放弃改动","Batalkan perubahan","Discard changes");
$("#ipset-note").textContent=L3("修改后请点击「保存」（需联网），上传后在所有手机和电脑上生效。已保存的中文名不可修改或删除；不再使用的，请点击「启用」改为停用，停用后录入时不再显示，历史记录不受影响。",
  "Klik Simpan setelah selesai (perlu internet), berlaku di semua perangkat setelah diunggah. Nama Mandarin yang sudah disimpan tidak bisa diubah atau dihapus; klik Aktif untuk menonaktifkan: tidak muncul lagi saat input, catatan lama tidak berubah.",
  "Click Save when done (you must be online). It applies to all devices once uploaded. Saved Chinese names cannot be renamed or deleted. Click On to turn one off: it no longer appears when recording, and old records are not affected.");
$("#psettab").addEventListener("click",()=>ipqcShow("set"));
$("#ipset-save").addEventListener("click",()=>{ ipqcSetSave().catch(e=>{ console.error("ipqcSetSave",e); ipqcSetState(); }); });
$("#ipset-undo").addEventListener("click",async()=>{
  if(!(await uiConfirm(L3("放弃这次的改动？","Batalkan perubahan ini?","Discard these changes?"),{ok:L3("放弃","Batalkan","Discard"),danger:true}))) return;
  await ipqcSetReset();
});
/* 点一行就选中：看这个车间的工序、这道工序的不良描述。输入框里点也算；只换高亮和下级表，不重画自己这张，光标不丢 */
$("#ipset").addEventListener("focusin",e=>{ const r=e.target.closest("[data-ipset-row]"); if(r && e.target.tagName==="INPUT") ipqcSetPick(r); });
function ipqcSetPick(row){
  const [k,i]=row.dataset.ipsetRow.split("."); if(k==="df" || (k==="ws"?CATD.w:CATD.p)===+i) return;
  if(k==="ws"){ CATD.w=+i; CATD.p=0; } else CATD.p=+i;
  row.parentNode.querySelectorAll("tr.cur").forEach(t=>t.classList.remove("cur")); row.classList.add("cur");
  const w=CATD.cat.ws[CATD.w], p=w.procs[CATD.p]; ipqcSetRender.at={w,p};
  if(k==="ws") $("#ipset-pr").innerHTML=ipqcSetTable("pr",L3("工序","Proses","Processes")+P_COLON+(ipPair([w.zh,w.id,w.en])||"—"),L3("新增工序","Tambah proses","Add process"));
  $("#ipset-df").innerHTML=p ? ipqcSetTable("df",L3("不良描述","Deskripsi NG","Defects")+P_COLON+(ipPair([p.zh,p.id,p.en])||"—"),L3("新增不良描述","Tambah deskripsi NG","Add defect")) : "";
}
$("#ipset").addEventListener("input",e=>{
  const at=e.target.dataset.ipset; if(!at) return;
  const [k,i,f]=at.split("."), x=ipqcSetList(k)[+i]; if(!x || (f==="zh" && x._k)) return;
  x[f]=e.target.value; ipqcSetDirty();
});
$("#ipset").addEventListener("click",e=>{
  const b=e.target.closest("[data-ipset-act]");
  if(!b){ const r=e.target.closest("[data-ipset-row]"); if(r) ipqcSetPick(r); return; }
  const k=b.dataset.k, i=+b.dataset.i, act=b.dataset.ipsetAct, list=ipqcSetList(k);
  const sel=n=>{ if(k==="ws"){ CATD.w=n; CATD.p=0; } if(k==="pr") CATD.p=n; };
  if(act==="add"){ list.push(Object.assign(ipqcCatRow("","","",0), k==="ws"?{procs:[]}:k==="pr"?{defs:[]}:{})); sel(list.length-1); }
  if(act==="off") list[i].off=list[i].off?0:1;
  if(act==="del"){ list.splice(i,1); sel(Math.max(0,Math.min(i,list.length-1))); }
  if(act==="up" || act==="dn"){ const j=i+(act==="up"?-1:1); if(!list[j]) return; [list[i],list[j]]=[list[j],list[i]]; const c=k==="ws"?CATD.w:CATD.p; if(k!=="df" && (c===i||c===j)){ const p0=CATD.p; sel(c===i?j:i); if(k==="ws") CATD.p=p0; } }
  const y=b.getBoundingClientRect().top;
  ipqcSetDirty(); ipqcSetRender();
  /* 按钮留在手指 / 鼠标底下，可以接着点；到头了就换到反方向那个 */
  if(act==="off" || act==="up" || act==="dn"){
    const n=i+(act==="up"?-1:act==="dn"?1:0), at=a=>$('[data-ipset-act="'+a+'"][data-k="'+k+'"][data-i="'+n+'"]');
    let q=at(act); if(q && q.disabled) q=at(act==="up"?"dn":"up");
    if(q){ const box=q.closest(".ipset-w"); box.scrollTop+=q.getBoundingClientRect().top-y; q.focus({preventScroll:true}); }
  }
  if(act==="add"){ const n=$('[data-ipset="'+k+'.'+(list.length-1)+'.zh"]'); if(n){ n.focus(); n.scrollIntoView({block:"nearest"}); } }
});
/* 没存就关页面、刷新、切语言：浏览器问一声 */
window.addEventListener("beforeunload",e=>{ if(CATD.dirty){ e.preventDefault(); e.returnValue=""; } });
/* 一打开页面就读：首页、不合格处理、搜索也要用到新目录里的车间和译文 */
ipqcCatLoad();
