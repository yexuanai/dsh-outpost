# 设计：连接云端的 dsh

## 问题

dsh 的 Web/Desktop 默认把 Host（agent loop、工具、会话存储、工作区文件系统）跑在本地。仓库里已有三套远程积木，但各自停在不同的位置：

| dsh 里的包 | 已做到 | 缺口 |
|---|---|---|
| `dsh-ssh` + `fs-ssh` / `subprocess-ssh` / `sandbox-ssh` | fs、进程、沙箱三个 provider 整体搬到远端 | 需要手工安装 helper、手工计算 SHA-256 填入配置；文档明写「No automatic provisioning」 |
| `dsh-environment` + `dsh-environment-ssh` | 已有自动 bootstrap（检测 Node → stdin 上传 → 校验摘要 → 原子发布） | 只是「函数在远端执行」，agent loop 仍在本地 |
| `dsh-subagent-dsh-sdk` | 通过 JSON-RPC 驱动一个完整子 dsh 进程 | 文档明写「Local child processes only — a remote runtime would need its own backend」 |

## 选择：云端跑完整 dsh，本地做瘦客户端

三种可选架构：

1. **本地 agent + SSH 委派**（`subagent-dsh-sdk` 的远程版）：主会话仍在本地，只把子任务甩到云端。适合「偶尔借用云端算力」，不适合「工作区在云端」。
2. **本地 agent + 远端执行世界**（`dsh-ssh`）：工具在远端跑，但模型调用、会话、循环在本地；需要给每个工具链装 helper。
3. **远端跑完整 dsh，本地只负责安装、隧道和显示**：dsh 的 Web 架构本来就是「Host 提供前端 + `/api/remote.mux` WebSocket」，Host 在云端，工作区选择器、终端、文件树自然都在云端，**零工具改动**。

`dsh-outpost` 实现第 3 种。它也顺便为第 2 种铺路：同一套探测/安装/摘要校验流程可以直接复用到 `dsh-ssh` 的 helper 安装。

## 状态机

```
connect ─► trust ─► probe ─┬─ reuse   ──────────────────────────┐
                          ├─ install / upgrade ─► configure ─► start ─► tunnel ─► ready
                          └─ blocked（版本比要求新 / 平台不支持）
```

每个阶段开始前发出一条 `SetupProgress{phase, message}`，UI 可据此渲染向导；失败抛出带稳定错误码的 `RemoteError`。

| 阶段 | 远端动作 | 可幂等重试 |
|---|---|---|
| connect | `ssh … true` | 是 |
| trust | `ssh-keyscan` → `ssh-keygen -lf` → 写入 known_hosts | 是（已信任则跳过） |
| probe | 一段 POSIX 脚本，只读 | 是 |
| install | `npm install --global --prefix ~/.dsh-outpost`，或 stdin 上传 + `sha256sum -c` + `mv` | 是 |
| configure | `mkdir -p $DSH_HOME` | 是 |
| start | `nohup dsh web --no-open --host 127.0.0.1 --port 0 …`，轮询日志中的启动 URL | 是（已在运行则直接返回） |
| tunnel | `ssh -N -L 127.0.0.1:<local>:127.0.0.1:<remote>` | 是 |

## 关键决策

### 为什么安装到 `~/.dsh-outpost` 而不是全局

- 不需要 root；不污染系统 Node/npm；不同版本的 dsh 与本工具的状态互不干扰。
- `npm --global --prefix <dir>` 会把可执行文件放在 `<dir>/bin/dsh`，`PATH` 不需要改。

### 为什么默认用 `--port 0` 让 dsh 自选端口

多台远端主机、同一主机上的多个实例不会冲突；实际端口从 dsh 打印的启动 URL 中解析，并写入 `run/<name>/runtime.json`。

### 为什么用 `nohup` 而不是 systemd

它 everywhere 可用、无需特权、实现简单。代价是主机重启后不会自动拉起；`connect` 会在发现没有运行实例时重新启动。systemd user unit 列在路线图中作为可选守护方式。

### 为什么远端版本比要求新时拒绝

降级可能破坏已持久化的会话格式（dsh 的会话日志是 append-only、只向前迁移）。这类情况需要人工决定，工具报 `DSH_VERSION_BLOCKED` 而不是擅自处理。

### 为什么所有远端命令都经 `shq` 单引号转义

主机名、路径、环境变量值都可能含有空格、引号或 shell 元字符。统一转义让「用户输入」永远不会改变命令结构。

### 为什么本地不构建

Node ≥ 22.18 自带类型擦除，直接运行 `.ts` 让贡献者零构建上手；`tsc --noEmit` 仍在 CI 中做严格类型检查（`exactOptionalPropertyTypes`、`noUncheckedIndexedAccess`）。

## 与 dsh 仓库的集成点（后续）

- `apps/desktop/src/host-process.ts` 的 `DesktopHostProcess` 只负责「拉起一个 Host，等 `ready{url}`」；增加一个 `RemoteHostProcess` 策略即可让 Desktop 连接云端。
- `dsh-environment-ssh` 的 `bootstrap.ts` 与本项目 `install.ts` 解决同一类问题，后续可以把本项目的探测/安装逻辑反向贡献给 dsh-ssh，补上它文档里承认的「无自动 provisioning」。

## 安全模型

- 传输信任来自 SSH：`BatchMode=yes`（无交互）、`StrictHostKeyChecking=yes`、`ClearAllForwardings=yes`，再叠加本工具自己的 known_hosts 文件。
- 未知主机只有在指纹被 pin 或用户显式 `--accept-new-host` 时才信任；密钥变更永不自动再信任。
- 环境变量经单引号写入远端启动脚本并通过 SSH 执行；不写入远端任何日志文件。
- 本地隧道只绑定 `127.0.0.1`。
