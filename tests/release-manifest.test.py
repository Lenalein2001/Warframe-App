"""Release manifests reject corruption and private runtime files."""
import json
import pathlib
import subprocess
import sys
import tempfile

script = pathlib.Path(__file__).resolve().parents[1] / 'tools/release-manifest.py'
with tempfile.TemporaryDirectory(prefix='wfc-manifest-') as temporary:
    root = pathlib.Path(temporary)
    (root / 'Host.dll').write_bytes(b'synthetic assembly')
    (root / 'Microsoft.Data.Sqlite.dll').write_bytes(b'fixture')
    (root / 'Microsoft.AspNetCore.Authentication.dll').write_bytes(b'fixture')
    def run(*args, success=True):
        result = subprocess.run([sys.executable, str(script), str(root), *args], capture_output=True)
        assert (result.returncode == 0) == success, result.stderr.decode()
    for edition in ('framework-dependent', 'split-portable'):
        run('--runtime', 'win-x64', '--edition', edition, success=False)
        engine = root / 'warframe_native.dll'
        engine.write_bytes(b'')
        run('--runtime', 'win-x64', '--edition', edition, success=False)
        engine.write_bytes(b'fixture')
        run('--runtime', 'win-x64', '--edition', edition)
        run('--verify')
        engine.unlink()
    run('--runtime', 'fixture', '--edition', 'fixture')
    run('--verify', '--runtime', 'fixture', '--edition', 'fixture')
    run('--verify', '--runtime', 'other', success=False)
    run('--verify', '--edition', 'other', success=False)
    record = root / 'build-manifest.json'
    original = record.read_bytes()
    manifest = json.loads(original)
    # A self-consistent manifest for an incomplete installer still fails verification.
    record.write_text(json.dumps({**manifest, 'runtime': 'win-x64', 'edition': 'framework-dependent'}))
    run('--verify', success=False)
    record.write_bytes(original)
    for change in ({'uncommittedChanges': True}, {'uncommittedChanges': False, 'commit': '0' * 40}):
        record.write_text(json.dumps({**manifest, **change}))
        run('--verify', '--require-current', success=False)
    record.write_bytes(original)
    (root / 'Host.dll').write_bytes(b'changed assembly')
    run('--verify', success=False)
    (root / 'Host.dll').write_bytes(b'synthetic assembly')
    for name in ('api-8642.auth', 'state.sqlite-wal', 'debug.pdb', '.instance.lock', 'startup-error.log', 'startup-timing.log'):
        forbidden = root / name
        forbidden.write_bytes(b'private fixture')
        run(success=False)
        forbidden.unlink()
    for folder in ('ocr-reward-names', 'nested/OCR-Samples'):
        private = root / folder / 'crop.png'
        private.parent.mkdir(parents=True)
        private.write_bytes(b'private fixture')
        run(success=False)
        private.unlink()
    (root / 'Host.dll').unlink()
    run('--verify', success=False)
print('Release manifest integrity and private-file rejection passed.')
