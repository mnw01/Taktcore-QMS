
/* 从旧地址跳过来的（用户 2026-12-20 换域名，见 worker.js「换域名」和下面 moveMaybe）：
   地址 # 后面带着 qcmv=，里面是语言、深浅色这几项本机设置，外加原来停在哪个板块（r）。
   要赶在下面读语言（LANG）、读路由之前存下来，所以放在脚本最前面。只认这几个键、这几个值。 */
try{ if(location.hash.indexOf("#qcmv=")===0){
  const o=JSON.parse(decodeURIComponent(location.hash.slice(6)))||{};
  const OK={"qc-lang":["zh","id","en"],"qc-gate-lang":["en","zh","id"],"qc-theme":["light","dark"],"qc-side-mini":["0","1"]};
  Object.keys(OK).forEach(k=>{ if(OK[k].indexOf(o[k])>=0) localStorage.setItem(k,o[k]); });
  const r=typeof o.r==="string" && /^#\/[A-Za-z0-9_\/-]{0,80}$/.test(o.r) ? o.r : "";
  history.replaceState(null,"",location.pathname+location.search+r);
} }catch(e){}

