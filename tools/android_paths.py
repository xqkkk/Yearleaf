"""定位当前项目里的 Android 工具，兼容移动项目之前的配置。"""
import json
import os
from pathlib import Path
import re


def load_toolchain(base):
    config = json.loads((base / 'build-toolchain.json').read_text(encoding='utf-8'))
    # setup-android-build.py 记录的是当时的绝对路径。只重定位它安装的工具，保留外部工具路径。
    for key, suffix in (('jdk', 'jdk17/Contents/Home'), ('sdk', 'sdk')):
        if Path(config[key]).match('.mac-build/android-tools/' + suffix):
            config[key] = str(base / suffix)
    return config


def set_path(file, key, value):
    """只更新指定路径，保留 local.properties 或 AVD 描述文件中的其他设置。"""
    old = file.read_text(encoding='utf-8') if file.exists() else ''
    pattern = re.compile(r'^[ \t]*' + re.escape(key) + r'[ \t]*[=:].*$', re.M)
    line = f'{key}={value}'
    new, count = pattern.subn(lambda _: line, old)
    if not count:
        new = old + ('\n' if old and not old.endswith('\n') else '') + line + '\n'
    if old != new:
        file.write_text(new, encoding='utf-8')


def configure_sdk(root, sdk):
    android = root / 'mobile/android'
    if Path(sdk) == root / '.mac-build/android-tools/sdk':
        sdk = os.path.relpath(sdk, android)
    set_path(android / 'local.properties', 'sdk.dir', sdk)
