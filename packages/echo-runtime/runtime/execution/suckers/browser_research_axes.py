"""Closed layouts for visible, read-only comparisons.

Only header text leaves the inventory pass. Re-check the entire shape
before extracting any data. Never apply either rule to exact-field
requests, page-order extraction, editable tables or partial previews.
"""

SHORTLIST_HEADERS = r"""
    // Some publishers use a row of ordinary cells with an explicit
    // header class, a distinct type weight and a distinct background.
    // A bold first record alone cannot establish a header.
    const styledHeading = r => {
      if(!shortlist || r.rowIndex!==0 || r.cells.length<2 ||
         r.cells.length>maxColumns || !visible(r))return false;
      const t=r.closest("table"), cells=[...r.cells];
      if(!t || t.tHead || t.tFoot || t.tBodies.length!==1 ||
         t.rows.length<3 || t.rows.length>limitRows+1 ||
         t.closest("form,[contenteditable],[aria-busy=true]") ||
         t.querySelector("table,th,button,input,textarea,select,iframe,[contenteditable]") ||
         !cells.every(c=>c.tagName==="TD" && visible(c) &&
            c.colSpan===1 && c.rowSpan===1 && !c.matches("[onclick],[role],[tabindex]") &&
            text(c).length<=100 && /[a-zA-Z\u3400-\u9fff]/.test(text(c))))return false;
      const labels=cells.map(c=>text(c).toLowerCase());
      if(new Set(labels).size!==labels.length)return false;
      // HTML exported by a spreadsheet can use numbered format classes
      // instead of th. Require a distinct header format, an unbroken
      // rectangular body and a complete numeric series below a text heading.
      const explicit=cells.every(c=>c.matches("td.th") && !c.childElementCount);
      const sheet=c=>/^xl[1-9]\d{0,4}$/.test(c.className);
      const body=[...t.rows].slice(1);
      if(!explicit){
        const styles=new Set(cells.map(c=>c.className));
        if(cells.length<3 || body.length<3 ||
           !cells.every(c=>sheet(c) && (!c.childElementCount ||
             (c.childElementCount===1 && c.firstElementChild.tagName==="FONT" &&
              !c.firstElementChild.childElementCount && visible(c.firstElementChild) &&
              !c.firstElementChild.matches("[role],[onclick],[tabindex]")))) ||
           !body.every(row=>row.cells.length===cells.length && visible(row) &&
             [...row.cells].filter(sheet).length>=2 &&
             [...row.cells].every(c=>!styles.has(c.className))) ||
           !cells.some((_,i)=>body.every(row=>
             /^(?:[0-9]{1,10}|[0-9]{1,3}(?:,[0-9]{3}){1,3})(?:\.[0-9]{1,6})?$/.test(text(row.cells[i])))))
          return false;
      }
      const style=getComputedStyle(cells[0]);
      const weight=Number(style.fontWeight), bg=style.backgroundColor;
      if(!(weight>=600) || bg==="rgba(0, 0, 0, 0)" ||
         !cells.every(c=>getComputedStyle(c).backgroundColor===bg &&
           Number(getComputedStyle(c).fontWeight)===weight))return false;
      return body.every(row=>visible(row) && row.cells.length===cells.length &&
        [...row.cells].every(c=>visible(c) && c.colSpan===1 && c.rowSpan===1 &&
         !c.matches(".th,[role=columnheader]") && Number(getComputedStyle(c).fontWeight)<weight &&
         getComputedStyle(c).backgroundColor!==bg));
    };
"""

MONTH_COLUMNS = r"""
    // In a complete calendar, the months may run horizontally. Reading
    // its axes only requires row/column labels. Refuse ambiguous initials,
    // transposed summary blocks or a guessed, abbreviated fiscal year.
    const monthGrid = t => {
      if(!shortlist || !native(t) || !t.tHead || t.tHead.rows.length!==1 ||
         t.tHead.rows[0].cells.length!==13 || t.tBodies.length!==1 || t.tFoot ||
         t.rows.length<2 || t.rows.length>maxColumns ||
         !declared(t,"aria-rowcount",t.rows.length) || !declared(t,"aria-colcount",13) ||
         t.closest("form,a,[aria-busy=true],[contenteditable],[aria-owns]") ||
         t.querySelector("table,"+roles+",input,textarea,select,iframe,script,button,a,"+
           "[hidden],[inert],[role],[tabindex],[aria-owns],[aria-hidden=true],[aria-busy=true],"+
           "[onclick],[contenteditable],[aria-rowspan],[aria-colspan],[aria-rowindex],[aria-colindex]"))return null;
      const rows=[...t.rows], head=[...rows[0].cells];
      for(const [i,r] of rows.entries()){
        if(!visible(r) || r.cells.length!==13)return null;
        for(const [j,c] of [...r.cells].entries()){
          if(!visible(c) || c.rowSpan!==1 || c.colSpan!==1 ||
             c.tagName!==(!i||!j?"TH":"TD") ||
             (c.scope && c.scope!==(!i?"col":!j?"row":"")) ||
             [...c.querySelectorAll("*")].some(n=>!visible(n)))return null;
        }
      }
      const axis=text(head[0]).toLowerCase(), months=head.slice(1).map(c=>text(c));
      const year=months.join(" ").toLowerCase();
      const english=year==="jan feb mar apr may jun jul aug sep oct nov dec" ||
        year==="january february march april may june july august september october november december";
      const chinese=year==="1月 2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月" ||
        year==="一月 二月 三月 四月 五月 六月 七月 八月 九月 十月 十一月 十二月";
      if(!(english && /^(?:metric|measure|indicator|month)$/.test(axis)) &&
         !(chinese && /^(?:指标|月份|项目)$/.test(axis)))return null;
      const body=rows.slice(1);
      const columns=[chinese?"月份":"Month",...body.map(r=>value(r.cells[0],true))];
      if(columns.some(c=>!c || c.length>100) ||
         new Set(columns.map(c=>c.toLowerCase())).size!==columns.length)return null;
      return {months,columns,body,axis:text(head[0])};
    };
"""

MEASUREMENT_COLUMNS = r"""
    // A numeric comparison can put named objects across the top. A
    // repeated noun must identify *every* object in the headings or
    // in an independent, ordered list from the very same article.
    const measurementObjects = (t,names) => {
      const prefix = s=>s.match(/^([A-Za-z]{3,24}) .+$/)?.[1] || "";
      const noun=prefix(names[0]);
      if(noun && names.every(s=>prefix(s)===noun))
        return {axis:noun,labels:names};
      const owner=n=>n.closest("article,main,section,[role=main]");
      const root=owner(t);
      if(!root || root.querySelectorAll("table,"+roles).length!==1)return null;
      const candidates=[...root.querySelectorAll("ul,ol")];
      if(candidates.length>40)return null;
      const matches=[];
      for(const list of candidates){
        if(owner(list)!==root || !visible(list) || list.children.length!==names.length ||
           list.closest("nav,aside,footer,header,form,table,[hidden],[contenteditable],[inert]") ||
           list.querySelector("a,button,ul,ol,form,[hidden],[aria-hidden=true],[role],[tabindex],"+
             "[onclick],[contenteditable],[aria-label],[aria-labelledby]"))continue;
        const labels=[];
        for(const item of list.children){
          if(!item.matches("li") || !visible(item) || text(item).length>320 ||
             norm(item.textContent)!==text(item) ||
             [...item.querySelectorAll("*")].some(e=>!e.matches("strong,b,span,em") || !visible(e)))break;
          labels.push(text(item).split(/[:：]/,1)[0].trim());
        }
        if(labels.length!==names.length) continue;
        const word=prefix(labels[0]);
        if(word && labels.every((v,i)=>v===word+" "+names[i]))
          matches.push({axis:word,labels});
        const tail=labels[0].slice(names[0].length);
        if(/^[\u3400-\u9fff]{1,4}$/.test(tail) &&
           labels.every((v,i)=>v===names[i]+tail))matches.push({axis:tail,labels});
      }
      return matches.length===1 ? matches[0] : null;
    };
    const measurementGrid = t => {
      if(!shortlist || !native(t) || !t.tHead || t.tHead.rows.length!==1 ||
         t.tBodies.length!==1 || t.tFoot || t.rows.length<3 || t.rows.length>maxColumns ||
         !declared(t,"aria-rowcount",t.rows.length) ||
         t.closest("form,a,aside,nav,footer,[contenteditable],[aria-busy=true],[aria-owns]") ||
         t.querySelector("table,"+roles+",input,textarea,select,iframe,script,button,a,svg,img,"+
           "[hidden],[inert],[role],[tabindex],[aria-label],[aria-labelledby],[aria-owns],"+
           "[aria-hidden=true],[aria-busy=true],[onclick],[contenteditable],"+
           "[aria-rowspan],[aria-colspan],[aria-rowindex],[aria-colindex]"))return null;
      const rows=[...t.rows], head=[...rows[0].cells], width=head.length;
      if(width<3 || width>maxColumns || !declared(t,"aria-colcount",width) ||
         !/^(?:feature|characteristic|metric|measure|measurement|property|indicator|指标|特征|项目)?$/i.test(text(head[0])))
        return null;
      const separated=/^(?:units?|单位)$/i.test(text(head[1])), start=separated?2:1;
      const total=/^(?:total|合计|总计)$/i.test(text(head.at(-1)));
      const end=width-(total?1:0), names=head.slice(start,end).map(c=>text(c));
      if(names.length<2 || names.some(name=>!/^(\p{L}[\p{L}\p{M} .'-]{0,49})$/u.test(name) ||
          /(?:\b(?:total|sum|all|others?|combined|average|mean|maximum|minimum|median|overall)\b|合计|总计|平均|其他)/i.test(name)) ||
          new Set(names.map(s=>s.normalize("NFKC").toLowerCase())).size!==names.length)return null;
      for(const [i,r] of rows.entries()){
        if(!visible(r) || r.cells.length!==width)return null;
        for(const [j,c] of [...r.cells].entries()){
          const part=i && !j && separated;
          if(!visible(c) || c.colSpan!==1 || c.rowSpan!==1 ||
             (!part && c.tagName!==(!i||!j?"TH":"TD")) ||
             (c.scope && c.scope!==(!i?"col":!j?"row":"")) ||
             (c.hasAttribute("data-label") && text(head[j])!==norm(c.dataset.label)) ||
             (i && j>=start && c.childElementCount) ||
             [...c.querySelectorAll("*")].some(e=>!e.matches("br,small,span,b,strong,em") ||
                (!e.matches("br") && !visible(e))))return null;
        }
      }
      const identity=measurementObjects(t,names);
      if(!identity)return null;
      const body=rows.slice(1), labels=[], columns=[identity.axis];
      let previous="", peer="";
      for(const row of body){
        const field=text(row.cells[0]), unit=separated?text(row.cells[1]):"";
        labels.push([field,unit]);
        if(!separated){
          if(!field || !/\([A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff .²³/0-9]{0,16}\)/.test(field))return null;
          columns.push(field);
        }else{
          if(!unit || !/^[A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff .²³/0-9]{0,16}$/.test(unit))return null;
          if(!field){
            // Carry a label down one blank only for an explicit unit pair.
            const pair=[peer,unit.toLowerCase()].sort().join("|");
            if(!previous || !/^(feet\|meters|feet\|metres|ft\|m|km\|mi|kilometers\|miles|kilometres\|miles|cubic km\|cubic miles|square km\|square miles|米\|英尺)$/.test(pair))
              return null;
            columns.push(previous+" ("+unit+")");
            previous=peer="";
          }else{
            previous=field;
            peer=unit.toLowerCase();
            columns.push(field+" ("+unit+")");
          }
        }
      }
      if(columns.some(s=>s.length>100) ||
         new Set(columns.map(s=>s.normalize("NFKC").toLowerCase())).size!==columns.length)return null;
      return {names,columns,body,start,total,
        axes:[head.map(c=>text(c)),identity.labels,labels]};
    };
"""

MODEL_COLUMNS = r"""
    // A blank corner is not a header. Require two emphasized model
    // names, a separate visible heading naming that exact pair, and
    // several distinct technical labels. Do not inspect body magnitudes.
    const pairedHeader = (t,head,models) => {
      if(head.length!==3 || t.rows.length<5 || t.tHead || t.caption ||
         !head.every(c=>c.tagName==="TD") ||
         norm(head[0].textContent) || head[0].hasAttribute("aria-label") ||
         head[0].querySelector(":not(div,span)") ||
         t.querySelector("th,[title],[aria-label],[aria-labelledby],[aria-describedby]") ||
         t.querySelectorAll("strong,b").length!==2 ||
         !head.slice(1).every(c=>{
           const label=c.querySelector("strong,b");
           return label && visible(label) && text(label)===text(c) &&
             norm(c.textContent)===text(c) && Number(getComputedStyle(label).fontWeight)>=600;
         }))return false;
      const container=t.closest("article,main") || document;
      const headings=[...container.querySelectorAll("h1,h2")].filter(e=>visible(e) &&
        (e.compareDocumentPosition(t)&Node.DOCUMENT_POSITION_FOLLOWING) &&
        !e.closest("nav,table,aside,footer,form,[contenteditable]") &&
        (e.closest("article,main") || document)===container);
      const title=headings.at(-1);
      if(!title || text(title).length>140 || norm(title.textContent)!==text(title))return false;
      const parts=text(title).split(/[:：?？]/,1)[0].trim().toLowerCase().split(/\s+(?:vs\.?|versus|与|对比)\s+/);
      return parts.length===2 && parts.every((s,i)=>s===models[i].toLowerCase());
    };
    // Ground a table of model IDs in a visible, numbered product list.
    // The article heading alone cannot name objects in arbitrary tables.
    const numberedModels = (table, models) => {
      const scope = n => n.closest("article,main") || document;
      const box = scope(table);
      if (table.caption || models.length<2 ||
          table.closest("aside,nav,footer,form,header") ||
          !/^top [1-9]\d? /i.test(page.title)) return null;
      const raw = [...box.querySelectorAll("h1,h2,h3")];
      if(raw.length>200) return null;
      const hs=raw.filter(h=>scope(h)===box &&
        !h.closest("table,nav,aside,footer,form,[contenteditable]") && visible(h));
      const titles=hs.filter(h=>h.tagName==="H1");
      if(titles.length!==1)return null;
      const heading=titles[0], title=text(heading);
      const plain=h=>!h.childElementCount && !h.hasAttribute("aria-label") &&
        !h.hasAttribute("aria-labelledby") && norm(h.textContent)===text(h);
      const before=(a,b)=>!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
      if(!plain(heading) || !before(heading,table) || title.length>120 ||
         page.title.split(/\s+[|—–]\s+/)[0]!==title) return null;
      const keys=models.map(s=>s.normalize("NFKC").toLowerCase());
      const numbered=[];
      for(const h of hs){
        if(h===heading) continue;
        const match=text(h).match(/^(?:\p{Extended_Pictographic}\uFE0F?\s+)?#?([1-9]\d?)[.:)]\s+(.+)$/u);
        if(!match)continue;
        const order=Number(match[1]), i=numbered.length;
        if(i>=keys.length || order!==i+1 || !before(heading,h) || !before(h,table) ||
           !plain(h) || text(h).length>140 || (i && h.tagName!==numbered[0].tagName))return null;
        const label=match[2].split(/\s+[-–—]\s+/)[0].normalize("NFKC").toLowerCase();
        const hits=keys.filter(k=>label===k || (label.endsWith(" "+k) &&
          /^[\p{L}\p{N}-]{1,24}$/u.test(label.slice(0,-k.length-1))));
        if(hits.length!==1 || hits[0]!==keys[i])return null;
        numbered.push(h);
      }
      return numbered.length===models.length ? [title,...numbered.map(n=>text(n))] : null;
    };
    const modelGrid = (t, series=false) => {
      if(!shortlist || !native(t) || t.rows.length<3 || t.rows.length>maxModelFields ||
         t.tBodies.length!==1 || t.tFoot || (t.tHead && t.tHead.rows.length!==1) ||
         (!series && t.querySelector("img")) ||
         t.closest("form,a,[aria-busy=true],[contenteditable],[aria-owns]") ||
         t.querySelector("table,"+roles+",input,select,textarea,button,iframe,script,a,svg,"+
           "[hidden],[inert],[role],[aria-owns],[aria-hidden=true],[aria-busy=true],"+
           "[onclick],[tabindex],[contenteditable],[aria-rowspan],[aria-colspan],[aria-rowindex],[aria-colindex]"))
        return null;
      const rows=[...t.rows], head=[...rows[0].cells], n=head.length;
      if(n<3 || n>maxColumns || !declared(t,"aria-rowcount",rows.length) ||
         !declared(t,"aria-colcount",n))return null;
      const axis=text(head[0]), titled=series && /^(?:产品名称|产品型号|型号|product name|model(?: name)?)$/i.test(axis);
      const chinese=/^(?:参数|技术参数|规格|规格参数|特性)$/.test(axis) ||
        (titled && /^(?:产品名称|产品型号|型号)$/.test(axis));
      const models=head.slice(1).map(c=>text(c)), paired=!axis && !series && pairedHeader(t,head,models);
      const illustrated=titled && head[0].tagName==="TH" && head.slice(1).every(c=>c.tagName==="TD");
      if(!paired && !illustrated && (!head.every(c=>c.tagName==="TH") ||
         (!titled && !chinese && !/^(?:features?|specifications?|specs?|parameters?)$/i.test(axis))))return null;
      if(series) {
        // A picture can repeat a printed model identifier but can
        // never supply one. No unmatched pictures in the body.
        const images=t.querySelectorAll("img");
        if(t.caption || head[0].childElementCount || (images.length && images.length!==n-1) ||
           t.querySelector("[onload],[onerror],[onmouseover],picture,video,object,embed"))return null;
        for(const [j,c] of head.slice(1).entries()){
          const name=c.querySelectorAll(":scope > :is(strong,b)");
          if(illustrated && (name.length!==1 || text(name[0])!==models[j]))return null;
          if(images.length){
            const img=c.querySelectorAll(":scope > img");
            if(img.length!==1 || img[0]!==images[j] || norm(img[0].alt)!==models[j] ||
               name.length!==1 || text(name[0])!==models[j])return null;
          }
        }
      }
      const unique=labels=>new Set(labels.map(s=>norm(s.normalize("NFKC")).toLowerCase())).size===labels.length;
      if(!unique(models) || models.some(s=>!s || s.length>80 ||
         !/[\p{L}]/u.test(s) || !/^[\p{L}\p{N}][\p{L}\p{N} .+_()（）/-]*$/u.test(s)))return null;
      // Require distinct product identifiers. A Description/Value table,
      // bare years and split fields are not a set of model columns.
      if(models.some(s=>/^(?:(?:year|fy|week|quarter|month|period|phase|day|group|trial|test|sample|version|q|第)\s*[\d.]+(?:[年月日周组期])?|(?:19|20)\d{2}年?)$/i.test(s)))return null;
      const family=models[0].split(" ")[0].toLowerCase();
      const shared=family.length>=3 && models.every(s=>s.toLowerCase().startsWith(family+" "));
      if(paired){
        if(!shared || !models.every(s=>/^[A-Za-z][A-Za-z0-9-]+ (?:[A-Z0-9-]+ )*[A-Z0-9-]+$/.test(s)))return null;
      }else if(!models.some(s=>/[0-9]/.test(s)) ||
         !(shared || models.every(s=>/[\p{L}]{2,}/u.test(s) && /[0-9]/.test(s))))return null;
      const body=rows.slice(1), columns=[chinese?"型号":"Model"];
      if(!body[0].cells.length)return null;
      for(const [i,r] of rows.entries()){
        if(!visible(r) || r.cells.length!==n)return null;
        for(const [j,c] of [...r.cells].entries()){
          if(!visible(c) || c.rowSpan!==1 || c.colSpan!==1 ||
             c.tagName!==(!i?paired || (illustrated && j)?"TD":"TH":!j?body[0].cells[0].tagName:"TD") ||
             (c.scope && c.scope!==(!i?"col":!j?"row":"")) ||
             [...c.querySelectorAll("*")].some(k=>!(series && k.tagName==="BR") && !visible(k)))return null;
        }
        if(i){
          const label=value(r.cells[0],true);
          if(!label || label.length>100 || !/\p{L}/u.test(label))return null;
          columns.push(label);
        }
      }
      if(paired && columns.filter(s=>/^(?:(?:screen|display) (?:size|resolution)|weight|dimensions|material|battery capacity|water resistance|storage|memory|processor|operating system|voltage|current|power|output power|frequency|connectivity)$/i.test(s)).length<3)return null;
      return unique(columns)?{models,columns,body,axis,style:[head[1].tagName,body[0].cells[0].tagName,
            !!t.querySelector("img"),!!t.tHead]}:null;
    };

    // Joining tables needs explicit scope, a single uninterrupted block and
    // exactly repeated axes. Never skip a hidden grid, caption or heading.
    const splitModels = () => {
      if(!shortlist || panel || tables.length<2 || tables.length>8 ||
         document.querySelectorAll("table,"+roles).length!==tables.length)return null;
      const parent=tables[0].parentElement;
      if(!parent || tables.some(t=>!native(t) || t.parentElement!==parent ||
          t.closest("dialog,details,aside,nav,footer,[role=tabpanel],[role=dialog],form")))return null;
      for(let i=1;i<tables.length;i++){
        let node=tables[i-1].nextSibling;
        while(node && node!==tables[i]){
          if(!(node.nodeType===Node.COMMENT_NODE ||
             (node.nodeType===Node.TEXT_NODE && !norm(node.nodeValue))))return null;
          node=node.nextSibling;
        }
        if(!node)return null;
      }
      const parts=tables.map(t=>modelGrid(t,true));
      if(parts.some(p=>!p))return null;
      const {columns,axis,style}=parts[0];
      if(columns.length<4 || parts.some(p=>p.axis!==axis ||
          JSON.stringify([p.columns,p.style])!==JSON.stringify([columns,style])))return null;
      const models=parts.flatMap(p=>p.models);
      if(models.length>=maxColumns ||
         new Set(models.map(s=>norm(s.normalize("NFKC")).toLowerCase())).size!==models.length)return null;
      return {parts,columns,models,axis,style};
    };
"""
