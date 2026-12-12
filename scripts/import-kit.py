"""Verify the user-supplied Sapifortis kit before importing approved assets."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import stat
import zipfile


KIT_SHA256 = '416a3fcad7c734dbce5fd225a7409a0dc30f8e6aff0e0605cf09c7c12ab58674'
IMPORTED_ROLES = {
    'branding-original', 'runtime-background', 'runtime-icon', 'core-ui-data-extract',
    'help-data-extract', 'optional-ui-overlay', 'optional-ui-inventory',
    'translation-artifact-metadata', 'curated-filter-data', 'ai-artifact-metadata',
}


def read_entries(archive):
    entries = archive.infolist()
    names = set()
    for entry in entries:
        name = entry.filename
        path = PurePosixPath(name)
        if (path.is_absolute() or any(part in {'', '.', '..'} for part in name.split('/'))
                or '\\' in name or ':' in name or stat.S_ISLNK(entry.external_attr >> 16)
                or name.casefold() in names or entry.file_size > 16 * 1024 * 1024):
            raise ValueError(f'Unsafe or duplicate ZIP member: {name}')
        names.add(name.casefold())
    sums = dict((name, digest) for digest, name in (line.split('  ', 1) for line in
                archive.read('SHA256SUMS.txt').decode('utf-8').splitlines() if line.strip()))
    if set(archive.namelist()) != set(sums) | {'SHA256SUMS.txt'}:
        raise ValueError('Checksum index and ZIP membership differ')
    for name, digest in sums.items():
        if hashlib.sha256(archive.read(name)).hexdigest() != digest:
            raise ValueError(f'Bad SHA-256: {name}')
    manifest = json.loads(archive.read('ASSET-MANIFEST.json'))['entries']
    paths = {entry['archivePath'] for entry in manifest}
    if len(paths) != len(manifest) or paths != set(sums) - {
        'ASSET-MANIFEST.json', 'Sapifortis-Mega-Master-CrystalPrompt.md',
    }:
        raise ValueError('Asset manifest and checksum inventory differ')
    for entry in manifest:
        name = entry['archivePath']
        if entry['bytes'] != archive.getinfo(name).file_size or entry['sha256'] != sums[name]:
            raise ValueError(f'Asset manifest mismatch: {name}')
    return manifest, len(entries), len(sums)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kit', type=Path)
    args = parser.parse_args()
    with args.kit.open('rb') as file:
        if hashlib.file_digest(file, 'sha256').hexdigest() != KIT_SHA256:
            raise ValueError('Unexpected master kit SHA-256')
    root = Path(__file__).resolve().parent.parent
    imported = []
    with zipfile.ZipFile(args.kit) as archive:
        manifest, entries, checksums = read_entries(archive)
        for entry in manifest:
            name = entry['archivePath']
            if entry['role'] not in IMPORTED_ROLES or not name.startswith('assets/'):
                continue
            dest = root / name
            if entry['role'] in {'optional-ui-overlay', 'optional-ui-inventory'}:
                dest = root / 'assets' / 'languages' / 'optional' / dest.name
            dest.parent.mkdir(parents=True, exist_ok=True)
            payload = archive.read(name)
            if dest.exists() and dest.read_bytes() != payload:
                raise ValueError(f'Existing asset conflicts: {dest}')
            if not dest.exists():
                dest.write_bytes(payload)
            imported.append({**entry, 'path': dest.relative_to(root).as_posix()})
    manifest_path = root / 'assets' / 'import-manifest.json'
    manifest_path.write_text(json.dumps({'kitSha256': KIT_SHA256, 'entries': imported},
                                        indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'ZIP entries: {entries}; SHA-256 verified: {checksums}; imported: {len(imported)}')


if __name__ == '__main__':
    main()
