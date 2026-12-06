"""Validate initial design artifacts; NOT a production app or integration test."""
import json, sqlite3
from pathlib import Path
root=Path(__file__).resolve().parents[1]
for i in range(1,18):
    assert len(list((root/'docs').glob(f'{i:02}_*.md')))==1, i
for path in [root/'README.md',root/'AGENTS.md',root/'CLAUDE.md',root/'prompts/DEVELOPMENT.md',root/'prompts/TECHNICAL_VALIDATION.md',root/'prompts/QUALITY_REVIEW.md']:
    assert path.is_file() and path.stat().st_size>0,path
for f in root.glob('schemas/*.json'): json.loads(f.read_text(encoding='utf-8'))
for f in root.glob('fixtures/*.json'): json.loads(f.read_text(encoding='utf-8'))
for f in root.glob('fixtures/*.jsonl'):
    for line in f.read_text(encoding='utf-8').splitlines(): json.loads(line)
for i in range(1,10):
    matches=list((root/'references/ui').glob(f'{i:02}_*.png'));assert len(matches)==1,i
    assert matches[0].read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
con=sqlite3.connect(':memory:');con.executescript((root/'schemas/001_initial.sql').read_text()); con.executescript((root/'schemas/002_google_workspace.sql').read_text())
assert con.execute('pragma foreign_keys').fetchone()[0]==1
assert con.execute('pragma integrity_check').fetchone()[0]=='ok'
con.execute("insert into workspaces values('w','fixture',0)")
con.execute("insert into integrations(id,workspace_id,provider,account_ref) values('i','w','slack','fixture')")
con.execute("insert into source_items(id,integration_id,external_id,source_type,synced_at) values('s','i','e','message',0)")
def reject(sql):
    try: con.execute(sql)
    except sqlite3.IntegrityError: return
    raise AssertionError('expected constraint rejection: '+sql)
reject("insert into source_items(id,integration_id,external_id,source_type,synced_at) values('s2','i','e','message',0)")
con.execute("insert into tasks(id,workspace_id,title,created_by,created_at,updated_at) values('t','w','fixture','user',0,0)")
reject("insert into task_dependencies(task_id,depends_on_task_id) values('t','t')")
reject("insert into time_blocks(id,workspace_id,kind,title,start_at,end_at,timezone) values('b','w','work','fixture',10,1,'Asia/Tokyo')")
reject("update tasks set priority=101 where id='t'")
reject("insert into tasks(id,workspace_id,title,created_by,created_at,updated_at) values('x','missing','fixture','user',0,0)")
con.execute("insert into integrations(id,workspace_id,provider,account_ref) values('g','w','google_classroom','fixture')")
con.execute("insert into google_workspace_connections(integration_id,service,adapter) values('g','classroom','gasapi')")
reject("update google_workspace_connections set read_allowed=1 where integration_id='g'")
con.execute("insert into classroom_courses(integration_id,course_id,last_synced_at) values('g','c',0)")
con.execute("insert into classroom_coursework(integration_id,course_id,coursework_id,last_synced_at) values('g','c','cw',0)")
assert con.execute("select submission_state from classroom_coursework").fetchone()[0]=='unknown'
reject("insert into classroom_coursework(integration_id,course_id,coursework_id,last_synced_at) values('g','c','cw',0)")
reject("update classroom_coursework set submission_state='invalid'")
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
cases=json.loads((root/'fixtures/google_workspace_cases.json').read_text())
f=next(x for x in cases if x['id']=='GW02'); d=f['input']['dueDate']; t=f['input']['dueTime']; assert datetime(d['year'],d['month'],d['day'],t['hours'],t['minutes'],tzinfo=timezone.utc).astimezone(ZoneInfo('Asia/Tokyo')).isoformat()==f['expectedTokyo']
count=con.execute("select count(*) from sqlite_master where type='table'").fetchone()[0]
assert not con.execute('pragma foreign_key_check').fetchall()
print(f'PASS: 17 docs, 9 PNGs, JSON/JSONL parse, SQLite {count} tables, integrity + 8 constraint checks + submission default + UTC fixture.')
print('NOT RUN: real OAuth, integrations, Electron app, app-server, runtime permissions, end-to-end and user tests.')

# v1.2 brand assets (structural checks, no external packages required)
import struct
from xml.etree import ElementTree
brand=root/'assets/brand'
for stem in ['symbol-black','symbol-white','wordmark-black','wordmark-white','lockup-horizontal-black','lockup-horizontal-white','lockup-vertical-black','lockup-vertical-white','icon-ios-dark','icon-ios-light','icon-macos-dark','icon-macos-light','splash-desktop-dark','splash-desktop-light','splash-ios-dark','splash-ios-light']:
    ElementTree.parse(brand/(stem+'.svg'))
    b=(brand/(stem+'.png')).read_bytes();assert b[:8]==b'\x89PNG\r\n\x1a\n'
    if stem.startswith('icon-ios'): assert struct.unpack('>II',b[16:24])==(1024,1024) and b[25]==2
icns=(brand/'YOHALIO.icns').read_bytes();assert icns[:4]==b'icns' and struct.unpack('>I',icns[4:8])[0]==len(icns)
assert json.loads((root/'schemas/design-tokens.json').read_text())['brand']['name']=='YOHALIO'
assert (root/'references/brand/approved-concept-A.png').is_file()
print('PASS: 16 SVG + 16 PNG assets, iOS RGB 1024, ICNS container header, brand tokens and reference board.')
