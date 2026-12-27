/* ── 中文 / 印尼语 ────────────────────────────────────────────────────
   现场 QC 和文员看中文，印尼籍的班长和工人看印尼语，同一份数据两种显示。

   **只翻显示，不翻数据。** IndexedDB 和服务端存的永远是中文原值
   （车间="弹簧床垫车间"、不良描述="跳线"），印尼语只是渲染出来给人看的那一层。
   两种语言的人录进去的是同一份数据，导出的 Excel 还是他们原来那套中文表头，
   随时切回来也不会有半份记录变成另一种语言。

   实现上不去改几百处字符串拼接，而是**在 DOM 上做一遍替换**：开机走一遍整个
   body，之后挂 MutationObserver，新插进来的节点、被改写的文本、被改写的
   placeholder/title 自动再走一遍。查表用中文原文当 key，查不到就原样保留 ——
   词典缺词只是"这句还是中文"，不会报错也不会显示成占位符。

   两个前提，改代码时要守住：
   1. **`<option>` 必须写显式 value。** 翻译改的是 option 的显示文字，没有
      value 的 option 其 value 就是文字，一翻 select.value 全乱。
   2. **不要靠读 textContent 来判断状态。** 那层文字可能已经是印尼语了。

   切换语言整页重新打开（setLang）：所有编辑 400ms 内就落库了，重开比维护"翻回中文"
   的还原逻辑可靠得多（还原要么泄漏节点引用，要么碰上重名词条还原错）。 */
const LANG_KEY="qc-lang";
let LANG="zh";
try{ const v=localStorage.getItem(LANG_KEY); if(v==="id"||v==="en") LANG=v; }catch(e){}
/* 英语（用户 2026-12-21：「系统加个英语语言」）。跟印尼语同一套：DOM 词典 I18N_EN（以中文为键）+ tr()。
   代码里原来写死「印尼语 ? … : 中文」的地方改用 L3(中文, 印尼语, 英语)；只管排版宽度 / 标点的判断用 LATIN
   （英语按印尼语那套拉丁字母排版走）。[中文, 印尼语] 成对的业务词（车间、工序、不良、SIP）用 tPair：
   英语界面拿中文去查英文词典。 */
const LATIN = LANG!=="zh";
const L3 = (zh,id,en) => LANG==="id" ? id : LANG==="en" ? en : zh;
const MON_ID=["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"];
const MON_EN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const monAbbr = i => (LANG==="en" ? MON_EN : MON_ID)[i];
/* 拼句用的标点：中文全角，印尼语 / 英语半角 */
const P_COMMA = LATIN ? ", " : "，", P_COLON = LATIN ? ": " : "：", P_LIST = LATIN ? ", " : "、", P_SEMI = LATIN ? "; " : "；",
      P_LP = LATIN ? " (" : "（", P_RP = LATIN ? ")" : "）", P_SP = LATIN ? " " : "　";
const I18N=new Map();
/* tr() 给"必须在 JS 里就拿到译文"的地方用（document.title、要塞进 option
   文本的车间/工序名）。绝大多数地方靠下面那遍 DOM 替换就够了。 */
const tr = zh => {
  if(LANG==="zh") return zh;
  const k=String(zh==null?"":zh).trim();
  return I18N.get(k) || zh;
};
const tPair = (zh,id) => LANG==="id" ? (id||zh) : LANG==="en" ? tr(zh) : zh;
/* 打印件不翻：那几张 A4 是对外的正式单据，版式里本来就是英文 + 中文两行，
   把中文那半换成印尼语会破坏他们盖章存档的格式。要翻再单独说。 */
const I18N_SKIP_TAG={SCRIPT:1,STYLE:1,TEXTAREA:1,NOSCRIPT:1};
const I18N_SKIP_SEL=".sheet,.oqsheet,.lsheet,.labsheet,.lrsheet,.ftsheet,.rlsheet,.iqsheet,.ak-q,.ak-a,.ipsip";
/* .prtfoot 和 .fe-x 是例外：打印按钮、右上角的 ✕ 虽然长在 .sheet 那张纸上，但它们
   是界面元素、不是单据内容（打印时 display:none），所以照常翻。不开这个口子，印尼语下
   它们会一直显示「打印 / 存 PDF」「关闭」。 */
const i18nSkip = el => !!(el && el.closest &&
  el.closest(I18N_SKIP_SEL) && !el.closest(".prtfoot,.fe-x"));
const I18N_ATTRS=["placeholder","title","aria-label"];
let I18N_BUSY=false;
function i18nEl(el){
  for(const a of I18N_ATTRS){
    const v=el.getAttribute && el.getAttribute(a);
    if(!v) continue;
    const t=I18N.get(v.trim());
    if(t && t!==v) el.setAttribute(a,t);
  }
}
function i18nTextNode(n){
  const raw=n.nodeValue;
  /* 不限"必须含中文"：成品检验那个板块的界面文案本来就是英文，
     词典里也收了英文 key */
  if(!raw || !raw.trim()) return;
  const p=n.parentNode;
  if(!p || I18N_SKIP_TAG[p.nodeName] || i18nSkip(p)) return;
  const t=I18N.get(raw.trim());
  if(!t) return;
  /* 前后空白照留 —— 好些地方是「词 + 空格 + 数字」这样拼出来的 */
  const lead=raw.length-raw.replace(/^\s+/,"").length;
  const tail=raw.length-raw.replace(/\s+$/,"").length;
  const next=raw.slice(0,lead)+t+(tail?raw.slice(raw.length-tail):"");
  /* 译文跟原文一样就别写回去（词典里有 "中文":"中文" 这种「原样保留」的条目）。
     给 nodeValue 赋同一个值**也会**触发 characterData 变动，观察器又来翻一遍、
     又写一遍 —— 死循环，页面直接卡死（2026-10-07 侧边栏在印尼语下显示「中文」时
     踩到的）。i18nEl 里属性那边本来就有 t!==v 的判断，文本这边漏了。 */
  if(next===raw) return;
  n.nodeValue=next;
}
function i18nWalk(root){
  if(LANG==="zh" || !root) return;
  if(root.nodeType===3){ i18nTextNode(root); return; }
  if(root.nodeType!==1) return;
  if(i18nSkip(root)) return;
  i18nEl(root);
  if(root.querySelectorAll)
    root.querySelectorAll("[placeholder],[title],[aria-label]").forEach(i18nEl);
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null);
  const hits=[];
  for(let n=w.nextNode(); n; n=w.nextNode()) hits.push(n);
  hits.forEach(i18nTextNode);
}
function i18nStart(){
  if(LANG==="zh") return;
  document.documentElement.lang=LANG;
  i18nWalk(document.body);
  try{
    new MutationObserver(ms=>{
      if(I18N_BUSY) return;
      I18N_BUSY=true;
      for(const m of ms){
        if(m.type==="characterData") i18nTextNode(m.target);
        else if(m.type==="attributes"){ if(m.target.nodeType===1 && !i18nSkip(m.target)) i18nEl(m.target); }
        else for(const n of m.addedNodes) i18nWalk(n);
      }
      I18N_BUSY=false;
    }).observe(document.body,{childList:true,subtree:true,characterData:true,
                              attributes:true,attributeFilter:I18N_ATTRS});
  }catch(e){}
}
function setLang(v){
  /* 登录页的语言（qc-gate-lang）一起改：退出登录后登录页跟应用是同一种语言 */
  const l=v==="id"||v==="en"?v:"zh";
  try{ localStorage.setItem(LANG_KEY, l); localStorage.setItem("qc-gate-lang", l); }catch(e){}
  /* 旧画面留着，新语言的内容画好再淡过去。浏览器对「刷新」不给过渡，所以换成打开同一页、
     地址里临时带个 ?l=（<head> 里那段一进来就去掉）。不支持的浏览器照旧刷新。 */
  if("onpagereveal" in window && /^http/.test(location.protocol) && !matchMedia("(prefers-reduced-motion:reduce)").matches){
    try{
      sessionStorage.setItem("qc-langsw", JSON.stringify({t:Date.now(), y:scrollY, s:$("#snbody").scrollTop, h:location.hash}));
      const st=document.createElement("style"); st.textContent="@view-transition{navigation:auto}"; document.head.appendChild(st);
      location.replace(location.pathname+"?l="+l+location.hash);
      return;
    }catch(e){}
  }
  location.reload();
}
/* 换完语言进来的：等眼前这一屏画好（最多 2.5 秒，<head> 里兜底），再放旧画面淡出 */
function langReveal(opened){
  const H=document.documentElement; if(!window.QC_LANG_AT) return;      /* 不看 lang-wait：打开超过 3 秒它已被兜底去掉，滚动位置照样要还原 */
  const at=window.QC_LANG_AT, t0=performance.now(); let open=false;
  Promise.resolve(opened).catch(()=>{}).then(()=>{ open=true; });      /* 打开板块的最后一步会滚回顶部，等它走完再还原位置 */
  const step=()=>{
    const root=SW_ROOTS.map(x=>$(x)).find(e=>e && !e.hidden);
    const ok=open && root && !root.classList.contains("sw-wait") && (root.id==="home" ? !$("#hheat").classList.contains("hh-wait") && !root.classList.contains("hd-wait") : swReady(root));
    if(!ok && performance.now()-t0<2500){ setTimeout(step,30); return; }
    /* 页面已经提前露出来（超过 3 秒）、人又动过的，就不再替他滚 */
    if(H.classList.contains("lang-wait") || (location.hash===at.h && !scrollY && !$("#snbody").scrollTop)){ if(at.y) scrollTo(0,at.y); if(at.s) $("#snbody").scrollTop=at.s; }
    /* 只是换了语言，图表不用从头再播一遍入场 */
    const still=()=>{ if(root && root.getAnimations) root.getAnimations({subtree:true}).forEach(a=>{ try{ a.finish(); }catch(e){} }); };
    requestAnimationFrame(()=>{ still(); requestAnimationFrame(()=>{ still(); H.classList.remove("lang-wait"); }); });
  };
  step();
}

