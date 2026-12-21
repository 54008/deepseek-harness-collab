# 接入说明

## B 端开房

1. 从 [GitHub Release](https://github.com/54008/deepseek-harness-collab/releases/latest) 下载 Windows x64 压缩包。
2. 将完整压缩包解压到项目外的可写目录。
3. 如果使用已有项目目录，修改 `dsh-collab-host.config.json` 中的 `DSH_COLLAB_ROOM_CWD`。目录必须已经存在。
4. 双击 `dsh-collab-host.exe`。
5. Windows 防火墙询问时，只在受信任的私有网络放行 TCP `39875`。

### 启动前菜单

启动后会先显示控制菜单。用 `↑`、`↓` 选择项目，按 `Enter` 编辑或执行。

- `房间码` 可以输入固定值。留空会在每次启动时生成六位数房间码。
- `工作目录` 按 `Enter` 打开 Windows 文件夹选择器。工作目录必须与程序目录分开。
- `权限模式` 可以用 `←`、`→` 或 `Tab` 在 `read-only`、`workspace-write` 和 `danger-full-access` 之间切换。
- 选择 `启动房间` 后，窗口会显示 MCP URL、房间码、工作目录和权限模式。

### 运行中菜单

房间启动后菜单仍会保留。运行中工作目录会显示锁定标记，不能修改，因为会话与该目录绑定。房间码和权限模式仍可编辑。修改后选择 `保存设置并重启房主`，房主会保存配置并自动重启，A 端需要使用新的房间码重新连接。按 `Esc` 或 `Q` 可以停止房主。

## A 端接入

在 A 端配置 Streamable HTTP MCP，URL 填 B 端窗口显示的地址，并添加请求头：

```text
Authorization: Bearer <房间码>
```

使用本仓库客户端补丁时，在仓库根目录运行：

```powershell
$env:DSH_COLLAB_ROOM_URL = 'http://<B局域网IP>:39875/mcp'
$env:DSH_COLLAB_ROOM_CODE = '<房间码>'
pnpm dsh --profile web --patch packages/experimental/agent-collab-mcp/cordis.lan-client.patch.yml
```

B 端重启后会生成新房间码。A 端需要重新连接并刷新工具列表。

## 第一次验证

让 A 端调用 `mcp__collab__pwsh` 执行 `Get-Location`，再用 `mcp__collab__grep` 搜索一个测试文件。路径和文件内容应当来自 B 端工作目录。
