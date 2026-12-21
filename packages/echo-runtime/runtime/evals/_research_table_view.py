"""Independent evidence for two printed layouts in the public column benchmark."""

from __future__ import annotations

import re
from typing import Any


def _restated_heading(label: str, columns: tuple[str, ...]) -> bool:
    """Match a whole multi-word heading when its content words change order."""
    # Indexed captions can put the subject before the measure. Use only
    # painted words, never hidden cells, guessed synonyms or a page URL.
    if not 1 <= len(label) <= 180:
        return False
    words = set(re.findall(r"(?<!\w)[A-Za-z]{3,}(?!\w)", label.lower()))
    for field in columns:
        if not re.fullmatch(r"[A-Za-z]+(?: [A-Za-z]+){1,8}", field):
            continue
        tokens = {
            token
            for token in field.lower().split()
            if token
            not in {"a", "an", "the", "on", "in", "of", "to", "by", "for", "along", "at", "and"}
        }
        if len(tokens) >= 2 and min(map(len, tokens)) >= 3 and tokens <= words:
            return True
    return False


def column_summary(page: Any, columns: tuple[str, ...]) -> tuple[Any, str] | None:
    """Find one labelled native disclosure, using visible titles alone."""
    if len(columns) != 2:
        return None
    terms = [
        re.compile(rf"(?<![A-Za-z0-9_]){re.escape(field)}(?![A-Za-z0-9_])", re.IGNORECASE)
        for field in columns
        if len(field.strip()) >= 2
    ]
    options = page.locator("details:not([open]):has(table) > summary:visible").element_handles()
    if not 1 <= len(options) <= 24:
        return None
    matching = []
    for option in options:
        title = " ".join(option.inner_text().split())
        if any(term.search(title) for term in terms):
            matching.append((option, title))
    if not matching and not page.locator("table:visible").count():
        if len(options) == 1:
            caption = " ".join(options[0].inner_text().split())
            if _restated_heading(caption, columns):
                return options[0], caption
        # A reference may have a subject name instead of either field.
        # Use only an unambiguous painted reference heading; the independent
        # reader must still find BOTH columns and verify every returned cell.
        for option in options:
            title = " ".join(option.inner_text().split())
            if re.fullmatch(r"[A-Za-z][A-Za-z -]{1,54} reference Show", title) and (
                option.evaluate(
                    """s=>!!s.querySelector(":scope > :is(h2,h3,h4):first-child + span:last-child")"""
                )
            ):
                matching.append((option, title))
    if len(matching) > 1:
        raise ValueError("reference_disclosure_ambiguous")
    return matching[0] if matching else None


def reveal_column_table(page: Any, summary: tuple[Any, str]) -> None:
    """After the reference browser goes offline, reveal only that same text control."""
    # Bind the element before the click. A locator ordinal could otherwise
    # resolve to another disclosure when the selected one stops being closed.
    node, title = summary
    if " ".join(node.inner_text().split()) != title or not node.evaluate(
        """s => {
            const panel=s.parentElement;
            if (!s.matches("details:not([open]) > summary:first-of-type") ||
                panel.querySelectorAll("table").length !== 1 ||
                s.closest("a,button,form,dialog,[role=button],[role=link],[contenteditable]," +
                          "[aria-hidden=true],[hidden],[inert],[onclick],[ontoggle]")) return false;
            if (s.childElementCount) {
                const [h,flag]=s.children;
                if (s.childElementCount!==2 || !h.matches("h2,h3,h4") || h.childElementCount ||
                    !flag.matches("span") || flag.innerText.trim()!=="Show" ||
                    [...panel.querySelectorAll('summary,summary *'),panel].some(n=>n.getAttributeNames().some(a=>a.startsWith('on'))) ||
                    !h.getClientRects().length || !flag.getClientRects().length ||
                    s.innerText.trim().split(/\\s+/).join(" ")!==h.innerText.trim()+" Show" ||
                    s.querySelector("a,button,iframe,input,select,textarea,[role=link],[role=button],"+
                       "[onclick],[onpointerdown],[tabindex],[contenteditable]")) return false;
            }
            for (let p=s; p; p=p.parentElement) {
                const style=getComputedStyle(p);
                if (+style.opacity===0 || style.visibility!=="visible") return false;
            }
            return true;
        }"""
    ):
        raise ValueError("reference_disclosure_ambiguous")
    before = page.url
    original = node.evaluate_handle(
        """s => [s.parentElement, s.parentElement.querySelector("table"), ...s.children]"""
    )
    try:
        node.click(timeout=3000)
        if (
            page.url != before
            or len(page.context.pages) != 1
            or not node.evaluate(
                r"""(s,[panel,table,heading,status]) => s.isConnected &&
                    s.matches("details[open] > summary:first-of-type") && s.parentElement===panel &&
                    panel.querySelectorAll("table").length===1 && panel.querySelector("table")===table &&
                    table.getBoundingClientRect().height>0 &&
                    (heading ? s.childElementCount===2 && s.firstElementChild===heading &&
                        s.lastElementChild===status && status.innerText.trim()==="Hide"
                      : !s.childElementCount)""",
                original,
            )
        ):
            raise ValueError("reference_rows_not_revealed")
        label = " ".join(node.inner_text().split())
        if label != (
            title.removesuffix(" Show") + " Hide"
            if node.evaluate("s => !!s.childElementCount")
            else title
        ):
            raise ValueError("reference_caption_changed")
    finally:
        original.dispose()


def reveal_column_group(page: Any, summary: tuple[Any, str]) -> None:
    """If a reference and its explanations both contain a table, inspect both.

    Work offline, choose controls by painted captions before the first click,
    and let the reference reader enforce joint uniqueness *across* the sheets.
    Never infer which table contains a field from a guessed subject title.
    """
    node, title = summary
    if (
        not re.fullmatch(r"[A-Za-z][A-Za-z -]{1,54} reference Show", title)
        or page.locator("table:visible").count()
    ):
        reveal_column_table(page, summary)
        return
    options = page.locator("details:not([open]):has(table) > summary:visible").element_handles()
    if not 2 <= len(options) <= 4:
        reveal_column_table(page, summary)
        return
    pending = []
    for other in options:
        if other.evaluate("(s,t)=>s===t", node):
            continue
        name = " ".join(other.inner_text().split())
        if not re.fullmatch(
            r"(?:theory|formulas?|notes|definitions?|examples?)(?: (?:&|and) (?:theory|formulas?|notes|definitions?|examples?))? Show",
            name,
            re.I | re.ASCII,
        ) or not other.evaluate(
            """s=>!!s.querySelector(":scope > :is(h2,h3,h4):first-child + span:last-child")"""
        ):
            reveal_column_table(page, summary)
            return
        pending.append((other, name))
    batch = [summary, *pending]
    if len(batch) != len(options) or len({label for _, label in batch}) != len(batch):
        raise ValueError("reference_disclosure_ambiguous")
    originals = []
    try:
        for control, _ in batch:
            originals.append(
                control.evaluate_handle(
                    """s=>[s.parentElement,s.parentElement.querySelector("table"),...s.children]"""
                )
            )

        def verify(opened: int) -> None:
            for i, ((control, label), identity) in enumerate(zip(batch, originals, strict=True)):
                expected = label.removesuffix(" Show") + " Hide" if i < opened else label
                if (
                    not control.evaluate(
                        """(s,[nodes,open]) => {
                        const [panel,table,h,status] = nodes;
                        return s.isConnected && s.parentElement===panel && panel.open===open &&
                            panel.querySelector("table")===table && panel.querySelectorAll("table").length===1 &&
                            s.children.length===2 && s.children[0]===h && s.children[1]===status &&
                            table !== null && (!open || table.getBoundingClientRect().height>0);
                    }""",
                        [identity, i < opened],
                    )
                    or " ".join(control.inner_text().split()) != expected
                ):
                    raise ValueError("reference_disclosure_ambiguous")

        verify(0)
        for order, item in enumerate(batch, 1):
            reveal_column_table(page, item)
            verify(order)
    finally:
        for identity in originals:
            identity.dispose()


def scrolled_headings(table: Any) -> list[str]:
    """Require a unique, visible header bound column by column to one complete body.

    A zero-height sizing row alone supplies no evidence. Take every label
    from the painted header. Its structural twin and the independently
    visible record count must agree before using the rendered row order.
    """
    labels = table.evaluate(
        r"""body => {
            const panel=body.closest(".dataTables_scrollBody");
            if (!panel || panel!==body.parentElement ||
                !body.tHead || body.tHead.getBoundingClientRect().height!==0) return [];
            const top=panel.previousElementSibling;
            const frame=panel.parentElement;
            const id=body.id;
            const unique=k=>[...document.querySelectorAll("[id]")].filter(e=>e.id===k).length===1;
            if (!/^[A-Za-z][A-Za-z0-9_:-]{0,79}$/.test(id) || !unique(id) ||
                !top?.matches(".dataTables_scrollHead") ||
                !frame.matches(".dataTables_scroll") || frame.children.length!==2 ||
                frame.querySelectorAll("table").length!==2 ||
                body.tBodies.length!==1 || body.tFoot || body.tHead.rows.length!==1) return null;
            const clean=s=>s.replace(/\s+/g," ").trim();
            function painted(n) {
                if (!n || n.getBoundingClientRect().height<=0 || n.getBoundingClientRect().width<=0 ||
                    n.closest("[hidden],[inert],[aria-hidden=true],[aria-busy=true]")) return false;
                for (let p=n; p; p=p.parentElement) {
                    const style=getComputedStyle(p);
                    if (+style.opacity===0 || style.visibility!=="visible") return false;
                }
                return true;
            }
            const copy=top.querySelector("table");
            if (!copy || copy.id || copy.tBodies.length || copy.tFoot || copy.tHead?.rows.length!==1 ||
                !painted(copy) || !painted(body)) return null;
            const row=copy.tHead.rows[0], sizing=body.tHead.rows[0];
            if (row.cells.length!==sizing.cells.length || row.cells.length<2) return null;
            const headings=[];
            for (const [j,cell] of [...row.cells].entries()) {
                const other=sizing.cells[j], title=clean(cell.innerText);
                if (!painted(cell) || !title || title!==clean(other.textContent) ||
                    ![cell,other].every(c=>c.tagName==="TH" && c.colSpan===1 && c.rowSpan===1 &&
                        c.getAttribute("aria-controls")===id)) return null;
                headings.push(title);
            }
            const rows=[...body.tBodies[0].rows];
            const key=id+"_info", status=document.getElementById(key);
            if (!rows.length || !unique(key) || body.getAttribute("aria-describedby")!==key ||
                !status?.matches("[role=status]") || !painted(status) ||
                clean(status.innerText)!=="Showing 1 to "+rows.length+" of "+rows.length+" entries" ||
                rows.some(r=>r.cells.length!==headings.length || !painted(r) ||
                    [...r.cells].some(c=>c.rowSpan!==1 || c.colSpan!==1 || !painted(c)))) return null;
            return headings;
        }"""
    )
    if labels is None:
        raise ValueError("reference_header_binding")
    return [str(label) for label in labels]
