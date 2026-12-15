Yearleaf for Windows · 岁时

Getting started
1. Extract the entire Yearleaf folder to a writable location. Open Yearleaf.exe from that folder.
2. Yearleaf starts in the system tray. For a taskbar icon, choose Menu → Appearance → Window mode → Regular window.
3. You can work offline. To sync devices, enter your WebDAV settings in Menu → Sync.
4. Yearleaf stores your records beside Yearleaf.exe. Quit the app and copy the whole folder when moving to another computer.

Importing records
Before starting Yearleaf in a freshly extracted folder, quit all running copies from the system tray.
Run 导入旧版数据.cmd and choose the source folder containing chronicle.db or calendar_storage.json.
The importer verifies each file, leaves the source intact, and stops if the destination already contains data.
Open Yearleaf.exe in the destination folder and check your records before changing any shortcuts.

中文说明

1. 将整个 Yearleaf 文件夹解压到可写位置，再打开 Yearleaf.exe。请勿直接从压缩包运行。
2. 默认从系统托盘打开岁时。想在任务栏显示图标，请在“菜单 → 外观 → 窗口模式”中选择“普通窗口”。
3. 岁时可以离线使用。需要跨设备同步时，在“菜单 → 同步”中填写 WebDAV 地址、账号和密码。
4. 数据保存在 Yearleaf.exe 旁边。换电脑时请先退出岁时，再复制整个文件夹。

导入已有记录
请先从系统托盘退出岁时。首次打开新文件夹中的 Yearleaf.exe 之前，双击“导入旧版数据.cmd”。
选择包含 chronicle.db 或 calendar_storage.json 的数据文件夹。
导入工具会复制日历、日记、图片、附件、笔记、使用时间和本机设置，逐个文件核对，保留源文件夹。
如果目标文件夹已有数据，工具会停止导入。请解压到空文件夹后重试。
导入完成后，打开目标文件夹中的 Yearleaf.exe，核对记录后再更新快捷方式。

记录与校验
可在“菜单 → 记录”中设置前台应用、窗口标题和使用时间的记录范围。
多显示器状态以 Windows 会话的显示状态通知为准。
双击“检查程序.cmd”可离线校验发行文件并运行原生组件自检，不会读取或修改个人记录。
应用版本见菜单内的版本号及 release-manifest.json 中的 appVersion。文件属性显示的是 Electron 运行时版本。
此安装包已在构建机校验，尚未在 Windows 实机上测试。
