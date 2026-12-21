"""Recognize narrowly defined public document aliases without running interstitial scripts."""

from __future__ import annotations

import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

_VERSIONED = re.compile(
    r"(?P<base>(?:/[a-zA-Z0-9][a-zA-Z0-9._-]{0,63})*)/"
    r"(?:stable|latest|current)/(?P<file>[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}\.x?html?)"
)
_VERSION = r"v?[0-9]{1,4}(?:\.[0-9]{1,4}){1,3}"
_LIMIT = 32_768


def chapter_landing(source: str) -> str:
    """The only permissible shortened spelling for a numbered HTML chapter.

    This is a comparison value, not permission to make a request. The
    original URL must independently return a permanent redirect to it.
    """
    parsed = urlsplit(source)
    if (
        parsed.scheme != "https"
        or "?" in source
        or "#" in source
        or not re.fullmatch(
            r"(?:/[A-Za-z0-9][A-Za-z0-9_-]{0,62})+/"
            r"[a-z0-9]{2,48}(?:-[a-z0-9]{2,48}){1,8}\.html",
            parsed.path,
        )
    ):
        return ""
    return source.removesuffix(".html")


def article_alias(source: str, target: str) -> bool:
    """Two or more unchanged slug words, same folder, separator and extension."""
    parent, _, old = source.rpartition("/")
    folder, _, new = target.rpartition("/")
    if not old or not new or parent != folder or old == new:
        return False
    short, long = sorted((old, new), key=len)
    return bool(
        re.fullmatch(r"[a-z0-9]{2,48}(?:-[a-z0-9]{2,48}){1,8}\.(?:x?html?|php)", short)
        and long in ("the-" + short, "a-" + short, "an-" + short)
    )


def release_directory(entry: str, resolved: str) -> bool:
    """Allow one explicit floating release to resolve to a numbered directory.

    A translated site, different subtree or another floating release would
    change the authority granted by the supplied documentation index.
    """
    try:
        before, after = urlsplit(entry), urlsplit(resolved)
    except (TypeError, ValueError):
        return False
    if (
        before.scheme != "https"
        or after.scheme != before.scheme
        or not before.netloc
        or before.netloc != after.netloc
        or any([before.query, after.query, before.fragment, after.fragment])
    ):
        return False
    a = before.path.split("/")
    b = after.path.split("/")
    if a[-1] or b[-1] or len(a) != len(b) or len(a) < 4:
        return False
    if not all(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}", part) for part in a[1:-1]):
        return False
    tokens = {"stable", "current", "latest"}
    indices = [i for i, s in enumerate(a) if s in tokens]
    if len(indices) != 1:
        return False
    idx = indices[0]
    return (
        a[:idx] == b[:idx] and a[idx + 1 :] == b[idx + 1 :] and bool(re.fullmatch(_VERSION, b[idx]))
    )


def version_path(source: str, target: str) -> bool:
    """Keep the entire document path except for the explicit release marker."""
    parsed = _VERSIONED.fullmatch(source)
    if not parsed or parsed["file"].split(".")[0].lower() in {
        "index",
        "default",
        "home",
        "main",
        "overview",
    }:
        return False
    return bool(
        re.fullmatch(
            re.escape(parsed["base"]) + "/" + _VERSION + "/" + re.escape(parsed["file"]), target
        )
    )


class _Head(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.invalid = False
        self.inside = False
        self.started = False
        self.ended = False
        self.implicit = False
        self.title = False
        self.refresh: list[str] = []
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"base", "form", "iframe", "object", "template", "noscript", "svg", "table"}:
            self.invalid = True
        if self.title:
            self.invalid = True
        if tag == "head":
            self.invalid |= self.started or self.ended
            self.started = True
            self.inside = True
        elif tag in ("meta", "link", "title", "style", "script"):
            # Static documentation generators can omit both head tags.
            # Only a leading block of metadata can qualify in that case.
            if not self.started and not self.ended:
                self.started = self.implicit = self.inside = True
            if tag == "title":
                self.title = True
        elif tag != "html":
            self.invalid |= self.inside and not self.implicit
            self.inside = False
            self.ended = True
        if tag not in ("link", "meta"):
            return
        values = {k: v or "" for k, v in attrs}
        if len(values) != len(attrs):
            self.invalid = True
        if tag == "meta" and values.get("http-equiv", "").strip().lower() == "refresh":
            self.refresh.append(values.get("content", ""))
            self.invalid |= not self.inside
        if tag == "link" and "canonical" in values.get("rel", "").lower().split():
            self.links.append(values.get("href", ""))
            self.invalid |= not self.inside

    def handle_endtag(self, tag: str) -> None:
        if tag == "head":
            self.invalid |= self.implicit or not self.inside
            self.inside = False
            self.ended = True
        if tag == "title":
            self.title = False


def possible_manual(entry: str) -> bool:
    return bool(_VERSIONED.fullmatch(urlsplit(entry).path))


def release_alias(entry: str, document: bytes) -> str:
    """Recognize a zero-delay refresh corroborated by an independent canonical link.

    Return a candidate only. The caller still checks origin, URL policy, active
    scope and destination before the browser can issue the single replacement GET.
    """
    if not document or len(document) > _LIMIT or not possible_manual(entry):
        return ""
    head = _Head()
    try:
        head.feed(document.decode("utf-8-sig"))
        head.close()
    except (ValueError, AssertionError):
        return ""
    if (
        head.invalid
        or not head.started
        or head.title
        or (head.inside and not head.implicit)
        or len(head.links) != 1
        or len(head.refresh) != 1
    ):
        return ""
    notice = re.fullmatch(r"0\s*;\s*url\s*=\s*([^\s]+)", head.refresh[0].strip(), re.I)
    if not notice or not head.links[0]:
        return ""
    paths = (head.links[0], notice[1])
    if any(
        not item.isascii()
        or re.search(r"[\\%?#\s\x00-\x1f]", item)
        or item.startswith("//")
        or any(segment in (".", "..") for segment in item.removeprefix("../").split("/"))
        for item in paths
    ):
        return ""
    try:
        dest = urljoin(entry, paths[0])
        src = urlsplit(entry)
        final = urlsplit(dest)
        if (
            dest != urljoin(entry, paths[1])
            or final.scheme != "https"
            or src.netloc != final.netloc
            or src.query
            or src.fragment
            or not version_path(src.path, final.path)
        ):
            return ""
    except ValueError:
        return ""
    return dest
