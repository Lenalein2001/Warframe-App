"""Record and verify release contents without machine paths or private runtime data."""
import argparse
import hashlib
import json
import pathlib
import subprocess

NAME = 'build-manifest.json'


def inventory(root):
    result = {}
    for path in sorted(root.rglob('*')):
        if path.is_symlink():
            raise ValueError('Release contains a symbolic link')
        if not path.is_file() or path == root / NAME:
            continue
        relative = path.relative_to(root).as_posix()
        name = path.name.casefold()
        folders = {part.casefold() for part in path.relative_to(root).parts[:-1]}
        if (name in ('.instance.lock', 'startup-error.log', 'startup-timing.log')
                or folders.intersection({'.git', 'data', 'webview', 'artifacts', '__pycache__',
                                         'ocr-samples', 'ocr-reward-names'})
                or (name.startswith('api-') and '.auth' in name)
                or path.suffix.casefold() in ('.sqlite', '.sqlite-wal', '.sqlite-shm', '.sqlite-journal',
                                               '.auth', '.pdb', '.rs', '.pyc')):
            raise ValueError('Release contains private or development files: ' + relative)
        with path.open('rb') as stream:
            result[relative] = {'bytes': path.stat().st_size, 'sha256': hashlib.file_digest(stream, 'sha256').hexdigest()}
    return result


def check_native_payload(runtime, edition, files):
    if runtime == 'win-x64' and edition in ('framework-dependent', 'split-portable'):
        if not files.get('warframe_native.dll', {}).get('bytes'):
            raise ValueError('Windows package is missing warframe_native.dll')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=pathlib.Path)
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('--require-current', action='store_true',
                        help='Only accept a verified build of the current commit with no source edits')
    parser.add_argument('--runtime')
    parser.add_argument('--edition')
    args = parser.parse_args()
    if args.require_current and not args.verify:
        parser.error('--require-current needs --verify')
    root = args.directory.resolve()
    if not root.is_dir():
        raise ValueError('Package directory is missing')
    files = inventory(root)
    repository = pathlib.Path(__file__).resolve().parent.parent
    if args.verify:
        manifest = json.loads((root / NAME).read_text(encoding='utf-8'))
        if manifest.get('schema') != 1 or manifest.get('files') != files:
            raise ValueError('Package contents do not match the build manifest')
        check_native_payload(manifest.get('runtime'), manifest.get('edition'), files)
        if args.require_current:
            current = subprocess.check_output(['git', '-C', str(repository), 'rev-parse', 'HEAD'], text=True).strip()
            if manifest.get('commit') != current or manifest.get('uncommittedChanges') is not False:
                raise ValueError('Package was built from different or uncommitted sources')
        for field in ('runtime', 'edition'):
            expected = getattr(args, field)
            if expected and manifest.get(field) != expected:
                raise ValueError(f'Unexpected package {field}')
        print(f'Verified {len(files)} package files')
        return
    check_native_payload(args.runtime, args.edition, files)
    commit = subprocess.check_output(['git', '-C', str(repository), 'rev-parse', 'HEAD'], text=True).strip()
    dirty = bool(subprocess.check_output(['git', '-C', str(repository), 'status', '--porcelain', '--untracked-files=normal'], text=True).strip())
    manifest = {'schema': 1, 'repository': 'https://github.com/Lenalein2001/Warframe-App',
                'commit': commit, 'uncommittedChanges': dirty, 'runtime': args.runtime, 'edition': args.edition, 'files': files}
    (root / NAME).write_text(json.dumps(manifest, indent=2, sort_keys=True) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
