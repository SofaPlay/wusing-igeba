import gzip
import json
import re
import shutil
import sqlite3
import sys
import tempfile
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit


def text(value, limit):
    return ''.join(char for char in value if unicodedata.category(char) not in ('Cc', 'Cf')).strip()[:limit]


def image(value):
    if len(value) <= 2048 and not re.search(r'[\s\\#]', value):
        try:
            url = urlsplit(value)
            if url.scheme in ('http', 'https') and url.hostname and url.username is None:
                return value
        except ValueError:
            pass
    return ''


def charts(db):
    for number, original, picture in db.execute('''
        SELECT number,name,picture FROM source_playlists WHERE package_type=4 ORDER BY sort_no,number
    '''):
        cover = image(picture)
        series = re.search(r'/rank/(R_[A-Z0-9_]+)\.[a-z]+(?:\?.*)?$', cover, re.I)
        key = series[1].upper() if series else number
        title = re.sub(r'[（(](?:\d{4}-\d{2}-\d{2}|\d{4}第\d+期)[)）]$', '', text(original, 160)).strip()
        yield (number, title or text(original, 160), cover, key, key == 'R_HOT' or title == '热歌榜')


def rows(db):
    for number, name, singer, language, version, initials, pinyin in db.execute('''
        SELECT number,name,singer,language,version,pinyin,pinyin_full FROM source_songs ORDER BY sort_no,number
    '''):
        yield (0, number, text(name, 200), text(singer, 160), text(language, 32), text(version, 100),
               text(initials, 512), text(pinyin, 512))
    for number, name, area, kind, portrait, initials, pinyin in db.execute('''
        SELECT number,name,region,type,image_url,pinyin,pinyin_full FROM source_singers ORDER BY sort_no,number
    '''):
        yield (1, number, text(name, 160), text(area, 32), text(kind, 32), image(portrait),
               text(initials, 512), text(pinyin, 512))
    for chart in charts(db):
        yield (2, *chart)
    for row in db.execute('''
        SELECT ps.playlist_number,ps.song_number FROM source_playlist_songs ps
        JOIN source_songs s ON s.number=ps.song_number
        JOIN source_playlists p ON p.number=ps.playlist_number AND p.package_type=4
        WHERE ps.package_type=4 ORDER BY ps.playlist_number,ps.sort_no,ps.song_number
    '''):
        yield (3, *row)
    for row in db.execute('''
        SELECT ss.singer_number,ss.song_number FROM source_singer_songs ss
        JOIN source_songs s ON s.number=ss.song_number JOIN source_singers sg ON sg.number=ss.singer_number
        ORDER BY ss.singer_number,s.sort_no,s.number
    '''):
        yield (4, *row)


def source_rows(source):
    if source.name.endswith('.json.gz'):
        with gzip.open(source, 'rt', encoding='utf-8') as snapshot:
            yield from json.load(snapshot)
    else:
        with sqlite3.connect(source.resolve().as_uri() + '?mode=ro', uri=True) as db:
            yield from rows(db)


def build(source, target):
    sdk = Path(__file__).resolve().parent.parent / 'node_modules' / '@wusing-ktv' / 'song-source-sdk'
    schema = (sdk / 'catalog-schema.sql').read_text(encoding='utf-8')
    statements = (
        'INSERT INTO songs VALUES (?,?,?,?,?,?,?)', 'INSERT INTO singers VALUES (?,?,?,?,?,?,?)',
        'INSERT INTO charts VALUES (?,?,?,?,?)', 'INSERT INTO chart_tracks VALUES (?,?)',
        'INSERT INTO singer_tracks VALUES (?,?)',
    )
    with tempfile.TemporaryDirectory() as work:
        catalog = Path(work) / 'catalog.sqlite'
        db = sqlite3.connect(catalog)
        try:
            db.execute('PRAGMA foreign_keys=ON')
            db.executescript(schema)
            with db:
                for record_type, *values in source_rows(source):
                    db.execute(statements[record_type], values)
            db.execute('VACUUM')
        finally:
            db.close()
        target.parent.mkdir(parents=True, exist_ok=True)
        with catalog.open('rb') as data, target.open('xb') as output:
            with gzip.GzipFile(fileobj=output, filename='', mode='wb', mtime=0, compresslevel=9) as encoded:
                shutil.copyfileobj(data, encoded)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python src/export-catalog.py <reference.sqlite|snapshot.json.gz> <src/assets/catalog.sqlite.gz>')
    build(Path(sys.argv[1]), Path(sys.argv[2]))
