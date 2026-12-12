"""Download and verify the official Windows x64 Electron binary."""

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import stat
import tempfile
import urllib.request
import zipfile


root = Path(__file__).resolve().parent.parent
lock = json.loads((root / 'engine-lock.json').read_text(encoding='utf-8'))
cache = root / '.cache' / 'electron'
cache.mkdir(parents=True, exist_ok=True)
payload = cache / lock['filename']
target = cache / lock['electron']


def verify(file):
    if file.stat().st_size != lock['size']:
        raise ValueError('Official Electron archive size differs from the engine lock')
    with file.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != lock['sha256']:
            raise ValueError('Official Electron archive SHA-256 differs from the engine lock')


if not payload.exists():
    with tempfile.TemporaryDirectory(prefix='download-', dir=cache) as staging:
        pending = Path(staging) / lock['filename']
        with urllib.request.urlopen(lock['url'], timeout=120) as response, pending.open('wb') as file:
            for chunk in iter(lambda: response.read(1 << 20), b''):
                file.write(chunk)
                if file.tell() > lock['size']:
                    raise ValueError('Official Electron payload exceeds its pinned size')
        verify(pending)
        os.replace(pending, payload)

verify(payload)
if not target.exists():
    with tempfile.TemporaryDirectory(prefix='unpack-', dir=cache) as staging:
        unpacked = Path(staging) / 'runtime'
        unpacked.mkdir()
        with zipfile.ZipFile(payload) as archive:
            for entry in archive.infolist():
                name = entry.filename.rstrip('/')
                if (PurePosixPath(name).is_absolute() or '\\' in name or ':' in name
                        or any(part in {'', '.', '..'} for part in name.split('/'))
                        or stat.S_ISLNK(entry.external_attr >> 16)):
                    raise ValueError(f'Unexpected path in official archive: {entry.filename}')
            archive.extractall(unpacked)
        if not (unpacked / 'electron.exe').is_file():
            raise ValueError('Electron executable missing from official distribution')
        os.replace(unpacked, target)

with zipfile.ZipFile(payload) as archive, (target / 'electron.exe').open('rb') as file:
    if hashlib.file_digest(file, 'sha256').digest() != hashlib.sha256(archive.read('electron.exe')).digest():
        raise ValueError('Cached Electron executable differs from the verified archive')
print(f'{payload.name} verified by SHA-256; executable at {target / "electron.exe"}')
