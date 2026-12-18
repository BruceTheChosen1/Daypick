"""Build a portable, unsigned Windows x64 package from a verified Electron archive."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
ELECTRON = '45.8.1'
DIGEST = '79952d052efe63056a11e868b1261585222a2bad42591d92ee90e7c0e10d1178'
URL = f'https://github.com/electron/electron/releases/download/v{ELECTRON}/electron-v{ELECTRON}-win32-x64.zip'
FILES = ('main.cjs', 'preload.cjs', 'client.js', 'style.css', 'index.html', 'package.json',
         'commands.cjs', 'planner.js', 'i18n.js', 'localization.js',
         'views.js', 'panels.js', 'model.cjs', 'service.cjs', 'sync.cjs', 'github.cjs')


def sha(file):
    h = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def electron_zip(work):
    supplied = os.environ.get('DAYPICK_ELECTRON_ZIP')
    cache = ROOT / 'dist/windows/.cache' / URL.rsplit('/', 1)[1]
    source = Path(supplied) if supplied else cache
    if not supplied and not cache.exists():
        print(f'正在下载 Electron {ELECTRON} Windows x64…', flush=True)
        source = work / 'electron.zip'
        with urllib.request.urlopen(URL, timeout=120) as remote, source.open('wb') as stream:
            shutil.copyfileobj(remote, stream)
    if sha(source) != DIGEST:
        raise ValueError(f'Electron SHA-256 校验失败，请检查或重新下载 {source}')
    if not supplied and source != cache:
        cache.parent.mkdir(exist_ok=True)
        source.replace(cache)
        return cache
    return source


def prepare_tools(work):
    npm = shutil.which('npm')
    if not npm:
        raise SystemExit('找不到 npm，请安装包含 npm 的 Node.js 22 或更新版本。')
    tools = work / 'tools'
    tools.mkdir()
    for name in ('package.json', 'package-lock.json', 'brand.mjs'):
        shutil.copyfile(HERE / name, tools / name)
    print('正在准备 Windows 打包工具…', flush=True)
    subprocess.run([npm, 'ci', '--include=dev', '--ignore-scripts', '--prefer-offline',
                    '--no-audit', '--no-fund'], cwd=tools, check=True)
    return tools


def replace_manifest(path, expected, contents):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        stream.write(contents)
    try:
        if path.is_symlink() or path.read_bytes() != expected:
            raise ValueError(f'{path} 已被其他操作修改，未覆盖。')
        temp.chmod(stat.S_IMODE(path.stat().st_mode))
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


@contextmanager
def package_version(requested):
    """Keep the app, tool manifest and lockfile root on the same release."""
    version = requested or json.loads((HERE / 'app/package.json').read_bytes())['version']
    match = re.fullmatch(r'v?((?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2})', version)
    if not match or any(len(n) > 5 or int(n) > 65535 for n in match[1].split('.')):
        raise ValueError('请输入三段数字版本号，每段不超过 65535。')
    written = []
    try:
        for name in ('app/package.json', 'package.json', 'package-lock.json'):
            path = HERE / name
            original = path.read_bytes()
            data = json.loads(original)
            entries = [data]
            if name == 'package-lock.json':
                entries.append(data['packages'][''])
            if all(entry['version'] == match[1] for entry in entries):
                continue
            for entry in entries:
                entry['version'] = match[1]
            updated = (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode()
            replace_manifest(path, original, updated)
            written.append((path, original, updated))
        yield
    except BaseException:
        for path, original, updated in reversed(written):
            try:
                replace_manifest(path, updated, original)
            except (OSError, ValueError) as error:
                print(f'请检查版本文件 {path}，{error}', file=sys.stderr)
        raise


def package(prepare=False):
    if not shutil.which('node') or int(subprocess.check_output(
            ['node', '-p', 'process.versions.node.split(".")[0]'], text=True)) < 22:
        raise SystemExit('Windows 打包需要 Node.js 22 或更新版本和 npm。')
    files = {name: (HERE / 'app' / name).read_bytes() for name in FILES}
    version = json.loads(files['package.json'])['version']
    readme = (HERE / 'README.md').read_bytes()
    png = (ROOT / 'docs/daypick.png').read_bytes()
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Invalid Windows version')
    client = plistlib.loads((ROOT / 'macos/Info.plist').read_bytes())['DaypickGitHubClientID']
    if not re.fullmatch('[A-Za-z0-9]{12,32}', client):
        raise ValueError('Missing public OAuth Client ID')
    folder = ROOT / 'dist/windows' / ('v' + version)
    folder.mkdir(exist_ok=True, parents=True)
    base = f'Daypick-{version}-Windows-x64'
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work = Path(tmp)
        tools = prepare_tools(work) if prepare else HERE
        source = electron_zip(work)
        print(f'正在生成 Daypick Windows {version} 并验证压缩包…', flush=True)
        runtime = work / 'Daypick'
        with zipfile.ZipFile(source) as archive:
            archive.extractall(runtime)
        (runtime / 'resources/default_app.asar').unlink()
        app = runtime / 'resources/app'
        app.mkdir()
        for name, data in files.items():
            (app / name).write_bytes(data)
        (app / 'config.json').write_text(json.dumps({'clientId': client}), encoding='utf8')
        (app / 'icon.png').write_bytes(png)
        ico = work / 'Daypick.ico'
        ico.write_bytes(struct.pack('<HHHBBBBHHII', 0, 1, 1, 0, 0, 0, 0, 1, 32, len(png), 22) + png)
        subprocess.run(['node', tools / 'brand.mjs', runtime / 'electron.exe',
                        runtime / 'Daypick.exe', ico, version], check=True)
        (runtime / 'electron.exe').unlink()
        with (runtime / 'Daypick.exe').open('rb') as stream:
            stream.seek(60)
            stream.seek(int.from_bytes(stream.read(4), 'little'))
            if stream.read(6) != b'PE\0\0\x64\x86':
                raise ValueError('Windows x64 executable expected')
        (runtime / '使用说明.txt').write_bytes(readme)
        output = work / (base + '.zip')
        with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for file in sorted(runtime.rglob('*')):
                if file.is_file():
                    archive.write(file, file.relative_to(work))
        with zipfile.ZipFile(output) as archive:
            if archive.testzip() is not None:
                raise ValueError('Invalid package')
        checksum = work / (base + '.sha256')
        checksum.write_text(sha(output) + '  ' + output.name + '\n', encoding='ascii')
        i = 1
        while (folder / ('build' + str(i))).exists():
            i += 1
        final = folder / ('build' + str(i))
        assets = work / 'verified'
        assets.mkdir()
        for file in [output, checksum]:
            file.rename(assets / file.name)
        assets.rename(final)
        print('Windows x64 便携包已验证（未签名）')
        print(final / output.name)
        print(final / checksum.name)
        if sys.platform == 'darwin' and os.environ.get('DAYPICK_REVEAL_PACKAGE') == '1':
            subprocess.run(['/usr/bin/open', final], check=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare', action='store_true', help='Install locked build tools in a temporary folder')
    parser.add_argument('--version', help='Set the Windows release version, e.g. v1.0.1')
    try:
        args = parser.parse_args()
        with package_version(args.version):
            package(args.prepare)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        raise SystemExit(f'Windows 打包失败，{error}') from None
