"""Inline scripts/out/glance.json into scripts/glance.html and write docs/glance.html (GitHub Pages).
Run from the repo root after glance_data.py: python scripts/gen_glance.py
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
page = (ROOT / "scripts/glance.html").read_text(encoding="utf-8")
import json
d = json.loads((ROOT / "scripts/out/glance.json").read_text(encoding="utf-8"))
d.pop("res", None)  # staff, salary and space figures: kept for later presentations, not on this page
data = json.dumps(d, separators=(",", ":"))
assert "/*DATA*/null" in page
out = ROOT / "docs/glance.html"
out.write_text(page.replace("/*DATA*/null", data.replace("</", "<\\/")), encoding="utf-8")
print(out, round(out.stat().st_size / 1024), "KB")
