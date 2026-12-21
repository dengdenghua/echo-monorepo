"""Bounded offline traversal for a local, reversible table pager.

Only visible slices are read. The controller pins the exact table, header, row
nodes and footer, binds controls by role, label and range, and never navigates.
"""

from __future__ import annotations

from typing import Any, NoReturn

from .browser_research_tabs import check_tab_page
from .research_contract import ResearchStop, RunLog

_MAX_PAGES = 6

# Inside the table observer's finish(). Require all rows in the same DOM and
# a contiguous, exhaustive "Showing A–B of N" range. A detached or remote
# page is never accepted as a complete ranking, even when it has no hidden rows.
LOCAL_PAGER = r"""
        const localFooter=()=>{
          for(const base of [table,table.parentElement]){
            const foot=base.nextElementSibling;
            if(!foot)continue;
            const pageControl='nav[aria-label="Pagination" i],.pagination,button[aria-label="Next page" i]';
            return foot.matches(pageControl)||foot.querySelector(pageControl) ? foot : null;
          }
          return null;
        };
        // A requested prefix of a remote table has a different contract
        // from a local pager. Read links, never click a page-size control.
        if(shortlist && paged){
          if(mode!=="column" || !target?.[2]?.length || target[3] ||
             wrapper || controls().length || table.classList.contains("dataTable") ||
             hidden || !page.hasHeader || !values.length || !safeSurface(true) ||
             page.sharedNotes || page.modelColumns || page.monthColumns || page.measurementProof ||
             table.tBodies.length!==1 || table.tFoot || table.matches("[aria-busy=true]"))return reject;
          const pager='nav[aria-label="Pagination" i],nav[aria-label="分页"],.pagination,.pager';
          let strip=null;
          for(const root of [table,table.parentElement]){
            const foot=root.nextElementSibling;
            if(!foot)continue;
            if(root!==table && root.querySelectorAll('table,[role=table],[role=grid]').length!==1)break;
            const list=[...(foot.matches(pager)?[foot]:foot.querySelectorAll(pager))].filter(visible);
            if(list.length===1)strip=list[0];
            break;
          }
          if(!strip || strip.closest("form,dialog,table,aside,[hidden],[inert],[aria-hidden=true],[contenteditable]") ||
             strip.querySelector("form,input,button,select,textarea,[contenteditable],iframe") ||
             strip.querySelectorAll("a[href]").length>160)return reject;
          const current=[...strip.querySelectorAll('[aria-current=page],.active,.current,a[href]>strong,a[href]>b')].filter(visible);
          if(current.length){
            const name=text(current[0]);
            if(!/^[123]$/.test(name) || current.some(n=>text(n)!==name ||
               !(n.contains(current[0]) || current[0].contains(n)) ||
               (n.matches("strong,b") && (text(n.parentElement)!==name ||
                  n.parentElement.href!==location.href))))return reject;
            page.rankPage=Number(name);
          }else if(strip.querySelector("[aria-current],.active,.current,strong,b"))return reject;
          const adjacent=[];
          for(const a of strip.querySelectorAll('a[href]')){
            if(!visible(a) || a.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true],.disabled') ||
               a.relList.contains("prev") || a.closest("[aria-current=page],.active"))continue;
            const name=text(a), alt=norm(a.getAttribute("aria-label"));
            const next=/^(next( page)?|下一页|下页)\s*[>›»→]*$/i;
            const arrow=/^[>›»→]*$/.test(name) && (a.relList.contains("next") || next.test(alt));
            if(!arrow && !next.test(name) && !/^[123]$/.test(name))continue;
            if(a.matches("[download],[onclick],[ping],[role],[aria-haspopup]") ||
               (a.target && a.target!=="_self") || a.href.length>800 ||
               (alt && !arrow && alt!==name && !(next.test(alt) && next.test(name)) &&
                 !(/^[123]$/.test(name) && alt.toLowerCase()==="page "+name)))return reject;
            adjacent.push([arrow?"Next":name,a.href]);
          }
          if(!current.length){
            // Some default landings expose a numbered page one and a
            // Next arrow to the very same link. Require a fresh full-table
            // comparison on the visibly numbered page before proceeding.
            const ones=adjacent.filter(([n])=>n==="1");
            const next=adjacent.filter(([n])=>/^(next( page)?|下一页|下页)\s*[>›»→]*$/i.test(n));
            if(ones.length!==1 || next.length!==1 || next[0][1]!==ones[0][1] ||
               adjacent.filter(([n])=>n==="2").length!==1 || location.search ||
               !strip.matches("ul,ol") || !strip.classList.contains("pagination"))return reject;
            page.rankLanding=ones[0][1];
            page.rankPage=1;
          }
          page.links=adjacent;
        }
        const foot=!paged && localFooter();
        if(foot){
          const host=foot.parentElement;
          const blocked='a,form,dialog,[aria-modal=true],[role=dialog],[contenteditable],[aria-busy=true],[inert]';
          const unsafe='[form],[formaction],[popovertarget],[command],[commandfor],[onclick],[download],'+
            '[aria-haspopup],[aria-expanded],[role],[aria-labelledby],[aria-describedby],[title],[aria-controls]';
          if(!hidden || !shortlist || mode!=="column" || !target?.[2]?.length ||
             page.sharedNotes || page.modelColumns || page.monthColumns || !page.hasHeader ||
             !table.tHead || table.tHead.rows.length!==1 || table.tBodies.length!==1 || table.tFoot ||
             !values.length || rows.length!==values.length+hidden || rows.length>limit ||
             !host.matches("section,article,main,figure,div") || !host.contains(table) ||
             foot.children.length!==2 || !foot.matches("div,footer"))return reject;
          const [marker,nav]=foot.children;
          const header=table.tHead, head=header.rows[0];
          const ids=page.identities||null;
          const safeRow=r=>visible(r) && r.cells.length===page.columns.length &&
            [...r.cells].every(c=>c.colSpan===1 && c.rowSpan===1 && visible(c));
          const safe=()=>table.isConnected && visible(table) && table.tHead===header &&
            header.rows.length===1 && header.rows[0]===head && safeRow(head) &&
            table.tBodies.length===1 && table.tBodies[0]===body && !table.tFoot &&
            body.rows.length===rows.length && rows.every((r,i)=>body.rows[i]===r) &&
            host.contains(table) && host.querySelectorAll('table,[role=table],[role=grid]').length===1 &&
            host.querySelectorAll('nav,[role=navigation]').length===1 &&
            !table.closest(blocked) && !foot.closest(blocked) &&
            !host.querySelector('iframe,textarea,select,form,object,[contenteditable],[aria-busy=true]') &&
            host.querySelectorAll("input").length<=1 &&
            [...host.querySelectorAll("input")].every(i=>i.type==="search"&&!i.value&&!i.form&&visible(i)) &&
            safeSurface() &&
            foot===localFooter() && host===foot.parentElement && visible(foot) &&
            foot.children.length===2 && marker===foot.firstElementChild && nav===foot.lastElementChild &&
            marker.matches("span,p,small") && visible(marker) && !marker.childElementCount &&
            !marker.matches('[aria-label],[aria-labelledby],[title],[onclick]') &&
            nav.matches('nav[aria-label="Pagination" i]') && visible(nav) && !nav.matches(unsafe);
          const range=()=>{
            if(!safe())return null;
            const m=/^Showing ([1-9]\d{0,3})\s*[-–]\s*([1-9]\d{0,3}) of ([1-9]\d{0,3})(?: (?:entries|rows))?$/i.exec(text(marker));
            if(!m || +m[3]!==rows.length || +m[1]>+m[2] || +m[2]>rows.length)return null;
            const first=+m[1]-1, end=+m[2];
            return rows.every((r,i)=>i>=first&&i<end ? safeRow(r) : !visible(r)) ? [first,end] : null;
          };
          const bounds=range();
          if(!bounds || bounds[1]-bounds[0]!==values.length)return reject;
          // The driver requests this only between two live controller checks.
          if(reveal==="visible_slice")return page;
          const size=values.length, count=Math.ceil(rows.length/size);
          if(bounds[0]!==0 || count<2 || count>__MAX_PAGES__)return reject;
          const bind=index=>{
            const span=range();
            if(!span || span[0]!==index*size || span[1]!==Math.min((index+1)*size,rows.length))return null;
            const buttons=[...nav.children];
            if(buttons.length!==count+2 || buttons.some(b=>
              !b.matches('button[type="button"]') || !visible(b) || b.matches(unsafe) ||
              b.childElementCount || b.form || b.closest('[aria-disabled=true],fieldset[disabled],[role=link],[onclick]') ||
              getComputedStyle(b).pointerEvents==="none" && !b.disabled))return null;
            const prev=buttons[0], next=buttons.at(-1);
            if(!/^Previous page$/i.test(prev.getAttribute("aria-label")||"") ||
               !/^Next page$/i.test(next.getAttribute("aria-label")||"") ||
               !/^(?:‹|«|←|Previous(?: page)?)$/i.test(text(prev)) ||
               !/^(?:›|»|→|Next(?: page)?)$/i.test(text(next)) ||
               prev.disabled!==(index===0) || next.disabled!==(index===count-1) ||
               prev.hasAttribute("aria-current") || next.hasAttribute("aria-current") ||
               buttons.slice(1,-1).some((b,i)=>b.disabled || b.hasAttribute("aria-label") ||
                 text(b)!==String(i+1) || b.getAttribute("aria-current")!==(i===index?"page":null)))return null;
            return {prev,next};
          };
          if(!bind(0))return reject;
          const facts=[page.title,page.columns,values,hidden,["local_pages",count,ids]];
          if(!reveal)return {collapsedRows:facts};
          if(JSON.stringify(reveal)!==JSON.stringify(facts))return reject;
          const heading=text(header);
          let expected=0, returning=false;
          return ([index,direction])=>{
            if(index!==expected || !visible(header) || text(header)!==heading)return false;
            const controls=bind(index);
            if(!controls)return false;
            if(!direction)return true;
            if(direction!==(returning?-1:1) || index+direction<0 || index+direction>=count)return false;
            const b=direction>0?controls.next:controls.prev;
            const snapshot=()=>rows.slice(index*size,(index+1)*size).map(text);
            const before=JSON.stringify(snapshot());
            b.scrollIntoView({behavior:"instant",block:"center",inline:"center"});
            const box=b.getBoundingClientRect(), current=bind(index);
            if(!current || current.prev!==controls.prev || current.next!==controls.next ||
               b.disabled || text(header)!==heading || JSON.stringify(snapshot())!==before ||
               document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)!==b)return false;
            expected+=direction;
            if(expected===count-1)returning=true;
            HTMLElement.prototype.click.call(b);
            return true;
          };
        }
""".replace("__MAX_PAGES__", str(_MAX_PAGES))


def _incomplete() -> NoReturn:
    raise ResearchStop("table_rows_incomplete", "needs_user_takeover")


def traverse_pages(
    page: Any, url: str, log: RunLog, observer: str, params: list[Any], handle: Any
) -> dict[str, Any]:
    """Read forward and back without visiting a URL or trusting a hidden cell."""
    title, columns, first, hidden, (_, count, identities) = params[8]
    total = len(first) + hidden
    if (
        type(count) is not int
        or not 2 <= count <= _MAX_PAGES
        or count != (total + len(first) - 1) // len(first)
    ):
        _incomplete()
    read = params.copy()
    read[8] = "visible_slice"

    def check(index: int, direction: int = 0) -> bool:
        log.gate()
        check_tab_page(page, url)
        return handle.evaluate("(f,p)=>typeof f==='function' && f(p)", [index, direction]) is True

    snapshots: list[dict[str, Any]] = []
    steps = [*range(count), *range(count - 2, -1, -1)]
    for step, index in enumerate(steps):
        if step:
            previous = steps[step - 1]
            if not check(previous, index - previous):
                _incomplete()
            for delay in (90, 160, 310, 640):
                page.wait_for_timeout(delay)
                if check(index):
                    break
            else:
                _incomplete()
        elif not check(index):
            _incomplete()
        observed = page.evaluate(observer, read)
        if (
            not check(index)
            or observed.get("title") != title
            or observed.get("columns") != columns
            or observed.get("hasHeader") is not True
            or len(observed.get("cells", [])) != min(len(first), total - len(first) * index)
            or any(
                observed.get(k)
                for k in (
                    "sharedNotes",
                    "modelColumns",
                    "monthColumns",
                    "overflow",
                    "invalidTab",
                    "missingTable",
                )
            )
        ):
            _incomplete()
        if step < count:
            snapshots.append(observed)
        elif any(snapshots[index].get(k) != observed.get(k) for k in ("cells", "identities")):
            _incomplete()
    if snapshots[0]["cells"] != first or snapshots[0].get("identities") != identities:
        _incomplete()
    combined = {**snapshots[0], "cells": [r for s in snapshots for r in s["cells"]]}
    if (
        len(combined["cells"]) != total
        or sum(len(" ".join(row)) for row in combined["cells"]) > 400000
    ):
        _incomplete()
    if any("identities" in s for s in snapshots):
        if not identities or any(
            not s.get("identities") or s["identities"][0] != identities[0] for s in snapshots
        ):
            _incomplete()
        ids = [key for s in snapshots for key in s["identities"][1:]]
        if len(ids) != total or len(set(ids)) != total:
            _incomplete()
        combined["identities"] = [identities[0], *ids]
    log.gate()
    check_tab_page(page, url)
    return combined
