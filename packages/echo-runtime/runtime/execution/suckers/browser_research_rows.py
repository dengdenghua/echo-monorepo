"""Offline disclosure or reversible traversal of a verified ranking table."""

from __future__ import annotations

from typing import Any

from .browser_research_paging import LOCAL_PAGER, traverse_pages
from .browser_research_tabs import check_tab_page
from .research_contract import MAX_RANK_ROWS, ResearchStop, RunLog, fingerprint

# A paginated preview does not necessarily contain any hidden rows.
# Page size is the only permitted control. It is changed once, offline,
# after rechecking the same table, status, label and full original prefix.
_PAGE_LENGTH = r"""
        // Client-side page lengths can hide rows by detaching them
        // entirely. Never mistake a page of a managed table for a census.
        const wrapper=table.closest(".dt-container,.dataTables_wrapper");
        const controls=()=>table.id ? [...document.querySelectorAll("[aria-controls]")].filter(e=>
          !table.contains(e) && e.getAttribute("aria-controls")===table.id) : [];
        // An older scrollable layout has one repeated header, a search
        // box and an explicit total, not a footer replica. Require the
        // complete visible set AND a separate read without page scripts.
        const countedHeader=()=>{
          if(!shortlist || paged || mode!=="column" || !target?.[2]?.length ||
             !wrapper?.matches(".dataTables_wrapper") || !visible(wrapper) ||
             !table.matches('table.dataTable[role=grid]') || hidden || !page.hasHeader ||
             page.sharedNotes || page.modelColumns || page.monthColumns ||
             !rows.length || rows.length!==values.length || table.tBodies.length!==1 ||
             table.tFoot || !safeSurface(true))return false;
          const id=table.id;
          if(!/^[A-Za-z][A-Za-z0-9_:-]{0,79}$/.test(id) || wrapper.id!==id+"_wrapper" ||
             wrapper.closest("a,form,dialog,[role=dialog],[contenteditable],[inert],[aria-modal=true]") ||
             wrapper.querySelector("button,select,form,nav,iframe,object,textarea,[contenteditable],"+
               "[aria-busy=true],[aria-hidden=true],[hidden],[inert],[onclick],[role=button],"+
               "[role=navigation],.pagination,.dataTables_paginate,.dataTables_length"))return false;
          const [filter,scroll,info]=wrapper.children;
          if(wrapper.children.length!==3 || !filter.matches(".dataTables_filter") ||
             filter.id!==id+"_filter" || !scroll.matches(".dataTables_scroll") ||
             !info.matches(".dataTables_info[role=status]") || info.id!==id+"_info" ||
             ![filter,scroll,info].every(visible) || info.childElementCount ||
             wrapper.querySelectorAll("[role=status],.dataTables_info").length!==1 ||
             text(info)!=="Showing 1 to "+rows.length+" of "+rows.length+" entries" ||
             table.getAttribute("aria-describedby")!==info.id)return false;
          const inputs=wrapper.querySelectorAll("input"),q=inputs[0];
          if(inputs.length!==1 || !filter.contains(q) || !visible(q) ||
             q.type!=="search" || q.value || q.form || q.getAttribute("aria-controls")!==id)return false;
          const ids=[...document.querySelectorAll("[id]")];
          if(![id,wrapper.id,filter.id,info.id].every(k=>ids.filter(n=>n.id===k).length===1))return false;
          const [top,view]=scroll.children;
          const [clone,real,...extra]=wrapper.querySelectorAll("table,[role=table],[role=grid]");
          if(scroll.children.length!==2 || !top.matches(".dataTables_scrollHead") ||
             !view.matches(".dataTables_scrollBody") || !visible(top) || !visible(view) ||
             table.parentElement!==view || real!==table || extra.length ||
             !top.contains(clone) || !clone.matches('table.dataTable[role=grid]') ||
             !visible(clone) || clone.id || clone.tBodies.length || clone.tFoot)return false;
          const header=t=>t.tHead?.rows.length===1 && visible(t.tHead) &&
            t.tHead.rows[0].cells.length===page.columns.length &&
            [...t.tHead.rows[0].cells].every((c,j)=>c.tagName==="TH" &&
              visible(c) && c.colSpan===1 && c.rowSpan===1 && text(c)===page.columns[j] &&
              c.getAttribute("aria-controls")===id &&
              (t!==clone || c.getBoundingClientRect().height>=8));
          if(!header(clone) || !header(table) || !rows.every(r=>
             r.cells.length===page.columns.length &&
             [...r.cells].every(c=>visible(c)&&c.rowSpan===1&&c.colSpan===1)))return false;
          // Anchors in ordinary cells are text only. No link is needed
          // for identity, paging, comparison or the script-free check.
          return [...wrapper.querySelectorAll("a")].every(a=>
             body.contains(a) && a.closest("td") && a.hasAttribute("href") &&
             !a.matches("[role],[download],[ping]") && ["http:","https:"].includes(a.protocol)) &&
             controls().every(e=>e===q || (e.matches("th") && clone.tHead.contains(e)));
        };
        if(countedHeader())page.fixedHeader=table.id;
        // Some renderers clone the header into a second, body-less
        // table to keep it visible while scrolling. This is not a row
        // count. Ask the host to verify the ENTIRE script-free entry.
        if(shortlist && !paged && mode==="column" && target?.[2]?.length &&
           wrapper?.matches('.dt-container') && table.classList.contains("dataTable") &&
           /^[A-Za-z][A-Za-z0-9_:-]{0,79}$/.test(table.id) && wrapper.id===table.id+"_wrapper" &&
           visible(wrapper) && !hidden && !page.sharedNotes && !page.modelColumns && !page.monthColumns &&
           page.hasHeader && table.tHead?.rows.length===1 && table.tBodies.length===1 && !table.tFoot &&
           rows.length===values.length && rows.length && safeSurface() &&
           !wrapper.closest("form,a,dialog,[contenteditable],[aria-modal=true],[inert]") &&
           !wrapper.querySelector("a,button,select,input,textarea,nav,form,iframe,object,[contenteditable],"+
             "[role=table],[role=grid],[role=status],[role=navigation],[aria-busy=true],"+
             ".dt-info,.dt-length,.dt-search,.dt-paging,.pagination,[aria-controls]") &&
           [...wrapper.querySelectorAll("[role=button]")].every(n=>
             n.matches("thead th span.dt-column-order") && !n.childNodes.length &&
             !n.matches("[onclick],[aria-haspopup],[aria-expanded]")) &&
           !controls().length &&
           [table.id,wrapper.id].every(key=>[...document.querySelectorAll("[id]")].filter(e=>e.id===key).length===1)){
          const scroll=table.parentElement;
          const [clone,bound,footer,...other]=wrapper.querySelectorAll("table");
          const head=clone?.closest(".dt-scroll-head");
          const foot=footer?.closest(".dt-scroll-foot");
          const sameRow=r=>r.cells.length===page.columns.length &&
            [...r.cells].every(c=>visible(c)&&c.colSpan===1&&c.rowSpan===1);
          const sameHead=t=>t?.tHead?.rows.length===1 && visible(t.tHead) &&
            sameRow(t.tHead.rows[0]) && [...t.tHead.rows[0].cells].every((c,j)=>
              c.tagName==="TH" && text(c)===page.columns[j]);
          if(bound===table && !other.length && !clone.id && !clone.tBodies.length && !clone.tFoot &&
             head && visible(head) && visible(clone) && sameHead(clone) &&
             [...clone.tHead.rows[0].cells].every(c=>c.getBoundingClientRect().height>=8) &&
             scroll.matches(".dt-scroll-body") && scroll.parentElement.matches(".dt-scroll") &&
             scroll.previousElementSibling===head && scroll.nextElementSibling===foot &&
             footer && !footer.id && !footer.rows.length && !footer.tBodies.length &&
             !footer.children.length && sameHead(table) && rows.every(sameRow))page.fixedHeader=table.id;
        }
        if(!paged && !page.fixedHeader && (wrapper || table.classList.contains("dataTable") ||
           controls().some(e=>e.matches("select,.dt-paging-button,.paginate_button")))){
          if(!wrapper || hidden || rows.length!==values.length || !rows.length ||
             !page.hasHeader || table.tBodies.length!==1 || !table.tHead || table.tHead.rows.length!==1 ||
             table.tFoot || !/^[A-Za-z][A-Za-z0-9_:-]{0,79}$/.test(table.id) ||
             wrapper.id!==table.id+"_wrapper" || !visible(wrapper) ||
             wrapper.closest("form,a,dialog,[contenteditable],[aria-modal=true],[inert]") ||
             wrapper.querySelectorAll("table,[role=table],[role=grid]").length!==1)return reject;
          const id=table.id;
          const marker=()=>{
            const all=wrapper.querySelectorAll(".dt-info,.dataTables_info,[role=status]");
            if(all.length!==1 || !visible(all[0]) || all[0].id!==id+"_info" ||
               !all[0].matches('[role=status]') || all[0].childElementCount)return null;
            const parts=/^Showing 1 to ([1-9]\d{0,3}) of ([1-9]\d{0,3}) entries$/.exec(text(all[0]));
            if(!parts || +parts[1]>+parts[2])return null;
            return {count:+parts[1],total:+parts[2],node:all[0]};
          };
          const valid=()=>{
            if(wrapper.closest("form,a,dialog,[contenteditable],[aria-modal=true],[inert]") || !wrapper.isConnected || !table.isConnected || table.id!==id || !visible(table) ||
               wrapper.id!==id+"_wrapper" || !wrapper.contains(table) ||
               wrapper.querySelector("form,textarea,iframe,object,[contenteditable],[aria-busy=true]") ||
               wrapper.querySelectorAll("table,[role=table],[role=grid]").length!==1 ||
               wrapper.querySelectorAll("input").length>1 ||
               [...wrapper.querySelectorAll("input")].some(c=>c.type!=="search"||c.value||c.form||!visible(c)||c.getAttribute("aria-controls")!==id) ||
               controls().some(c=>!wrapper.contains(c)))return false;
            const ids=[...document.querySelectorAll("[id]")];
            return [id,id+"_wrapper",id+"_info"].every(s=>ids.filter(e=>e.id===s).length===1);
          };
          const status=marker();
          if(!valid() || !status || status.count!==values.length || status.total>limit)return reject;
          if(status.total>status.count){
            if(!shortlist || mode!=="column" || !target || page.sharedNotes ||
               !target[2]?.length || rows.some(r=>[...r.cells].some(c=>!visible(c)||c.rowSpan!==1||c.colSpan!==1)))return reject;
            const bind=()=>{
              const menus=wrapper.querySelectorAll("select");
              if(menus.length!==1 || !valid())return null;
              const s=menus[0], box=s.closest(".dt-length,.dataTables_length");
              if(!box || !wrapper.contains(box) || table.contains(s) || !visible(s) || s.form ||
                 !s.id || !/^[a-zA-Z][\w:-]{0,79}$/.test(s.id) || s.disabled || s.multiple || s.size>1 ||
                 s.getAttribute("aria-controls")!==id || getComputedStyle(s).pointerEvents==="none" ||
                 s.matches('[role],[form],[name=action],[formaction],[onchange],[onclick],[oninput],[autofocus],[aria-labelledby]') ||
                 s.closest('a,form,dialog,[aria-modal=true],fieldset[disabled],[inert],[aria-disabled=true],[role=link],[onclick],[onchange]') ||
                 [...document.querySelectorAll('[id]')].filter(e=>e.id===s.id).length!==1)return null;
              const length=/^(?:entries per page|rows per page|show entries|show rows)$/i;
              const labels=[...s.labels];
              if(labels.length!==1 || !box.contains(labels[0]) || !visible(labels[0]) ||
                 !length.test(norm([...labels[0].childNodes].filter(e=>e.nodeType===3).map(n=>n.textContent).join(" "))) ||
                 [...labels[0].children].some(e=>e!==s) ||
                 ["aria-label","title"].some(a=>s.hasAttribute(a)&&!length.test(norm(s.getAttribute(a)))))return null;
              const opts=[...s.options];
              if(opts.length<2 || opts.length>10 || opts.some((o,i)=>
                o.matches("[aria-disabled=true],[aria-hidden=true],[aria-label],[title]") || o.disabled || o.parentElement!==s || o.hidden || o.label!==o.value ||
                norm(o.textContent)!==o.value || !/^[1-9]\d{0,2}$/.test(o.value) ||
                (i>0 && +o.value<=+opts[i-1].value)))return null;
              const next=opts.find(o=>+o.value>=status.total && +o.value<=limit);
              return next ? {s,next,opts:opts.map(o=>o.value)} : null;
            };
            const choice=bind();
            if(!choice || +choice.s.value!==status.count)return reject;
            const {s,next,opts}=choice;
            const facts=[page.title,page.columns,values,status.total-status.count,
              ["page_length",id,s.id,opts,next.value]];
            if(!reveal)return {collapsedRows:facts};
            if(reveal!=="locate_page_length" && JSON.stringify(reveal)!==JSON.stringify(facts))return reject;
            const header=table.tHead;
            const same=()=>table.tHead===header && table.tBodies.length===1 && table.tBodies[0]===body &&
              rows.every((r,i)=>body.rows[i]===r && visible(r));
            const snapshot=()=>JSON.stringify([text(header),...rows.map(text)]);
            const before=snapshot(), value=next.value;
            const current=()=>{
              const b=bind(), m=marker();
              return b && b.s===s && b.next===next && b.next.value===value &&
                JSON.stringify(b.opts)===JSON.stringify(opts) && same() && m && m.node===status.node &&
                m.total===status.total && safeSurface() && m;
            };
            if(reveal==="locate_page_length")return ()=>{
              if(current()?.count!==status.count || +s.value!==status.count ||
                 body.rows.length!==rows.length || snapshot()!==before)return null;
              const box=s.getBoundingClientRect(), mid=box.top+box.height/2;
              const step=mid>0 && mid<innerHeight ? 0 : Math.round(mid-innerHeight/2);
              return {facts,step};
            };
            s.scrollIntoView({behavior:"instant",block:"center",inline:"center"});
            const box=s.getBoundingClientRect();
            if(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)!==s ||
               current()?.count!==status.count || +s.value!==status.count ||
               body.rows.length!==rows.length || snapshot()!==before)return reject;
            s.value=value;
            s.dispatchEvent(new Event("change",{bubbles:true}));
            return ()=>current()?.count===status.total && s.value===value &&
              body.rows.length===status.total && [...body.rows].every(visible);
          }
        }
"""

# This snippet runs inside the observer, after resolving the table and validating
# visible cells. Never inspect a collapsed cell's text, even for the count.
ROW_DISCLOSURE = (
    r"""
      if(rank && native(table)){
        const body=table.tBodies[0];
        const rows=[...table.tBodies].flatMap(b=>[...b.rows]);
        const hidden=rows.filter(r=>!visible(r)).length;
        const reject={incompleteRows:true};
        if(shortlist && table.id.length<=80)page.nativeTable=table.id;
        // A site may keep a closed menu template in the document. Permit
        // it only while explicitly hidden, without layout or focus.
        // An inert template with display:none has no layout. Tolerate it
        // only on a passive read. Interaction still needs explicit hiding.
        const safeSurface=(readOnly=false)=>!document.querySelector('dialog[open]') &&
          ![...document.querySelectorAll('[aria-modal=true]')].some(n=>
            (!n.closest("[hidden]") && !(readOnly===true && n.checkVisibility?.()===false)) || n.getClientRects().length || n.contains(document.activeElement)) &&
          ![...document.querySelectorAll('input[type=password],input[autocomplete="one-time-code"]')]
            .some(i=>i.getClientRects().length || i===document.activeElement);
"""
    + _PAGE_LENGTH
    + LOCAL_PAGER
    + r"""
        const adjacent=()=>{
          // Only a direct sibling or an adjacent control of a one-table wrapper.
          let block=table;
          for(let i=0;i<(shortlist?3:2);i++,block=block.parentElement){
            const owner=block.parentElement;
            if(!owner || !owner.matches("div,section,article,figure,main") ||
               owner.querySelectorAll("table,[role=table],[role=grid]").length!==1)return null;
            let next=block.nextElementSibling;
            if(!next)continue;
            if(shortlist && next.matches('p[hidden]') && !visible(next) && next.nextElementSibling)
              next=next.nextElementSibling;
            if(next.matches("div,p,span") && next.children.length===1 &&
               text(next)===text(next.firstElementChild))next=next.firstElementChild;
            if(hidden && [...owner.querySelectorAll('button,[role=button]')].filter(
                n=>!table.contains(n) && visible(n)).length!==1)return null;
            return next.matches('button,a,[role=button]') && visible(next) ? next : null;
          }
          return null;
        };
        // Some filterable tables append one inert, full-width empty-state
        // cell. Require both semantic markup and an independent visible
        // "all rows shown" count. Never inspect text inside a hidden row.
        const emptyState=()=>{
          if(!shortlist || hidden!==1 || !page.hasHeader || !target?.[2]?.length ||
             !values.length || rows.length!==values.length+1 || !safeSurface(true) ||
             table.tBodies.length!==1 || !table.tHead || table.tHead.rows.length!==1 ||
             table.tFoot || page.columns.length<2 || page.sharedNotes ||
             table.closest("a,form,dialog,[role=dialog],[contenteditable],[inert]"))return false;
          const last=rows.at(-1), cell=last.cells[0];
          if(!last.hasAttribute("hidden") || last.getAttribute("hidden")!=="" || visible(last) ||
             last.getClientRects().length || last.contains(document.activeElement) ||
             last.attributes.length!==2 || !last.getAttributeNames().some(k=>
               /^data-(?:[a-z0-9]+-){0,3}(?:empty|no-(?:results|rows|data|matches))$/.test(k) &&
               ["","true"].includes(last.getAttribute(k))) ||
             last.children.length!==1 || last.cells.length!==1 || cell.tagName!=="TD" ||
             cell.attributes.length!==1 || cell.getAttribute("colspan")!==String(page.columns.length) ||
             cell.childElementCount || cell.getClientRects().length)return false;
          const section=table.closest("section");
          if(!section || section.querySelectorAll("table,[role=table],[role=grid]").length!==1 ||
             section.querySelector("form,nav,iframe,object,textarea,[aria-busy=true],[contenteditable],.pagination") ||
             [...section.querySelectorAll("button,[role=button],a")].some(e=>!table.contains(e)) ||
             [...section.querySelectorAll("input")].some(e=>!visible(e) || e.form || !["search","text"].includes(e.type) || e.value))return false;
          let sorts=0;
          for(const menu of section.querySelectorAll("select")){
            if(!visible(menu) || menu.form || menu.multiple || menu.selectedIndex!==0)return false;
            const label=norm(menu.selectedOptions[0]?.label || "");
            if(!menu.value && /^(?:all|any|全部|不限)$/i.test(label))continue;
            // Allow one default ordering, never a non-empty filter.
            if(++sorts>1 || !/\((?:(?:largest|smallest|highest|lowest|oldest|newest) first|a[-–]z|z[-–]a)\)$/i.test(label))return false;
          }
          const status=section.querySelectorAll('[role="status"],[aria-live]');
          const n=values.length;
          return status.length===1 && !status[0].childElementCount && !table.contains(status[0]) && visible(status[0]) &&
            text(status[0]).toLowerCase()==="showing "+n+" of "+n;
        };
        if(!hidden || emptyState()){
          // A load-more control with no local rows is a paged or remote table.
          // Never run a network action or count that preview as a full ranking.
          const next=adjacent();
          if(shortlist && next && /^(?:show all \d+ |(?:show|see|view) \d+ more$)/i.test(text(next)))return reject;
          if(next && /^(?:(?:show|load|view|reveal) (?:\d+ )?more(?: (?:rows?|results?|entries))?|(?:再显示|加载|展开|显示)(?:其余|剩余|另外|更多)?\s*\d*\s*行)$/i.test(text(next)))return reject;
        }else{
          if(rows.length>limit)return {overflow:true};
          if(!page.hasHeader || !body || table.tBodies.length!==1 ||
             !table.tHead || table.tHead.rows.length!==1 || table.tFoot ||
             !values.length || rows.length!==values.length+hidden ||
             rows.some((r,i)=>visible(r)!==(i<values.length)) ||
             table.closest("form,a,[role=dialog],[aria-modal=true],[contenteditable]"))return reject;
          const bind=()=>{
            const b=adjacent();
            if(!b || !b.matches('button[type="button"]'))return null;
            if(!b || !visible(b) || b.form || b.disabled ||
               b.closest('a,form,[contenteditable],[aria-disabled=true],[role=link]') ||
               b.matches('[form],[formaction],[popovertarget],[command],[commandfor],[onclick],[download],'+
                         '[aria-haspopup],[aria-expanded=true],[disabled],[role]:not([role=button])') ||
               b.querySelector('a,input,select,textarea,iframe,button,[onclick],[role=link]') ||
               getComputedStyle(b).pointerEvents==="none")return null;
            const label=text(b);
            const controls=b.getAttribute("aria-controls");
            const uniqueId=target=>target.id && controls===target.id &&
               [...document.querySelectorAll("[id]")].filter(e=>e.id===controls).length===1;
            const controlsBody=shortlist && uniqueId(body);
            if(["title","aria-label"].some(a=>b.hasAttribute(a)&&norm(b.getAttribute(a))!==label) ||
               b.hasAttribute("aria-labelledby") ||
               (controls!==null && !uniqueId(table) && !controlsBody))return null;
            if(controlsBody){
              const more=/^(?:see|view|show) ([1-9]\d{0,2}) more$/i.exec(label);
              const owner=b.parentElement;
              if(!more || +more[1]!==hidden || b.getAttribute("aria-expanded")!=="false" ||
                  !owner.contains(table) || owner.querySelector("form,textarea,iframe,[contenteditable]") ||
                  [...owner.querySelectorAll("input")].some(c=>c.type!=="search"||c.value) ||
                  [...owner.querySelectorAll("select")].some(c=>c.multiple||c.value||c.selectedIndex!==0||
                     !/\b(?:any|all)\b/i.test(c.options[0].text)))return null;
              return b;
            }
            const match=/^(?:(?:show|view|reveal) ([1-9]\d{0,2}) more rows?|(?:再显示|展开|显示)(?:其余|剩余|另外)?\s*([1-9]\d{0,2})\s*行)$/i.exec(label);
            if(match)return Number(match[1]||match[2])===hidden ? b : null;
            // Offline "Show all N <entities>" may use the full count.
            // Bind it to the actual key column and an unfiltered visible
            // "Showing K of N" status outside the rows before activating it.
            const all=shortlist && /^show all ([1-9]\d{0,2}) ([a-z]{3,24})$/i.exec(label);
            if(!all || +all[1]!==rows.length || !target || target[0]!=="column" ||
               b.getAttribute("aria-expanded")!=="false")return null;
            const key=target[1].toLowerCase(), noun=all[2].toLowerCase();
            if(noun!=="rows" && noun!==key && noun!==key+"s")return null;
            const owner=b.parentElement;
            if(!owner.contains(table) || owner.querySelector("form,select,textarea,iframe,[contenteditable]") ||
               [...owner.querySelectorAll("input")].some(i=>i.type!=="search"||i.value))return null;
            const status="showing "+values.length+" of "+rows.length;
            return [...owner.querySelectorAll("p,span,[role=status]")].some(e=>
              !table.contains(e) && visible(e) && text(e).toLowerCase()===status)?b:null;
          };
          const button=bind();
          if(!button)return reject;
          const facts=[page.title,page.columns,values,hidden,text(button)];
          if(!reveal)return {collapsedRows:facts};
          if(JSON.stringify(facts)!==JSON.stringify(reveal))return reject;
          const snapshot=()=>[table.tHead,...body.rows].filter(visible).map(n=>text(n));
          const original=JSON.stringify(snapshot());
          button.scrollIntoView({behavior:"instant",block:"center",inline:"center"});
          const box=button.getBoundingClientRect();
          const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
          const same=()=>table.isConnected && visible(table) && table.tBodies.length===1 &&
            table.tBodies[0]===body && body.rows.length===rows.length &&
            rows.every((r,i)=>body.rows[i]===r);
          if(!hit || !button.contains(hit) || !same() || bind()!==button ||
             JSON.stringify(snapshot())!==original || text(button)!==facts[4] ||
             document.querySelector('dialog[open],[aria-modal=true]'))return reject;
          HTMLElement.prototype.click.call(button);
          return ()=>same() && rows.every(visible) &&
            (!button.isConnected || !visible(button) || text(button)!==facts[4]);
        }
      }
"""
)


def check_fixed_header(
    page: Any, result: dict[str, Any], expand: tuple[str, RunLog] | None
) -> None:
    """Never count a header replica as proof of an exhaustive table."""
    expected = getattr(page, "_echo_plain_table", None)
    replica = result.get("fixedHeader")
    bound = getattr(page, "_echo_fixed_header", None)
    if expected:
        if (
            replica
            or not getattr(page, "_echo_static_html", False)
            or result.get("nativeTable") != expected
        ):
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        return
    if not replica and not bound:
        return
    if (
        not expand
        or not replica
        or replica != result.get("nativeTable")
        or (bound and bound != replica)
        or not getattr(page, "_echo_public_context", False)
        or not getattr(page, "_echo_check_reload", False)
        or not getattr(page, "_echo_single_listing", False)
        or not getattr(page, "_echo_loaded_entry", False)
        or getattr(page, "_echo_static_html", False)
        or getattr(page, "_echo_tab_local", False)
        or getattr(page, "_echo_reload_count", 0)
        or getattr(page, "_echo_rows_attempted", False)
    ):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    url, log = expand
    log.gate()
    check_tab_page(page, url)
    if page.url != url or "?" in url or "#" in url or log.table_source:
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    if not bound:
        page._echo_fixed_header = replica
        log.entry_reload_pending = True
        log.add("verify_original_table", rows=len(result["cells"]))


def _position_length_menu(
    page: Any, url: str, log: RunLog, observer: str, args: list[Any], proof: list[Any]
) -> None:
    """Bring a distant control into view with one ordinary, guarded scroll.

    Scrolling a long article can finish loading its layout. Before disconnecting,
    pin the original select, header, rows and status across that movement. The
    subsequent change is never dispatched here and can only take place offline.
    """
    params = args.copy()
    params[8] = "locate_page_length"
    handle = page.evaluate_handle(observer, params)
    try:

        def distance() -> int:
            log.gate()
            check_tab_page(page, url)
            info = handle.evaluate("probe=>typeof probe==='function' ? probe() : null")
            if not isinstance(info, dict) or info.get("facts") != proof:
                raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
            step = info.get("step")
            if type(step) is not int or abs(step) > 60000:
                raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
            return step

        step = distance()
        if not step:
            return
        page.mouse.wheel(0, step)
        page._echo_table_scrolled = True
        page.wait_for_timeout(210)
        log.gate()
        check_tab_page(page, url)
        if hasattr(page, "_echo_table_assets"):
            page._echo_table_assets.wait(page, log)
        if distance():
            raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
        log.add("scroll_for_table", steps=1)
    finally:
        handle.dispose()


def reveal_rows(
    page: Any,
    url: str,
    log: RunLog,
    observer: str,
    args: list[Any],
    proof: list[Any],
) -> dict[str, Any]:
    """Rebind, verify the hit target offline, and re-read the full visible prefix."""
    log.gate()
    check_tab_page(page, url)
    details = proof[4]
    pager = isinstance(details, list) and len(details) == 3 and details[0] == "local_pages"
    binding = fingerprint([url, args, proof]) if pager else ""
    again = pager and getattr(page, "_echo_pager_recheck", None) == binding
    if (
        not getattr(page, "_echo_public_context", False)
        or (getattr(page, "_echo_rows_attempted", False) and not again)
        or (pager and (len(args) != 11 or args[4:8] != [None] * 4))
        or getattr(page, "_echo_search_scope", None)
        or getattr(page, "_echo_static_html", False)
        or (len(args) > 8 and not (len(args) == 11 and args[8:] == [None, None, True]))
    ):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    title, columns, prefix, hidden, _ = proof
    total = len(prefix) + hidden
    if not 0 < len(prefix) < total <= MAX_RANK_ROWS:
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    page._echo_rows_attempted = True
    # Never let an unsuccessful change leave an apparently complete table
    # behind for another attempt in this browser context.
    page._echo_rows_verified = False
    page._echo_pager_recheck = None
    # A footer notice can treat continued interaction as acceptance. Never
    # scroll to a control or turn a page while a visible dialog is present.
    check_tab_page(page, url)
    if (
        isinstance(details, list)
        and details[:1] == ["page_length"]
        and len(args) == 11
        and args[4:8] == [None] * 4
        and not getattr(page, "_echo_tab_local", False)
        and not getattr(page, "_echo_table_scrolled", False)
    ):
        _position_length_menu(page, url, log, observer, args, proof)
    page._echo_tab_local = True
    page.context.set_offline(True)
    check_tab_page(page, url)
    log.gate()
    params = [*args, *([None] * max(0, 9 - len(args)))]
    params[8] = proof
    handle = page.evaluate_handle(observer, params)
    try:
        if pager:
            result = traverse_pages(page, url, log, observer, params, handle)
            log.add("read_local_pages", pages=details[1], rows=total)
            page._echo_rows_verified = True
            if not again:
                page._echo_pager_recheck = binding
            return result
        for delay in (90, 160, 310, 640):
            page.wait_for_timeout(delay)
            log.gate()
            check_tab_page(page, url)
            if not handle.evaluate("ready=>typeof ready==='function' && ready()"):
                continue
            result = page.evaluate(observer, args)
            check_tab_page(page, url)
            cells = result.get("cells", [])
            if (
                result.get("title") != title
                or result.get("columns") != columns
                or not result.get("hasHeader")
                or len(cells) != total
                or cells[: len(prefix)] != prefix
                or not handle.evaluate("ready=>ready()")
            ):
                break
            log.gate()
            check_tab_page(page, url)
            log.add(
                "expand_page_length" if isinstance(proof[4], list) else "reveal_table_rows",
                revealed=hidden,
                rows=total,
            )
            page._echo_rows_verified = True
            return dict(result)
    finally:
        handle.dispose()
    raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
