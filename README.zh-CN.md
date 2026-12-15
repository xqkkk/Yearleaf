<p align="center">
  <img src="assets/branding/png/128.png" width="88" height="88" alt="">
</p>

<h1 align="center">岁时 · Yearleaf</h1>

<p align="center">
  <b>日历 · 日记 · 待办 · 笔记 · 时间轴</b><br>
  在日历上安排接下来的日子，也能翻回去看看那天做了什么、写了什么、时间花在了哪里。
</p>

<p align="center">
  <a href="#下载安装">下载 0.2.0</a>　·　
  <a href="#同步与隐私">同步与隐私</a>　·　
  <a href="#从源码构建">从源码构建</a>　·　
  <a href="README.md">English</a>
</p>

岁时可以在 **macOS、Windows 和 Android** 上离线使用。记录先保存在本机，无需注册岁时账号。想在电脑和手机上接着写，可以用自己的 **WebDAV 网盘**同步。

![岁时月历中的日程、颜色和标签](docs/screenshots/desktop-calendar.png)

## 下载安装

| 系统 | [0.2.0 安装包](https://github.com/xqkkk/Yearleaf/releases/tag/v0.2.0) | 安装方法 |
| --- | --- | --- |
| macOS 13 及以上，Apple 芯片 | [Yearleaf-macOS-0.2.0-arm64.zip](https://github.com/xqkkk/Yearleaf/releases/download/v0.2.0/Yearleaf-macOS-0.2.0-arm64.zip) | 解压，把 `Yearleaf.app` 拖进“应用程序”。 |
| Windows 10 及以上，x64 | [Yearleaf-Windows-0.2.0-x64.zip](https://github.com/xqkkk/Yearleaf/releases/download/v0.2.0/Yearleaf-Windows-0.2.0-x64.zip) | 将整个文件夹解压到可写位置，运行 `Yearleaf.exe`。 |
| Android 5.1 及以上 | [Yearleaf-Android-0.2.0.apk](https://github.com/xqkkk/Yearleaf/releases/download/v0.2.0/Yearleaf-Android-0.2.0.apk) | 在手机上打开 APK，按系统提示安装。 |

电脑端默认使用**桌面模式**，从 Mac 菜单栏或 Windows 系统托盘里的图标打开。要在程序坞或任务栏里显示岁时并允许最小化，可在“菜单 → 外观 → 窗口模式”里选“普通窗口”。

<details>
<summary>首次打开时的系统提示</summary>

- **macOS** 版使用本地签名，未经 Apple 公证。系统可能会在首次打开时提示确认。
- **Windows** 便携版未经代码签名，系统可能提示发布者未知。
- **Android** 可能会询问是否允许从浏览器或文件管理器安装应用。

三个安装包的 SHA-256 校验值见[发布页](https://github.com/xqkkk/Yearleaf/releases/tag/v0.2.0)。

</details>

## 记得是哪天，就翻日历

比如周六要去徒步，在月历上写下路线，再加一条“买车票”的待办。回来后把照片放进日记。下次翻到这个周六，当天的待办、日记和笔记都能一起看到。

日历可以分成多页，一页排日程，一页记打卡。写在某天格子里的文字也可以同时作为日记，改一处，两边都会更新。

| 待办 | 日记 |
| --- | --- |
| ![待办清单](docs/screenshots/desktop-todo.png) | ![按日期排列的日记](docs/screenshots/desktop-diary.png) |
| 标记哪些事紧急、哪些事重要，单独查看即将到期或已经逾期的任务。待办详情里也能放图片。 | 记下心情、天气和地点，附上照片或录音。“那年今日”会找出往年同一天写的日记。 |

## 只记得几个字，也能找回来

在**全局搜索**中选择“全部”，就能一起查找本机可见的日历、日记、待办、笔记和时间轴。比如搜一本书的名字，既能找到读书笔记，也能找到日记里随手写下的感想。选中结果就能回到原处。锁定时，日记和时间轴不会出现在搜索结果中。

**笔记**适合放书单、旅行攻略和写到一半的长文。可以分层建文件夹，成批移动笔记，再用标签把不同文件夹里的内容串起来。日历、日记、笔记和待办详情都支持 Markdown。

![京都五日行程和出发前的清单](docs/screenshots/desktop-memo.png)

## 看看这一周

| 时间轴 | 回顾 |
| --- | --- |
| ![每天的应用用时和分时统计](docs/screenshots/desktop-timeline.png) | ![回顾中的记录统计和每日内容](docs/screenshots/desktop-review.png) |
| 哪些应用用得最多？跟上周相比，日均使用时间变了多少？电脑端还可以按网站统计 Chrome 的前台使用时间。 | 按天翻看日历、日记和事件，范围可选近 7 天、30 天、90 天或全部。待办统计覆盖所有未归档日历，不受时间范围限制。 |

手机上也能看这几页。Android 还可以把月历和待办清单放在桌面上。

![Android 上的日历、日记、待办、笔记、时间轴和回顾](docs/screenshots/mobile-overview.png)

## 同步与隐私

要让多台设备共用一份记录，先在 WebDAV 网盘里建好同步文件夹，例如 `CalendarSync`。在每台设备的“菜单 → 同步”里填入相同的 HTTPS 服务器地址、文件夹和账号，输入密码，开启同步并保存。默认服务器是坚果云，需使用坚果云生成的应用密码。离线修改会在重新联网后继续同步。

**启用 WebDAV 后，时间轴默认也会同步。** 如果希望使用记录只留在本机，请先在“菜单 → 记录”中关闭使用时间同步。这里也可以调整本机记录的内容，或暂停记录。

- 电脑端默认记录前台应用、窗口标题和屏幕状态。Chrome 网站统计默认关闭，开启后会记录当前标签页的域名，可能包含隐身窗口。Mac 读取窗口标题和域名需要“辅助功能”权限。
- Android 记录前台应用和屏幕状态需要“使用情况访问权限”。
- 地点和天气可以手填。查询天气会将近似坐标发送给 Open-Meteo，加载地图时会向 OpenStreetMap 请求地图图块。Android 查询地名使用系统地理编码服务。

隐私锁限制应用内的访问。**岁时不会给本机或 WebDAV 上的文件加密。** 请选择可信的存储服务，重要记录请另行备份。

<details>
<summary>本机数据存在哪里</summary>

- **macOS** 点击菜单栏的岁时图标，选择“打开数据文件夹”，即可找到当前使用的目录。
- **Windows** 把数据存在 `Yearleaf.exe` 旁边。换电脑时请复制整个文件夹。
- **Android** 使用应用的私有存储空间。

</details>

## 从源码构建

三端构建脚本都在 macOS 上运行。准备好 Node.js 22.12 或更高版本、Python 3 和 Xcode 命令行工具后，在项目根目录执行 `npm install`。

| 目标平台 | 构建命令 | 产物 |
| --- | --- | --- |
| macOS | `python3 tools/build-mac.py` | 与构建机架构对应的 `Yearleaf.app` |
| Windows 10 及以上，x64 | `python3 tools/build-windows.py` | 含原生使用时间采集程序的便携版 ZIP |
| Android | `python3 tools/build-android.py` | 已签名的 APK |

Windows 构建脚本会按需下载 LLVM-MinGW。构建 Android 版前，先执行 `npm install --prefix mobile`，创建自己的签名密钥库，参照[示例](docs/keystore.properties.example)配置 `mobile/android/keystore.properties`。脚本会下载 JDK 和 Android SDK。后续版本请沿用同一把签名密钥，以便覆盖安装。

在 Mac 上直接运行电脑端源码，先执行一次 `python3 tools/build-mac.py --native-only`，再用 `npm start` 启动。开发运行时数据保存在项目目录里，请勿将个人记录和设置提交到版本库。

[更新记录](CHANGELOG.md) · [技术文档](docs/)
