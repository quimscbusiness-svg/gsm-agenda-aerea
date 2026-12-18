import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from sync.expedientes import Local, document_events, named_events, scan


class Lectura(unittest.TestCase):
    def test_movimiento(self):
        with tempfile.TemporaryDirectory() as base:
            root = Path(base)
            folder = root/"00_EXPORT"/"01_EN PREPARACION"/"BEA990100 BCN - JFK ETD 21Dec"
            folder.mkdir(parents=True)
            (root/"01_IMPORT"/"02_Pdte NOA"/"BIA990101 HKG-BCN").mkdir(parents=True)
            reader = Local(root)
            rows = scan(reader)
            self.assertEqual([x["stage"] for x in rows], ["prep", "noa"])
            self.assertEqual(rows[1]["events"], [])
            parent = root/"00_EXPORT"/"03_PENDIENTE FSU"
            parent.mkdir()
            folder.rename(parent/folder.name)
            after = scan(reader)
            self.assertEqual(len(after), 2)
            self.assertEqual(after[0]["e"], rows[0]["e"])
            self.assertEqual(after[0]["stage"], "fsu")
            self.assertEqual(after[0]["d"], "JFK")

    def test_fuentes(self):
        anchor = dt.date(2026, 12, 20)
        self.assertEqual(named_events("ETA 04 ENE", anchor)[0]["d"], "2027-01-04")
        self.assertEqual(named_events("ETD 31-02", anchor), [])
        self.assertEqual(named_events("2px 07Jan pdte booking", anchor), [])
        msg = "FOH/19DEC1540/BCN/T4K50\r\nRCS/20DEC1000/BCN/T4K50".encode("utf-16-le")
        events = document_events(msg, ".msg", anchor)
        self.assertEqual([e["k"] for e in events], ["FOH", "RCS"])
        self.assertEqual(events[0]["t"], "15:40")
        self.assertEqual(document_events(b"Subject: FSU\n\nNo data", ".eml", anchor), [])
        with patch("sync.expedientes.PdfReader") as pdf:
            page = pdf.return_value.pages[0]
            page.extract_text.return_value = "Fecha recogida: 19/12/2026 10:05\nEn Barcelona, a 11/12/2026"
            self.assertEqual(document_events(b"", ".pdf", anchor),
                             [dict(k="PICK", d="2026-12-19", t="10:05", source="order")])

    def test_rama_ausente(self):
        with tempfile.TemporaryDirectory() as base:
            (Path(base)/"00_EXPORT").mkdir()
            with self.assertRaises(ValueError):
                scan(Local(base))


if __name__ == "__main__":
    unittest.main()
