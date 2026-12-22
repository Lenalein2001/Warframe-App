"""Headless single-file checks with empty extraction caches and isolated settings."""
import ctypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

executable = Path(sys.argv[1]).resolve()
report = Path(sys.argv[2]).resolve()
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
results = []


def startup_stage_ms(stages, name):
    suffix = " " + name
    for stage in stages:
        if stage.endswith(suffix):
            return float(stage.split("ms", 1)[0])
    return None


def startup_total_ms(stages, name):
    prefix = name + "="
    for stage in stages:
        if stage.startswith(prefix):
            return float(stage[len(prefix):])
    return None


with tempfile.TemporaryDirectory(prefix='wfc-single-file-') as temporary:
    root = Path(temporary)
    application = root / 'portable'
    application.mkdir()
    shutil.copy2(executable, application / executable.name)
    exe = application / executable.name
    data = application / 'data'
    extraction = root / 'extraction'
    env = {**os.environ, 'DOTNET_BUNDLE_EXTRACT_BASE_DIR': str(extraction)}
    for run in range(3):
        if run == 2:
            shutil.rmtree(extraction)  # Re-extraction after cache cleanup must also work.
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        def request(route, body=None):
            credential = (data / f'api-{port}.auth').read_text().removeprefix('Authorization: ').strip()
            req = urllib.request.Request(f'http://127.0.0.1:{port}/{route}',
                data=None if body is None else json.dumps(body).encode(),
                headers={'Authorization': credential, 'Content-Type': 'application/json'})
            with http.open(req, timeout=5) as response:
                return json.load(response) if route.startswith('api/') else response.read()
        started = time.monotonic()
        process = subprocess.Popen([str(exe), '--headless', '--offline', '--no-game', *(['--portable'] if run == 0 else []), '--port', str(port)],
            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        updater = None
        lingering_handle = None
        spawn_seconds = time.monotonic() - started
        try:
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f'App exited: {process.returncode}')
                try:
                    state = request('api/state')
                    break
                except (OSError, TimeoutError):
                    if time.monotonic() - started > 60:
                        raise RuntimeError('Startup timed out')
                    time.sleep(.05)
            elapsed = time.monotonic() - started
            assert state['accounts'] == []
            assert state['sources']['inventory']['pendingSig'] == ''
            inventory = request('api/inventory')
            assert inventory['accountKey'] is None and inventory['pendingGroups'] == []
            primes = request('api/primes/overview')
            assert primes['accountKey'] is None and primes['tracked'] == [] and not primes['inventoryKnown']
            assert request('js/pages/rivens.js')
            assert request('js/overlay-render.mjs')
            assert request('js/reward-values.mjs')
            assert request('css/overlay-preview.css')
            trade = request('api/trade/review')
            assert trade['accountKey'] is None and trade['rows'] == []
            assert request('api/riven/result')['accountKey'] is None
            assert request('js/account-report.js')
            for route in ('world', 'standing'):
                assert request('api/' + route)['accountKey'] is None
            assert request('js/foundry-queue.js')
            details = request('api/overview/details')
            assert details['accountKey'] is None and details['history']['entries'] == []
            mastery = request('api/mastery/overview')
            assert mastery['accountKey'] is None and not mastery['inventoryKnown']
            assert not request('api/foundry')['foundryKnown']
            plan = request('api/tasks/relics')
            assert plan['accountKey'] is None and plan['status'] == 'inventory'
            assert request('js/farming-relics.js')
            assert request('js/relic-locations.js')
            guide = request('api/relics/guide?owned=1')
            assert guide['accountKey'] is None and guide['relics'] == []
            rotation = request('api/fissures/rotation')
            assert not rotation['available'] and rotation['fissures'] == []
            preset = {'missions': ['Capture', 'Exterminate'], 'below': 40, 'mode': '', 'tier': ''}
            expected = preset if run else {'missions': [], 'below': 0, 'mode': '', 'tier': ''}
            schedule = request('api/fissures')
            assert not schedule['inventoryKnown'] and 'Exterminate' in schedule['missionTypes']
            assert rotation['filter'] == schedule['filter'] == guide['rotation']['filter'] == details['fissures']['filter'] == expected
            assert request('api/farming/hud')['fissure'] is None
            assert b'data-fast-filter' in request('js/pages/fissures.js')
            assert b'data-tracked' in request('js/pages/relics.js')
            changes = request('api/inventory/changes')
            assert changes['accountKey'] is None and changes['from'] is None and changes['to'] is None
            assert state['version'] == (Path(__file__).resolve().parents[1] / 'VERSION').read_text().strip()
            assert b'<html' in request('')
            assert request('licenses/LICENSE.txt')
            settings = request('api/settings')
            if run:
                assert settings['notify'] is True
            else:
                request('api/settings', {'notify': True, 'fissure_filter': preset})
            assert not (data / 'components').exists(), 'OCR downloaded without permission'
            assert {p.name for p in application.iterdir()} == {exe.name, 'data'}, 'Sidecar files appeared next to executable'
            native = list(extraction.rglob('*.dll'))
            names = {p.name for p in native}
            assert {'warframe_native.dll', 'e_sqlite3.dll', 'Photino.Native.dll', 'WebView2Loader.dll', 'libSkiaSharp.dll'} <= names
            assert 'coreclr.dll' not in names
            if run == 0:
                # Resolve native UI dependencies without opening or creating a window.
                for name in ['Photino.Native.dll', 'WebView2Loader.dll']:
                    library = ctypes.WinDLL(str(next(p for p in native if p.name == name)))
                    ctypes.windll.kernel32.FreeLibrary(ctypes.c_void_p(library._handle))
            stages = (data / 'startup-timing.log').read_text().splitlines()
            results.append({'run': run, 'empty_extraction_cache': run != 1,
                'headless_ready_seconds': round(elapsed, 3), 'process_creation_seconds': round(spawn_seconds, 3),
                'extracted_bytes': sum(p.stat().st_size for p in extraction.rglob('*') if p.is_file()),
                'stages': stages})
            managed = startup_total_ms(stages, 'process-to-managed-entry-ms')
            ready = startup_stage_ms(stages, 'local-server-ready')
            services_start = startup_stage_ms(stages, 'runtime-services-start')
            services_ready = startup_stage_ms(stages, 'runtime-services-ready')
            services = services_ready - services_start if services_start is not None and services_ready is not None else None
            server = ready - services_ready if ready is not None and services_ready is not None else None
            report.parent.mkdir(parents=True, exist_ok=True)
            report.write_text(json.dumps(results, indent=2))
            if run == 0:
                # Change only the copy's trailing data so replacement can be proven by digest.
                # The running Windows image is locked, so the distinct bytes are on the staged helper.
                staged = root / 'WarframeCompanion-win-x64.exe'
                shutil.copy2(exe, staged)
                with staged.open('ab') as payload:
                    payload.write(b'portable-update-fixture')
                original = hashlib.sha256(exe.read_bytes()).hexdigest().upper()
                lingering_handle = exe.open('rb')
                resume = ['--headless', '--offline', '--no-game', '--data-dir', str(data), '--port', str(port)]
                updater = subprocess.Popen([str(staged), '--finish-portable-update', str(process.pid), str(exe), original, '--restart'],
                    env={**env, 'WFC_UPDATE_RESTART_OPTIONS': json.dumps(resume)},
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
            quit = subprocess.run([str(exe), 'quit', '--port', str(port)], env=env, capture_output=True, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
            assert quit.returncode == 0, 'Command did not select adjacent portable data'
            assert process.wait(timeout=15) == 0
            if updater is not None:
                # Another companion command or scanner can retain a read handle briefly after exit.
                time.sleep(.8)
                lingering_handle.close()
                result = updater.wait(timeout=40)
                assert result == 0 and exe.read_bytes() == staged.read_bytes(), f'Portable update handoff failed (exit {result})'
                deadline = time.monotonic() + 45
                while True:
                    try:
                        settings = request('api/settings')
                        break
                    except OSError:
                        if time.monotonic() >= deadline:
                            raise RuntimeError('Updated portable did not restart on the original port and profile')
                        time.sleep(.1)
                try:
                    assert settings['notify'] is True, 'Updated portable restarted with the wrong profile'
                    assert settings['fissure_filter'] == preset, 'Portable update lost the saved fissure filter'
                finally:
                    request('api/quit', {})
                    while (data / f'api-{port}.auth').exists() and time.monotonic() < deadline:
                        time.sleep(.05)
                refused = subprocess.run([str(staged), '--finish-portable-update', str(process.pid), str(exe), original],
                    env=env, capture_output=True, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
                assert refused.returncode != 0, 'Obsolete portable handoff accepted'
            print(f'Run {run}: {elapsed:.3f}s; empty extraction cache={run != 1}', flush=True)
            if managed is not None and ready is not None:
                phase = f'  Startup phases: process creation {spawn_seconds * 1000:.0f} ms; process-to-managed {managed:.0f} ms; managed-to-server-ready {ready:.0f} ms'
                if services is not None and server is not None:
                    phase += f' (services {services:.0f} ms; server build and listener {server:.0f} ms)'
                print(phase, flush=True)
        finally:
            if lingering_handle is not None:
                lingering_handle.close()
            if process.poll() is None:
                process.kill()
                process.wait()
            if updater is not None and updater.poll() is None:
                updater.kill()
                updater.wait()
print('Single-file package, dependencies, isolated settings and restart checks passed.')
