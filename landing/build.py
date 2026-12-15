"""Builds index.html from template.html by embedding slip.svg (the hero image)."""
import base64, pathlib
here = pathlib.Path(__file__).parent
slip = base64.b64encode((here / "slip.svg").read_bytes()).decode()
html = (here / "template.html").read_text().replace("__SLIP__", "data:image/svg+xml;base64," + slip)
(here / "index.html").write_text(html)
print(f"index.html: {len(html)} bytes")
