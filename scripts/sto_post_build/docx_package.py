import os
import shutil
import tempfile
import zipfile
from pathlib import Path

from lxml import etree

from .constants import DIRTY_TRUE_RE, WORD_NS

STATISTIC_PLACEHOLDERS = (
    "{{PAGES}}",
    "{{PAGES_WORD}}",
    "{{FIGURES}}",
    "{{TABLES}}",
    "{{SOURCES}}",
    "{{APPENDICES}}",
)


def assert_no_statistic_placeholders(docx_path: str | Path) -> None:
    root = etree.fromstring(read_docx_part(docx_path, "word/document.xml"))
    for paragraph in root.iter(f"{{{WORD_NS}}}p"):
        text = "".join(paragraph.itertext())
        remaining = [value for value in STATISTIC_PLACEHOLDERS if value in text]
        if remaining:
            raise RuntimeError(
                f"Referat statistic placeholders remain in {docx_path}: {', '.join(remaining)}"
            )


def read_docx_part(docx_path: str | Path, part_name: str) -> bytes:
    with zipfile.ZipFile(docx_path, "r") as archive:
        return archive.read(part_name)


def rewrite_docx_part(docx_path: str | Path, part_name: str, part_bytes: bytes) -> None:
    with zipfile.ZipFile(docx_path, "r") as archive:
        names = archive.namelist()
        files = {name: archive.read(name) for name in names}

    files[part_name] = part_bytes
    fd, temp_name = tempfile.mkstemp(suffix=".docx", dir=str(Path(docx_path).parent))
    os.close(fd)
    Path(temp_name).unlink()
    try:
        with zipfile.ZipFile(temp_name, "w", zipfile.ZIP_DEFLATED) as output_archive:
            for name in names:
                output_archive.writestr(name, files[name])
        shutil.move(temp_name, docx_path)
    except Exception:
        if Path(temp_name).exists():
            Path(temp_name).unlink()
        raise


def clear_dirty_fields(docx_path: str | Path) -> int:
    with zipfile.ZipFile(docx_path, "r") as archive:
        names = archive.namelist()
        files = {name: archive.read(name) for name in names}

    document_name = "word/document.xml"
    if document_name not in files:
        return 0

    doc_xml = files[document_name].decode("utf-8")
    cleared = len(DIRTY_TRUE_RE.findall(doc_xml))
    if cleared == 0:
        return 0

    files[document_name] = DIRTY_TRUE_RE.sub('w:dirty="false"', doc_xml).encode("utf-8")
    fd, temp_name = tempfile.mkstemp(suffix=".docx", dir=str(Path(docx_path).parent))
    os.close(fd)
    Path(temp_name).unlink()
    try:
        with zipfile.ZipFile(temp_name, "w", zipfile.ZIP_DEFLATED) as output_archive:
            for name in names:
                output_archive.writestr(name, files[name])
        shutil.move(temp_name, docx_path)
    except Exception:
        if Path(temp_name).exists():
            Path(temp_name).unlink()
        raise

    return cleared


def sanitize_docx_metadata(docx_path: str | Path) -> bool:
    """Erase host Office account metadata stamped by Word on Save."""
    cp_ns = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
    dc_ns = "http://purl.org/dc/elements/1.1/"
    changed = False
    with zipfile.ZipFile(docx_path, "r") as archive:
        entries = archive.infolist()
        files = {entry.filename: archive.read(entry.filename) for entry in entries}

    if "docProps/core.xml" in files:
        root = etree.fromstring(files["docProps/core.xml"])
        core_changed = False
        creator_node = root.find(f"{{{dc_ns}}}creator")
        clean_author = ""
        if creator_node is not None:
            raw_creator = (creator_node.text or "").strip()
            if raw_creator and raw_creator.lower() != "un-named":
                clean_author = raw_creator
            if (creator_node.text or "") != clean_author:
                creator_node.text = clean_author
                core_changed = True

        last_mod_node = root.find(f"{{{cp_ns}}}lastModifiedBy")
        if last_mod_node is not None and (last_mod_node.text or "") != clean_author:
            last_mod_node.text = clean_author
            core_changed = True

        if core_changed:
            files["docProps/core.xml"] = etree.tostring(
                root, xml_declaration=True, encoding="UTF-8", standalone=True
            )
            changed = True

    if "docProps/app.xml" in files:
        app_root = etree.fromstring(files["docProps/app.xml"])
        app_changed = False
        for node in app_root.iter(etree.Element):
            local = etree.QName(node).localname
            if local in {"Company", "Manager"} and (node.text or ""):
                node.text = ""
                app_changed = True
        if app_changed:
            files["docProps/app.xml"] = etree.tostring(
                app_root, xml_declaration=True, encoding="UTF-8", standalone=True
            )
            changed = True

    if not changed:
        return False

    fd, temp_name = tempfile.mkstemp(suffix=".docx", dir=str(Path(docx_path).parent))
    os.close(fd)
    try:
        with zipfile.ZipFile(temp_name, "w", zipfile.ZIP_DEFLATED) as output_archive:
            for entry in entries:
                output_archive.writestr(entry, files[entry.filename])
        os.replace(temp_name, docx_path)
    finally:
        Path(temp_name).unlink(missing_ok=True)

    return True
