from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway.fs_router import create_fs_router


def _archive(entries: dict[str, str]) -> bytes:
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        for name, content in entries.items():
            archive.writestr(name, content)
    return buffer.getvalue()


def _write_docx(path: Path, text: str) -> Path:
    path.write_bytes(
        _archive(
            {
                "word/document.xml": (
                    '<w:document xmlns:w="urn:w"><w:body><w:p><w:r>'
                    f"<w:t>{text}</w:t>"
                    "</w:r></w:p></w:body></w:document>"
                )
            }
        )
    )
    return path


def _write_xlsx(path: Path) -> Path:
    path.write_bytes(
        _archive(
            {
                "xl/workbook.xml": (
                    '<workbook xmlns="urn:x" xmlns:r="urn:r"><sheets>'
                    '<sheet name="Metrics" sheetId="1" r:id="rId1"/>'
                    "</sheets></workbook>"
                ),
                "xl/_rels/workbook.xml.rels": (
                    '<Relationships xmlns="urn:rels"><Relationship Id="rId1" '
                    'Target="worksheets/sheet1.xml"/></Relationships>'
                ),
                "xl/sharedStrings.xml": '<sst xmlns="urn:x"><si><t>Budget</t></si></sst>',
                "xl/worksheets/sheet1.xml": (
                    '<worksheet xmlns="urn:x"><sheetData><row>'
                    '<c r="A1" t="s"><v>0</v></c><c r="B1"><v>99</v></c>'
                    "</row></sheetData></worksheet>"
                ),
            }
        )
    )
    return path


def _write_pptx(path: Path) -> Path:
    path.write_bytes(
        _archive(
            {
                "ppt/slides/slide1.xml": (
                    '<p:sld xmlns:p="urn:p" xmlns:a="urn:a">'
                    "<a:t>Roadmap</a:t><a:t>Milestone 1</a:t></p:sld>"
                )
            }
        )
    )
    return path


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ECHO_FS_ALLOWED_ROOTS", str(tmp_path))
    app = FastAPI()
    app.include_router(create_fs_router())
    return TestClient(app)


def test_local_preview_keeps_scope_and_does_not_execute_markup(client, tmp_path):
    file = tmp_path / "sample.html"
    file.write_text("<script>alert(1)</script>")
    response = client.get("/api/fs/preview", params={"path": str(file)})
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/octet-stream"
    assert response.headers["content-disposition"].startswith("attachment")
    assert response.headers["cache-control"] == "no-store"

    office_response = client.get(
        "/api/fs/preview",
        params={
            "path": str(file),
            "office_preview": "true",
            "office_fidelity_preview": "true",
        },
    )
    assert office_response.status_code == 200
    assert office_response.headers["content-type"] == "application/octet-stream"
    assert office_response.headers["content-disposition"].startswith("attachment")

    outside = tmp_path.parent / "outside-preview.txt"
    outside.write_text("private")
    try:
        assert client.get("/api/fs/preview", params={"path": str(outside)}).status_code == 403
    finally:
        outside.unlink()


def test_preview_missing_and_oversized_files(client, tmp_path):
    path = tmp_path / "missing.pdf"
    assert client.get("/api/fs/preview", params={"path": str(path)}).status_code == 404
    with path.open("wb") as f:
        f.truncate(25 * 1024 * 1024)
    assert client.get("/api/fs/preview", params={"path": str(path)}).status_code == 413


def test_raster_preview_has_passive_media_type(client, tmp_path):
    path = tmp_path / "sample.png"
    path.write_bytes(b"image-test")
    response = client.get("/api/fs/preview", params={"path": str(path)})
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"


def test_docx_office_preview_returns_inert_structured_html(client, tmp_path):
    path = _write_docx(tmp_path / "spec.docx", "&lt;script&gt;alert(1)&lt;/script&gt;")
    response = client.get(
        "/api/fs/preview",
        params={"path": str(path), "office_preview": "true"},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert response.headers["x-echo-office-preview"] == "structured"
    csp = response.headers["content-security-policy"]
    assert "default-src 'none'" in csp
    assert "script-src" not in csp
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in response.text
    assert "<script" not in response.text


def test_xlsx_and_pptx_office_preview_render_structured_html(client, tmp_path):
    xlsx = _write_xlsx(tmp_path / "model.xlsx")
    xlsx_res = client.get(
        "/api/fs/preview",
        params={"path": str(xlsx), "office_preview": "true"},
    )
    assert xlsx_res.status_code == 200
    assert xlsx_res.headers["content-type"].startswith("text/html")
    assert xlsx_res.headers["x-echo-office-preview"] == "structured"
    assert "Budget" in xlsx_res.text
    assert ">99</td>" in xlsx_res.text

    pptx = _write_pptx(tmp_path / "deck.pptx")
    pptx_res = client.get(
        "/api/fs/preview",
        params={"path": str(pptx), "office_preview": "true"},
    )
    assert pptx_res.status_code == 200
    assert pptx_res.headers["content-type"].startswith("text/html")
    assert pptx_res.headers["x-echo-office-preview"] == "structured"
    assert "Roadmap" in pptx_res.text
    assert "Milestone 1" in pptx_res.text


def test_office_fidelity_preview_prefers_fidelity_then_falls_back(client, tmp_path, monkeypatch):
    docx = _write_docx(tmp_path / "plan.docx", "Structured Body")
    monkeypatch.setattr(
        "runtime.sensing.gateway._fs_file_preview.render_office_fidelity_preview",
        lambda _p: "<!doctype html><html><body><div>Fidelity Render</div></body></html>",
    )
    fidelity_res = client.get(
        "/api/fs/preview",
        params={
            "path": str(docx),
            "office_preview": "true",
            "office_fidelity_preview": "true",
        },
    )
    assert fidelity_res.status_code == 200
    assert fidelity_res.headers["x-echo-office-preview"] == "fidelity"
    assert "Fidelity Render" in fidelity_res.text

    monkeypatch.setattr(
        "runtime.sensing.gateway._fs_file_preview.render_office_fidelity_preview",
        lambda _p: None,
    )
    fallback_res = client.get(
        "/api/fs/preview",
        params={
            "path": str(docx),
            "office_preview": "true",
            "office_fidelity_preview": "true",
        },
    )
    assert fallback_res.status_code == 200
    assert fallback_res.headers["x-echo-office-preview"] == "structured"
    assert "Structured Body" in fallback_res.text


def test_legacy_doc_office_preview_uses_pdf_fallback_when_available(client, tmp_path, monkeypatch):
    doc_path = tmp_path / "legacy.doc"
    doc_path.write_bytes(b"\xd0\xcf\x11\xe0legacy")
    converted_pdf = tmp_path / "converted.pdf"
    converted_pdf.write_bytes(b"%PDF-1.4\n")

    monkeypatch.setattr(
        "runtime.sensing.gateway._fs_file_preview.render_office_fidelity_preview",
        lambda _p: None,
    )
    monkeypatch.setattr(
        "runtime.sensing.gateway._fs_file_preview.render_office_pdf",
        lambda _p: converted_pdf,
    )
    pdf_res = client.get(
        "/api/fs/preview",
        params={"path": str(doc_path), "office_preview": "true"},
    )
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.headers["x-echo-office-preview"] == "pdf"
    assert pdf_res.headers["content-disposition"].startswith("inline")

    monkeypatch.setattr(
        "runtime.sensing.gateway._fs_file_preview.render_office_pdf",
        lambda _p: None,
    )
    raw_res = client.get(
        "/api/fs/preview",
        params={"path": str(doc_path), "office_preview": "true"},
    )
    assert raw_res.status_code == 200
    assert raw_res.headers["content-type"] == "application/octet-stream"
    assert raw_res.headers["content-disposition"].startswith("attachment")


def test_office_preview_enforces_scope_and_size_limits(client, tmp_path):
    missing_docx = tmp_path / "missing.docx"
    assert (
        client.get(
            "/api/fs/preview",
            params={"path": str(missing_docx), "office_preview": "true"},
        ).status_code
        == 404
    )

    outside_docx = _write_docx(tmp_path.parent / "outside-preview.docx", "Secret")
    try:
        assert (
            client.get(
                "/api/fs/preview",
                params={"path": str(outside_docx), "office_preview": "true"},
            ).status_code
            == 403
        )
    finally:
        outside_docx.unlink()

    huge_docx = tmp_path / "huge.docx"
    with huge_docx.open("wb") as f:
        f.truncate(25 * 1024 * 1024)
    assert (
        client.get(
            "/api/fs/preview",
            params={"path": str(huge_docx), "office_preview": "true"},
        ).status_code
        == 413
    )
