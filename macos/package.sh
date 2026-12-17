#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-local}"
case "$mode" in
  local|release) ;;
  *) echo "未知的打包模式" >&2; exit 1 ;;
esac
if [[ "$mode" == release && ! -f "$HOME/.config/daypick-release/ed25519.key" ]]; then
  echo "未找到发布签名密钥。仅打本地包请运行 make package。" >&2
  exit 1
fi

# Compile a snapshot. Never take a ZIP or a signature from a previous build.
source_plist="$PWD/macos/Info.plist"
requested="${2:-${DAYPICK_VERSION:-}}"
unset DAYPICK_VERSION
root="$PWD/dist/macos"
mkdir -p "$root"
work="$(mktemp -d "$root/.package.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
cp -R macos "$work/"
cd "$work"
mkdir tmp
export TMPDIR="$work/tmp"
if [[ -n "$requested" ]]; then
  # Keep the source untouched until collection and signature checks succeed.
  python3 - "$requested" <<'PY'
from pathlib import Path
import plistlib, re, sys

match = re.fullmatch(r'v?((?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2})', sys.argv[1])
if not match:
    sys.exit('请输入三段数字版本号，例如 1.0.1 或 v1.0.1。')
plist = Path('macos/Info.plist')
original = plist.read_bytes()
info = plistlib.loads(original)
if info['CFBundleShortVersionString'] != match[1]:
    build = info['CFBundleVersion']
    if not re.fullmatch(r'[0-9]+(?:\.[0-9]+){0,2}', build):
        sys.exit('Info.plist 构建号无效。')
    prefix, dot, last = build.rpartition('.')
    info['CFBundleShortVersionString'] = match[1]
    info['CFBundleVersion'] = prefix + dot + str(int(last) + 1)
    Path('original.plist').write_bytes(original)
    plist.write_bytes(plistlib.dumps(info, sort_keys=False))
PY
fi
DAYPICK_UNIVERSAL=1 bash macos/build.sh

out=dist/macos/installer
app="$out/Daypick.app"
resources="$work/Resources"
version="$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")"
minimum="$(plutil -extract LSMinimumSystemVersion raw "$app/Contents/Info.plist")"
name="Daypick-$version-universal"
mkdir -p "$work/root" "$resources"
ditto "$app" "$work/root/Daypick.app"
pkgbuild --analyze --root "$work/root" "$work/components.plist"
plutil -replace 0.BundleIsRelocatable -bool NO "$work/components.plist"
plutil -replace 0.BundleOverwriteAction -string upgrade "$work/components.plist"
pkgbuild --root "$work/root" --component-plist "$work/components.plist" \
  --identifier app.daypick.desktop.pkg --install-location /Applications \
  --version "$version" "$work/Daypick.pkg"

mkdir -p "$resources"/{zh-Hans,zh-Hant,en}.lproj
cat > "$resources/zh-Hans.lproj/Welcome.html" <<HTML
<!DOCTYPE html><html lang="zh-CN"><meta charset="UTF-8">
<style>body{font:14px -apple-system;line-height:1.6;color:CanvasText;color-scheme:light dark}h2{font-size:20px}</style>
<h2>安装 Daypick $version</h2>
<p>支持 macOS $minimum 及以上版本，适用于 Apple 芯片和 Intel Mac。</p>
<p>Daypick 会安装到当前用户的「应用程序」文件夹。安装完成后，按 ⌘ 空格，输入 Daypick 打开。</p>
<p>本地任务和备份可离线使用，无需安装开发工具。启用 GitHub 同步时，如果缺少系统 Git，应用会引导你安装 Apple 命令行工具。</p>
</html>
HTML

cat > "$resources/zh-Hant.lproj/Welcome.html" <<HTML
<!DOCTYPE html><html lang="zh-Hant"><meta charset="UTF-8">
<style>body{font:14px -apple-system;line-height:1.6;color:CanvasText;color-scheme:light dark}h2{font-size:20px}</style>
<h2>安裝 Daypick $version</h2>
<p>支援搭載 Apple 晶片或 Intel 處理器的 Mac，需使用 macOS $minimum 或更新版本。</p>
<p>Daypick 會安裝到個人「應用程式」資料夾。安裝完成後，按 ⌘ 空白鍵，輸入 Daypick 即可開啟。</p>
<p>本機任務與備份可離線使用，不需要安裝開發工具。啟用 GitHub 同步時，若系統沒有 Git，Daypick 會引導你安裝 Apple 命令列工具。</p>
</html>
HTML
cat > "$resources/en.lproj/Welcome.html" <<HTML
<!DOCTYPE html><html lang="en"><meta charset="UTF-8">
<style>body{font:14px -apple-system;line-height:1.6;color:CanvasText;color-scheme:light dark}h2{font-size:20px}</style>
<h2>Install Daypick $version</h2>
<p>Requires macOS $minimum or later on a Mac with Apple silicon or an Intel processor.</p>
<p>Daypick will be installed in your personal Applications folder. Press Command-Space and type Daypick to open it.</p>
<p>Local tasks and backups work offline without developer tools. If Git is missing when you set up GitHub sync, Daypick will guide you through installing Apple Command Line Tools.</p>
</html>
HTML

cat > "$work/Distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>Daypick $version</title>
  <welcome file="Welcome.html" mime-type="text/html"/>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
  <volume-check><allowed-os-versions><os-version min="$minimum"/></allowed-os-versions></volume-check>
  <choices-outline><line choice="daypick"/></choices-outline>
  <choice id="daypick" visible="false"><pkg-ref id="app.daypick.desktop.pkg"/></choice>
  <pkg-ref id="app.daypick.desktop.pkg" version="$version" auth="none">#Daypick.pkg</pkg-ref>
  <pkg-ref id="app.daypick.desktop.pkg"><must-close><app id="app.daypick.desktop"/></must-close></pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/Distribution.xml" --package-path "$work" --resources "$resources" "$work/$name.pkg"

# Verify what will actually be installed, including the updater's second architecture.
pkgutil --expand-full "$work/$name.pkg" "$work/expanded"
payload="$work/expanded/Daypick.pkg/Payload/Daypick.app"
bash macos/verify-native.sh "$payload"
for executable in MacOS/Daypick Helpers/DaypickInstaller; do
  for arch in arm64 x86_64; do
    xcrun lipo -verify_arch "$arch" "$payload/Contents/$executable"
  done
  cmp "$app/Contents/$executable" "$payload/Contents/$executable"
done
for lang in zh-Hans zh-Hant en; do
  cmp "$resources/$lang.lproj/Welcome.html" "$work/expanded/Resources/$lang.lproj/Welcome.html"
  cmp "macos/Resources/$lang.lproj/Localizable.strings" "$payload/Contents/Resources/$lang.lproj/Localizable.strings"
done
unzip -tq "$out/Daypick-macOS.zip"
/bin/zsh -f macos/collect-package.sh "$mode" "$root" "$out"
if [[ -f original.plist ]]; then
  if [[ -L "$source_plist" ]] || ! cmp -s original.plist "$source_plist"; then
    echo "打包期间 Info.plist 已更改，已保留打包结果和你的修改，未回写版本。" >&2
    exit 1
  fi
  mv macos/Info.plist "$source_plist"
  echo "已更新 macos/Info.plist，版本 $version，构建号 $(plutil -extract CFBundleVersion raw "$source_plist")"
fi
