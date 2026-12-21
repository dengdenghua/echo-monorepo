"""Domain-independent visible lists, tables and card grids for public research."""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from .browser_research_axes import (
    MEASUREMENT_COLUMNS,
    MODEL_COLUMNS,
    MONTH_COLUMNS,
    SHORTLIST_HEADERS,
)
from .browser_research_details import DETAIL_SCOPE
from .browser_research_reference import blocked_direction, paired_titles
from .browser_research_rows import ROW_DISCLOSURE, check_fixed_header, reveal_rows
from .browser_research_tabs import TAB_SCOPE, VISIBLE_TEXT
from .research_contract import (
    MAX_MODEL_FIELDS,
    MAX_RANK_ROWS,
    MAX_SHORTLIST_ROWS,
    MAX_TABLE_COLUMNS,
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    line,
    table_row,
)

# No CSS is provided by the model. Keep navigation, controls and dataset
# candidates separate. Restrict the observation before sending anything out.
_OBSERVE = (
    "([mode,limit,rank,target,panelId,paged,panelLabel,disclosure,reveal,catalog,shortlist,directory,series,fieldCue,wide]) => {"
    "const discoveredLabel=disclosure ? null : panelLabel;"
    + VISIBLE_TEXT
    + TAB_SCOPE
    + DETAIL_SCOPE
    + f"\n  const maxColumns = {MAX_TABLE_COLUMNS};\n"
    + f"  const maxModelFields = {MAX_MODEL_FIELDS};\n"
    + f"  const limitRows = {MAX_SHORTLIST_ROWS};\n"
    + r"""
  const label = a => {
    const t=text(a), alt=norm(a.getAttribute('title'));
    return (alt && (!t || t.endsWith('...') || t.endsWith('…')) ? alt : t || norm(a.getAttribute('aria-label'))).slice(0,160)
  };
  const links=[], summaries=[], indexes=[], navigation=[];
  // A long icon directory may contain hundreds of descriptions. Only
  // promote a plain title when a specific caption pattern applies, and
  // count all competing labels. A wide two-heading index is reduced
  // locally only after every label is known. The last slot is an overflow sentinel.
  const linkLimit=wide && directory==="column" ? 961 : 300;
  const cue=fieldCue && directory==="column" ? new RegExp(fieldCue,"i") : null;
  const icons=new Map(), iconTitles=new Map();
  // Repeated "View all" actions under different sections can carry
  // identical counts. A section title can label just one sibling link.
  // Do not use an ancestor's arbitrary text, another card, or hidden copy.
  const allItems = /^(?:(?:view|show|see|browse)\s+all(?:\s+\(?[0-9]{1,5}\)?)?|(?:查看|瀏覽|檢視|浏览)全部(?:\s*[0-9]{1,5}\s*[个個项項条條]?)?)\s*[›»→>]?\s*$/i;
  const groupTitle = (a,action) => {
    if(directory!=="column"||!allItems.test(action)||a.target||
       a.hasAttribute('title')||a.hasAttribute('aria-label'))return '';
    const bar=a.parentElement;
    if(!bar?.matches('header,div,section')||bar.lastElementChild!==a||
       ![2,3].includes(bar.children.length)||!visible(bar)||
       bar.matches('[role],[onclick],[aria-label]')||
       bar.closest('form,table,nav,[role=table],[role=grid],[role=navigation]')||
       bar.querySelector('[onclick],[role],[ping],[aria-label],[aria-disabled],[disabled],[hidden],[inert],[contenteditable],button,input,iframe,select,textarea')||
       [...bar.childNodes].some(n=>n.nodeType===3&&norm(n.textContent)))return '';
    const title=bar.firstElementChild;
    // Permit a single empty icon (no text or descendants to hide)
    // before the heading and a plain, visible span inside the link.
    const safePart=n=>{
      if(!visible(n)||!text(n))return false;
      if(!n.children.length)return true;
      const el=n.firstElementChild;
      if(n.children.length!==1||!el.matches('span')||el.children.length)return false;
      if(n===title)return el.matches('[aria-hidden=true]')&&!el.childNodes.length;
      return n===a&&visible(el)&&!!text(el)&&action.includes(text(el));
    };
    if(!title.matches('h2,h3,h4')||
       (bar.children.length===3&&!bar.children[1].matches('p,small'))||
       ![...bar.children].every(safePart)||
       text(a)!==action||text(bar).length>380)return '';
    const name=text(title);
    return name.length>=2&&name.length<=60&&!/https?:|[/\\@]|www\.|[\u202a-\u202e\u2066-\u2069]/i.test(name)?name:'';
  };
  for (const a of target || (mode==="entry" && !paged) || mode==="headers" || mode==="inventory" ? [] : document.querySelectorAll('a[href]')) {
    let card="", caption="", badge="";
    if(links.length>=linkLimit) break;
    if(!visible(a) || a.hasAttribute('download') || a.closest('form')) continue;
    const textLabel=label(a), accessible=norm(a.getAttribute("aria-label"));
    // A paginator can have just a glyph on screen. Never treat an unlabelled
    // arrow or a "previous" control as an instruction to advance.
    const next=a.relList.contains("next") || /^(next( page)?|下一页|下页)\s*[>›»→]*$/i.test(accessible);
    let name=next && /^[>›»→]*$/.test(textLabel) ? "Next" : textLabel;
    // On a directory card, use its single painted heading rather than
    // concatenating the count, preview and call to action. The same
    // URL, uniqueness and destination checks still apply.
    if(!paged && !next && !accessible && !a.matches("[role],[onclick],[ping]") &&
       !a.closest("table,[role=table],[role=grid]") &&
       !a.querySelector("button,input,select,textarea,iframe,[contenteditable],[role=button]")){
      const headings=[...a.querySelectorAll("h2,h3,h4")].filter(visible);
      if(headings.length===1 && a.querySelector("p") && text(a).length<=600){
        const h=text(headings[0]);
        if(h.length>=2 && h.length<=90){
          name=h;
          if(directory)card=[text(a),...[...a.children].filter(visible).map(p=>text(p))].join(" ");
        }
      }
      // A small optional metric, one title, one plain description.
      // Restrict the two-element form to column discovery. Neither the
      // teaser nor the description may hide another control or a command.
      const children=directory ? [...a.children] : [];
      // Some cards wrap all three pieces in a layout span. Require one
      // visible, inert layout container and exactly three plain children.
      const wrapper=directory==="column" && children.length===1 &&
        children[0].matches("div,span") && children[0].children.length===3 ?
        children[0] : null;
      const parts=wrapper ? [...wrapper.children] : children;
      const short=directory==="column" && parts.length===2;
      const noLooseText=el=>[...el.childNodes].every(n=>n.nodeType!==3||!norm(n.textContent));
      // A title, short description and row count in three sibling spans.
      // Keep the literal title. The description is local evidence only, and
      // the row count is never the number of records to collect.
      const counted=directory==="column" && children.length===3 &&
        children.every(p=>p.matches("span")) &&
        /^(?:[1-9]\d{0,5} (?:rows?|records?|entries|items?)|[1-9]\d{0,5} ?[行条筆條])$/i.test(text(children[2]));
      if(counted){
        const [heading,note,count]=children;
        if(!noLooseText(a)||a.target||a.hasAttribute("title")||
           a.closest("[aria-disabled=true],[hidden],[inert],[aria-hidden=true],[contenteditable]")||
           [a,...children].some(p=>p.matches("[role],[tabindex],[title],[aria-label],[aria-labelledby],[aria-disabled],[aria-hidden],[hidden],[inert],[contenteditable]")||
             p.getAttributeNames().some(k=>k.startsWith("on")))||
           !children.every(p=>visible(p)&&!p.children.length&&text(p))||
           text(heading).length<2||text(heading).length>90||text(note).length>360||
           text(a).length>460)continue;
        name=text(heading);
        caption=text(note);
        badge=text(count);
        card=[text(a),name,caption,badge].join(" ");
      }
      // A category badge can precede the title and description. Only
      // shorten a passive table card, never an arbitrary three-part link.
      const tableBadge=directory==="column" && children.length===3 &&
        children[0].matches("span") && children[1].matches("strong") &&
        children[2].matches("span") &&
        /^(?:(?:reference|lookup|data|conversion) (?:table|chart)|参考表|对照表|数据表)$/i.test(text(children[0]));
      if(tableBadge && (a.hasAttribute("title") || a.closest("[hidden],[inert],[contenteditable],[aria-hidden=true]") ||
        [a,...children].some(p=>p.matches("[tabindex],[title],[aria-label],[aria-labelledby],[aria-hidden],[contenteditable]") ||
          p.getAttributeNames().some(k=>k.startsWith("on")))))continue;
      const form=wrapper ?
        visible(wrapper) && noLooseText(wrapper) && parts[0].matches("span,small") &&
        parts[1].matches("h2,h3,h4") && parts[2].matches("span") :
        (short || tableBadge || (parts.length===3 && parts[0].matches("small"))) &&
        parts.at(-2).matches("strong") && parts.at(-1).matches("span");
      const plainCard=form && !a.target && !a.matches("[aria-disabled=true]") &&
         parts.every(el=>visible(el)&&!el.children.length&&text(el)) &&
         noLooseText(a) && text(a).length<=420 &&
         !a.querySelector("[role],[aria-label],[aria-disabled=true],[onclick],[hidden],[inert],[aria-hidden=true]");
      if(wrapper && parts[1].matches("h2,h3,h4") && !plainCard)continue;
      // A common layout is one decorative icon and one text block
      // containing two spans. Never treat an icon as the heading or
      // discard a nested action by shortening its label.
      if(cue && short && !plainCard && !card && !a.target && !a.hasAttribute("title") &&
         noLooseText(a) && text(a).length<=420 &&
         !a.closest("form,[aria-disabled=true],[hidden],[inert],[aria-hidden=true],[contenteditable]") &&
         !a.querySelector("[role],[aria-label],[title],[tabindex],[onclick],[hidden],[inert],[ping],[aria-disabled=true]") &&
         children.every(c=>c.matches("span")&&visible(c)&&noLooseText(c)&&!c.hasAttribute("aria-hidden"))){
        const [icon,copy]=children;
        const svg=icon.firstElementChild, [heading,note]=copy.children;
        if(icon.children.length===1 && svg.matches("svg[aria-hidden=true]") &&
           !norm(icon.textContent) && svg.childElementCount>0 && svg.childElementCount<=24 &&
           [...svg.children].every(c=>c.matches("path,rect,circle,line,polyline,polygon,ellipse")&&!c.children.length) &&
           copy.children.length===2 &&
           [heading,note].every(c=>c.matches("span") && !c.children.length && visible(c) &&
             !c.hasAttribute("aria-hidden") && text(c)) &&
           text(heading).length>=2 && text(heading).length<=90 && text(note).length<=360){
          const title=text(heading), key=title.toLowerCase();
          iconTitles.set(key,(iconTitles.get(key)||0)+1);
          if(cue.test(text(note))){
            name=title;
            caption=text(note);
            card=[text(a),name,caption].join(" ");
            icons.set(name,key);
          }
        }
      }
      if(plainCard){
        const h=text(parts.at(-2));
        if(h.length>=2&&h.length<=90){
          name=h;
          // Inline siblings can concatenate words ("PurchaseTitle")
          // in innerText. Preserve both spellings for the action filter.
          card=[text(a),...parts.map(p=>text(p))].join(" ");
          caption=text(parts.at(-1));
        }
      }
    }
    // A linked section heading is a stronger directory cue than a
    // surrounding list of article teasers. Only the visible link itself
    // supplies text. Never turn an unlinked heading into a destination.
    const head=a.parentElement;
    if(directory==="column"&&!next&&!card&&head?.matches("h2,h3")&&
       head.children.length===1&&visible(head)&&text(head)===name&&
       !a.children.length&&text(a)===name&&name.length>=2&&name.length<=60&&
       !/https?:|[/\\@]|www\.|[\u202a-\u202e\u2066-\u2069]/i.test(name)&&
       // Only the label changes rank. The host revalidates the URL and
       // visits it in the same isolated page, never via target or click.
       /^(?:|_self|_blank)$/i.test(a.target)&&!a.hasAttribute('title')&&
       !a.closest('form,table,nav,[role],[onclick],[ping],[aria-label],[aria-disabled],[disabled],[hidden],[inert],[contenteditable],[aria-hidden=true]')){
      indexes.push([name,a.href,head.tagName+" "+name]);
    }
    const group=!next && groupTitle(a,name);
    if(group){
      name=group;
      card=[...a.parentElement.children].map(n=>text(n)).join(' ');
      indexes.push([name,a.href,card]);
    }
    if(paged) {
      // A table may have hundreds of cell links. Retain only controls
      // that can identify an adjacent page, never a plain number in a cell.
      if(a.closest('table,[role=table],[role=grid]') || a.relList.contains("prev") ||
          a.matches('[aria-disabled=true]') || a.closest('[hidden],[inert]')) continue;
      // On a script-free GET result a plain page number immediately
      // following its table may lack a nav wrapper. The host still requires
      // the exact path, original single filter and next page parameter.
      const bare=paged==='query' && a.previousElementSibling?.matches('table') &&
        visible(a.previousElementSibling) && !a.target && !a.hasAttribute('onclick') &&
        (!accessible || accessible===name);
      if(!/^(next( page)?|下一页|下页)\s*[>›»→]*$/i.test(name) &&
         !(/^[1-3]$/.test(name) && (bare || a.closest('nav,.pagination,.pager,[role=navigation],[aria-label*="pag" i],[aria-label*="分页"]')))) continue;
    }
    if(name && name.length<=90 && a.href.length<=800){
      links.push(card ? [name,a.href,card] : [name,a.href]);
      // On a complete directory with no matching words we can still show
      // the model a small navigation menu. Collect only visible plain links,
      // never an action, a heading next to a link, or the address itself.
      if(wide&&!next&&!card&&name.length>=2&&name.length<=60&&
         a.closest('nav,[role="navigation"]')&&!a.children.length&&text(a)===name&&
         !a.target&&!a.hasAttribute('title')&&!a.hasAttribute('role')&&
         !/https?:|[/\\@]|www\.|[\u202a-\u202e\u2066-\u2069]/i.test(name)&&
         !a.closest('form,table,button,[role=button],[role=table],[role=grid],[onclick],[ping],[aria-label][href],[aria-labelledby],[aria-disabled],[disabled],[hidden],[inert],[contenteditable],[aria-hidden=true]')&&
         !a.getAttributeNames().some(k=>k.startsWith('on'))){
        navigation.push([name,a.href,"nav "+name]);
      }
      if(card && directory==="column"){
        const notes=[...a.querySelectorAll("p")].filter(visible);
        if(!caption && notes.length===1 && !notes[0].children.length)caption=text(notes[0]);
        if(caption && caption.length<=360)summaries.push(badge ? [name,a.href,caption,badge] : [name,a.href,caption]);
      }
    }
  }
  // A later card with the same label, even one whose text was too
  // long for the ordinary menu, invalidates this shortened title.
  if(icons.size && links.length<linkLimit){
    for(const rows of [links,summaries]){
      for(let i=rows.length-1;i>=0;i--){
        const key=icons.get(rows[i][0]);
        if(key && iconTitles.get(key)!==1)rows.splice(i,1);
      }
    }
  }
  const headings=[...(panel || document).querySelectorAll('h1,h2,h3,[role=heading][aria-level="1"],[aria-current=page],nav .active,.breadcrumb .active')]
    .filter(h=>visible(h)&&
      !(paged && shortlist && h.closest("nav,.pagination,.pager") && /^[1-9]\d*$/.test(text(h)))&&!h.closest('article,li:not(.active),footer')&&
      (!h.matches('h2,h3')||(!h.closest('a')&&text(h.querySelector('a[href]'))!==text(h))))
    .map(text).filter(Boolean).slice(0,12).map(s=>s.slice(0,120));
  if(mode){
    const page={title:norm(document.title).slice(0,140),headings,links,groups:[]};
    // Some manuals use a layout table for a single strip of navigation
    // links. Neither a suggestive class alone nor a short row count is
    // enough to discard a data table.
    const linkBar = t => {
      if(t.tHead || t.caption || t.rows.length>2 ||
         !t.closest('.navheader,.navfooter,.navigation,.pagination,.pager'))return false;
      const rows = [...t.rows].filter(r=>visible(r) && r.querySelector(":scope > td"));
      if(rows.length!==1)return false;
      const cells = [...rows[0].cells].filter(c=>visible(c) && c.tagName==="TD");
      return cells.length>=2 && cells.every(c=>{
        const a=c.querySelector(':scope > a[href]');
        return a && visible(a) && text(a) && text(c)===text(a);
      });
    };
    // Older documents may wrap a page heading or an illustrated intro
    // in a one-row layout table. Size alone is never a reason to skip one.
    const layoutBlock = t => {
      if(t.tHead || t.tFoot || t.caption || t.rows.length!==1 || t.hasAttribute("role"))return false;
      const cells=[...t.rows[0].cells];
      if(!cells.every(c=>c.tagName==="TD" && c.colSpan===1 && c.rowSpan===1))return false;
      if(cells.length===1){
        return cells[0].querySelector(":scope > h1") && cells[0].querySelector(":scope > table");
      }
      if(cells.length!==2 || t.querySelector("table"))return false;
      const [art,copy] = cells;
      return !text(art) && art.querySelector("p img") && !copy.querySelector("img,input,button") &&
        copy.querySelector(":scope > p") && text(copy).length>=40;
    };
    // Select the first data table before applying size checks. Never
    // fall through from a short or malformed table to a later one.
    // Read complete, non-editable ARIA tables in DOM order. Indices and
    // counts describe the logical table, not merely a virtualized viewport.
    // Never synthesize missing fields or consume offscreen substitute text.
    const roles = '[role=table],[role=grid],[role=treegrid]';
    const native = t => t.tagName==="TABLE";
    const roleOf = node => node.getAttribute("role");
    const declared = (node,attr,expected) =>
      !node.hasAttribute(attr) || node.getAttribute(attr)===String(expected);
    const roleCells = t => {
      const grid=roleOf(t)==="grid";
      if(roleOf(t)==="treegrid" || (grid && t.getAttribute("aria-readonly")!=="true") ||
        t.closest('[aria-busy=true],[contenteditable=true],[aria-owns]') ||
        t.querySelector('table,'+roles+',input,textarea,select,iframe,[contenteditable],'+
          '[aria-busy=true],[aria-readonly=false],[aria-owns]'))return null;
      const rows=[...t.querySelectorAll('[role=row]')];
      if(rows.length<2 || rows.length>301 || !declared(t,'aria-rowcount',rows.length))return null;
      const cols=rows[0].children.length;
      if(cols<1 || cols>maxColumns || !declared(t,'aria-colcount',cols))return null;
      const matrix=[];
      for(const [i,r] of rows.entries()){
        const parent=r.parentElement;
        if(parent!==t && (roleOf(parent)!=="rowgroup" || parent.parentElement!==t))return null;
        if(!visible(r) || !declared(r,'aria-rowindex',i+1) || !declared(r,'aria-colindex',1) ||
          r.children.length!==cols)return null;
        const cells=[...r.children];
        for(const [j,c] of cells.entries()){
          const expected=i===0 ? 'columnheader' : grid ? 'gridcell' : 'cell';
          if(roleOf(c)!==expected && !(i && !j && roleOf(c)==="rowheader"))return null;
          if(!visible(c) || !declared(c,'aria-colindex',j+1) || !declared(c,'aria-rowindex',i+1) ||
            !declared(c,'aria-rowspan',1) || !declared(c,'aria-colspan',1) ||
            c.querySelector('[role=row],[role=columnheader],[role=cell],[role=gridcell],[role=rowheader]'))return null;
        }
        matrix.push(cells);
      }
      return matrix;
    };
    // A split view may put the page's only titled data grid in an
    // aside alongside a map. Require its own adjacent title. A separate
    // page title must name the first column, not an unrelated topic.
    const standaloneGrid = t => {
      if(!shortlist || panel || !native(t) || !t.tHead || t.tHead.rows.length!==1 ||
         t.tBodies.length!==1 || t.tFoot || t.querySelector("input,button,textarea,select,iframe,[contenteditable]") ||
         t.closest("nav,footer,header,form,dialog,[role=dialog],[role=banner],[contenteditable]")) return false;
      const h=t.previousElementSibling, box=t.closest("aside");
      if(!box || !h?.matches("h1") || !visible(h) || !text(h) || text(h).length>70 ||
         h.querySelector("a,button,input,select,[role=button],[contenteditable]") ||
         box.closest("aside aside") ||
         document.querySelectorAll("table,"+roles).length!==1) return false;
      const cells=[...t.tHead.rows[0].cells];
      const titles=[...document.querySelectorAll("h1")].filter(n=>n!==h);
      if(titles.length){
        const [title]=titles;
        if(titles.length!==1 || !visible(title) || !cells.length ||
           title.closest("aside,nav,footer,form,dialog,a,button,[role=dialog],[role=banner],[role=navigation],[role=button],[contenteditable]") ||
           (title.closest("header") && !title.matches("main > header > h1")) ||
           title.querySelector("a,button,input,select,[role=button],[contenteditable]") ||
           !(title.compareDocumentPosition(h)&Node.DOCUMENT_POSITION_FOLLOWING) ||
           text(title).toLowerCase()!==text(cells[0]).toLowerCase()) return false;
      }
      return cells.length>=3 && cells.length<=maxColumns && cells.every(c=>
        c.tagName==="TH" && visible(c) && text(c) && c.colSpan===1 && c.rowSpan===1);
    };
    // Some plain exports omit </thead>, leaving every TD in the header.
    // Only support a two-heading lookup on a complete, rectangular text
    // table. Keep the original DOM and all competing tables in the ballot.
    const headData=new Set();
    const legacyLookup=!rank && !shortlist && !panel && !series &&
      ((target?.[0]==="column" && target[4]===true) ||
       (mode==="inventory" && directory==="lookup"));
    let invalidHead=false;
    const plainHeadRows = t => {
      if(t.children.length!==1 || t.tHead.rows.length>301 ||
         t.closest("form,[inert],[aria-busy=true],[contenteditable]"))return false;
      const head=t.tHead, top=head.rows[0], width=top.cells.length;
      if(width<2 || width>maxColumns || !visible(head) ||
         head.children.length!==head.rows.length || !declared(t,"aria-rowcount",head.rows.length) ||
         !declared(t,"aria-colcount",width))return false;
      const plain=n=>{
        if(!visible(n)||n.matches("[role],[headers],[aria-label],[aria-labelledby],[aria-describedby],"+
          "[aria-rowindex],[aria-colindex],[aria-busy=true],[aria-hidden=true],"+
          "[aria-colspan],[aria-rowspan],[title],[abbr],[contenteditable],[onclick],[tabindex]"))return false;
        return ["::before","::after"].every(p=>
          ['normal','none','""'].includes(getComputedStyle(n,p).content));
      };
      if(!plain(t) || !plain(head))return false;
      const labels=new Set();
      for(const row of head.rows){
        if(row.cells.length!==width || row.children.length!==width || !plain(row))return false;
        let filled=false;
        for(const c of row.cells){
          if(c.tagName!==(row===top?"TH":"TD") || c.childElementCount || c.colSpan!==1 ||
             c.rowSpan!==1 || (c.scope && (row!==top || c.scope!=="col")) || !plain(c))return false;
          const s=text(c);
          if(s!==norm(c.textContent) || s.length>(row===top?100:600))return false;
          if(row===top){
            if(!s || labels.has(s.toLowerCase()))return false;
            labels.add(s.toLowerCase());
          }
          if(s)filled=true;
        }
        if(!filled)return false;
      }
      return true;
    };
    const headBody = t => {
      if(!legacyLookup || !t.tHead || t.tBodies.length || t.tHead.rows.length<2 ||
         !t.tHead.querySelector(":scope > tr > td"))return false;
      if(target){
        const titles=new Set([...t.tHead.rows[0].cells].filter(visible).map(c=>text(c).toLowerCase()));
        if(![target[1],...target[2]].every(s=>titles.has(s.toLowerCase())))return false;
      }
      if(!plainHeadRows(t)){
        // A competing but malformed match must not make another table unique.
        if(target)invalidHead=true;
        return false;
      }
      headData.add(t);
      return true;
    };
    const tables=[...(panel || document).querySelectorAll("table,"+roles)].filter(t=>
      (!panel || t.closest(disclosure?'details':'[role=tabpanel]')===panel) &&
      visible(t) && !t.closest("nav,footer,[role=navigation],[role=presentation]") &&
      (!t.closest("aside") || t.closest("main aside,article aside,[role=main] aside") || standaloneGrid(t)) &&
      (!native(t) || (!linkBar(t) && !layoutBlock(t) &&
        (headBody(t) || [...t.tBodies].some(b=>
          [...b.rows].some(r=>visible(r) && r.querySelector(":scope > td")))))));
    if(invalidHead)return {ambiguousTable:true};
    // A short source/date attribution is document metadata, but never
    // skip a regular key/value table for having too few records. Require
    // both a labelled attribution and a dated value before a headed table.
    const attribution = t => {
      if(t.rows.length!==2 || t.tHead || t.tFoot || t.caption || t.hasAttribute("role") ||
         t.querySelector("table,th,[role],input,button,textarea,select,iframe,[contenteditable]"))return false;
      const rows=[...t.rows];
      if(rows.some(r=>!visible(r) || r.cells.length!==2 ||
        [...r.cells].some(c=>!visible(c)||c.colSpan!==1||c.rowSpan!==1||!text(c))))return false;
      const labels=rows.map(r=>text(r.cells[0]).replace(/[:：]$/,"").trim());
      const dated=labels.findIndex(s=>/^(?:date|published|last updated|日期|发布日期|更新日期)$/i.test(s));
      return dated>=0 && /^(?:source|data source|author|来源|数据源|作者)$/i.test(labels[1-dated]) &&
        /(?:^|\D)\d{4}(?:\D|$)/.test(text(rows[dated].cells[1])) &&
        text(rows[dated].cells[1]).length<=48 && text(rows[1-dated].cells[1]).length<=250;
    };
    if(!panel && tables.length>1 && native(tables[0]) && native(tables[1]) &&
       attribution(tables[0]) && tables[1].tHead &&
       [...tables[1].tHead.rows].some(r=>visible(r) && r.cells.length>=2))
      tables.shift();
    if(panel && target?.[0]==="tab" && tables.length>1)return {ambiguousTable:true};
    if(!tables.length && target)return {missingTable:true};
    if(!tables.length || (mode==="unique" && tables.length!==1))return page;
    // Page-order requests read only the prefix. A ranking must include
    // every visible row of this page or signal that the scan was incomplete.
    const data=[], leading=[];
"""
    + SHORTLIST_HEADERS
    + r"""
    const explicitHeader = r => {
      if(styledHeading(r))return true;
      const cells=[...r.cells].filter(visible);
      return cells.length>=2 && cells.every(c=>{
        if (c.getAttribute("role")==="columnheader") return !!text(c);
        const label=c.querySelector("strong,b");
        return label && visible(label) && text(c) && text(c)===text(label) && !c.querySelector("a,button,input");
      });
    };
    // Ignore a banner only inside an explicit header section with one
    // full-width title above one complete set of leaf labels. A general
    // multi-level header requires a different representation.
    const columnRow = t => {
      if(headData.has(t))return t.rows[0];
      const rows=[...t.tHead.rows].filter(visible);
      if(rows.length===1)return rows[0];
      if(rows.length!==2 || rows[0].cells.length!==1)return null;
      const title=rows[0].cells[0], leaf=[...rows[1].cells];
      if(!visible(title) || !text(title) || title.rowSpan!==1 || leaf.length<2 ||
         title.colSpan!==leaf.length || title.querySelector("input,textarea,select,iframe,[contenteditable]") ||
         leaf.some(c=>!visible(c)||c.colSpan!==1||c.rowSpan!==1||!text(c)))return null;
      return rows[1];
    };
    // With a third-party stylesheet blocked, both a desktop heading and
    // its mobile abbreviation can be visible. Never guess from the label
    // alone. Only collapse an explicit sibling variant of the same class,
    // with no extra text, at desktop width. Never rewrite data cells.
    const headingText = cell => {
      const raw=text(cell);
      if(innerWidth < 1024 || !raw || raw.length>100)return raw;
      const variants=[...cell.querySelectorAll("span")];
      if(variants.length!==2 || variants.some(s=>s.childElementCount || !visible(s)))return raw;
      const [full,short]=variants;
      if(full.parentElement!==short.parentElement || full.parentElement.childElementCount!==2)
        return raw;
      const long=text(full),abbr=text(short);
      if(!/^[A-Za-z]{2,}\.$/.test(abbr) || !/^[A-Za-z]+$/.test(long) ||
         abbr.length>=long.length || !long.toLowerCase().startsWith(abbr.slice(0,-1).toLowerCase()) ||
         (raw!==long+abbr && raw!==long+" "+abbr))return raw;
      const paired=[...full.classList].some(c=>
          c.length<=128 && ["-mobile","--mobile","_mobile"].some(end=>short.classList.contains(c+end)));
      return paired ? long : raw;
    };
    const value=(c,head=false)=>{
      if((!head && c instanceof HTMLTableCellElement && c.colSpan!==1) || c.querySelector("input,textarea,select,iframe,[contenteditable=true]"))return null;
      const plain=head ? headingText(c) : text(c);
      // A numeric row key can end with a separate "more details" button.
      // Never trim an ellipsis from data or read a number from an attribute.
      if(!head && !rank && c.tagName==="TH" && !c.cellIndex &&
         /^[+−-]?\d+(?:\.\d+)?\s*⋯$/.test(plain) && c.querySelector("button")){
        const b=c.lastChild;
        if(c.rowSpan!==1 || c.childNodes.length!==2 || c.firstChild.nodeType!==3 ||
           b.nodeType!==1 || !b.matches('button[type="button"][aria-label]:is([aria-haspopup=dialog],[aria-haspopup=menu])') ||
           b.matches('[role],[aria-labelledby],[disabled],[aria-disabled=true],[aria-expanded=true]') ||
           b.childElementCount || !visible(b) || text(b)!=="⋯")return null;
        const key=norm(c.firstChild.nodeValue);
        const note=norm(b.getAttribute("aria-label"));
        if(!/^[+−-]?\d+(?:\.\d+)?$/.test(key) ||
           plain.replace(/\s+/g,"")!==key+"⋯" ||
           !note.endsWith(" "+key) || !/^[A-Za-z\u3400-\u9fff ]{2,48}$/.test(note.slice(0,-key.length-1)))return null;
        return key;
      }
      // innerText drops superscript formatting. Never turn a numeric
      // power into an unrelated integer by concatenating its digits.
      const marks=[...c.querySelectorAll("sup")].filter(visible);
      if(shortlist && rank && !head && /^[$£€¥￥][0-9,]+\.[0-9]{2}\[[1-9][0-9]{0,2}\]$/.test(plain)){
        // Do not infer a price citation from square brackets alone.
        // Require a single visible, linked superscript. Never open it.
        const mark=marks[0], link=mark?.firstElementChild;
        if(marks.length!==1 || mark.parentElement!==c || mark!==c.lastElementChild ||
           mark.childElementCount!==1 || !link?.matches('a[href^="#"]') ||
           !/^#[a-zA-Z][a-zA-Z0-9:_.-]{0,80}$/.test(link.getAttribute("href")) ||
           !visible(link) || text(mark)!==text(link) || !/^\[[1-9][0-9]{0,2}\]$/.test(text(link)) ||
           !plain.endsWith(text(mark)) || norm(mark.previousSibling?.textContent)!==plain.slice(0,-text(mark).length))return null;
      }
      // Brackets already delimit a footnote, including linked citations
      // after percentages. Keep the marker in the cell as displayed.
      if(marks.length && marks.every(m=>/^\[[^\[\]]{1,32}\]$/.test(text(m))))return plain;
      if(marks.length && /^[+−-]?\d/.test(plain)){
        const e=text(marks[0]);
        const base=plain.slice(0,-e.length).trim();
        if(marks.length!==1 || !e || !plain.endsWith(e) ||
           norm(marks[0].previousSibling?.textContent)!==base || !/^[+−-]?\d{1,4}$/.test(e) ||
           !/^[+−-]?\d+(?:\.\d+)?$/.test(base))return null;
        return base+"^"+e.replace("−","-");
      }
      return plain;
    };
    // Some exported tables start the only tbody with two all-th rows.
    // An empty spanning parent is just spacing. Each position underneath
    // it still needs a distinct, visible, unmerged leaf. Keep this separate
    // from the older thead grammar, which also permits mixed stubs.
    const bodyGroups = t => !t.tHead && t.rows.length>=2 &&
      t.rows[0].cells.length<=maxColumns && t.rows[1].cells.length<=maxColumns &&
      [...t.rows[0].cells].some(c=>c.tagName==="TH" && c.colSpan>1) &&
      [...t.rows[1].cells].some(c=>c.tagName==="TH");
    const groupedTitles = t => {
      const body=bodyGroups(t);
      if(!body && (!t.tHead || t.tHead.rows.length!==2))return null;
      if(body && (t.tBodies.length!==1 || t.tFoot || t.rows.length<3 ||
         t.rows.length>limitRows+2 || t.querySelector("table,[role=grid],[role=table]") ||
         t.closest("form,[hidden],[inert],[aria-hidden=true],[contenteditable]")))return null;
      const top=t.rows[0],bottom=t.rows[1];
      if(!visible(top)||!visible(bottom)||top.cells.length<2)return null;
      const parents=[...top.cells], children=[...bottom.cells];
      if(body){
        const plain=(c,tier)=>c.tagName==="TH" && c.rowSpan===1 &&
          (!c.scope || c.scope===tier) &&
          !c.closest("[hidden],[inert],[aria-hidden=true],[contenteditable]") &&
          !c.matches("[aria-label],[aria-labelledby],[role],[headers],[title],[abbr]") &&
          !c.childElementCount && !c.textContent.includes('·') && norm(c.textContent)===text(c);
        if(!parents.every(c=>plain(c,c.colSpan>1?"colgroup":"col")) ||
           !children.every(c=>plain(c,"col")) ||
           !parents.some(c=>c.colSpan>1 && text(c)) ||
           ![...t.rows].slice(2).every(r=>visible(r) && r.cells.length===children.length &&
             !r.closest("[hidden],[inert],[aria-hidden=true]") &&
             [...r.cells].every(c=>c.tagName==="TD" && c.rowSpan===1 && c.colSpan===1 &&
               visible(c) && !c.matches("[aria-colspan],[aria-rowspan],[aria-hidden=true],[headers],[role],[inert]"))))return null;
      }
      const heading=c=>c.tagName==="TH" || c.getAttribute("role")==="columnheader";
      const good=c=>visible(c) && !c.querySelector("input,textarea,select,iframe,[contenteditable]") &&
        !c.hasAttribute("aria-colspan") && !c.hasAttribute("aria-rowspan");
      if(children.length<2||children.length>maxColumns||parents.length>maxColumns||
        !parents.some(c=>c.colSpan>1 && c.rowSpan===1)||
        !parents.every(good)||!children.every(c=>good(c)&&heading(c)&&c.colSpan===1&&c.rowSpan===1))
        return null;
      const titles=[];
      let index=0;
      for(const cell of parents){
        const label=value(cell,true);
        if(label===null || (label && !heading(cell)) || cell.colSpan+titles.length>maxColumns)return null;
        if(cell.rowSpan===2){
          if(cell.colSpan!==1 || !label)return null;
          titles.push(label);
          continue;
        }
        if(cell.rowSpan!==1 || (!body && !label && cell.colSpan!==1))return null;
        for(let k=0;k<cell.colSpan;k++){
          if(index>=children.length)return null;
          const leaf=value(children[index++],true);
          if(!leaf)return null;
          const name=label ? label+" · "+leaf : leaf;
          if(name.length>100)return null;
          titles.push(name);
        }
      }
      if(body && new Set(titles.map(h=>h.toLowerCase())).size!==titles.length)return null;
      return index===children.length ? titles : null;
    };
"""
    + MONTH_COLUMNS
    + MEASUREMENT_COLUMNS
    + MODEL_COLUMNS
    + r"""
    let table=tables[0];
    const joined=series && splitModels();
    if(series && !joined)return {modelTablesMismatch:true};
    if(joined){
      if(mode==="inventory"){
        const option={id:1,columns:joined.columns,caption:"",
          model_columns:[joined.axis,...joined.models],model_style:joined.style,
          model_widths:joined.parts.map(p=>p.models.length)};
        return JSON.stringify(option).length>6500 ? {catalogOverflow:true} :
          {title:page.title,options:[option]};
      }
      if(!rank || mode!=="column" || target?.[0]!=="column" ||
         target[1]!==joined.columns[0] || target[3] || !target[2]?.length ||
         !target[2].every(n=>joined.columns.includes(n)))return {modelTablesMismatch:true};
    }
    if(!series && (mode==="inventory" || (target && target[0]!=="tab"))){
      // Re-bind a literal on every observation. A stale ordinal is never
      // authority to use another table after a re-render or interruption.
      // Dense reports can have many instances of one detail table below a
      // unique summary. Keep every candidate (including duplicate matches)
      // in the proof. Never offer an enlarged ordinal list to the model.
      const dense = tables.length>32;
      const joint = target?.[4]===true && target[0]==="column" && target[2]?.length===1;
      const byFields = mode==="inventory" || joint ||
        (mode==="column" && rank && target?.[2]?.length);
      if(dense && (!byFields || tables.length>96))return {catalogOverflow:true};
      const cleanLabel = n => {
        if(!n || !visible(n) || n.querySelector("input,textarea,select,iframe,[contenteditable=true]"))return "";
        const s=n.tagName==="CAPTION" ? text(n) : headingText(n);
        return s.length<=100 ? s : "";
      };
      const describe = (t,i) => {
        if(!native(t)){
          const heads=t.querySelector('[role=row]');
          const columns=heads ? [...heads.children].filter(c=>roleOf(c)==="columnheader").map(cleanLabel) : [];
          return {id:i+1,caption:"",columns};
        }
        const measurements=measurementGrid(t);
        if(measurements)return {id:i+1,caption:cleanLabel(t.caption),columns:measurements.columns,
          measurement_columns:measurements.names,measurement_axes:measurements.axes};
        const calendar=monthGrid(t);
        if(calendar)return {id:i+1,caption:cleanLabel(t.caption),columns:calendar.columns,
          month_columns:[calendar.axis,...calendar.months]};
        const grid=modelGrid(t);
        if(grid){
          const list=mode==="inventory" && numberedModels(t,grid.models);
          return {id:i+1,caption:cleanLabel(t.caption),columns:grid.columns,
            model_columns:[grid.axis,...grid.models],...(list ? {model_list:list} : {})};
        }
        const grouped=groupedTitles(t);
        if(grouped)return {id:i+1,caption:cleanLabel(t.caption),columns:grouped,
          ...(bodyGroups(t) ? {body_groups:true} : {})};
        if(bodyGroups(t))return {id:i+1,caption:cleanLabel(t.caption),columns:[]};
        const first=t.tHead ? columnRow(t) : [...t.rows].find(visible);
        const header=first && (first.parentElement===t.tHead ||
          !first.querySelector(":scope > td") || explicitHeader(first));
        const columns=header ? [...first.cells].filter(visible).flatMap(c=>
          Array(Math.min(c.colSpan,33)).fill(cleanLabel(c))) : [];
        return {id:i+1, caption:cleanLabel(t.caption), columns};
      };
      const options=tables.map(describe);
      if(mode==="inventory" || target?.[3]){
        // A visible semantic heading may define the scope of a data table.
        // Never borrow a heading from a different article or from a cell.
        const owner = e => e.closest("article,main,[role=main],section,dialog") || document;
        const scopes = [...(panel || document).querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")]
          .filter(h=>visible(h) && (!h.closest("table,[role=table],[role=grid],nav,footer,aside,form") ||
            (h.matches("h1") && tables.length===1 && tables[0].previousElementSibling===h && standaloneGrid(tables[0]))));
        if(scopes.length>400)return {catalogOverflow:true};
        const nearest = t => {
          const block=owner(t);
          const local=scopes.filter(h=>owner(h)===block &&
            !h.contains(t) && (h.compareDocumentPosition(t)&Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
          if(local || !shortlist || block===document || !block.matches("section"))return local;
          // A title may be immediately outside one semantic section.
          // Only that sibling can lend its title. Never search up through
          // arbitrary wrappers, across skipped text or past a second table.
          const heading=block.previousElementSibling;
          if(!heading || !heading.matches("h2,h3,h4,h5,h6") || !scopes.includes(heading) ||
             block.matches("[aria-label],[aria-labelledby],[role],[hidden],[aria-hidden=true],[inert]") ||
             block.closest("form,nav,footer,aside,dialog,[contenteditable],[inert]") ||
             block.querySelector("h1,h2,h3,h4,h5,h6,[role=heading],section,article,main,[role=main],dialog") ||
             block.querySelectorAll("table,[role=table],[role=grid]").length!==1 ||
             heading.closest("a,button,[role=button],[contenteditable]"))return;
          for(let n=heading.nextSibling;n && n!==block;n=n.nextSibling)
            if(n.nodeType===Node.TEXT_NODE && n.textContent.trim())return;
          return heading;
        };
        const attached=tables.map(nearest);
        const count = new Map();
        if(shortlist)for(const h of scopes){
          // A page title may repeat a single section title. It cannot
          // compete with that section if it owns no table. Two actual
          // sections or a title with its own table are still ambiguous.
          const name=text(h).toLowerCase();
          if(h.matches("h1") && !attached.includes(h) &&
             scopes.filter(x=>x.matches("h1")).length===1 &&
             scopes.some(x=>x.matches("h2") && text(x).toLowerCase()===name &&
                (h.compareDocumentPosition(x)&Node.DOCUMENT_POSITION_FOLLOWING)))continue;
          count.set(name,(count.get(name)||0)+1);
        }
        for(const o of options){
          const heading=attached[o.id-1];
          const label=heading && !heading.querySelector("input,button,select,textarea,[contenteditable]") ? text(heading) : "";
          if(label && label.length<=70 && (!shortlist || count.get(label.toLowerCase())===1))
            o.section=label;
        }
        // Some tables share both a heading and a caption. In an
        // explicit two-column clarification only, recognize a consecutive
        // series of <p><strong>label</strong></p><div><table> pairs.
        // Keep the full common scope in the catalogue on every replay.
        if(directory==="lookup" || (target?.[3] && target?.[4])){
          const blocked="a,button,form,input,nav,footer,aside,[contenteditable],[inert],[hidden],[role],[aria-hidden=true],[aria-label],[aria-labelledby],[onclick],[tabindex]";
          const bare=e=>[...e.childNodes].every(n=>n.nodeType!==3||!norm(n.textContent));
          const adjacent=(a,b)=>{
            if(!a || !b || a.nextElementSibling!==b)return false;
            for(let n=a.nextSibling;n && n!==b;n=n.nextSibling)
              if(n.nodeType===3 && norm(n.textContent))return false;
            return true;
          };
          const under=new Map();
          for(const [i,h] of attached.entries()){
            if(!h || !options[i].section)continue;
            if(!under.has(h))under.set(h,[]);
            under.get(h).push(i);
          }
          for(const [h,ids] of under){
            if(ids.length<2 || ids.length>5 || h.closest(blocked))continue;
            const names=[], lead=options[ids[0]];
            let previous=null;
            for(const i of ids){
              const t=tables[i], box=t.parentElement, p=box.previousElementSibling;
              const strong=p?.firstElementChild;
              if(!native(t) || !box.matches("div") || box.parentElement!==h.parentElement ||
                 box.children.length!==1 || !bare(box) || !visible(box) || box.closest(blocked) ||
                 !p?.matches("p") || p.children.length!==1 || !bare(p) || !visible(p) ||
                 !strong?.matches("strong") || strong.children.length || !visible(strong) ||
                 strong.closest(blocked) || !adjacent(p,box) || (previous && !adjacent(previous,p)) ||
                 options[i].caption!==lead.caption ||
                 JSON.stringify(options[i].columns)!==JSON.stringify(lead.columns))break;
              const name=text(strong);
              if(name.length<2 || name.length>70 || name!==text(p))break;
              names.push(name);
              previous=box;
            }
            if(names.length!==ids.length || new Set(names.map(n=>n.toLowerCase())).size!==ids.length)continue;
            for(const [k,i] of ids.entries()){
              options[i].shared_section=options[i].section;
              options[i].section=names[k];
            }
          }
        }
      }
      const size = JSON.stringify(options).length;
      // An explicit pair can be resolved against a larger *local* catalogue.
      // Every heading of every table participates. Never truncate at a first hit.
      const narrow = joint && (dense || size>6500);
      if((dense && new Set(options.map(d=>JSON.stringify(d.columns))).size>32) ||
         options.some(d=>d.columns.length>(d.model_columns?maxModelFields:32)) ||
         size>(narrow ? 32000 : 6500))
        return {catalogOverflow:true};
      if(mode==="inventory"){
        if(shortlist)for(const [i,t] of tables.entries()){
          const h=t.previousElementSibling, box=t.nextElementSibling;
          if(!native(t) || !h || !h.matches("h2,h3,h4") || !visible(h) ||
             !box || !visible(box) || !box.matches("p,div") || box.children.length!==1)continue;
          const a=box.firstElementChild;
          if(!a.matches("a[href]") || !visible(a) || text(box)!==text(a) ||
             !/^(?:(?:view|see|show) all [a-z ]{2,35}|查看全部[\u3400-\u9fff]{1,12})$/i.test(text(a)))continue;
          options[i].partial=true;
          if(!a.matches("[download],[onclick],[ping]") && !a.closest("form,[contenteditable]") &&
             cleanLabel(h) && a.href.length<=800)options[i].preview=[cleanLabel(h),a.href];
        }
        // A table heading alone cannot establish a vertical datum. Only
        // collect self-contained measurement notes, never values or URLs.
        const t=tables.length===1 && tables[0];
        const owner=t && native(t) && t.closest("article,main");
        // When the page identifies products by model, a repeated label
        // can invalidate a whole result. Send only counts, with no names,
        // values or links, and never treat deduplication as permission to
        // choose a representative. The actual read still checks every cell.
        if(shortlist && t && native(t) && !options[0].partial && !t.tFoot &&
           (options[0].section || options[0].caption) && !t.closest("form,aside,header,footer,nav") &&
           t.rows.length>=3 && t.rows.length<=limitRows+1 && t.tBodies.length===1 &&
           (!t.tHead || t.tHead.rows.length===1) && visible(t.rows[0]) &&
           !t.querySelector("table,[role=grid],[role=table]")){
          const fields=options[0].columns;
          const modelFirst=/^(?:model|product name)$/i.test(fields[0]);
          if(fields.length>=3 && fields.length<=maxColumns && t.rows[0].cells.length===fields.length &&
             [...t.rows[0].cells].every(c=>visible(c) && c.colSpan===1 && c.rowSpan===1) &&
             (modelFirst || (/^(brand|manufacturer|make)$/i.test(fields[0]) && /^model$/i.test(fields[1])) ||
               (/^(?:排名|名次|序号)$/.test(fields[0]) && /^品牌\s*[/／]\s*型号$/.test(fields[1])))){
            const rows=[...t.rows].slice(1), keys=new Set();
            const complete=rows.every(r=>{
              const c=r.cells[modelFirst?0:1];
              if(!visible(r) || r.parentElement!==t.tBodies[0] || r.cells.length!==fields.length ||
                 !c || !visible(c) || c.rowSpan!==1 || c.colSpan!==1 ||
                 !visible(r.cells[0]) || r.cells[0].colSpan!==1 || r.cells[0].rowSpan!==1 ||
                 c.closest("[hidden],[inert],[aria-hidden=true],[contenteditable]") ||
                 c.querySelector("input,button,textarea,select,iframe,[contenteditable]"))return false;
              const key=text(c);
              if(!key || key.length>180 || /^[-–—]$/.test(key) ||
                 (modelFirst && /^(?:n\/?a|unknown|none|tbd|total|subtotal|other|miscellaneous)$/i.test(key)))return false;
              keys.add(modelFirst?key.normalize("NFKC").toLowerCase():key.toLowerCase());
              return true;
            });
            if(complete)options[0].product_keys=[rows.length,keys.size];
          }
        }
        if(shortlist && owner && options[0].columns.some(h=>/^(height|高度)\s*[(（](m|米)[)）]$/i.test(h)) &&
           !t.closest("aside,form,nav,footer,header") &&
           [...owner.querySelectorAll("table,[role=table],[role=grid]")].filter(visible).length===1){
          const paragraphs=owner.querySelectorAll("p");
          const candidates=[];
          if(paragraphs.length<=200)for(const p of paragraphs){
            if(p.closest("article,main")!==owner || !visible(p) ||
               p.closest("aside,form,nav,footer,header,table,[contenteditable]"))continue;
            const s=text(p);
            if(!/^(?:(?:data|source|method|measurement|definition)s?\s*:|(?:all )?heights?\s|高度|(?:数据|来源|测量方法)[：:])/i.test(s))continue;
            if(!/height|elevation|altitude|sea level|vertical|海拔|高度|海平面/i.test(s))continue;
            if(!(p.compareDocumentPosition(t)&Node.DOCUMENT_POSITION_FOLLOWING) ||
               p.querySelector("button,script,input,select,[hidden],[aria-hidden=true]") ||
               norm(p.textContent)!==s || s.length>220){candidates.push("");break;}
            candidates.push(s);
          }
          if(candidates.length===1 && candidates[0])options[0].measurement=candidates[0];
        }
        return {options,title:page.title,headings};
      }
      // CSS text-transform can change the case of a visible heading.
      // Never let a case-only duplicate disambiguate by table order.
      const same=s=>s.toLowerCase()===target[1].toLowerCase();
      let matches=options.filter(o=>target[0]==="column" ?
        o.columns.some(same) : same(o.caption));
      if(target[3]){
        const section=target[3].toLowerCase();
        if(shortlist && options.filter(o=>o.section?.toLowerCase()===section).length!==1)
          return {ambiguousTable:true};
        matches=matches.filter(o=>o.section?.toLowerCase()===section);
      }
      if((matches.length>1 || target[4]) && target[0]==="column" && target[2]?.length){
        // Sorting and filtering may break a tie. In an explicit two-column
        // request a table missing either field never qualifies, even alone.
        const covers=(o,name)=>o.columns.filter(c=>c.toLowerCase()===name.toLowerCase()).length;
        const full=matches.filter(o=>target[2].every(name=>covers(o,name)>0));
        if(full.length===1 && target[2].some(name=>covers(full[0],name)!==1))
          return {ambiguousTable:true};
        if(full.length || target[4])matches=full;
      }
      if(matches.length!==1 || (target[0]==="column" &&
        matches[0].columns.filter(same).length!==1))
        return {ambiguousTable:matches.length>0, missingTable:matches.length===0,
          matchingTables:matches.length};
      if(mode==="options"){
        // Id 1 belongs to this short menu only. Use the actual DOM position
        // from the new match on each read, including checkpoint replay.
        const offered=narrow ? [{...matches[0],id:1}] : options;
        return JSON.stringify(offered).length>6500 ? {catalogOverflow:true} : {options:offered};
      }
      table=tables[matches[0].id-1];
    }
    if(table.closest('[aria-busy=true]') || table.querySelector("table,"+roles))return page;
    const finish = (values,titles,hasHeader) => {
      if(shortlist && values.reduce((n,row)=>n+row.join(" ").length,0)>400000)return {overflow:true};
      const size=values[0].length;
      if(!size || size>(page.modelColumns?maxModelFields:maxColumns) ||
        titles.length!==size || titles.some(h=>h===null||h.length>100) ||
        values.some(row=>row.length!==size || row.some(v=>v===null||v.length>600)||
          !row.some(Boolean)||row.join(" ").length>1400))return page;
      page.columns=mode==="headers" ? titles.filter(Boolean) : titles.map((v,i)=>v || "Column "+(i+1));
      page.hasHeader=hasHeader && titles.some(Boolean);
      // A leading card and a table captioned "Places 2–10" are not a
      // complete table. Use explicit positions, never a bare numeric
      // range (years, prices) or the first value of a global rank column.
      if(shortlist && !page.modelColumns && !page.monthColumns){
        const previous=table.previousElementSibling;
        const markers=[table.caption];
        if(previous?.matches('h1,h2,h3,h4,h5,h6,p,figcaption,[role=heading]'))
          markers.push(previous);
        const pos=titles.findIndex(s=>/^(?:#|no\.?|rank|ranking|place|position|排名|名次)$/i.test(s));
        for(const node of markers){
          if(!node || !visible(node))continue;
          const name=text(node);
          if(name.length>240)continue;
          const range=name.match(/\b(?:positions?|places?|ranks?)\s*#?(\d{1,6})\s*(?:to|through|[-–—])\s*#?(\d{1,6})\b/i) ||
            name.match(/第\s*(\d{1,6})\s*(?:名|位)?\s*(?:至|到|[-–—~～])\s*第?\s*(\d{1,6})\s*(?:名|位)/);
          const top=pos<0 ? null : (name.match(/^\s*Top\s+([1-9]\d{0,4})\b/i) ||
            name.match(/前\s*([1-9]\d{0,4})\s*(?:名|位)/));
          if(!range && !top)continue;
          if(range && +range[1]!==1)page.partialRanking=true;
          page.rankedPlaces=Math.max(page.rankedPlaces||0,range?+range[2]:+top[1]);
          if(pos>=0 && values.every(row=>/^#?[1-9]\d{0,5}\.?$/.test(row[pos])) &&
             !values.some(row=>/^#?1\.?$/.test(row[pos])))page.partialRanking=true;
        }
      }
      page.cells=values;
"""
    + ROW_DISCLOSURE
    + r"""
      return page;
    };
    if(joined){
      page.modelColumns=true;
      const values=joined.parts.flatMap(g=>
        g.models.map((m,j)=>[m,...g.body.map(r=>value(r.cells[j+1]))]));
      return finish(values,joined.columns,true);
    }
    const grid=modelGrid(table);
    if(grid){
      if(!rank || mode!=="column" || target?.[1]!==grid.columns[0])return page;
      page.modelColumns=true;
      const values=grid.models.map((m,j)=>[m,...grid.body.map(r=>value(r.cells[j+1]))]);
      return finish(values,grid.columns,true);
    }
    const measurements=measurementGrid(table);
    if(measurements){
      const {columns,names,body,start,total,axes}=measurements;
      if(!rank || mode!=="column" || target?.[1]!==columns[0])return page;
      const aggregate=total ? body.map(r=>value(r.cells[r.cells.length-1])) : [];
      if(aggregate.some(s=>s===null || s.length>100))return page;
      page.measurementProof=[axes,aggregate];
      return finish(names.map((m,j)=>[m,...body.map(r=>value(r.cells[start+j]))]),columns,true);
    }
    const calendar=monthGrid(table);
    if(calendar){
      if(!rank || mode!=="column" || target?.[1]!==calendar.columns[0])return page;
      page.monthColumns=true;
      const values=calendar.months.map((m,j)=>[m,...calendar.body.map(r=>value(r.cells[j+1]))]);
      return finish(values,calendar.columns,true);
    }
    if(!native(table)){
      const matrix=roleCells(table);
      if(!matrix)return page;
      const titles=matrix[0].map(c=>value(c,true));
      const values=matrix.slice(1,limit+1).map(row=>row.map(c=>value(c)));
      if(rank && values.length!==matrix.length-1)return {overflow:true};
      return finish(values,titles,true);
    }
    let formatted=false;
    if(headData.has(table))data.push(...[...table.rows].slice(1,limit+1));
    rows: for(const section of table.tBodies){
      for(const row of section.rows){
        if(!visible(row))continue;
        if ((rank || target || mode==="headers") && !table.tHead && !data.length && !leading.length &&
            row.querySelector(":scope > td") && explicitHeader(row)) {
          leading.push(row);
          formatted=true;
          continue;
        }
        if(formatted && !data.length && explicitHeader(row))return page;
        if(row.querySelector(":scope > td"))data.push(row);
        else if(!data.length)leading.push(row);
        if (rank && data.length>limit) return {overflow:true};
        if(!rank && data.length>=limit)break rows;
      }
    }
    if(!data.length)return page;
    const grouped=groupedTitles(table);
    if(bodyGroups(table) && (!grouped || leading.length!==2))return page;
    const header=grouped ? [table.rows[1]] : table.tHead ? [columnRow(table)] : leading;
    if(table.tHead && !header[0])return page;
    if(header.length>1 || ((rank || mode==="headers") && !header.length))return page;
    if (rank && table.hasAttribute("aria-rowcount") &&
        Number(table.getAttribute("aria-rowcount")) !== data.length + (grouped ? 2 : header.length)) return page;

    // Reserve the position of a purely decorative, explicitly aria-hidden
    // bar. This is an empty value only when the entire column has the same
    // non-text geometry under a visible header. Never import hidden text.
    const decorative=c=>{
      if(!c.matches('td[aria-hidden="true"]')||c.rowSpan!==1||c.colSpan!==1||
         !c.getClientRects().length||c.childElementCount!==1||c.textContent.trim())return false;
      const child=c.firstElementChild;
      if(!child.matches('span,div')||child.childElementCount)return false;
      return [c,child].every(n=>{
        if(n.matches('[hidden],[inert],[title],[aria-label],[aria-labelledby],[aria-describedby],[role],[tabindex],[onclick],[contenteditable]'))return false;
        const style=getComputedStyle(n);
        if(style.display==='none'||style.visibility!=='visible'||style.opacity==='0')return false;
        return ['::before','::after'].every(p=>['normal','none','""'].includes(getComputedStyle(n,p).content));
      });
    };
    const slots=new Set();
    if(rank && header.length===1 && !grouped && header[0].cells.length>=3 &&
       [...header[0].cells].every(c=>visible(c)&&c.colSpan===1&&c.rowSpan===1&&text(c)) &&
       data.every(r=>r.cells.length===header[0].cells.length)){
      for(const [i,c] of [...data[0].cells].entries()){
        if(decorative(c)&&data.every(r=>decorative(r.cells[i])))slots.add(i);
      }
    }
    // A plain absence notice may span the last two unrelated columns.
    // Keep the shared text under both headings. Never expand a quantity,
    // a link, or anything in the identity, ranking or filter columns.
    const notices=[];
    if(shortlist && rank && mode==="column" && data.some(r=>[...r.cells].some(c=>c.colSpan!==1))){
      if(!target || !target[2]?.length || grouped || slots.size ||
         !table.tHead || table.tHead.rows.length!==1 ||
         table.tBodies.length!==1 || table.tFoot || data.length!==table.tBodies[0].rows.length ||
         !data.some(r=>[...r.cells].every(c=>c.colSpan===1)))return page;
      const head=[...table.tHead.rows[0].cells];
      if(head.length<4 || head.some(c=>!visible(c)||c.colSpan!==1||c.rowSpan!==1||!value(c,true)))return page;
      const names=head.map(c=>value(c,true).toLowerCase());
      if(new Set(names).size!==names.length || [target[1],...target[2]].some(k=>{
        const pos=names.indexOf(k.toLowerCase());return pos<0 || pos>=names.length-2;
      }))return page;
      for(const [i,r] of data.entries()){
        const cells=[...r.cells], last=cells.at(-1);
        if(!last || cells.some(c=>!visible(c)||c.rowSpan!==1) ||
            cells.slice(0,-1).some(c=>c.colSpan!==1))return page;
        if(last.colSpan===1 && cells.length===head.length)continue;
        if(cells.length!==head.length-1 || last.colSpan!==2 || last.tagName!=="TD" ||
           !last.matches('td[colspan="2"]') || last.childElementCount ||
           last.matches('[role],[onclick],[title],[aria-label],[aria-labelledby],[contenteditable],[tabindex]') ||
           text(last)!==norm(last.textContent) ||
           !/^(?:not (?:published|available|listed|in the catalog(?:ue)?)(?: yet)?|n\/a|暂无(?:数据)?|尚未公布)$/i.test(text(last)))return page;
        notices.push(i);
      }
      page.sharedNotes=notices;
    }
    const values=[];
    let through=-1, group="", width=0;
    for(const [i,row] of data.entries()){
      const cells=[...row.cells].filter(c=>visible(c)||slots.has(c.cellIndex));
      const line=cells.map(c=>slots.has(c.cellIndex)?"":value(c));
      if(notices.length && cells.at(-1).colSpan===2){
        const status=text(cells.at(-1));
        line.splice(-1,1,status,status);
      }
      if(i<=through){
        if(cells.length!==width-1 || cells.some(c=>c.rowSpan!==1))return page;
        line.unshift(group);
      }else if(cells.some(c=>c.rowSpan!==1)){
        // Only an unambiguous left-hand group label is repeated. Verify
        // its entire physical span, including rows beyond a requested prefix.
        const span=cells[0].rowSpan;
        if(rank || !header.length || !line[0] || span<2 || span>300 || cells.length<2 ||
           cells.slice(1).some(c=>c.rowSpan!==1))return page;
        const section=row.parentElement.rows;
        width=cells.length;
        if(row.sectionRowIndex+span>section.length)return page;
        for(let j=1;j<span;j++){
          const follower=section[row.sectionRowIndex+j];
          if(!visible(follower) || !follower.querySelector(":scope > td") ||
             follower.cells.length!==width-1 ||
             [...follower.cells].some(c=>!visible(c)||c.colSpan!==1||c.rowSpan!==1))return page;
        }
        through=i+span-1;
        group=line[0];
      }
      values.push(line);
    }
    const size=values[0].length;
    if(grouped){
      if(data.some(r=>[...r.cells].some(c=>!visible(c)||c.rowSpan!==1)))return page;
      return finish(values,grouped,true);
    }
    // A shared column label covers each of its logical positions. Never
    // duplicate a value in the body or infer data from hidden positions.
    const titles=[];
    if(header.length){
      const heads=[...header[0].cells].filter(visible);
      const merged=heads.some(c=>c.colSpan!==1);
      if(merged && (!table.tHead || heads.length<2 || heads.length!==header[0].cells.length ||
         data.some(r=>[...r.cells].some(c=>!visible(c)||c.rowSpan!==1))))return page;
      for(const c of heads){
        if(c.rowSpan!==1 || c.colSpan+titles.length>maxColumns)return page;
        const heading=value(c,true);
        if(heading===null || (!heading && c.colSpan!==1))return page;
        titles.push(...Array(c.colSpan).fill(heading));
      }
    }else titles.push(...Array(size).fill(""));
    if(shortlist && rank && mode==="column" && target && header.length && !slots.size &&
       !document.querySelector("base[href]")){
      // An ordinal is not an identity. Accept only a complete column of
      // visible, distinct, canonical IDs under a single same-origin path.
      // These links are never opened, added to the card list or sent to a model.
      const k=titles.indexOf(target[1]), ids=new Set();
      let prefix="",idMode="";
      // A nested /collection/parent/item/ path may identify namesakes
      // only when the adjacent visible text maps bijectively to the
      // parent throughout a complete table. No URL is opened or inferred.
      const parents=new Map(),places=new Map(),pairs=new Set();
      const full=table.tBodies.length===1 && data.length===table.tBodies[0].rows.length;
      // Editions with the same title can be distinguished for a runtime
      // comparison only with BOTH a visible year and separate record links.
      // The last component is opaque: it is not a release date or a label.
      const editions=new Map(), years=titles[k+1];
      const works=full && /^(?:film|movie|title|片名|影片|电影)$/i.test(target[1]) &&
        /^(?:(?:release )?year|年份|上映年份)$/i.test(years) &&
        titles.indexOf(years)===titles.lastIndexOf(years) && target[2]?.length===1 &&
        /^(?:runtime|running time|片长|影片时长)$/i.test(target[2][0]);
      if(k>=0 && titles.lastIndexOf(target[1])===k)for(const [i,row] of data.entries()){
        const c=row.cells[k];
        if(!c || !visible(c) || row.cells.length!==titles.length ||
            c.querySelectorAll("a").length!==1)break;
        const a=c.querySelector("a[href]");
        if(!a || !visible(a) || a.matches("[download],[onclick],[ping],[role],[target]") ||
           c.closest("form,[inert],[aria-hidden=true]") ||
           a.querySelector("img,svg,button") ||
           !text(a) || (values[i][k]!==text(a) &&
               values[i][k]?.replace(/^\d{1,4}\.\s+/,"")!==text(a)))break;
        const href=a.getAttribute("href");
        if(a.origin!==location.origin || a.pathname!==href)break;
        const numeric=href.match(/^((?:\/[a-zA-Z][\w-]{0,39}){1,4})\/([1-9][0-9]{0,14})$/);
        const linked=full && href.length<=200 &&
          href.match(/^\/([a-z][a-z0-9-]{0,39})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/);
        let path,id;
        if(numeric && (!idMode || idMode==="number")){
          idMode="number";
          path=numeric[1]; id=numeric[2];
        }else if(linked && (!idMode || idMode==="group")){
          const group=row.cells[k+1], title=titles[k+1];
          if(!group || !visible(group) || group.rowSpan!==1 || group.colSpan!==1 ||
             c.rowSpan!==1 || c.colSpan!==1 || a.childElementCount || text(a)!==values[i][k] ||
             !title || titles.indexOf(title)!==titles.lastIndexOf(title) ||
             target[2]?.some(v=>v.toLowerCase()===title.toLowerCase()) ||
             group.querySelector("a,button,[role],[hidden],input,[onclick]") ||
             group.matches("[onclick],[title],[aria-label],[aria-labelledby]"))break;
          const name=text(group).toLowerCase(), parent=linked[2];
          const pair=JSON.stringify([name,values[i][k].toLowerCase()]);
          if(name.length>100 || !/\p{L}/u.test(name) || text(group)!==values[i][k+1] ||
             pairs.has(pair) || (parents.has(name)&&parents.get(name)!==parent) ||
             (places.has(parent)&&places.get(parent)!==name))break;
          idMode="group"; path="/"+linked[1]+"/"; id=parent+"/"+linked[3]+"/";
          pairs.add(pair); parents.set(name,parent); places.set(parent,name);
        }else if(works && (!idMode || idMode==="work") && href.length<=200){
          const entry=href.match(/^\/([a-z][a-z0-9-]{0,39})\/(([a-z0-9]+(?:-[a-z0-9]+)*)-[a-z0-9]+)\/$/);
          const y=row.cells[k+1], year=values[i][k+1], name=values[i][k].toLowerCase();
          const unsafe="[role],[onclick],[contenteditable],[hidden],[inert],[title],[aria-hidden],[aria-label],[aria-labelledby]";
          if(!entry || !y || !visible(y) || y.childElementCount || y.rowSpan!==1 || y.colSpan!==1 ||
             y.matches(unsafe) || text(y)!==year || !/^[1-9][0-9]{3}$/.test(year) ||
             c.rowSpan!==1 || c.colSpan!==1 || c.matches(unsafe) || a.matches(unsafe) ||
             c.childElementCount!==1 || a.parentElement!==c || a.childElementCount ||
             text(a)!==values[i][k] || !/\p{L}/u.test(name))break;
          const pair=JSON.stringify([name,year]);
          if(pairs.has(pair) || (editions.has(name) && editions.get(name)!==entry[3]))break;
          idMode="work"; path="/"+entry[1]+"/"; id=entry[2]+"/";
          pairs.add(pair); editions.set(name,entry[3]);
        }else break;
        if((prefix && path!==prefix) || ids.has(id))break;
        prefix=path; ids.add(id);
      }
      if(ids.size && ids.size===values.length &&
         (idMode==="number" || (idMode==="work" && editions.size<values.length) ||
          (idMode==="group" && parents.size>=2 && parents.size<values.length)))page.identities=[prefix,...ids];
    }
    return finish(values,titles,header.length>0);
  }
  const detailTarget=(node,nameLink,title)=>{
    if(!nameLink || !visible(nameLink) || nameLink.closest('form,button,[role=button],dialog,[contenteditable]') ||
       nameLink.matches('[download],[onclick],[ping]') || !nameLink.hasAttribute('href') ||
       !nameLink.getAttribute('href').trim() || title.length>120 ||
       document.querySelector('base[href]'))return '';
    const shown=text(nameLink), full=norm(nameLink.getAttribute('title'));
    // Only an explicit, visible prefix ending in an ellipsis may use
    // the longer text of the same anchor. Never use image alt text alone.
    if(!shown || (title!==shown && (!/(\.\.\.|…)$/.test(shown) ||
       title!==full || !shown.replace(/(\.\.\.|…)$/,'').trim() ||
       !title.startsWith(shown.replace(/(\.\.\.|…)$/,'').trim()))))return '';
    const links=[...node.querySelectorAll('a[href]')].filter(a=>visible(a) && text(a));
    if(links.some(a=>a!==nameLink && (label(a)===title ||
       a.matches('h1 a,h2 a,h3 a,h4 a,h5 a,h6 a,[role=heading] a'))))return '';
    const raw=nameLink.getAttribute('href');
    if(/[\\\x00-\x1f]|%25|%2f|%5c|%00/i.test(raw))return '';
    const url=nameLink.href;
    return url && url.length<=360 ? url : '';
  };
  const result=[];
  const omitted='nav,aside,header,footer,[role=navigation],script,style,form';
  const candidates=[...document.querySelectorAll('main,article,ol,ul,dl,tbody,section,div,[role=list],[role=rowgroup],[role=table],[role=grid]')].slice(0,1800);
  for(const parent of candidates){
    if(result.length>=32)break;
    if(parent.children.length<1 || parent.closest(omitted+', [aria-busy="true"]'))continue;
    const buckets=new Map();
    for(const child of parent.children){
      if(!child.matches('li,article,tr,div,section,p,dd,blockquote,[role=listitem],[role=row]'))continue;
      const semantic=child.matches('tr,li,article,dd,blockquote,[role=listitem],[role=row]');
      const cls=[...child.classList].find(s=>!/^(odd|even|first|last|active|selected|is-.+)$/.test(s));
      const key=child.tagName + ':' + (semantic ? child.getAttribute('role')||'' : cls||'');
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(child);
    }
    for(const children of buckets.values()){
      if(children.length>160 ||
        (children.length===1 && !children[0].matches('article,tr,li,[role=listitem],[role=row]')))continue;
      const rows=[], details=[];
      let incomplete=false;
      for(const node of children){
        if((node.tagName==='TR' || node.matches('[role=row]')) &&
          !node.querySelector('td,[role=cell],[role=gridcell]'))continue;
        if (!visible(node)||node.matches(omitted))continue;
        if(node.querySelector('input,textarea,[contenteditable=true],iframe')){
          if(catalog){incomplete=true;break;}
          continue;
        }
        const cells=node.matches('[role=row]') ? [...node.querySelectorAll('[role=cell],[role=gridcell]')].filter(visible) : [];
        const raw=cells.length?cells.map(text).join('\t'):(node.innerText||'').trim(), detail=norm(raw);
        if(detail.length>1400){incomplete=true;break;}
        if(detail.length<2)continue;
        const nameLink=node.querySelector('h1 a,h2 a,h3 a,h4 a,h5 a,h6 a,[role=heading] a,a[title]');
        let title=nameLink && visible(nameLink) ? label(nameLink) : '';
        if(!title){
          const first=node.firstElementChild;
          const lead=first&&visible(first)&&first.matches('blockquote,q,cite,span')&&text(first);
          title=lead&&lead.length>24&&detail.startsWith(lead)?lead:norm(raw.split(/[\r\n\t]/)[0]);
        }
        if(!title){
          if(catalog){incomplete=true;break;}
          continue;
        }
        if(catalog)details.push(detailTarget(node,nameLink,title));
        rows.push([title.slice(0,240),detail]);
      }
      if(!incomplete && rows.length)result.push({kind:children[0].matches('[role=row]')?'TR':children[0].tagName,rows,details});
    }
  }
  return {title:norm(document.title).slice(0,140),headings,links,summaries,indexes,navigation,groups:result};
}"""
)

_MONEY = re.compile(
    r"(?<![a-zA-Z])(?P<unit>US\$|USD|GBP|EUR|CNY|RMB|JPY|[£€$￥¥])\s*(?P<price>\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,10}(?:\.\d{1,2})?)(?![\d,.])",
    re.I,
)
# A bare dollar or yen/yuan sign is not proof of a particular ISO currency.
_UNITS = {"US$": "USD", "£": "GBP", "€": "EUR", "RMB": "CNY"}


@dataclass(frozen=True)
class PageData:
    title: str
    headings: tuple[str, ...]
    links: tuple[tuple[str, str], ...]
    groups: tuple[tuple[tuple[str, str], ...], ...]
    tags: tuple[str, ...] = ()
    columns: tuple[str, ...] = ()
    cells: tuple[tuple[str, ...], ...] = ()
    has_header: bool = False
    card_links: tuple[tuple[str, ...], ...] | None = None
    identity_proof: str = ""
    month_columns: bool = False
    model_columns: bool = False
    shared_notes: tuple[int, ...] = ()
    measurement_proof: str = ""
    rank_page: int = 0
    rank_landing: str = ""
    directory_cues: tuple[tuple[str, str, str], ...] = ()
    directory_indexes: tuple[tuple[str, str, str], ...] = ()
    joint_cues: tuple[tuple[str, str, str], ...] = ()


def _check_target(result: dict[str, Any]) -> None:
    if result.get("modelTablesMismatch"):
        raise ResearchStop("model_tables_mismatch", "needs_user_takeover")
    if result.get("invalidTab"):
        raise ResearchStop("tab_target_changed", "verification_failed")
    if result.get("catalogOverflow"):
        raise ResearchStop("table_catalog_limit", "needs_user_takeover")
    if result.get("ambiguousTable"):
        raise ResearchStop(
            "ambiguous_table_target",
            "needs_user_takeover",
            matching_tables=result.get("matchingTables", 0),
        )


def _locator(
    target: tuple[str, str] | None, required: tuple[str, ...], *, joint: bool = False
) -> tuple[Any, ...] | None:
    if joint:
        if (
            not target
            or target[0] != "column"
            or len(required) != 2
            or required[0] != target[1]
            or not required[1]
            or required[1].casefold() == target[1].casefold()
        ):
            raise ResearchStop("table_target_changed", "verification_failed")
        # Fourth slot is the optional section, fifth requires both labels.
        return (*target, required[1:], "", True)
    if not target or target[0] != "column":
        return target
    extra = tuple(s for s in required if s and s.lower() != target[1].lower())
    return (*target, extra) if extra else target


def _panel_args(page: Any, target: tuple[str, str] | None, *, inventory: bool = False) -> list[Any]:
    tab = getattr(page, "_echo_discovered_tab", None)
    if tab is None:
        return []
    if (target is None and not inventory and tab.disclosure != "first") or (
        target and (target[0] not in ("column", "caption") or tab.disclosure == "first")
    ):
        raise ResearchStop("tab_target_changed", "verification_failed")
    return [tab.panel_id, False, tab.label, tab.disclosure]


def detached_section(page: Any, section: str) -> bool:
    """An isolated callout is not the title of a table in the surrounding article."""
    if not section:
        return False
    return bool(
        page.evaluate(
            "wanted => {"
            + VISIBLE_TEXT
            + """
          const titles=[...document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")].filter(h=>
            visible(h) && text(h).toLowerCase()===wanted.toLowerCase());
          if(titles.length!==1)return false;
          const box=titles[0].closest("aside"), owner=box?.closest("article,main,[role=main]");
          const grids="table,[role=table],[role=grid]";
          return !!owner && !box.closest("nav,footer,header,form,dialog,[role=dialog]") &&
            !box.querySelector(grids) && [...owner.querySelectorAll(grids)].some(t=>
              visible(t) && !t.closest("aside,nav,header,footer,form,dialog,[role=dialog]"));
        }""",
            section,
        )
    )


def hint_headings(page: Any) -> list[dict[str, Any]]:
    """Header text only. No paths, cell values, hidden annotations or inferred units."""
    args = (
        """() => {"""
        + VISIBLE_TEXT
        + r"""
      const tables=[...document.querySelectorAll("table")].filter(visible);
      if(tables.length>32)return [];
      const clean = c => {
        if(c.tagName!=="TH" || c.colSpan!==1 || c.rowSpan!==1 || !visible(c) ||
            c.querySelector("a,form,input,textarea,select,iframe,[contenteditable]"))return "";
        const nodes=c.querySelectorAll("*");
        if(nodes.length>24 || [...nodes].some(n=>{
          if(!n.textContent.trim())return false;
          const s=getComputedStyle(n), r=n.getBoundingClientRect();
          return !visible(n) || s.clip!=="auto" || s.clipPath!=="none" ||
            r.width<=1 || r.height<=1 || parseFloat(s.fontSize)<6;
        }))return "";
        const v=text(c);
        return v.length<=64 ? v : "";
      };
      return tables.map(t=>{
        const first=t.tHead ? t.tHead.rows[0] : t.rows[0];
        if(!first || !visible(first) || first.cells.length>23 ||
           (t.tHead && t.tHead.rows.length!==1) || t.closest("form,[aria-busy=true]"))return {columns:[]};
        return {columns:[...first.cells].map(clean)};
      });
    }"""
    )
    return list(page.evaluate(args))


def visible_headings(page: Any, *, lookup: bool = False) -> tuple[list[dict[str, Any]], str]:
    """Return headings and optional structural evidence, never raw body cells."""
    if getattr(page, "_echo_cards", False):
        from .browser_public_cards import read_cards

        return read_cards(page).inventory()
    args = ["inventory", 1, False, None, *_panel_args(page, None, inventory=True)]
    if lookup:
        args = [*args, *([None] * (11 - len(args))), "lookup"]
    elif getattr(page, "_echo_shortlist", False):
        args = [*args, *([None] * (10 - len(args))), True]
        if getattr(page, "_echo_model_tables", False):
            args.extend([None, True])
        if getattr(page, "_echo_ranking_pages", False):
            args[5] = True
    result = page.evaluate(_OBSERVE, args)
    _check_target(result)
    for entry in result.get("options", []):
        if getattr(page, "_echo_shortlist", False) and result.get("title"):
            # Keep the document title separate. Joining it with a heading
            # could manufacture a multi-word subject across a boundary.
            entry["page_title"] = line(result["title"], 140)
        if listing := entry.pop("model_list", None):
            # Never put the product descriptions into a planning prompt.
            # Recheck the title and every linked heading on resume.
            entry["model_list_digest"] = fingerprint(listing)
            entry["model_title"] = listing[0]
        if preview := entry.get("preview"):
            entry["preview"] = [preview[0], fingerprint(preview[1])]
        if note := entry.pop("measurement", None):
            from .shortlist_evidence import sea_level_definition

            if sea_level_definition(note):
                entry["sea_level"] = fingerprint(note)
    context = " ".join([result.get("title", ""), *result.get("headings", [])[:2]])
    return list(result.get("options", [])), line(context, 225)


def table_options(
    page: Any, target: tuple[str, str], *, required: tuple[str, ...] = (), joint: bool = False
) -> list[dict[str, Any]]:
    """Expose only bounded visible headings and captions for a table decision."""
    args = [
        "options",
        1,
        False,
        _locator(target, required, joint=joint),
        *_panel_args(page, target),
    ]
    result = page.evaluate(_OBSERVE, args)
    _check_target(result)
    return list(result.get("options", []))


# A local search index for a card's own visible description. The model
# gets titles only. A unit helps order exploration, never verifies a column.
_CARD_UNITS = (
    ("mm", "millimeter", "millimetre", "毫米"),
    ("cm", "centimeter", "centimetre", "厘米"),
    ("m", "meter", "metre", "米"),
    ("km", "kilometer", "kilometre", "千米", "公里"),
    ("mi", "mile", "英里"),
    ("in", "inch", "inches", "英寸"),
    ("ft", "foot", "feet", "英尺"),
    ("g", "gram", "克"),
    ("kg", "kilogram", "公斤", "千克"),
    ("lb", "lbs", "pound", "磅"),
    ("oz", "ounce", "盎司"),
    ("ml", "milliliter", "millilitre", "毫升"),
    ("l", "liter", "litre", "升"),
    ("ms", "millisecond", "毫秒"),
    ("s", "sec", "second", "秒"),
    ("min", "minute", "分钟"),
    ("h", "hr", "hour", "小时"),
    ("w", "watt", "瓦特"),
    ("kwh", "kilowatt-hour", "千瓦时"),
)


def _caption_pattern(fields: tuple[str, ...]) -> str:
    """An internal expression shared by the DOM filter and the final check."""
    patterns = []
    for field in fields:
        if re.fullmatch(r"[A-Z]{3,5}", field):
            # The phrase must be consecutive whole words inside one
            # description. Do not complete it from a title or a sibling.
            initials = r"\s+".join(c + r"[a-z]{1,23}" for c in field)
            patterns.append(rf"\b(?:{initials}|{field})\b")
        elif value := re.fullmatch(r"px\s*@\s*([1-9]\d{1,3})(?:\s*dpi)?", field, re.I | re.ASCII):
            # A card for a specific pixel density must not imply a
            # different setting. Accept an explicitly adjustable one.
            patterns.append(rf"\b(?:px|pixels?)\s+(?:at|for)\s+(?:{value[1]}\s*|any\s+)dpi\b")
    return "|".join(patterns)


def _caption_digest(summary: str, count: list[str]) -> str:
    # A change in the displayed size of a collection invalidates its cue.
    # Keep the badge out of the column-matching text.
    return fingerprint([summary, *count]) if count else fingerprint(summary)


def _field_preview(
    fields: tuple[str, ...],
    previews: list[list[str]],
    links: tuple[tuple[str, str], ...],
) -> tuple[tuple[str, str, str], ...]:
    """Prefer a complete expanded initialism or resolution over a unit hit.

    Only use one unambiguous caption. Several possible expansions or
    settings fall through to the original candidate comparison. Nothing
    here supplies a field value, a table decision, a link or an action.
    """
    pattern = _caption_pattern(fields)
    if not pattern:
        return ()
    rx = re.compile(pattern, re.I | re.ASCII)
    allowed = set(links)
    picks = {
        (title, href, _caption_digest(summary, count))
        for title, href, summary, *count in previews
        if (title, href) in allowed and _plain_summary(summary) and rx.search(summary)
    }
    return tuple(picks) if len(picks) == 1 else ()


def _plain_summary(summary: str) -> bool:
    return 0 < len(summary) <= 360 and not re.search(
        r"(?i)https?://|www\.|@|[\x00-\x1f\u202a-\u202e\u2066-\u2069]", summary
    )


def _shared_caption(
    column: str | tuple[str, ...],
    previews: list[list[str]],
    cues: tuple[tuple[str, str, str], ...],
) -> tuple[tuple[str, str, str], ...]:
    """A single caption is stronger than two partial matches on unrelated cards."""
    if not cues or not isinstance(column, tuple) or len(column) != 2:
        return ()
    # Match both complete names independently in the very same printed
    # description. Unit matches and related names do not suffice.
    choices = set(cues)
    joint = []
    for title, href, description, *count in previews:
        if not _plain_summary(description):
            continue
        cue = (title, href, _caption_digest(description, count))
        if cue in choices and paired_titles([description], column):
            joint.append(cue)
    return tuple(dict.fromkeys(joint))


def _card_suggestions(
    column: str | tuple[str, ...], previews: list[list[str]], links: tuple[tuple[str, str], ...]
) -> tuple[tuple[str, str, str], ...]:
    if not column or not previews:
        return ()
    if isinstance(column, tuple):
        if prominent := _field_preview(column, previews, links):
            return prominent
        # Either user-specified field can narrow the menu. Always recheck
        # the same visible caption before the visit and on replay.
        return tuple(
            dict.fromkeys(
                cue for name in column for cue in _card_suggestions(name, previews, links)
            )
        )

    field = column.strip().casefold()
    unit = re.search(r"(?:\(([^()]+)\)|（([^（）]+)）|\[([^\[\]]+)\])$", field)
    names: set[str] = set()
    # A degree symbol qualifies a temperature without conflating it with
    # an unrelated letter or a different scale. Keep header matching exact.
    if degree := re.search(r"°\s*([cf])(?:[)）\]])?$", field):
        names.add("°" + degree[1])
    if unit:
        key = unit[0][1:-1].strip()
        for family in _CARD_UNITS:
            variants = set(family) | {
                s + "s"
                for s in family
                if s.isascii() and len(s) > 3 and s not in ("feet", "inch", "inches", "foot")
            }
            if key in variants:
                # Don't interpret the English preposition "in" as inches.
                names.update(s for s in variants if s != "in" and (not s.isascii() or len(s) >= 2))
                break
    if (len(field) >= 4 and not unit) or re.fullmatch(r"[\u3400-\u9fff]{2,}", field):
        names.add(field)
    # In a description "item counts" can point to a "Total items"
    # column. Match the entire count phrase, never a loose topic word.
    if count := re.fullmatch(r"(?:total|number of|count of) ([a-z]{3,24})s", field):
        noun = count[1]
        if not noun.endswith(("s", "ie")):
            names.update(
                (f"{noun} count", f"{noun} counts", f"number of {noun}s", f"total {noun}s")
            )
    if not names:
        return ()
    # A heading may name one setting of the measurement described on
    # a card. Keep the unit AND the noun together. A different explicit
    # setting, a partial unit or several eligible cards are not a clue.
    setting = re.fullmatch(
        r"[0-9]{1,5}(?:\.[0-9]{1,3})?\s+([a-z]{2,6}\s+[\u3400-\u9fff]{2,8})", field
    )
    stem = re.compile(r"(?<![a-z0-9_])" + re.escape(setting[1])) if setting else None
    suggestions = []
    phrases = [
        (r"(?<![a-z0-9_.])" if n[0].isascii() and n[0].isdigit() else "") + re.escape(n)
        if re.search(r"[\u3400-\u9fff]", n)
        else re.escape(n) + r"(?![a-z0-9_])"
        if n.startswith("°")
        else r"(?<![a-z0-9_])" + re.escape(n) + r"(?![a-z0-9_])"
        for n in sorted(names)
    ]
    pattern = re.compile("|".join(phrases))
    allowed = set(links)
    result = []
    for title, href, summary, *badge in previews:
        if (title, href) in allowed and _plain_summary(summary):
            description = summary.casefold()
            if pattern.search(description):
                result.append((title, href, _caption_digest(summary, badge)))
            elif stem and (hit := stem.search(description)):
                prefix = description[: hit.start()].rstrip()
                if not prefix or not prefix[-1].isnumeric():
                    suggestions.append((title, href, _caption_digest(summary, badge)))
    if not result and len(suggestions) == 1:
        return tuple(suggestions)
    return tuple(result)


_COLLECTION = re.compile(
    r"(?:(?:technical|digital|data|public|resource|research|reference) )?"
    r"(?:librar(?:y|ies)|collections?|references?|archives?|catalog(?:ue)?s?|directories|resources?)"
    r"|(?:资料|数据|参考|知识|资源)(?:库|总览|目录|中心)|参考资料",
    re.ASCII | re.I,
)


def _mixed_indexes(
    sections: list[list[str]], navigation: list[list[str]], records: list[list[str]]
) -> list[list[str]]:
    """Retain explicit collection links beside a busy page's featured sections.

    Only navigation labels already observed as plain links may be added.
    Preserve the section's own proof for the same name or destination. Never
    replace the link inventory used to check same-name rivals elsewhere.
    """
    names = {s.casefold() for s, _, _ in sections}
    if not 3 <= len(names) < 24:
        return sections
    urls = {url for _, url, _ in sections}
    destinations: dict[str, set[str]] = {}
    for label, address, *_ in records:
        destinations.setdefault(line(label, 90).casefold(), set()).add(address)
    extra = [
        item
        for item in navigation
        if _COLLECTION.fullmatch(item[0])
        and item[0].casefold() not in names
        and item[1] not in urls
        and destinations.get(item[0].casefold()) == {item[1]}
    ]
    if len(names | {item[0].casefold() for item in extra}) > 24:
        return sections
    return sections + extra


def _index_entries(
    indexes: list[list[str]], links: tuple[tuple[str, str], ...]
) -> tuple[tuple[str, str, str], ...]:
    from .browser_research import _MUTATION

    return tuple(
        (name, url, fingerprint(["index", context]))
        for name, url, context in indexes
        if (name, url) in links and not _MUTATION.search(context) and not blocked_direction(context)
    )


def _compact_index(
    rows: list[list[str]],
    fields: tuple[str, str],
    indexes: list[list[str]] | None = None,
    previews: list[list[str]] | None = None,
) -> list[list[str]]:
    """Find a small field-related subset without truncating the competitor list.

    Two characters can identify a subject inside a longer Chinese label. This
    is for navigation only. Never pick a link here, or lose another spelling
    of the same label pointing at a different page.
    """
    from .browser_research_reference import distinctive_titles, regular_plural

    if len(rows) > 960:
        raise ResearchStop("directory_too_large", "needs_user_takeover")
    terms = {
        word[i : i + 2]
        for field in fields
        for word in re.findall(r"[\u3400-\u9fff]{2,}", field)
        for i in range(len(word) - 1)
    }
    # Keep the existing Chinese clues intact in mixed-language requests.
    # On an English index require a complete word, never part of a longer
    # product name. Keep every conflicting address for the matching labels.
    words = (
        set()
        if terms
        else {
            word.casefold()
            for heading in fields
            for word in re.findall(r"\b[A-Za-z]{4,32}\b", heading, re.ASCII)
        }
    )
    related = [
        row
        for row in rows
        if any(t in row[0] for t in terms)
        or (
            words
            and any(
                word.casefold() in words or regular_plural(word.casefold()) in words
                for word in re.findall(r"\b[A-Za-z]{4,32}\b", row[0], re.ASCII)
            )
        )
    ]
    # A comparison can be in the painted note below a neutral heading.
    # Match before shrinking the directory. Keep every spelling and address
    # for eligible titles, including aliases without a note. Only the normal
    # scope and action checks on the kept records can make them selectable.
    cards: set[str] = set()
    if previews:
        available = tuple((r[0], r[1]) for r in rows)
        cues = _card_suggestions(fields, previews, available)
        paired = _shared_caption(fields, previews, cues)
        if 0 < len(paired or cues) <= 8:
            cards.update(title for title, _, _ in (paired or cues))
    labels = [line(row[0], 90) for row in rows]
    if 1 <= len(related) <= 36:
        if not cards:
            return related
        candidates = {row[0] for row in related}
    else:
        candidates = distinctive_titles(labels, fields)
    candidates.update(cards)
    if not candidates and indexes:
        groups = {name for name, _, _ in _index_entries(indexes, tuple((r[0], r[1]) for r in rows))}
        if 3 <= len(groups) <= 24:
            candidates = groups
    if not candidates:
        raise ResearchStop("directory_too_large", "needs_user_takeover")
    # Preserve the primary exact target and every conflicting spelling
    # and address. Normal scope, action and ambiguity checks follow.
    names = {s.casefold() for s in candidates}
    names.add(fields[0].casefold())
    kept = [r for r, label in zip(rows, labels, strict=True) if label.casefold() in names]
    if not 1 <= len(kept) <= 36:
        raise ResearchStop("directory_too_large", "needs_user_takeover")
    return kept


def _plain_alias_of_card(
    records: list[list[str]],
    fields: tuple[str, ...],
    links: tuple[tuple[str, str], ...],
    cues: tuple[tuple[str, str, str], ...],
    indexes: tuple[tuple[str, str, str], ...],
) -> tuple[tuple[tuple[str, str], ...], tuple[tuple[str, str, str], ...]]:
    """Bind one unadorned navigation copy to a single specific table card."""
    if len(fields) != 2 or len(cues) != 1 or len(records) >= 300:
        return links, cues
    ((heading, url, caption),) = cues
    folded = heading.casefold()
    if (
        not heading.isascii()
        or any(x.casefold() == folded for x in fields)
        or any(name.casefold() == folded for name, _, _ in indexes)
    ):
        return links, cues
    # Work from the unabridged link inventory. A second card is competing
    # evidence even if its description did not match the requested field.
    candidates = [row for row in records if line(row[0], 90).casefold() == folded]
    if len(candidates) != 2:
        return links, cues
    plain, card = sorted(candidates, key=len)
    if (
        len(plain) != 2
        or len(card) != 3
        or card[:2] != [heading, url]
        or plain[1] != url
        or not plain[0].isascii()
        or plain[0] == heading
        or (plain[0], url) not in links
    ):
        return links, cues
    # The card's exact spelling survives. Removing or relabeling its alias
    # must change the checkpoint, even when the destination is unchanged.
    evidence = fingerprint([caption, heading, plain[0], url])
    return tuple(pair for pair in links if pair != (plain[0], url)), ((heading, url, evidence),)


def _links(links: list[list[str]]) -> tuple[tuple[str, str], ...]:
    # A shortened card label must not conceal a mutation in adjacent
    # text. Never forward its descriptive copy as an instruction.
    from .browser_research import _MUTATION

    if len(links) >= 300 and any(len(record) > 2 for record in links):
        raise ResearchStop("directory_too_large", "needs_user_takeover")
    # A bad caption can be attached to a harmless title. Exclude its
    # other spellings, too, rather than making a previously ambiguous
    # title unique. Preserve the existing 300-link truncation sentinel.
    excluded = {
        line(label, 90).casefold()
        for label, _, *text in links
        if text and (len(text) != 1 or _MUTATION.search(text[0]) or blocked_direction(text[0]))
    }
    return tuple(
        (line(label, 90), url)
        for label, url, *_ in links
        if line(label, 90).casefold() not in excluded
    )


def observe(
    page: Any,
    table_mode: str = "",
    *,
    limit: int = 10,
    rank: bool = False,
    target: tuple[str, str] | None = None,
    paged: bool = False,
    required: tuple[str, ...] = (),
    joint: bool = False,
    lookup_section: str = "",
    section: str = "",
    expand: tuple[str, RunLog] | None = None,
    shortlist: bool = False,
) -> PageData:
    if (
        target and table_mode != target[0] and not (table_mode == "headers" and target[0] == "tab")
    ) or (table_mode in ("column", "caption", "tab") and not target):
        raise ResearchStop("table_target_changed", "verification_failed")
    if getattr(page, "_echo_cards", False):
        from .browser_public_cards import read_cards

        if not (shortlist and rank and table_mode == "column" and target) or section or paged:
            raise ResearchStop("card_list_unclear", "needs_user_takeover")
        batch = read_cards(page)
        if target[1] != batch.columns[0] or not set(required) <= set(batch.columns):
            raise ResearchStop("table_target_changed", "verification_failed")
        return PageData(
            title=batch.columns[0],
            headings=(batch.columns[0],),
            links=(),
            groups=(),
            columns=batch.columns,
            cells=batch.rows,
            has_header=True,
        )
    if rank and getattr(page, "_echo_rows_verified", True) is False:
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    if joint and (section or shortlist or paged or rank):
        raise ResearchStop("table_target_changed", "verification_failed")
    selector = _locator(target, required, joint=joint)
    if lookup_section:
        if not joint or not selector or len(lookup_section) > 70:
            raise ResearchStop("table_target_changed", "verification_failed")
        # The fifth argument keeps BOTH headings mandatory inside this
        # exact section even if the other tables have disappeared.
        selector = (*selector[:3], lookup_section, True)
    if section:
        if not selector or selector[0] != "column":
            raise ResearchStop("table_target_changed", "verification_failed")
        selector = (*selector[:2], selector[2] if len(selector) > 2 else (), section)
    if shortlist and section:
        from runtime.execution.misc.metric_intent import section_name

        if not section_name(section):
            raise ResearchStop("table_target_changed", "verification_failed")
    if shortlist and (not rank or table_mode != "column" or (paged and section)):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    args: list[Any] = [
        table_mode,
        (MAX_SHORTLIST_ROWS if shortlist else MAX_RANK_ROWS) if rank else min(10, max(1, limit)),
        rank,
        selector,
    ]
    if target and target[0] == "tab":
        args.append(getattr(page, "_echo_panel_id", None))
    elif paged:
        if (table_mode != "entry" and not shortlist) or not rank:
            raise ResearchStop("unsupported_table_request", "needs_user_takeover")
        bound = bool(
            getattr(page, "_echo_static_html", False) and getattr(page, "_echo_search_scope", None)
        )
        args.extend((None, "query" if bound else True))
    else:
        args.extend(_panel_args(page, target))
    catalog = not table_mode and getattr(page, "_echo_catalog", None) is not None
    column = "" if table_mode else getattr(page, "_echo_directory_column", "")
    wide = (
        not catalog
        and not (shortlist or getattr(page, "_echo_shortlist", False))
        and isinstance(column, tuple)
        and len(column) == 2
    )
    if shortlist:
        args = [*args, *([None] * (10 - len(args))), True]
        if getattr(page, "_echo_model_tables", False):
            args.extend([None, True])
    elif catalog:
        args = [*args, *([None] * (9 - len(args))), True]
    elif not table_mode and getattr(page, "_echo_shortlist", False):
        args = [*args, *([None] * (11 - len(args))), True]
    elif column:
        args = [*args, *([None] * (11 - len(args))), "column"]
        if isinstance(column, tuple) and len(column) == 2:
            args.extend([None, _caption_pattern(column), wide])
    result = page.evaluate(_OBSERVE, args)
    if result.get("incompleteRows"):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    if proof := result.get("collapsedRows"):
        if not expand or not rank or paged or not target or table_mode != "column":
            raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
        url, log = expand
        result = reveal_rows(page, url, log, _OBSERVE, args, proof)
    if result.get("partialRanking") or (
        result.get("rankedPlaces") and result["rankedPlaces"] > len(result.get("cells") or ())
    ):
        raise ResearchStop("partial_source_ranking", "needs_user_takeover")
    if shortlist and paged and result.get("rankPage") not in (1, 2, 3):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    if rank and shortlist:
        check_fixed_header(page, result, expand)
    if target or result.get("invalidTab"):
        _check_target(result)
        if result.get("missingTable"):
            raise ResearchStop("table_target_changed", "verification_failed")
    if result.get("overflow"):
        raise ResearchStop("table_scan_limit", "needs_user_takeover")
    records = result["links"]
    index_rows = result.get("indexes", [])
    if wide and isinstance(column, tuple) and len(column) == 2 and len(records) > 48:
        index_rows = _mixed_indexes(index_rows, result.get("navigation", []), records)
    if wide and isinstance(column, tuple) and len(column) == 2 and len(records) >= 300:
        # The browser sent a sentinel at 961. Even a repeated item in the
        # last slot means a conflicting destination could follow it.
        if len(records) > 960:
            raise ResearchStop("directory_too_large", "needs_user_takeover")
        # Responsive menus may repeat identical links at the top and bottom
        # of the page. Collapse exact copies only. Keep card text, casing
        # and alternative addresses distinct. No row is cut off by position.
        unique = list(dict.fromkeys(tuple(record) for record in records))
        if len(unique) < 300:
            records = [list(record) for record in unique]
        else:
            # Only offer a navigation menu if neither fields nor a curated
            # index fit. Reuse the same full collision checks and bind the
            # menu evidence to the selected link on every subsequent visit.
            if not index_rows and 3 <= len(result.get("navigation", [])) <= 24:
                index_rows = result["navigation"]
            records = _compact_index(records, column, index_rows, result.get("summaries"))
    links = _links(records)
    cues = _card_suggestions(column, result.get("summaries", []), links)
    indexes = _index_entries(index_rows, links)
    if isinstance(column, tuple) and records is result["links"]:
        links, cues = _plain_alias_of_card(records, column, links, cues, indexes)
    return PageData(
        title=line(result["title"], 140),
        headings=tuple(line(s, 120) for s in result["headings"]),
        links=links,
        directory_cues=cues,
        joint_cues=_shared_caption(column, result.get("summaries", []), cues),
        directory_indexes=indexes,
        groups=tuple(
            tuple((line(label, 240), line(text, 1400)) for label, text in group["rows"])
            for group in result["groups"]
        ),
        tags=tuple(group["kind"] for group in result["groups"]),
        columns=tuple(line(h, 100) for h in result.get("columns", [])),
        cells=tuple(tuple(line(v, 600) for v in row) for row in result.get("cells", [])),
        has_header=result.get("hasHeader") is True,
        rank_page=result.get("rankPage", 0),
        rank_landing=result.get("rankLanding", ""),
        month_columns=result.get("monthColumns") is True,
        model_columns=result.get("modelColumns") is True,
        measurement_proof=fingerprint(result["measurementProof"])
        if shortlist and result.get("measurementProof")
        else "",
        shared_notes=tuple(result.get("sharedNotes", ())) if shortlist else (),
        identity_proof=fingerprint(result["identities"])
        if shortlist and result.get("identities")
        else "",
        card_links=tuple(tuple(group["details"]) for group in result["groups"])
        if catalog
        else None,
    )


def _entry(topic: str, name: str, detail: str, url: str, kind: str) -> Finding | None:
    if kind == "text":
        return Finding(topic, name, detail, url)
    match = list(_MONEY.finditer(detail))
    if len(match) != 1:
        return None
    unit = match[0]["unit"].upper()
    amount = Decimal(match[0]["price"].replace(",", ""))
    if name == match[0][0]:
        name = line(detail.replace(name, "", 1), 240)
    if not name:
        return None
    return Finding(topic, name, detail, url, f"{amount:.2f}", _UNITS.get(unit, unit))


def collections_for(
    view: PageData, url: str, topic: str, plan: Inquiry, *, arrived_via: str = ""
) -> list[list[Finding]]:
    """Rank only complete observed groups. Never silently discard a row with a missing price."""
    words = re.compile(r"(?<![a-z0-9])" + re.escape(topic) + r"(?![a-z0-9])", re.I)
    exact_link = arrived_via.casefold() == topic.casefold()
    shortened_title = exact_link and any(
        len(h.split()) >= 2 and topic.casefold().endswith(" " + h.casefold())
        for h in (view.title, *view.headings)
    )
    if (
        not plan.entry_table
        and not shortened_title
        and not any(words.search(s) for s in (view.title, *view.headings))
    ):
        return []
    if plan.table_mode:
        if not view.cells or (plan.pages == 1 and len(view.cells) < plan.per_topic):
            return []
        return [
            [
                table_row(
                    topic,
                    list(view.columns),
                    list(row),
                    url,
                    model_columns=view.model_columns and plan.model_columns,
                )
                for row in (view.cells if plan.full_scan else view.cells[: plan.per_topic])
            ]
        ]
    options = []
    explicit_table = plan.table_only or bool(re.search(r"\btables?\b|表格|数据表", topic, re.I))
    for index, group in enumerate(view.groups):
        if explicit_table and (index >= len(view.tags) or view.tags[index] != "TR"):
            continue
        if not group or (plan.pages == 1 and len(group) < plan.per_topic):
            continue
        items = [_entry(topic, name, detail, url, plan.kind) for name, detail in group]
        rows = [r for r in items if r]
        if len(rows) != len(group) or len({r.unit for r in rows}) != 1:
            continue
        if plan.order != "first":
            rows.sort(key=lambda row: Decimal(row.amount), reverse=plan.order == "highest")
        if plan.pages == 1 and view.card_links is None:
            rows = rows[: plan.per_topic]
        if len(set(rows)) != len(rows) or rows in options:
            continue
        options.append(rows)
    return options[:8]
