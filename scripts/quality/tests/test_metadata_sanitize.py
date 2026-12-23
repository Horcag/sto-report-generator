import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts.sto_post_build.docx_package import sanitize_docx_metadata

CORE_HEADER = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    "<cp:coreProperties "
    'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
    'xmlns:dc="http://purl.org/dc/elements/1.1/">'
)
APP_NS = "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"


class TestDocxMetadataSanitization(unittest.TestCase):
    def _make_docx(self, path: Path, parts: dict[str, bytes]) -> None:
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, payload in parts.items():
                archive.writestr(name, payload)

    def test_strips_host_last_modified_by_and_keeps_document_author(self) -> None:
        core_xml = (
            f"{CORE_HEADER}"
            "<dc:creator>Иванов Иван Иванович</dc:creator>"
            "<cp:lastModifiedBy>Host Account Leak</cp:lastModifiedBy>"
            "</cp:coreProperties>"
        )
        app_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<Properties xmlns="{APP_NS}">'
            "<Company>Private Corp</Company>"
            "<Manager>Private Manager</Manager>"
            "</Properties>"
        )
        body = b"<w:document/>"
        with tempfile.TemporaryDirectory() as tmp:
            docx_path = Path(tmp) / "sample.docx"
            self._make_docx(
                docx_path,
                {
                    "docProps/core.xml": core_xml.encode("utf-8"),
                    "docProps/app.xml": app_xml.encode("utf-8"),
                    "word/document.xml": body,
                },
            )

            self.assertTrue(sanitize_docx_metadata(docx_path))
            self.assertFalse(sanitize_docx_metadata(docx_path))

            with zipfile.ZipFile(docx_path, "r") as archive:
                new_core = archive.read("docProps/core.xml").decode("utf-8")
                new_app = archive.read("docProps/app.xml").decode("utf-8")
                self.assertEqual(archive.read("word/document.xml"), body)

            self.assertNotIn("Host Account Leak", new_core)
            self.assertIn("<dc:creator>Иванов Иван Иванович</dc:creator>", new_core)
            self.assertIn("<cp:lastModifiedBy>Иванов Иван Иванович</cp:lastModifiedBy>", new_core)
            self.assertNotIn("Private Corp", new_app)
            self.assertNotIn("Private Manager", new_app)

    def test_clears_unnamed_creator_and_foreign_last_modified_by(self) -> None:
        core_xml = (
            f"{CORE_HEADER}"
            "<dc:creator>Un-named</dc:creator>"
            "<cp:lastModifiedBy>Host Account Leak</cp:lastModifiedBy>"
            "</cp:coreProperties>"
        )
        app_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<Properties xmlns="{APP_NS}">'
            "<Company></Company>"
            "</Properties>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            docx_path = Path(tmp) / "unnamed.docx"
            self._make_docx(
                docx_path,
                {
                    "docProps/core.xml": core_xml.encode("utf-8"),
                    "docProps/app.xml": app_xml.encode("utf-8"),
                },
            )

            self.assertTrue(sanitize_docx_metadata(docx_path))
            self.assertFalse(sanitize_docx_metadata(docx_path))

            with zipfile.ZipFile(docx_path, "r") as archive:
                new_core = archive.read("docProps/core.xml").decode("utf-8")

            self.assertNotIn("Un-named", new_core)
            self.assertNotIn("Host Account Leak", new_core)

    def test_handles_missing_parts_and_nodes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            only_body = Path(tmp) / "only_body.docx"
            self._make_docx(only_body, {"word/document.xml": b"<w:document/>"})
            self.assertFalse(sanitize_docx_metadata(only_body))

            no_creator = Path(tmp) / "no_creator.docx"
            self._make_docx(
                no_creator,
                {
                    "docProps/core.xml": (
                        f"{CORE_HEADER}<cp:lastModifiedBy>Leaked Host</cp:lastModifiedBy>"
                        "</cp:coreProperties>"
                    ).encode(),
                    "word/document.xml": b"<w:document/>",
                },
            )
            self.assertTrue(sanitize_docx_metadata(no_creator))
            with zipfile.ZipFile(no_creator, "r") as archive:
                core = archive.read("docProps/core.xml").decode("utf-8")
                self.assertEqual(archive.read("word/document.xml"), b"<w:document/>")
            self.assertNotIn("Leaked Host", core)

            no_last_mod = Path(tmp) / "no_last_mod.docx"
            self._make_docx(
                no_last_mod,
                {
                    "docProps/core.xml": (
                        f"{CORE_HEADER}<dc:creator>  Петров П. П.  </dc:creator>"
                        "</cp:coreProperties>"
                    ).encode(),
                },
            )
            self.assertTrue(sanitize_docx_metadata(no_last_mod))
            with zipfile.ZipFile(no_last_mod, "r") as archive:
                core = archive.read("docProps/core.xml").decode("utf-8")
            self.assertIn("<dc:creator>Петров П. П.</dc:creator>", core)

    def test_handles_app_xml_comment_and_prefixed_company(self) -> None:
        app_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<ep:Properties xmlns:ep="{APP_NS}">'
            "<!-- comment node must not break QName -->"
            "<ep:Company>Prefixed Corp</ep:Company>"
            "<ep:Manager>Prefixed Manager</ep:Manager>"
            "</ep:Properties>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            docx_path = Path(tmp) / "prefixed.docx"
            self._make_docx(docx_path, {"docProps/app.xml": app_xml.encode("utf-8")})

            self.assertTrue(sanitize_docx_metadata(docx_path))
            self.assertFalse(sanitize_docx_metadata(docx_path))
            with zipfile.ZipFile(docx_path, "r") as archive:
                new_app = archive.read("docProps/app.xml").decode("utf-8")
            self.assertNotIn("Prefixed Corp", new_app)
            self.assertNotIn("Prefixed Manager", new_app)
            self.assertIn("<!-- comment node must not break QName -->", new_app)


if __name__ == "__main__":
    unittest.main()
