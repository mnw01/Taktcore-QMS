/* 不合格处理：给共用代码（索引、空记录、同步、上传、页面切换、搜索）用的规则，格式见「公共-板块规则」。
   处理单 ncr 也算 notReport：它不是检验报告，不进首页统计、「最近的报告」、不合格日历，也不许被当空壳清掉
   （处理单的 fields 只有镜像出来的单号，按空壳判会被删）。
   hollow：这台设备用不认识它们的旧页面同步过，内容没存下来，时间却跟服务器一样，要重新下载 */
boardRules({
  types:{
    ncr:{
      /* 来源记录（检验记录表「处理」列靠它对上）和状态 */
      index(m,r){
        const t=r.ncr||{};
        m.nc={ no:t.no||"", src:t.src||"", srcId:t.srcId||"", st:t.status||"", cur:t.cur||0 };
      },
      openRec(id){ ncOpen(id); },
      viewer:true,      /* 采购 / 仓库 / 财务用观察者的个人账号填处理单，服务端也开了口子（viewerNcrWrite） */
      notReport:true, photos:true,      /* 照片：全部结案 / 作废（locked）以后才清 */
      hollow:m=>!(m.nc && m.nc.st),
      /* 只发自己做的操作，别人的（共用平板换了人登录）留在本机等他本人；他加的 / 删的文件这一轮也不碰。
         时间：手机的钟快过几天、后来校准了，当时做的操作还带着将来的时间，服务端会一直拒收 —— 按现在的时间发 */
      async push(rec){
        const ops=rec.ncOps||[], t0=Date.now(), hold=new Set();
        ops.filter(o=>!ncOpMine(o)).forEach(o=>{ NC_HELD.add(o.n||ncName(o.u)); if(o.slot) hold.add(o.slot); });
        if(!ncMayPush(rec)){
          if(rec.ncBy!=null){ NC_HELD.add(((rec.ncr||{}).log||[{}])[0].by||""); return null; }
          /* 自动开的单这台还没传上去，别的设备可能早开了同一张、已经往下走了：观察者不能代传，但要拿到最新的 */
          let full=null; try{ full=await (await api("/api/report/"+encodeURIComponent(rec.id))).json(); }catch(e){ if(!e || e.status!==404) throw e; }
          const p=full && !full.deleted && full.payload;
          if(p && p.ncr){ if(!NCCFG) await ncCfgLoad(); await patchRec(rec.id, cur=>{ ncTakeServer(cur,{ ncr:p.ncr, locked:p.locked||0, updatedAt:full.updatedAt },new Set()); }); }
          return null;
        }
        /* 排在别人的操作后面的（同一格先后做的）照发：接不上的由服务端判断。一次最多 400 条，服务端上限 500 */
        const send=ops.filter(ncOpMine).slice(0,400), sent=new Set(send.map(o=>o.id));
        rec.updatedAt=Math.max(Math.min(rec.updatedAt||0,t0),(rec.syncedAt||0)+((rec.updatedAt||0)!==(rec.syncedAt||0)?1:0));
        let res=null;      /* 服务端执行完操作回来的整张单 */
        return {
          /* 别人还没上传的操作带的文件；或者操作已经收下、文件没传完就换了人，而现在这个人动不了那一格 —— 都等本人 */
          waits(slot){
            if(hold.has(slot)) return true;
            const f=(((res||rec).ncr||{}).files||{})[slot];
            if(f && f.by && f.by!==ME() && !NCF.may((res||rec).ncr, f.key, ncMe())){ NC_HELD.add(ncName(f.by)); return true; }
            return false;
          },
          body(pay){
            if(pay.ncr && pay.ncr.at>t0) pay.ncr=Object.assign({},pay.ncr,{ at:t0 });      /* 还没到服务器的单，登记时间也不能是将来的 */
            return { ops:send.map(({u,ro,...o})=>Object.assign(o,{ at:Math.min(+o.at||0,t0) })) };
          },
          async saved(r){
            if(!r.ncr) return false;
            res=r; rec.syncedAt=r.updatedAt;
            if(!NCCFG) await ncCfgLoad();
            /* 排在别人没上传的操作后面、因此接不上的（前一个人断网做完第 2 步，这个人接着做了第 3 步）：不算没通过，
               跟文件一起留着，等前面那个传了再发 */
            const h0=ops.findIndex(o=>!ncOpMine(o));
            if(h0>=0){
              const dep=new Map(ops.slice(h0).filter(o=>ncOpMine(o)&&o.k!=="lots").map(o=>[o.id,o]));
              r.rejected=(r.rejected||[]).filter(x=>{ const o=dep.get(x.id); if(!o || !/^(no|taken|bad|eng)$/.test(x.why)) return true; sent.delete(o.id); if(o.slot) hold.add(o.slot); return false; });
            }
            /* 没通过的加文件 / 删文件：后面传照片也别再做 */
            const no=new Set((r.rejected||[]).map(x=>x.id));
            ops.forEach(o=>{ if(no.has(o.id) && (o.k==="file"||o.k==="delf")) delete rec.photoOps[o.slot]; });
            return true;
          },
          get done(){ return !!res; },
          held:ops.some(o=>!ncOpMine(o)),
          apply(cur){ ncTakeServer(cur, res, sent); },
          edited:send.length>0,
          /* 没通过的操作说一声（系统自动数批那种不说，人没做过那个动作） */
          refused(){
            const no=res ? (res.rejected||[]).filter(x=>(ops.find(o=>o.id===x.id)||{}).k!=="lots") : [];
            return no.length ? ({no:"ncno",locked:"locked",eng:"nceng",bad:"ncbad",full:"ncfull"})[["no","locked","eng","bad","full"].find(k=>no.some(x=>x.why===k))] || "nctaken" : "";
          }
        };
      },
      /* 没发出去的操作一并作废，跟着它们的文件（单上已经没有这个文件了）也不再传 */
      adopt(rec, base){
        /* 别人的（共用平板换了人登录）不是他本人在场，不能替他作废：留着等他登录 */
        const keep=(base.ncOps||[]).filter(o=>!ncOpMine(o)), ks=new Set(keep.map(o=>o.slot).filter(Boolean));
        const at=rec.updatedAt||0;      /* 这时还是服务端那一版的时间 */
        rec.ncOps=keep; if(keep.length) rec.updatedAt=Math.max(Date.now(),at+1);
        const fl=(rec.ncr||{}).files||{};
        Object.keys(rec.photoOps).forEach(sl=>{ if(!ks.has(sl) && ((rec.photoOps[sl]==="del")===!!fl[sl])) delete rec.photoOps[sl]; });
      },
      icon:()=>sideSvg("ncr"),
      find(m){
        const r=NC_ALL.find(x=>x.id===m.id), t=r && r.ncr;
        const st=t && t.status && t.status!=="open" ? ncT("st_"+t.status) : "";      /* 作废 / 关闭的标出来，跟列表的「状态」筛选同一个词 */
        return { name:ncT("ncr"), title:(m.nc||{}).no || (t ? ncNo(t) : "NCR"), st,
          day:t && t.at ? new Date(t.at) : null,      /* 开单日，不是最后修改日 */
          extra:t ? [t.model,t.where?tr(t.where):""].filter(Boolean).join(" · ") : "",
          vals:t && t.model ? [t.model] : [],
          more:t ? [t.def,t.where,t.proc,t.lot,ncDefTx(t),tr(t.where||""),tr(t.proc||""),ncProcTx(t),st] : [] };      /* 跟处理单列表的搜索同一个口径 */
      }
    },
    ncrcfg:{      /* 流程设置 */
      index(m,r){ m.cfg=r.ncrcfg?1:0; },      /* 内容在不在，给 hollow 用 */
      notReport:true, hollow:m=>!m.cfg
    }
  },
  keys:["ncr","ncrcfg"],
  open:()=>NC,
  box:"#ncr",
  badge:"#ncsync",
  clock:now=>ncSinceFix(now),
  /* 判 NG 自动开单、来料效果验证数批、侧边栏角标、开着的处理单跟上（见 ncAfterSync） */
  synced(pushed){ ncAfterSync(pushed).catch(e=>console.error("ncAfterSync", e)); },
  lost:{
    nctaken:"的这一步已由其他人处理，刚才的操作未保存，当前显示的是最新内容。",
    ncno  :"的这一步不由您负责，刚才的操作未保存，当前显示的是最新内容。",
    nceng :"的工艺处理尚未完成，不能关闭，刚才的操作未保存，当前显示的是最新内容。",
    ncbad :"填写的内容不完整，刚才的操作未保存，当前显示的是最新内容。",
    ncfull:"的操作记录已满，不能再添加评论，刚才的操作未保存。"
  },
  slot:s=>ncPaintSlot(s),
  /* 切走再回来停在哪由 enterNcr 自己管，不记 */
  screens:{ ncr:{ go:()=>enterNcr(), tabs:true, bar:()=>ncPaintBar() } },      /* bar：它的标签进过一次板块才画 */
  /* 先从本机读一遍：记录表的处理情况、侧边栏角标不用等第一轮同步，离线打开也有 */
  boot(){ ncLoadAll().then(sideSafeRender).catch(()=>{}); },
  list:".nc-lwrap",
  drawn:(v,ok)=>NC_VIEW==="list" ? !!v && ok : !v && !!$("#ncbody").firstElementChild,      /* 后一种：开着单子 / 设置 */
  fit:["#ncr .nc-lw"],
  used:rec=>!!rec.ncr      /* 还没编号、又没有车间 / 供应商的处理单，别的判据都挡不住 */
});
