"""Small original connectivity fixtures, independent of the KiCad installation."""
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

from fluxbench.kicad import parse_netlist


XML = """<export version="E"><components>
<comp ref="D1"><value>1N4148</value><fields>
<field name="Fluxbench.Model">fb-d-full-1</field>
<field name="Fluxbench.Pins">ba</field></fields></comp>
<comp ref="R1"><value>1k</value><libsource lib="Device" part="R"/></comp>
<comp ref="U1"><value>Unknown</value><libsource lib="Custom" part="Alien"/></comp>
</components><nets>
<net name="+3V3"><node ref="D1" pin="2"/><node ref="R1" pin="1"/></net>
<net name="Net-(R1-Pad2)"><node ref="R1" pin="2"/><node ref="U1" pin="A7"/></net>
<net name="/Ctrl/Σ[7]"><node ref="D1" pin="1" pinfunction="K"/></net>
<net name="/ctrl/Σ[7]"><node ref="U1" pin="A8"/></net>
</nets></export>"""


class KiCad(unittest.TestCase):
    def test_inventory(self):
        p = parse_netlist(XML)
        self.assertEqual(list(p["nets"]), ["+3V3", "Net-(R1-Pad2)", "/Ctrl/Σ[7]", "/ctrl/Σ[7]"])
        self.assertEqual(p["nets"]["/Ctrl/Σ[7]"][0]["pinfunction"], "K")
        self.assertEqual(p["components"]["U1"]["pins"]["A7"], "Net-(R1-Pad2)")
        self.assertEqual(p["mapping"], {"found": ["D1"], "similar": ["R1"], "missing": ["U1"]})
        self.assertEqual(p["components"]["D1"]["terminals"], {"a": "2", "b": "1"})
        for ref in ("R1", "U1"):
            self.assertNotIn("terminals", p["components"][ref])

    def test_no_guessing(self):
        for xml in (XML.replace(">ba<", ">aa<"), XML.replace(">ba<", "><"),
                    XML.replace("fb-d-full-1", "fb-d-full-9"),
                    XML.replace('pin="1" pinfunction', 'pin="3" pinfunction'),
                    XML.replace('</nets>', '<net name="n"><node ref="D1" pin="3"/></net></nets>')):
            p = parse_netlist(xml)
            self.assertFalse(p["mapping"]["found"])
            self.assertNotIn("terminals", p["components"]["D1"])

    def test_unwired_library_pin_prevents_assignment(self):
        xml = XML.replace('<value>1N4148', '<libsource lib="Demo" part="D"/><value>1N4148')
        library = """<libparts><libpart lib="Demo" part="D"><pins>
            <pin num="1"/><pin num="2"/><pin num="3"/>
            </pins></libpart></libparts>"""
        project = parse_netlist(xml.replace("</export>", library + "</export>"))
        self.assertIn("D1", project["mapping"]["similar"])
        self.assertNotIn("terminals", project["components"]["D1"])

    def test_ambiguous_connectivity(self):
        for xml in (XML.replace("/ctrl/", "/Ctrl/"), XML.replace("A8", "A7"),
                    XML.replace('ref="U1" pin="A8"', 'ref="U2" pin="A8"'),
                    "<!DOCTYPE export>" + XML, "<export/>"):
            with self.assertRaises(ValueError):
                parse_netlist(xml)


if __name__ == "__main__":
    unittest.main()
