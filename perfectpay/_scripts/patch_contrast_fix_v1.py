#!/usr/bin/env python3
"""
CONTRAST_FIX_V1
Corrige baixo contraste das secoes OBJECTION_BREAKERS_V1 e COMPETITOR_ATTACK_V1
no tema dark. Substitui blocos <style> dessas secoes por versoes com:
  - Fundos solidos escuros (em vez de translucidos esverdeados)
  - Textos com alpha alto ou cor solida
  - Headlines #fff puro 800 weight
  - Mantem suporte light mode
Atomic write. Idempotente via marker CONTRAST_FIX_V1.
Aplica em EN+ES heavy+light (4 arquivos).
"""
import re, sys, os, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def atomic_write_text(path: Path, data: str):
    encoded = data.encode("utf-8")
    fd, tmp = tempfile.mkstemp(prefix=".tmp_" + path.name + "_", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(encoded)
        os.replace(tmp, str(path))
    except Exception:
        try: os.unlink(tmp)
        except OSError: pass
        raise

FILES = [
    "ingles/cta-unified.html",
    "ingles/light/cta-unified.html",
    "espanhol/cta-unified.html",
    "espanhol/light/cta-unified.html",
]

# === OBJECTION BREAKERS - high contrast ===
OB_CSS_NEW = """<style>
/* OBJECTION_BREAKERS_V1 + CONTRAST_FIX_V1 */
.objection-breakers {
    margin: 12px 8px 24px;
    padding: 20px 14px 18px;
    background: #111827;
    border: 1px solid rgba(34,197,94,0.40);
    border-radius: 14px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25);
}
.ob-title {
    text-align: center;
    color: #ffffff;
    font-size: 17px;
    font-weight: 800;
    margin: 0 0 6px;
    letter-spacing: 0.1px;
    line-height: 1.25;
}
.ob-sub {
    text-align: center;
    color: #cbd5e1;
    font-size: 13px;
    margin: 0 0 14px;
    line-height: 1.4;
}
.ob-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
}
.ob-card {
    background: #1f2937;
    border: 1px solid rgba(34,197,94,0.25);
    border-radius: 11px;
    padding: 12px 10px 14px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-height: 100px;
}
.ob-icon {
    font-size: 24px;
    line-height: 1;
    margin-bottom: 4px;
}
.ob-headline {
    color: #4ade80;
    font-size: 13.5px;
    font-weight: 800;
    line-height: 1.2;
    margin: 0;
}
.ob-text {
    color: #e5e7eb;
    font-size: 12px;
    line-height: 1.4;
    margin: 0;
}
body.theme-light .objection-breakers {
    background: #ffffff;
    border-color: rgba(34,197,94,0.50);
    box-shadow: 0 4px 16px rgba(0,0,0,0.06);
}
body.theme-light .ob-title { color: #111827; }
body.theme-light .ob-sub { color: #4b5563; }
body.theme-light .ob-card {
    background: #f0fdf4;
    border-color: rgba(34,197,94,0.30);
}
body.theme-light .ob-headline { color: #15803d; }
body.theme-light .ob-text { color: #1f2937; }
@media (min-width: 600px) {
    .ob-grid { grid-template-columns: repeat(4, 1fr); gap: 12px; }
    .ob-card { min-height: 120px; }
}
</style>"""

# === COMPETITOR ATTACK - high contrast ===
CA_CSS_NEW = """<style>
/* COMPETITOR_ATTACK_V1 + CONTRAST_FIX_V1 */
.comp-attack {
    margin: 0 8px 22px;
    padding: 20px 14px 16px;
    background: #111827;
    border: 1px solid rgba(239,68,68,0.35);
    border-radius: 14px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25);
}
.ca-title {
    text-align: center;
    color: #ffffff;
    font-size: 17px;
    font-weight: 800;
    margin: 0 0 6px;
    line-height: 1.25;
}
.ca-sub {
    text-align: center;
    color: #cbd5e1;
    font-size: 12.5px;
    margin: 0 0 14px;
    line-height: 1.4;
}
.ca-table-wrap {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    border-radius: 10px;
    border: 1px solid rgba(255,255,255,0.10);
    background: #0b1220;
}
.ca-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
    color: #e5e7eb;
    min-width: 480px;
}
.ca-table th,
.ca-table td {
    padding: 10px 11px;
    border-top: 1px solid rgba(255,255,255,0.08);
    text-align: left;
    line-height: 1.35;
}
.ca-table thead th {
    background: #1f2937;
    border-top: none;
    font-size: 11.5px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #cbd5e1;
    font-weight: 800;
}
.ca-table thead th.col-us {
    color: #ffffff;
    background: #166534;
}
.ca-table thead th.col-them {
    color: #ffffff;
    background: #991b1b;
}
.ca-table td.cell-us {
    color: #4ade80;
    background: rgba(34,197,94,0.10);
    font-weight: 700;
    text-align: center;
}
.ca-table td.cell-them {
    color: #fca5a5;
    background: rgba(239,68,68,0.08);
    text-align: center;
    font-weight: 600;
}
.ca-disclaimer {
    color: #9ca3af;
    font-size: 10.5px;
    margin: 12px 4px 0;
    line-height: 1.4;
    text-align: left;
}
.ca-quote {
    margin: 18px 8px 18px;
    padding: 18px 16px 16px;
    background: #111827;
    border-left: 4px solid #22c55e;
    border-radius: 10px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.20);
}
.ca-quote-text {
    color: #ffffff;
    font-size: 14.5px;
    font-style: italic;
    line-height: 1.5;
    margin: 0 0 10px;
    font-weight: 500;
}
.ca-quote-author {
    color: #cbd5e1;
    font-size: 12.5px;
    margin: 0;
    font-weight: 600;
}
.ca-microcopy {
    text-align: center;
    color: #fbbf24;
    font-size: 13px;
    margin: 8px 8px 18px;
    line-height: 1.4;
    font-weight: 700;
}
body.theme-light .comp-attack {
    background: #ffffff;
    border-color: rgba(239,68,68,0.40);
    box-shadow: 0 4px 16px rgba(0,0,0,0.06);
}
body.theme-light .ca-title { color: #111827; }
body.theme-light .ca-sub { color: #4b5563; }
body.theme-light .ca-table-wrap { background: #ffffff; border-color: #e5e7eb; }
body.theme-light .ca-table { color: #1f2937; }
body.theme-light .ca-table thead th { color: #4b5563; background: #f3f4f6; }
body.theme-light .ca-table thead th.col-us { color: #ffffff; background: #16a34a; }
body.theme-light .ca-table thead th.col-them { color: #ffffff; background: #dc2626; }
body.theme-light .ca-table td.cell-us { color: #15803d; background: #f0fdf4; }
body.theme-light .ca-table td.cell-them { color: #b91c1c; background: #fef2f2; }
body.theme-light .ca-disclaimer { color: #6b7280; }
body.theme-light .ca-quote { background: #f0fdf4; border-left-color: #16a34a; }
body.theme-light .ca-quote-text { color: #111827; }
body.theme-light .ca-quote-author { color: #4b5563; }
body.theme-light .ca-microcopy { color: #b45309; }
@media (min-width: 600px) {
    .ca-table { min-width: 0; font-size: 13.5px; }
}
</style>"""

# Match the previous CSS blocks (with markers) and replace.
OB_OLD_RE = re.compile(
    r"<style>\s*\n/\* OBJECTION_BREAKERS_V1.*?</style>",
    re.DOTALL
)
CA_OLD_RE = re.compile(
    r"<style>\s*\n/\* COMPETITOR_ATTACK_V1.*?</style>",
    re.DOTALL
)

def patch_file(path: Path) -> str:
    txt = path.read_text(encoding="utf-8")
    if "CONTRAST_FIX_V1" in txt:
        return "skip-already-applied"

    changes = []
    m1 = OB_OLD_RE.search(txt)
    if m1:
        txt = txt[:m1.start()] + OB_CSS_NEW + txt[m1.end():]
        changes.append("ob")
    m2 = CA_OLD_RE.search(txt)
    if m2:
        txt = txt[:m2.start()] + CA_CSS_NEW + txt[m2.end():]
        changes.append("ca")

    if not changes:
        return "skip-no-blocks-found"

    atomic_write_text(path, txt)
    return f"patched [{','.join(changes)}]"

def main():
    results = {}
    for rel in FILES:
        p = ROOT / rel
        if not p.exists():
            results[rel] = "missing"
            continue
        results[rel] = patch_file(p)
    for k, v in results.items():
        print(f"  {v:30s} {k}")
    print()
    fail = [k for k, v in results.items() if not v.startswith("patched") and not v.startswith("skip-already")]
    if fail:
        print(f"FAILED: {fail}")
        sys.exit(1)
    print("OK")

if __name__ == "__main__":
    main()
