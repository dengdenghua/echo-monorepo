"""Package the two production Vite directories with a trusted Echo AI runtime wheel."""

import argparse
import hashlib
import json
import shutil
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Fixed synthetic exercise data. Never read a participant's files.
SAMPLES = (("A", 376, 0, 322, 359), ("B", 518, 2, 486, 452), ("C", 673, 4, 618, 645))
ASSET_EXTENSIONS = {
    ".css",
    ".html",
    ".ico",
    ".jpg",
    ".js",
    ".md",
    ".png",
    ".svg",
    ".ttf",
    ".txt",
    ".webmanifest",
    ".webp",
    ".woff",
    ".woff2",
}


def inputs(ai: Path, receiver: Path, wheel: Path):
    for name in ("preview.py", "使用说明.txt", "试用者操作卡.txt"):
        destination = "samples/" + name if name == "试用者操作卡.txt" else name
        yield destination, (HERE / name).read_text(encoding="utf-8").encode()

    for group, ordered, returns, warehouse, dispatch in SAMPLES:
        counts = {"returns": returns, "ordered": ordered}
        yield (
            f"samples/{group}组/warehouse.json",
            json.dumps({"shipped": warehouse, **counts}).encode(),
        )
        yield (
            f"samples/{group}组/dispatch.json",
            json.dumps({**counts, "shipped": dispatch}).encode(),
        )

    with zipfile.ZipFile(wheel) as pkg:
        for member in sorted(pkg.namelist()):
            if member.endswith("/"):
                continue
            if member.split("/")[0] not in {
                "runtime",
                "tools",
                "protocols",
                "echo_runtime",
            } and not (member.startswith("echo_ai_runtime-") and ".dist-info/" in member):
                raise ValueError(f"Unexpected wheel member {member}")
            yield f"packages/{member}", pkg.read(member)

    for root, prefix, title, script in (
        (ai, "web", "ECHO AI", 'src="/assets/'),
        (receiver, "receiver", "ECHO OS", 'src="./assets/'),
    ):
        index = (root / "index.html").read_text(encoding="utf-8")
        if f"<title>{title}</title>" not in index or script not in index:
            raise ValueError(f"Expected production entry for {title}")
        for path in sorted(root.rglob("*")):
            if path.is_symlink() or path.resolve() != path.absolute():
                raise ValueError(f"Linked build path {path}")
            if path.is_dir():
                continue
            if path.suffix not in ASSET_EXTENSIONS or path.name.startswith("."):
                raise ValueError(f"Unexpected build asset {path}")
            yield prefix + "/" + path.relative_to(root).as_posix(), path.read_bytes()


def build(ai: Path, receiver: Path, wheel: Path, out: Path):
    digests = {}
    seen = set()
    if out.exists() or out.suffix != ".zip":
        raise ValueError("Choose an unused .zip path")
    with tempfile.TemporaryFile() as stream:
        with zipfile.ZipFile(stream, "w") as archive:
            for name, blob in inputs(ai, receiver, wheel):
                if (
                    "\\" in name
                    or ":" in name
                    or name.casefold() in seen
                    or any(part in ("", ".", "..") for part in name.split("/"))
                ):
                    raise ValueError(f"Unsafe or duplicate path {name}")
                seen.add(name.casefold())
                digests[name] = hashlib.sha256(blob).hexdigest()
                archive.writestr(zipfile.ZipInfo(name), blob, compress_type=zipfile.ZIP_DEFLATED)
            for name in ("runtime/__init__.py", "runtime/sensing/gateway/_comparison_handoffs.py"):
                if f"packages/{name}" not in digests:
                    raise ValueError(f"Missing {name}")
            manifest = {
                "wheel_sha256": hashlib.sha256(wheel.read_bytes()).hexdigest(),
                "synthetic": True,
                "sha256": digests,
            }
            archive.writestr(zipfile.ZipInfo("manifest.json"), json.dumps(manifest, sort_keys=True))
        stream.seek(0)
        with out.open("xb") as dest:
            shutil.copyfileobj(stream, dest)
    print(f"{len(digests)} files plus manifest in {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("ai", "os", "wheel", "out"):
        parser.add_argument("--" + flag, required=True, type=Path)
    args = parser.parse_args()
    build(args.ai, args.os, args.wheel, args.out)
