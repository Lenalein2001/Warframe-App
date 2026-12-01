"""Exercise the update button against an isolated GTK desktop and the actual Linux release archive."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request

repo = Path(__file__).resolve().parents[2]
archive = Path(sys.argv[1]).resolve()
version = (repo / 'VERSION').read_text().strip()
major, minor, patch = map(int, version.split('.'))
older = f'{major}.{minor}.{patch - 1}' if patch else '0.0.0'
sums = dict(line.split('  ')[::-1] for line in (archive.parent / 'SHA256SUMS-linux.txt').read_text().splitlines())
digest = sums[archive.name]
assert hashlib.sha256(archive.read_bytes()).hexdigest() == digest
local_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def json_request(url, body=None, headers=None, method=None):
    content = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=content, method=method,
                                 headers={'Content-Type': 'application/json', **(headers or {})})
    with local_http.open(req, timeout=15) as response:
        return json.load(response)


def until(check, description):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            if value := check():
                return value
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(.2)
    raise AssertionError('Timed out waiting for ' + description)


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


with tempfile.TemporaryDirectory(prefix='companion-restart-') as tmp:
    root = Path(tmp)
    app, profile = root / 'app', root / 'fixture profile'
    shutil.copy2(repo / 'packaging/linux/Portable.sh', root / 'Portable.sh')
    subprocess.run(['dotnet', 'publish', 'src/Desktop/Desktop.csproj', '-c', 'Release', '-r', 'linux-x64',
                    '--self-contained', 'false', '-p:DebugSymbols=false', '-p:DebugType=None', '-p:RestoreLockedMode=true',
                    f'-p:Version={older}', f'-p:CustomAfterMicrosoftCommonTargets={repo}/tests/linux-update/Fixture.targets',
                    '-o', str(app)], cwd=repo, check=True)
    manifest_tool = [sys.executable, str(repo / 'tools/release-manifest.py'), str(app)]
    subprocess.run([*manifest_tool, '--runtime', 'linux-x64', '--edition', 'fixture'], check=True)
    port = free_port()
    base = f'http://127.0.0.1:{port}'
    auth = profile / f'api-{port}.auth'

    def api(route, body=None):
        authorization = auth.read_text().strip().removeprefix('Authorization: ')
        return json_request(base + '/api/' + route, body, {'Authorization': authorization})

    chrome_port = free_port()
    driver_url = f'http://127.0.0.1:{chrome_port}'
    with (root / 'desktop.log').open('w') as log, subprocess.Popen(
            ['chromedriver', f'--port={chrome_port}']) as driver:
        proc = subprocess.Popen([str(app / 'WarframeCompanion.Desktop'), '--no-game', '--data-dir', str(profile),
                                 '--port', str(port)], start_new_session=True, stdout=log, stderr=log,
                                env={**os.environ, 'WFC_FIXTURE_ARCHIVE': str(archive), 'WFC_FIXTURE_VERSION': version,
                                     'WFC_FIXTURE_SHA256': digest, 'WFC_STARTUP_DIAGNOSTICS': '1',
                                     'HTTPS_PROXY': 'http://127.0.0.1:1', 'HTTP_PROXY': 'http://127.0.0.1:1',
                                     'NO_PROXY': '127.0.0.1,localhost'})
        session = None
        try:
            state = until(lambda: api('state') if auth.is_file() else None, 'old desktop')
            assert state['version'] == older and state['desktop']
            until(lambda: api('state').get('updateVersion') == version, 'verified release offer')
            api('settings', {'ui_theme': 'verdigris'})
            old_auth = auth.read_text()
            until(lambda: json_request(driver_url + '/status')['value']['ready'], 'ChromeDriver')
            capabilities = {'alwaysMatch': {'browserName': 'chrome', 'goog:chromeOptions': {
                'args': ['--headless=new', '--disable-background-networking', '--disable-dev-shm-usage',
                         '--user-data-dir=' + str(root / 'browser')]}}}
            sid = json_request(driver_url + '/session', {'capabilities': capabilities})['value']['sessionId']
            session = driver_url + '/session/' + sid
            token = old_auth.strip().removeprefix('Authorization: Bearer ')
            json_request(session + '/url', {'url': base + '/session?token=' + token})
            script = "const b=document.querySelector('#updateRestart');return b && b.getClientRects().length && !b.disabled ? b : null"
            element = until(lambda: json_request(session + '/execute/sync', {'script': script, 'args': []})['value'],
                            'visible Update and restart button')
            shortcut = json_request(session + '/execute/sync', {'script':
                "return document.querySelector('#updateRestart + a[href=\"#settings?section=changelog\"]')", 'args': []})['value']
            json_request(session + '/element/' + shortcut['element-6066-11e4-a52e-4f735466cecf'] + '/click', {})
            until(lambda: json_request(session + '/execute/sync', {'script':
                "return document.querySelector('.changelog details[open]')?.textContent.includes('Fixture release notes before restart.') || false",
                'args': []})['value'], 'available changelog before restart')
            assert proc.poll() is None and api('state')['version'] == older
            json_request(session + '/element/' + element['element-6066-11e4-a52e-4f735466cecf'] + '/click', {})
            assert proc.wait(timeout=45) == 0
            until(lambda: auth.is_file() and auth.read_text() != old_auth and
                  api('state')['version'] == version and api('state')['desktop'], 'new desktop on the same port')
            until(lambda: 'Warframe Companion' in subprocess.check_output(['xwininfo', '-root', '-tree'], text=True),
                  'reopened GTK window')
            assert api('settings')['ui_theme'] == 'verdigris' and api('state')['updateVersion'] is None
            with tarfile.open(archive) as tar:
                assert (app / 'build-manifest.json').read_bytes() == tar.extractfile('app/build-manifest.json').read()
            subprocess.run([*manifest_tool, '--verify'], check=True)
            api('quit', {})
            until(lambda: not auth.exists(), 'release of the reopened profile')
            print(f'Update and restart: {older} -> {version}; verified release files, new session, port and profile.')
        except Exception:
            print((root / 'desktop.log').read_text()[-8000:], file=sys.stderr)
            raise
        finally:
            if session:
                try:
                    json_request(session, method='DELETE')
                except OSError:
                    pass
            driver.terminate()
            try:
                os.killpg(proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
