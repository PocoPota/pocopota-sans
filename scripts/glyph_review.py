"""Generate a standalone, offline master review UI from a UFO source directory.

.venv/bin/python scripts/glyph_review.py --sources path/to/sources --label '修正版'
"""
import argparse
import datetime
import hashlib
import json
from pathlib import Path

import ufoLib2
import glyph_sheet as sheet

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=ROOT / 'sources')
    parser.add_argument('--label', default='正式sources')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    sources = args.sources.resolve()
    font = ufoLib2.Font.open(sources / 'PocoPotaSans-Regular.ufo')
    glyphs = sorted(((g.name, g.unicodes[0]) for g in font
                     if g.unicodes and g.unicodes[0] != 32
                     and g.name + '.body' in font), key=lambda g: g[1])
    sheet.server.GLYPHS = glyphs
    project = sheet.load_sources(sources)
    digest = hashlib.sha256()
    for path in sorted(p for p in sources.rglob('*') if p.is_file()):
        digest.update(str(path.relative_to(sources)).encode())
        digest.update(b'\0')
        digest.update(path.read_bytes())
    now = datetime.datetime.now().astimezone()
    masters = [dict(id=id_, label=label, MELT=m, PDNG=p) for id_, label, m, p in [
        ('regular', '通常', 0, 0), ('melting', 'とろけ', 100, 0),
        ('purin', 'プリン', 0, 100), ('meltpurin', 'とろけプリン', 100, 100)]]
    payload = dict(schemaVersion=1, snapshotId=digest.hexdigest(), source=str(sources),
                   label=args.label, generatedAt=now.isoformat(), masters=masters,
                   palette=project['palette']['normal'], glyphs=[])
    codes = dict(glyphs)
    for g in project['glyphs']:
        views = {}
        for m in masters:
            views[m['id']] = {part: ''.join(sheet.svg_path(c['points'], m['MELT']/100,
                                  m['PDNG']/100) for c in contours)
                             for part, contours in g['parts'].items()}
        payload['glyphs'].append(dict(name=g['name'], char=chr(codes[g['name']]),
                                      unicode=f'U+{codes[g["name"]]:04X}', views=views))
    encoded = json.dumps(payload, ensure_ascii=False).replace('<', '\\u003c')
    template = (ROOT / 'scripts/glyph_review.html').read_text()
    output = args.out or ROOT / 'reports' / f'glyph-review-{now:%Y%m%d-%H%M%S}.html'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(template.replace('__REVIEW_DATA__', encoded))
    print(output.resolve())


if __name__ == '__main__':
    main()
