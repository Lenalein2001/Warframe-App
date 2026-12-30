"""A rejected OCR rebuild must leave the previously pinned asset usable."""
from pathlib import Path
import hashlib
import io
import json
from zipfile import ZipFile
import runpy
import subprocess
import sys
import tempfile

tools = Path(__file__).resolve().parents[1] / 'tools'
staging = runpy.run_path(str(tools / 'stage-windows-release.py'))
check = staging['check_build_paths']
launcher = 'Start Warframe Companion.exe'
expected = hashlib.sha256(b'tested').hexdigest()
for payload, extra in [(b'tested', False), (b'changed', False), (b'tested', True)]:
    stream = io.BytesIO()
    with ZipFile(stream, 'w') as archive:
        archive.writestr(launcher, payload)
        archive.writestr('README.md', 'Read me')
        archive.writestr('build-manifest.json', json.dumps({'files': {launcher: {'sha256': expected}}}))
        if extra:
            archive.writestr('ocr-reward-names/crop.png', b'private')
    with ZipFile(stream) as archive:
        try:
            staging['verify_portable'](archive, expected)
        except ValueError:
            assert payload != b'tested' or extra
        else:
            assert payload == b'tested' and not extra

for encoding in ('ascii', 'utf-16-le'):
    check('./notifications_windows.cpp'.encode(encoding), 'clean.dll')
    for path in (r'C:\Users\test\source.cpp', 'd:/users/test/source.cpp'):
        try:
            check(path.encode(encoding), 'fixture.dll')
        except ValueError:
            pass
        else:
            raise AssertionError(f'Accepted a private path encoded as {encoding}')

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    for name in ('tesseract.exe', 'tessdata/eng.traineddata', 'licenses/BUILD.txt',
                 'licenses/Leptonica.txt', 'licenses/Tesseract.txt'):
        path = root / name
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(b'fixture')
    archive = root / 'WarframeCompanion-OCR-win-x64.zip'
    descriptor = root / 'descriptor.json'
    command = [sys.executable, str(tools / 'package-ocr.py'), str(root), str(archive),
               '--descriptor', str(descriptor)]
    subprocess.run(command, check=True, capture_output=True)
    before = (archive.read_bytes(), descriptor.read_bytes())
    (root / 'tesseract.exe').write_bytes(b'different fixture')
    assert subprocess.run(command, capture_output=True).returncode != 0
    assert before == (archive.read_bytes(), descriptor.read_bytes())
print('Windows build path and immutable OCR package checks passed.')
