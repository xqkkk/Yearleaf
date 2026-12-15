"""Offline tests for the build toolchain helpers; nothing is downloaded and no compiler runs."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


android = load('android_toolchain_setup', 'setup-android-build.py')
android_paths = load('android_paths', 'android_paths.py')
capture = load('windows_capture_builder', 'build-windows-capture.py')


class AndroidToolchainTests(unittest.TestCase):
    def test_moving_project_relocates_managed_tools_and_preserves_other_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            old, root = Path(tmp) / 'Chronicle', Path(tmp) / '岁时 测试'
            base = old / '.mac-build/android-tools'
            base.mkdir(parents=True)
            (base / 'build-toolchain.json').write_text(json.dumps({
                'jdk': str(base / 'jdk17/Contents/Home'), 'sdk': str(base / 'sdk')}))
            (old / 'mobile/android').mkdir(parents=True)
            (old / 'mobile/android/local.properties').write_text('# local\nsdk.dir = ' + str(base / 'sdk') + '\nother=1\n')
            old.rename(root)
            base = root / '.mac-build/android-tools'
            config = android_paths.load_toolchain(base)
            self.assertEqual(Path(config['jdk']), base / 'jdk17/Contents/Home')
            self.assertEqual(Path(config['sdk']), base / 'sdk')
            android_paths.configure_sdk(root, config['sdk'])
            props = root / 'mobile/android/local.properties'
            self.assertEqual(props.read_text(), '# local\nsdk.dir=../../.mac-build/android-tools/sdk\nother=1\n')
            android_paths.configure_sdk(root, config['sdk'])
            self.assertEqual(props.read_text().count('sdk.dir='), 1)
            avd = base / 'Chronicle_QA_API34.ini'
            avd.write_text('path=/old/avd\ntarget=android-34\n')
            android_paths.set_path(avd, 'path', avd.with_suffix('.avd'))
            self.assertEqual(avd.read_text(), f"path={avd.with_suffix('.avd')}\ntarget=android-34\n")

    def test_custom_toolchain_stays_external(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            config = {'jdk': '/external/jdk17/Contents/Home', 'sdk': '/external/android/sdk'}
            (base / 'build-toolchain.json').write_text(json.dumps(config))
            self.assertEqual(android_paths.load_toolchain(base), config)

    def test_jdk_architecture_follows_the_machine(self):
        self.assertEqual(android.jdk_arch('arm64'), 'aarch64')
        self.assertEqual(android.jdk_arch('aarch64'), 'aarch64')
        self.assertEqual(android.jdk_arch('x86_64'), 'x64')

    def test_setup_no_longer_depends_on_a_hand_placed_build_tools_folder(self):
        source = Path(android.__file__).read_text(encoding='utf-8')
        self.assertIn("('build-tools;34.0.0', 'build-tools34.zip')", source)
        self.assertNotIn('arch=aarch64', source)


class ArchiveExtractionTests(unittest.TestCase):
    """JDK 是 tar 包：合成几个小包，验证在没有 filter 参数的旧 Python 上也能解，并且拦住往外写的条目。"""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='chronicle-tar-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.destination = self.root / 'out'
        self.destination.mkdir()

    def archive(self, entries):
        path = self.root / 'synthetic.tar.gz'
        with tarfile.open(path, 'w:gz') as archive:
            for name, kind, value in entries:
                info = tarfile.TarInfo(name)
                if kind == 'file':
                    data = value.encode(); info.size = len(data); archive.addfile(info, io.BytesIO(data))
                elif kind == 'dir':
                    info.type = tarfile.DIRTYPE; info.mode = 0o755; archive.addfile(info)
                else:
                    info.type = tarfile.SYMTYPE; info.linkname = value; archive.addfile(info)
        return path

    def without_filter_support(self):
        real = tarfile.TarFile.extractall

        def extractall(archive, path='.', members=None, **kwargs):
            if 'filter' in kwargs: raise TypeError("extractall() got an unexpected keyword argument 'filter'")
            return real(archive, path, members)
        return patch.object(tarfile.TarFile, 'extractall', extractall)

    def test_old_python_without_filter_still_unpacks_files_and_inner_links(self):
        path = self.archive([('jdk', 'dir', ''), ('jdk/Contents', 'dir', ''), ('jdk/Contents/Home', 'dir', ''), ('jdk/Contents/Home/release', 'file', 'synthetic'), ('jdk/bin', 'link', 'Contents/Home')])
        with self.without_filter_support():
            self.assertEqual(android.extract_tar(path, self.destination), 'jdk')
        self.assertEqual((self.destination / 'jdk/Contents/Home/release').read_text(), 'synthetic')
        self.assertEqual((self.destination / 'jdk/bin/release').read_text(), 'synthetic')

    def test_entries_and_links_leaving_the_destination_are_refused(self):
        for entries in ([('jdk', 'dir', ''), ('../escaped.txt', 'file', 'x')], [('jdk', 'dir', ''), ('jdk/out', 'link', '../../outside')]):
            path = self.archive(entries)
            with self.without_filter_support():
                with self.assertRaisesRegex(RuntimeError, '目标目录以外'):
                    android.extract_tar(path, self.destination)
            self.assertFalse((self.root / 'escaped.txt').exists())
            self.assertEqual(list(self.destination.iterdir()), [])


class WindowsToolchainTests(unittest.TestCase):
    """用一个合成的小压缩包冒充 LLVM-MinGW：只验证“核对校验值、解到缓存目录、返回编译器路径”这条路。"""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='chronicle-toolchain-')
        self.addCleanup(self.temp.cleanup)
        self.cache = Path(self.temp.name) / 'cache'
        self.cache.mkdir()
        folder = 'llvm-mingw-' + capture.TOOLCHAIN['version'] + '-ucrt-macos-universal'
        payload = io.BytesIO()
        with tarfile.open(fileobj=payload, mode='w:xz') as archive:
            data = b'#!/bin/sh\nexit 0\n'
            info = tarfile.TarInfo(folder + '/bin/x86_64-w64-mingw32-clang++')
            info.size = len(data)
            info.mode = 0o755
            archive.addfile(info, io.BytesIO(data))
        self.archive_bytes = payload.getvalue()
        self.archive_name = capture.TOOLCHAIN['macos_url'].rsplit('/', 1)[1]
        self.toolchain = dict(capture.TOOLCHAIN, macos_sha256=hashlib.sha256(self.archive_bytes).hexdigest())
        self.environment = patch.dict(os.environ, {'CHRONICLE_TOOLCHAINS': str(self.cache)})
        self.environment.start()
        self.addCleanup(self.environment.stop)

    def test_cached_archive_with_the_pinned_checksum_is_unpacked_without_downloading(self):
        (self.cache / self.archive_name).write_bytes(self.archive_bytes)
        real_run = capture.subprocess.run

        def run(command, **kwargs):
            self.assertNotEqual(command[0], 'curl', '校验值相符的缓存包不应重新下载')
            return real_run(command, **kwargs)

        with patch.object(capture, 'TOOLCHAIN', self.toolchain), patch.object(capture.sys, 'platform', 'darwin'), \
                patch.object(capture.subprocess, 'run', side_effect=run):
            compiler = capture.fetch_toolchain()
        self.assertEqual(compiler, capture.cached_compiler())
        self.assertTrue(compiler.is_file())

    def test_download_with_a_wrong_checksum_is_refused_and_nothing_is_unpacked(self):
        def run(command, **kwargs):
            if command[0] == 'curl':
                Path(command[command.index('-o') + 1]).write_bytes(b'not the pinned archive')
                return None
            raise AssertionError('校验值不符时不应解压：' + ' '.join(map(str, command)))

        with patch.object(capture, 'TOOLCHAIN', self.toolchain), patch.object(capture.sys, 'platform', 'darwin'), \
                patch.object(capture.subprocess, 'run', side_effect=run):
            with self.assertRaises(SystemExit):
                capture.fetch_toolchain()
        self.assertFalse((self.cache / self.archive_name).exists())
        self.assertFalse(capture.cached_compiler().exists())

    def test_other_systems_are_told_to_provide_a_compiler(self):
        with patch.object(capture.sys, 'platform', 'linux'):
            self.assertIsNone(capture.fetch_toolchain())


if __name__ == '__main__':
    unittest.main()
