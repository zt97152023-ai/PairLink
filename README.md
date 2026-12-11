# PairLink 文件直传

两台电脑打开 PairLink，交换连接码，就能通过 WebRTC 双向发送文件。网页版直接在浏览器运行，Windows 桌面版内置同一套配对协议，支持用系统保存对话框接收文件。

[打开网页版](https://pairlink-transfer.blithedove512.chatgpt.site) · [下载 Windows x64 免安装版](https://github.com/zt97152023-ai/PairLink/releases/latest) · [桌面版使用说明](docs/windows-guide.txt)

![PairLink 桌面版的文件直传和连接码界面](docs/pairlink.png)

## 第一次传文件

1. 两台电脑都打开网页版或桌面版。两端可以混用。
2. 电脑 A 点 **创建连接码**，把整段码发给 B。
3. 电脑 B 粘贴连接码，点 **生成回应**，把回应码发回 A。
4. A 粘贴回应码并点 **连接**。等两端显示 **已连接**，任选一端拖入文件并点 **发送文件**。
5. 接收方在 **收到的文件** 中点 **下载文件**，保存到磁盘。传输期间保持两个窗口打开。

## 连接与文件大小

PairLink 使用手动交换的连接码协商 WebRTC 数据通道，通过 STUN 查找直连路径。文件内容在两端之间传输。建议初次使用时让两台设备连到同一局域网。当前版本未配置 TURN 中继，部分校园网、企业网和严格 NAT 环境可能无法跨网直连。

接收文件会占用内存，建议单文件控制在 256 MB 以内。关闭窗口前请先下载需要保留的文件。连接中断后，需要重新配对并重新发送未完成的文件。

## 在本地运行网页版

在仓库根目录运行以下命令，用浏览器打开 <http://localhost:8000>。部署到网站时，将 `web/` 中的三个文件一起放到 HTTPS 静态站点即可。

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory web
```

## 构建 Windows 桌面版

准备 Windows x64、Node.js 和 pnpm，在仓库根目录执行以下命令。桌面界面在 `ui/`，Electron 主进程入口是 `main.cjs`，依赖版本由 `pnpm-lock.yaml` 锁定。

```powershell
pnpm install --frozen-lockfile
pnpm start
```

关闭预览窗口后，运行测试并生成单文件程序。

```powershell
pnpm test
pnpm build
node tests/portable-smoke.cjs
```

产物位于 `release/PairLink-1.0.0-Windows-x64.exe`。当前 Windows 版本未经代码签名。

## 测试覆盖

`tests/transfer.cjs` 在同一台机器开启两个 Electron 窗口，验证双向和同时传输、中文与特殊文件名、空文件、下载后的 SHA-256，以及中途断线后对未完成文件的处理。它还会载入 `web/index.html`，验证网页版与桌面版双向互通。`tests/portable-smoke.cjs` 单独检查免安装程序的自解压启动与连接码生成。不同物理设备和网络之间的可达性取决于实际网络环境。
