#!/usr/bin/env python3
"""Publish Live Stats on Modrinth: the project page (from docs/modrinth.md), icon, gallery, and a
version from mod/build/jar (one Modrinth version per loader). Needs MODRINTH_TOKEN in .env (never committed; never printed here).

  scripts/modrinth.py page [--new-gallery]   # description, tags, links, icon, gallery (only if empty, unless --new-gallery)
  scripts/modrinth.py version 3.4.0   # upload the Fabric and NeoForge jars, changelog from the GitHub release
"""
import json, pathlib, subprocess, sys, urllib.request, uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = 'https://api.modrinth.com/v2'
SLUG = 'live-stats'
FABRIC_API = 'P7dR8mSH'
# The Minecraft version the jar is for, from fabric.mod.json's range ("~26.4" -> "26.4").
MINECRAFT = json.loads((ROOT / 'mod/fabric/fabric.mod.json').read_text())['depends']['minecraft'].lstrip('~^>=')
TOKEN = next(l.split('=', 1)[1].strip() for l in (ROOT / '.env').read_text().splitlines() if l.startswith('MODRINTH_TOKEN='))


def call(method, path, body=None, content_type='application/json'):
    data = json.dumps(body).encode() if content_type == 'application/json' and body is not None else body
    request = urllib.request.Request(API + path, data=data, method=method,
                                     headers={'Authorization': TOKEN, 'User-Agent': 'live-stats-publisher', 'Content-Type': content_type})
    try:
        with urllib.request.urlopen(request) as response:
            text = response.read().decode()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        sys.exit(f'{method} {path}: {e.code} {e.read().decode()[:500]}')


def page():
    project = call('GET', f'/project/{SLUG}')
    pid = project['id']
    call('PATCH', f'/project/{pid}', {
        'body': (ROOT / 'docs/modrinth.md').read_text(),
        'categories': ['utility', 'management'],
        'additional_categories': ['social'],
        'client_side': 'optional',
        'server_side': 'required',
        'license_id': 'GPL-3.0-or-later',
        'source_url': 'https://github.com/ChickenSplash/live-stats',
        'issues_url': 'https://github.com/ChickenSplash/live-stats/issues',
        'wiki_url': 'https://github.com/ChickenSplash/live-stats/blob/main/docs/how-it-works.md',
    })
    print('page: description, tags and links set')
    call('PATCH', f'/project/{pid}/icon?ext=png', (ROOT / 'showcase/icon.png').read_bytes(), 'image/png')
    print('page: icon set')
    if project['gallery'] and '--new-gallery' not in sys.argv:
        print(f'page: gallery already has {len(project["gallery"])} images, left as is (--new-gallery replaces them)')
        return
    for image in project['gallery']:
        call('DELETE', '/project/' + pid + '/gallery?' + urllib.parse.urlencode({'url': image['url']}))
    shots = [('overview', 'Overview', 'Who is on, the server at a glance, and the latest activity.'),
             ('leaderboards', 'Leaderboards', 'Every statistic, ranked.'),
             ('inventory', 'Inventories', 'Laid out as in the game, with its own tooltips.'),
             ('performance', 'Performance', 'Tick rate, tick time, CPU and memory, live and over time.'),
             ('chat', 'Chat', 'The game\'s chat on the site; sign in with /web to write back.'),
             ('mods', 'Mods', 'The server\'s mods and data packs, and which ones players need.')]
    for i, (name, title, about) in enumerate(shots):
        query = urllib.parse.urlencode({'ext': 'webp', 'featured': str(i == 0).lower(), 'title': title, 'description': about, 'ordering': i})
        call('POST', f'/project/{pid}/gallery?{query}', (ROOT / f'showcase/shots/{name}.webp').read_bytes(), 'image/webp')
        print(f'page: gallery {title}')


# Each loader's jar is a version of its own, so only the Fabric one asks for Fabric API.
LOADERS = {
    'fabric': ('Fabric', [{'project_id': FABRIC_API, 'dependency_type': 'required'}]),
    'neoforge': ('NeoForge', []),
}


def version(number):
    notes = subprocess.run(['gh', 'release', 'view', f'v{number}', '--json', 'body', '-q', '.body'],
                           cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    pid = call('GET', f'/project/{SLUG}')['id']
    for loader, (name, dependencies) in LOADERS.items():
        upload(number, loader, name, dependencies, notes, pid)


def upload(number, loader, name, dependencies, notes, pid):
    jar = ROOT / f'mod/build/jar/{loader}/live-stats-{loader}-{number}.jar'
    data = {
        'name': f'Live Stats {number} ({name})', 'version_number': f'{number}+{loader}', 'changelog': notes,
        'dependencies': dependencies,
        'game_versions': [MINECRAFT], 'version_type': 'release', 'loaders': [loader], 'featured': True,
        'project_id': pid, 'file_parts': ['jar'], 'primary_file': 'jar',
    }
    boundary = uuid.uuid4().hex
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="data"\r\nContent-Type: application/json\r\n\r\n'
            f'{json.dumps(data)}\r\n--{boundary}\r\nContent-Disposition: form-data; name="jar"; filename="{jar.name}"\r\n'
            f'Content-Type: application/java-archive\r\n\r\n').encode() + jar.read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
    made = call('POST', '/version', body, f'multipart/form-data; boundary={boundary}')
    print(f'version {made["version_number"]} uploaded ({made["id"]})')


import urllib.parse  # noqa: E402

if __name__ == '__main__':
    if sys.argv[1:2] == ['page']:
        page()
    elif sys.argv[1:2] == ['version'] and len(sys.argv) == 3:
        version(sys.argv[2])
    else:
        sys.exit(__doc__)
