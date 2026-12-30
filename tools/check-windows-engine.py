"""Verify the C++ engine shipped in an installed or single-file Windows build."""
import ctypes
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


source = Path(__file__).resolve().parents[1] / 'src'
engine = 'warframe_native.dll'


def verify(path):
    built = source / 'Native/build/Release' / engine
    if hashlib.sha256(path.read_bytes()).digest() != hashlib.sha256(built.read_bytes()).digest():
        raise ValueError(f'{path.name} does not match the freshly built native engine')
    # Check every Windows import, including features that offline startup never uses.
    symbols = set()
    for folder in ('Services', 'Desktop'):
        for file in (source / folder).glob('*.cs'):
            symbols.update(re.findall(r'DllImport\("warframe_native",\s*EntryPoint\s*=\s*"(\w+)"',
                                      file.read_text(encoding='utf-8')))
    if not {'wfc_abi_version', 'wfc_owner_digit_conflict', 'wfc_notify_init'} <= symbols:
        raise ValueError('Could not identify the native imports')
    library = ctypes.CDLL(str(path))
    missing = sorted(name for name in symbols if not hasattr(library, name))
    if missing or library.wfc_abi_version() != 1:
        raise ValueError(f'Native engine ABI mismatch or missing exports: {missing}')
    print(f'Verified native engine, ABI and {len(symbols)} Windows imports.')


if __name__ == '__main__':
    package = Path(sys.argv[1]).resolve(strict=True)
    if package.is_dir():
        verify(package / engine)
    else:
        # --help exits before opening a profile, registering hotkeys or starting the UI.
        with tempfile.TemporaryDirectory(prefix='wfc-native-') as tmp:
            subprocess.run([str(package), '--help'], check=True, timeout=60,
                           env={**os.environ, 'DOTNET_BUNDLE_EXTRACT_BASE_DIR': tmp},
                           creationflags=subprocess.CREATE_NO_WINDOW)
            [extracted] = Path(tmp).rglob(engine)
            # Use a child process so the DLL is unloaded before temporary files are removed.
            subprocess.run([sys.executable, __file__, str(extracted.parent)], check=True)
