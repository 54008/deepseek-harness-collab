---
description: "让 A 机的 AI 通过私有局域网或 SSH 使用 B 机的 DeepSeek Harness 原生工具。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-collab-host

[English](README.md) | 中文

## 概述

A 机运行 AI，保留自己的本机工具。B 机创建房间，在 B 的 Harness 会话里执行每个 `mcp__collab__*` 调用。Windows x64 版自带房主程序和 ripgrep。执行命令和编辑文件使用 B 端原生 Harness 工具。

## 目录

- [使用本包](#use-this-package)
- [只允许远程主机](#remote-only-policy)
- [实现方式](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 在 Windows 上启动 B 端

1. 从 [Releases](https://github.com/54008/deepseek-harness-collab/releases) 下载 Windows x64 压缩包，完整解压到可写目录。保留 EXE、两个 YAML 文件、配置、搜索程序和运行环境目录。
2. 使用已有项目时，编辑 `dsh-collab-host.config.json`，将 `DSH_COLLAB_ROOM_CWD` 设为实际存在的目录，例如 `D:/projects/demo`。留空会在 EXE 旁创建 `workspace`。相对路径从 EXE 所在目录解析。程序要放在项目外。
3. 双击 `dsh-collab-host.exe`，在启动菜单中用上下键选择项目，按 `Enter` 编辑或执行。工作目录会打开 Windows 文件夹选择器，权限用左右键或 `Tab` 切换，房间码可以手动输入。选择“启动房间”后核对窗口里的工作目录、MCP URL 和房间码。请仅在受信任的专用网络放行 TCP 39875，并保持窗口开启。
4. 房间运行后菜单仍会显示。工作目录会锁定，因为会话与工作区绑定。房间码和权限可以修改，选择“保存设置并重启房主”后 A 端需要重新连接。
5. 升级时请解压到新目录，重新指向原项目。A 端使用新的房间码重新连接。如果客户端缓存了工具列表，请刷新列表或重启 AI。

用源码启动 B 端时，请先安装仓库依赖，然后在仓库根目录用 PowerShell 运行以下命令。源码启动时默认使用当前目录。

```powershell
$env:DSH_COLLAB_ROOM_CWD = 'D:/projects/demo'
pnpm dsh --profile collab-mcp --patch packages/collab-host/cordis.lan-host.patch.yml
```

### 让 A 端接入

在 A 端已安装依赖的仓库根目录运行以下命令。把 URL 和房间码替换成 B 端窗口显示的值。

```powershell
$env:DSH_COLLAB_ROOM_URL = 'http://192.168.1.20:39875/mcp'
$env:DSH_COLLAB_ROOM_CODE = '<room-code>'
pnpm dsh --profile web --patch packages/collab-host/cordis.lan-client.patch.yml
```

其他 MCP 客户端可选择 Streamable HTTP，填写相同的 URL 和请求头 `Authorization: Bearer <房间码>`。访问 `http://<B的IP>:39875/room` 可检查连通性。访问 `/mcp` 需要房间码。若显示的是虚拟网卡地址，换成 B 机实际使用的局域网 IP。

让 AI 用 `mcp__collab__pwsh` 执行 `Get-Location` 和 `$PSVersionTable.PSVersion`，再创建一个测试文件，用 `mcp__collab__grep` 搜索文件内容。在 B 端核对路径和文件。A 的普通本机命令仍在 A 执行。

### 原生工具与使用条件

| 功能 | B 端使用方式 |
| --- | --- |
| 命令和搜索 | Windows 使用 `pwsh`，优先 PowerShell 7，缺少时使用 Windows PowerShell 5.1。POSIX 使用 `bash`。请保留 EXE 旁的 `dsh-collab-host-rg.exe` 供 `glob` 和 `grep` 使用。 |
| 长时间命令 | 设置 `run_in_background`，或记录前台命令超时后返回的任务 ID。在同一 MCP 会话内使用 `job_list`、`job_output`、`job_kill`。项目所需的编译器和 SDK 要装在 B 端。 |
| 持久会话 | `pwsh_persistent` 或 `bash_persistent` 可以保留变量。交互式终端使用 `terminal_open` 和参数 `{"type":"shell"}`，再用返回的会话 ID 调用 `terminal_send`、`terminal_read`、`terminal_signal` 或 `terminal_close`。 |
| 联网和代理 | `web_fetch` 使用原生 HTTP 服务。需要联网搜索时在 B 端配置 `DEEPSEEK_API_KEY`。 |
| 共享文件 | A 端设置 `DSH_COLLAB_SHARED_FS_SHARES` 后，B 端会提供 `shared_fs_*` MCP 工具和回环 WebDAV 地址。 |
| 可选组件 | 将 `DSH_COLLAB_LSP_SERVERS` 设为 JSON 格式的[原生语言服务器配置表](../lsp/lsp-stdio/README.zh.md)。支持桌面操作的主机可将 `DSH_COLLAB_CUA` 设为 `"1"`，应用权限由 B 端确认。 |
| 人工交互 | 提问、目标修改和提权请求会显示在 B 端控制台。请核对完整请求后再按提示输入 `YES`。没有获得人工许可时，原生授权策略会拒绝操作。 |

<a id="remote-only-policy"></a>
## 只允许远程主机

房间使用明文 HTTP 和 Bearer 房间码。请仅在受信任的专用网络使用，勿将端口映射到公网，私下传递房间码。`DSH_COLLAB_ROOM_CODE` 留空时每次启动生成六位数字。需要固定房间码时，建议设置更长的随机值。`DSH_COLLAB_ROOM_BIND` 和 `DSH_COLLAB_ROOM_PORT` 控制监听地址和端口。

`DSH_COLLAB_PERMISSION_MODE` 默认为 `workspace-write`。Windows 原生 ACL 沙箱限制进程写入，Harness 也可能允许写入临时目录。读取和网络访问可能超出项目范围。需要限制写入时用 `read-only`。`danger-full-access` 会关闭沙箱。EXE 默认将自身配置保存在 `~/.dsh-collab`，可用 `DSH_HOME` 覆盖。

不加局域网补丁运行 `pnpm dsh --profile collab-mcp` 时，启动独立的 SSH stdio 适配器。它从 `~/.ssh/config` 发现别名。`DSH_COLLAB_SSH_CONFIG` 可指定另一份配置文件，`DSH_COLLAB_SSH_HOSTS` 可设置逗号分隔的允许列表。只有 SSH 远程主机能被选择。stdio 只提供支持执行主机路由的工具，包括 POSIX Bash。Windows 原生 PowerShell 请使用局域网房间。

<a id="understand-the-implementation"></a>
## 实现方式

A 端复用 Harness MCP 客户端。每个通过认证的连接在 B 端拥有一个 Agent。服务端按当前注册表生成 `tools/list`，技能激活后通知客户端刷新。普通调用交给 `ctx.tools.execute()`。参数、校验、任务管理、取消和结果渲染由原生工具负责。桌面操作复用官方独立 MCP 的工具接口、授权和重置机制。关闭 MCP 会话后释放对应的 Agent。

### 构建和验证

在 Windows x64 上运行以下命令。需要把可选桌面助手一起打包时，将 `DSH_COLLAB_CUA_DIRECTORY` 指向匹配版本下包含 `cua-helper.json` 的 `native/bin/win-x64` 目录。也可以运行时通过 `DSH_COLLAB_CUA_HELPER` 指定已安装的助手程序。

```powershell
pnpm run build:collab-host -- --compress GZip
node scripts/check-lan-mcp.mjs
node scripts/check-lan-mcp.mjs --read-only
```

### A 端共享目录

在 A 端设置 `DSH_COLLAB_SHARED_FS_SHARES`，值为 JSON 数组。例如 `[{"id":"repo","alias":"repo","rootPath":"D:/projects/demo","mode":"read-write"}]`。同时设置 `DSH_COLLAB_SHARED_FS_BIND`、`DSH_COLLAB_SHARED_FS_PORT` 和至少 32 个字符的 `DSH_COLLAB_SHARED_FS_TOKEN`。A 端启动后会输出共享 RPC URL。

在 B 端菜单填写该 URL 和令牌，重启房间后即可使用 `shared_fs_list_drives`、`shared_fs_list`、`shared_fs_read`、`shared_fs_write`、`shared_fs_mkdir`、`shared_fs_unlink`、`shared_fs_rename`。所有操作都由 A 端执行权限检查，单块数据上限为 512 KiB。B 端会额外启动只绑定 `127.0.0.1` 的 WebDAV 回环地址。

脚本在回环地址启动 B 端，发出真实 MCP 请求，随后清理独立测试项目。加 `--source` 测试源码启动方式。安装桌面助手后可加 `--read-only --extras` 检查可选工具注册，并在桌面运行环境中执行算术表达式，全程不操作桌面。

## 延伸阅读

- [Windows 沙箱](../sandbox/sandbox-windows-acl/README.zh.md)
- [原生 PowerShell](../shell/tool-pwsh/README.zh.md)
- [执行主机策略](../experimental/exec-host/README.zh.md)
- [SSH 配置发现](../experimental/exec-host-ssh-config/README.zh.md)

<a id="model-experience"></a>
## 模型体验

### 外部框架的模型

#### 模型看到什么

A 端 AI 看到房间中已注册的工具参数和客户端添加的前缀，例如 Windows 上的 `mcp__collab__pwsh`。原生结果包含工作目录、任务 ID、文本和图片块。加载 Office 技能会在当前会话中增加三个工具。

#### Token 影响

客户端把工具参数定义加入模型请求时会占用上下文。较长的命令结果和文档图片也会消耗上下文。可通过限制搜索范围和指定文档页码控制结果大小。

#### KV Cache 影响

插件或凭据改变工具可用性前，会话中的工具列表保持稳定。如果客户端在提示词中包含完整列表，加载 Office 技能后可能需要重新计算部分前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 局域网 HTTP 明文传输房间码和工具结果。请仅在受信任的私有网络使用。
- Windows PowerShell 5.1 在只读模式下可能进入受限语言模式，导致中文输出乱码或出现编码警告。
- SSH 守护进程缺少 Windows 进程沙箱。要使用原生 ACL 约束，请在 B 端运行 Windows 局域网房主程序。
- 模型任务、语言服务器和桌面访问需要对应的凭据、程序或用户授权。桌面操作默认关闭。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>供维护者参考，点击展开</summary>

Windows 发行包包含原生房间运行时和 ripgrep 辅助程序。分发前请用 `node scripts/check-lan-mcp.mjs <path-to-dsh-collab-host.exe>` 测试解压后的目录。

</details>
