/* ── 读 .xlsx ──────────────────────────────────────────────────────
   An xlsx is a zip of XML. The browser already has DecompressionStream for the
   deflate and DOMParser for the XML, so the old sheet can be dropped straight in
   without bundling a spreadsheet library (SheetJS is bigger than this whole app).
   Only what this import needs is implemented: stored/deflated entries, shared
   strings, and cached cell values — no styles, no dates, no formula evaluation
   (Excel stores the last computed value, which is what we want anyway). */
async function unzip(buf){
  const dv=new DataView(buf), u8=new Uint8Array(buf);
  let eocd=-1;
  for(let i=u8.length-22;i>=0 && i>u8.length-66000;i--){
    if(dv.getUint32(i,true)===0x06054b50){ eocd=i; break; }
  }
  if(eocd<0) throw new Error("不是有效的 xlsx 文件（未找到 zip 目录）");
  const count=dv.getUint16(eocd+10,true);
  let p=dv.getUint32(eocd+16,true);
  const dec=new TextDecoder(), files={};
  for(let k=0;k<count;k++){
    if(dv.getUint32(p,true)!==0x02014b50) break;
    const method=dv.getUint16(p+10,true), csize=dv.getUint32(p+20,true);
    const nLen=dv.getUint16(p+28,true), eLen=dv.getUint16(p+30,true), cLen=dv.getUint16(p+32,true);
    const lho=dv.getUint32(p+42,true);
    const name=dec.decode(u8.subarray(p+46,p+46+nLen));
    const dataOff=lho+30+dv.getUint16(lho+26,true)+dv.getUint16(lho+28,true);
    files[name]={method,csize,dataOff};
    p+=46+nLen+eLen+cLen;
  }
  return {
    names:Object.keys(files),
    async text(name){
      const f=files[name]; if(!f) return null;
      const raw=u8.subarray(f.dataOff,f.dataOff+f.csize);
      if(f.method===0) return dec.decode(raw);
      if(f.method!==8) throw new Error("zip 采用了不支持的压缩方式 "+f.method);
      const s=new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return dec.decode(await new Response(s).arrayBuffer());
    }
  };
}
const colIndex = ref => {              /* "AB12" → 27 (1-based column) */
  let n=0;
  for(const ch of ref){ const c=ch.charCodeAt(0); if(c<65||c>90) break; n=n*26+(c-64); }
  return n;
};
/* → { 表名: [ [r1c1, r1c2, …], … ] }，1 基下标对齐 Excel 的行列号 */
async function readXlsx(buf){
  const zip=await unzip(buf), P=new DOMParser();
  const xml=async n=>{ const t=await zip.text(n); return t?P.parseFromString(t,"application/xml"):null; };
  const shared=[];
  const ss=await xml("xl/sharedStrings.xml");
  if(ss) ss.querySelectorAll("si").forEach(si=>{
    /* rich text splits one string across several <t>; join them back */
    shared.push([...si.querySelectorAll("t")].map(t=>t.textContent).join(""));
  });
  const wb=await xml("xl/workbook.xml"), rels=await xml("xl/_rels/workbook.xml.rels");
  if(!wb) throw new Error("不是有效的 xlsx 文件（缺少 workbook.xml）");
  const target={};
  if(rels) rels.querySelectorAll("Relationship").forEach(r=>{
    target[r.getAttribute("Id")]=r.getAttribute("Target").replace(/^\/?xl\//,"");
  });
  const out={};
  for(const sh of wb.querySelectorAll("sheets > sheet")){
    const name=sh.getAttribute("name");
    const rid=sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id")
            || sh.getAttribute("r:id");
    const path="xl/"+(target[rid]||("worksheets/sheet"+sh.getAttribute("sheetId")+".xml"));
    const doc=await xml(path); if(!doc) continue;
    const rows=[];
    for(const row of doc.querySelectorAll("sheetData > row")){
      const rn=+row.getAttribute("r"), cells=[];
      for(const c of row.querySelectorAll("c")){
        const ci=colIndex(c.getAttribute("r")||""), t=c.getAttribute("t");
        let v;
        if(t==="inlineStr") v=[...c.querySelectorAll("t")].map(n=>n.textContent).join("");
        else{
          const vn=c.querySelector("v"); if(!vn) continue;
          v = t==="s" ? (shared[+vn.textContent]||"") : vn.textContent;
        }
        if(ci) cells[ci]=v;
      }
      rows[rn]=cells;
    }
    out[name]=rows;
  }
  return out;
}

