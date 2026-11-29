"""Exercise shipped executables in isolated storage, including settings persistence."""
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

local_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

packages = pathlib.Path(sys.argv[1]).resolve()
timings = []

def request(port, route, body=None):
    payload = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f'http://127.0.0.1:{port}/{route}', data=payload,
                                 headers={'Content-Type': 'application/json', 'Authorization': (data / f'api-{port}.auth').read_text().removeprefix('Authorization: ').strip() if (data / f'api-{port}.auth').exists() else ''})
    with local_http.open(req, timeout=5) as response:
        return json.load(response) if route.startswith('api/') else response.read()

for package in json.loads((packages / 'measurements.json').read_text(encoding='utf-8-sig')):
    edition = package['edition']
    archive_path = packages / package['archive']
    with zipfile.ZipFile(archive_path) as archive:
        names = [name.lower().replace('\\', '/') for name in archive.namelist()]
        assert not any(name.endswith(('.pdb', '.rs', '.sqlite', '.sqlite-wal', '.sqlite-shm'))
                       or name.startswith(('data/', 'artifacts/', 'webview/')) for name in names)
    with tempfile.TemporaryDirectory(prefix='wfc-package-') as temporary:
        data = pathlib.Path(temporary)
        extracted = data / 'package'
        with zipfile.ZipFile(archive_path) as archive:
            archive.extractall(extracted)
        offline_bundle = (extracted / 'app').is_dir()
        manifest_root = extracted / 'app' if offline_bundle else extracted
        subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name('release-manifest.py')), str(manifest_root), '--verify'], check=True)
        manifest = json.loads((manifest_root / 'build-manifest.json').read_text(encoding='utf-8'))
        split_portable = manifest['edition'] == 'split-portable'
        expected = {'README.md', 'Start Warframe Companion.exe', 'app' if offline_bundle else 'build-manifest.json'}
        if split_portable:
            expected.update({'WarframeCompanion.Desktop.runtimeconfig.json', 'LICENSE', 'licenses',
                             'Photino.Native.dll', 'WebView2Loader.dll', 'e_sqlite3.dll',
                             'libSkiaSharp.dll', 'warframe_native.dll'})
        assert {p.name for p in extracted.iterdir()} == expected
        if offline_bundle:
            assert (extracted / 'app/tools/tesseract/tesseract.exe').is_file(), 'Standard ZIP reintroduced the child launcher'
        assert not list(extracted.rglob('coreclr.dll')), 'Shared runtime was bundled'
        env = {**os.environ, 'DOTNET_BUNDLE_EXTRACT_BASE_DIR': str(data / 'extraction')}
        for restart in (False, True):
            with socket.socket() as listener:
                listener.bind(('127.0.0.1', 0))
                port = listener.getsockname()[1]
            executable = extracted / 'Start Warframe Companion.exe'
            with (data / 'stdout.log').open('w') as out, (data / 'stderr.log').open('w') as err:
                started = time.monotonic()
                process = subprocess.Popen([str(executable), '--headless', '--offline', '--no-game',
                                            '--data-dir', str(data), '--port', str(port)],
                                           stdout=out, stderr=err,
                                           env=env,
                                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                launch_seconds = time.monotonic() - started
                try:
                    while True:
                        if process.poll() is not None:
                            raise RuntimeError(f'{edition} exited before startup: {process.returncode}')
                        try:
                            state = request(port, 'api/state')
                            break
                        except (urllib.error.URLError, TimeoutError):
                            if time.monotonic() - started > 60:
                                raise RuntimeError(f'{edition} did not start within 60 seconds')
                            time.sleep(.2)
                    backend_seconds = time.monotonic() - started
                    trace = (data / 'startup-timing.log').read_text().splitlines()
                    timings.append({'edition': manifest['edition'], 'restart': restart,
                                    'process_creation_seconds': launch_seconds,
                                    'headless_backend_seconds': backend_seconds, 'stages': trace})
                    (packages / 'startup-smoke.json').write_text(json.dumps(timings, indent=2), encoding='utf-8')
                    assert (data / 'extraction').exists() == (not offline_bundle and not split_portable), 'Unexpected native library layout'
                    assert state['accounts'] == [], 'Package accessed real account data'
                    assert state['version'] == (pathlib.Path(__file__).resolve().parents[1] / 'VERSION').read_text().strip()
                    assert b'<html' in request(port, ''), 'Embedded interface missing'
                    duplicate = subprocess.run([str(executable), '--headless', '--offline', '--no-game',
                                                '--data-dir', str(data), '--port', str(port)],
                                               capture_output=True, timeout=15, env=env, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                    assert duplicate.returncode != 0, 'Duplicate process acquired the same profile'
                    assert request(port, 'api/state')['accounts'] == [], 'Duplicate launch damaged the running instance'
                    settings = request(port, 'api/settings')
                    if restart:
                        assert settings['notify'] is True and settings['hotkey_rewards'] == ''
                    else:
                        request(port, 'api/settings', {'notify': True, 'hotkey_rewards': ''})
                    # Local credentials must never be sent through configured proxies.
                    command = subprocess.run([str(executable), 'quit', '--data-dir', str(data), '--port', str(port)],
                                             env={**env, 'HTTP_PROXY': 'http://127.0.0.1:1', 'ALL_PROXY': 'http://127.0.0.1:1', 'NO_PROXY': ''},
                                             capture_output=True, timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                    assert command.returncode == 0, 'Authenticated desktop command failed with a proxy configured'
                    assert process.wait(timeout=15) == 0, 'Unclean application shutdown'
                    print(f'{manifest["edition"]}: {"restart" if restart else "first start"}, backend ready in {backend_seconds:.3f}s '
                          f'(process creation {launch_seconds:.3f}s), isolated data and clean shutdown passed')
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.wait()
print('Runtime-dependent package passed.')
