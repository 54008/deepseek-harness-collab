# 原生工具清单

MCP 房间只负责传输和会话隔离。工具由 DeepSeek Harness 原生 Profile 注册，参数校验、权限、审批和结果格式继续使用原实现。

## 文件与搜索

| 工具 | 作用 |
| --- | --- |
| `read` | 读取文本文件 |
| `write` | 写入或创建文件 |
| `edit` | 按替换规则编辑文件 |
| `apply_patch` | 应用补丁 |
| `read_image` | 读取工作区图片 |
| `glob` | 按模式查找文件 |
| `grep` | 在工作区搜索文本 |

Windows 发行包包含 `dsh-collab-host-rg.exe`，它供 `glob` 和 `grep` 使用。请保持它和 EXE 在同一目录。

## 命令与终端

| 工具 | Windows B 端 | POSIX B 端 |
| --- | --- | --- |
| `pwsh` | 可用，优先 PowerShell 7，缺少时回退 Windows PowerShell 5.1 | 不注册 |
| `pwsh_persistent` | 可用，保持同一个 PowerShell 会话 | 不注册 |
| `bash` | 不注册，原生 Harness 的 bash 是 POSIX 工具 | 可用 |
| `bash_persistent` | 不注册 | 可用 |

Windows B 端执行命令应使用 `pwsh` 或 `pwsh_persistent`。看到 `bash runs only on POSIX hosts` 属于平台限制，不是 MCP 房间断开。

## Jobs

| 工具 | 作用 |
| --- | --- |
| `job_list` | 列出后台任务 |
| `job_output` | 读取任务输出 |
| `job_kill` | 终止后台任务 |

Jobs 由 B 端 Harness 进程管理。任务输出不会在 B 端唤醒第二个模型。

## 其他原生能力

启用对应 Profile 依赖后还可以使用以下能力。

- 权限审批和用户问题
- LSP
- Office 文档技能和文档工具
- Web 抓取与搜索
- 子代理和团队
- 定时任务
- 可选 Windows Computer Use

工具名称在 A 端通常带 MCP 服务器前缀，例如 `mcp__collab__pwsh`。具体前缀取决于 A 端配置里的 `serverName`。
