# dsh-outpost

**Connect to a DeepSeek Harness ([dsh](https://github.com/deepseek-ai/deepseek-harness)) that runs on a remote host — with a setup step that installs it when it is missing.**

`dsh-outpost` 在你的本地机器上运行，通过 SSH 完成三件事：

1. **探测**远端主机：平台、架构、Node 版本、是否已有 dsh 以及版本。
2. **安装**缺失或过旧的 dsh（有 Node 用 `npm`，没有 Node 上传自包含可执行文件），全程不需要 root。
3. **启动**远端 `dsh web`、建立本地端口转发，给你一个可以在浏览器里打开的本地 URL。

之后整个 agent —— 模型调用、工具执行、会话存储、工作区文件系统 —— 都运行在远端；本地只是瘦客户端。关掉笔记本，远端的 dsh 继续运行，下次 `connect` 即可回到同一个实例。

[English](#english) | 中文

## 安装

要求：Node.js ≥ 22.18（直接运行 TypeScript 源码，无需构建步骤），本机有 OpenSSH 客户端（`ssh`、`ssh-keygen`、`ssh-keyscan`）。

```sh
npm install -g dsh-outpost        # 发布后
# 或从源码
git clone https://github.com/yexuanai/dsh-outpost.git
cd dsh-outpost && npm link
```

远端主机要求：Linux 或 macOS，SSH 公钥或 agent 认证（`BatchMode`，不会弹出密码提示）。

## 快速开始

```sh
# 首次：探测 → 安装 → 启动 → 连接（未知主机会要求你确认指纹）
dsh-outpost setup my-cloud --accept-new-host --env DEEPSEEK_API_KEY=sk-...

# 再次连接：复用已运行的实例（没有则启动）
dsh-outpost connect my-cloud --open

# 查看状态 / 停止远端 dsh
dsh-outpost status my-cloud
dsh-outpost stop my-cloud
```

`setup` 的进度输出在 stderr，最后在 stdout 打印一行 JSON，方便脚本消费：

```json
{
  "pid": 4242,
  "port": 3080,
  "url": "http://127.0.0.1:3080/?token=tok123",
  "token": "tok123",
  "localPort": 52341,
  "localUrl": "http://127.0.0.1:52341/?token=tok123"
}
```

打开 `localUrl` 即是运行在云端的 dsh Web UI。

### 主机密钥信任

与 `dsh-environment-ssh` 的做法一致：**已知主机密钥永不自动重新信任**。新主机要么用 `--host-key SHA256:...` 固定指纹，要么显式 `--accept-new-host`（首次信任，指纹会写入 `--known-hosts` 文件）。默认不信任任何未知主机。

### 远端没有 Node？

默认安装方式是 `npm install --global --prefix ~/.dsh-outpost @deepseek-ai/dsh@<version>`，需要远端 Node `^24.22.3 || >=26.13.1`。没有合适 Node 时：

```sh
dsh-outpost setup my-cloud --method executable --executable ./dsh-sea-linux-x64
```

文件经 SSH 标准输入上传，远端校验 SHA-256 后原子发布到 `~/.dsh-outpost/bin/dsh`。自包含可执行文件可参考 dsh 仓库为 Python SDK 产出的 SEA 单文件（`scripts/build-exe-for-python-sdk.ts`）。

## 它做了什么

```
本地                                               远端 (~/.dsh-outpost/)
─────                                              ──────────────────────
[connect] ssh BatchMode 真值测试            ──►    可达性
[trust]   ssh-keyscan → 指纹确认 → known_hosts
[probe]   POSIX 脚本输出一行 JSON          ──►    uname / node -v / dsh --version / systemctl
[install] npm --prefix 安装，或 stdin 上传  ──►    bin/dsh
[start]   nohup dsh web --port 0 ...       ──►    run/<name>/{web.log,pid,runtime.json}
[tunnel]  ssh -N -L 127.0.0.1:<l>:127.0.0.1:<r>
[ready]   打印 localUrl
```

设计细节见 [docs/DESIGN.md](docs/DESIGN.md)。

## 作为库使用

```ts
import { RemoteSetup, SshClient } from 'dsh-outpost'

const ssh = new SshClient({ host: 'my-cloud', knownHostsFile: './known_hosts', hostKeys: ['SHA256:…'] })
const setup = new RemoteSetup(ssh, p => console.error(`[${p.phase}] ${p.message}`))
const c = await setup.setup({ version: '0.2.3-alpha.4', env: { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY! } })
console.log(c.localUrl)
```

## 已验证主机矩阵

| 远端 | Node | dsh | 结果 | 日期 |
|---|---|---|---|---|
| WSL2 Ubuntu 22.04（systemd） | 24.23.0（`--node ~/.local/node24/bin/node`） | 0.2.3-alpha.4（npm 安装） | ✅ setup / connect / 隧道 / 令牌换 Cookie 全部通过 | 2026-12-09 |

实测中确认的几点：

- 远端登录 shell 可以是 zsh/bash/dash 任意一种：所有远端脚本都以 `sh -c` 运行。
- 远端 Node 不在 PATH 上或版本不符时，用 `--node <路径>` 指定；该 Node 的目录会记到远端 `~/.dsh-outpost/env.sh`，之后启动 dsh 自动使用。
- 本机密钥文件名非默认（如 `id_ed25519_xxx`）时要传 `--identity`，工具以 `BatchMode` 运行、不会提示密码。
- Windows 自带的 `ssh-keyscan` 较旧，无法与新版 OpenSSH 服务端协商；工具会自动改用 `ssh` 握手读取主机密钥，不需要用户处理。
- WSL2 开启 `networkingMode=mirrored` 时，请把主机地址写成 `127.0.0.1`，而不是 `hostname -I` 里的内部地址。

## 安全说明

- 远端 `dsh web` 只监听远端的 `127.0.0.1`，本地转发也只绑定 `127.0.0.1`；不暴露公网端口。启动令牌只经 SSH 通道传递。
- 环境变量（例如 API key）以单引号形式写入远端启动脚本，通过 SSH 执行，不落盘到远端日志；但远端进程环境中可见（`ps eww` 等），这是任何环境变量方案的共同限制。
- 远端 dsh 自身的凭据文件（`$DSH_HOME/.credentials.yaml`）是明文，由 dsh 而非本工具决定。
- 本工具不会自动降级已安装的更新版本 dsh，也不会覆盖被识别为「不同协议/异常」的安装；需要人工介入时会报 `DSH_VERSION_BLOCKED`。

## 已知限制

- 远端仅支持 Linux / macOS（与 dsh 的 SSH 工具链一致），本地可以是 Windows。
- 守护方式是 `nohup` 后台进程，没有 systemd 单元或自动重启；主机重启后需要重新 `connect`（它会重新启动）。
- 没有断线重连：本地转发断开后重新执行 `connect`。
- 版本必须与本地 `--version` 一致才复用；远端版本更新时拒绝降级。
- 不负责安装 Node；没有合适 Node 时请用 `--method executable`。

## 路线图

- [ ] Desktop 集成：在 `apps/desktop` 的 `host-process` 里增加「远程 Host」策略，设置页加「连接云端」向导
- [ ] systemd user unit 守护（可选）
- [ ] 从 dsh 构建产物自动获取对应平台的 SEA 可执行文件
- [ ] 为 `dsh-ssh`（本地 agent + 远端执行世界）提供同一套 provisioning
- [ ] Windows 远端（需要不同的安装与守护策略）

## 仓库结构

```
packages/core     dsh-outpost-core    核心库：探测 / 安装 / 启动 / 隧道（零依赖）
packages/cli     dsh-outpost         命令行 dsh-outpost
packages/plugin  dsh-outpost-plugin   DeepSeek Harness 插件（Host 服务，Remote: probe/setup/connect/status/stop）
```

### 作为 dsh 插件安装（Host 半边）

插件给 dsh 的 Web/Desktop 增加一个 `outpost` Remote 服务，供设置页或第三方 UI 调用。在 dsh 的 **Plugins → Add plugin** 中选择本地目录 `packages/plugin`（需先 `npm run build --workspace dsh-outpost-core && npm run build --workspace dsh-outpost-plugin`），或在 profile 中安装 `dsh-outpost-plugin` 包。主机在插件配置里声明：

```yaml
- id: outpost
  name: 'dsh-outpost-plugin'
  config:
    hosts:
      - id: wsl
        host: 127.0.0.1
        user: syx
        identityFile: ~/.ssh/id_ed25519_yexuanai
        knownHostsFile: ~/.dsh-outpost/known_hosts
        acceptUnknownHost: true
        nodePath: ~/.local/node24/bin/node
        env:
          DEEPSEEK_API_KEY: !!js process.env.DEEPSEEK_API_KEY
```

对应的客户端半边随同一包提供：插件安装并启用后，**Plugins** 页面会出现「远程 dsh 前哨 / Remote dsh outposts」一页，列出配置中的主机，提供 **探测**、**安装并连接**（分阶段显示进度）、**连接 / 停止**，以及可打开或复制的本地链接。连接后 `打开` 会在浏览器中载入运行于远端的 dsh；在 Desktop 中，这会按 Desktop 的既有策略在系统浏览器打开。

## 开发

```sh
npm install          # 安装工作区依赖（typescript、插件的 dsh 依赖）
npm run build        # core → lib，plugin → lib + Typert 产物
npm test             # core + cli 测试（node --test，无需插件依赖）
npm run typecheck    # 三个包的 tsc --noEmit
npm run outpost -- help
```

代码零运行时依赖；所有远端命令都经 POSIX 单引号转义；测试用一个脚本化的假 SSH 主机覆盖整条 setup 链路（`packages/core/tests/fake-host.ts`），插件另有经真实 Typert 注册表挂载的组合测试。

关于插件的构建：dsh 的 Typert 生成器只有在 `@deepseek-ai/dsh-typert-protocol` 是**工作区里的注册包**时才识别 `@Remote` 装饰器，而 npm 安装的包不满足这一点。因此 `preinstall` 钩子（`scripts/vendor-typert-protocol.mjs`）把该包从 npm 原样复制为私有工作区包 `packages/typert-protocol`（MIT，不修改其声明，仅为生成器补一个入口桩和清单字段）。该目录不进 git。

**插件必须按目标 Desktop 实际运行的 dsh 版本构建。** `packages/plugin/package.json` 锁定的 `@deepseek-ai/*` 版本要与你安装的 Desktop 一致（当前锁定 `0.2.2-rc.5` / cordis `4.1.0`）；版本不一致时 Host 侧会以 `Cannot read properties of undefined (reading 'reflect')` 之类的错误激活失败。`scripts/repro-activation.mjs` 可在 Desktop 自己的 Electron 运行时下验证插件能否激活：

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" scripts/repro-activation.mjs `
  "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar" `
  "$PWD\packages\plugin\lib\index.js"
```

贡献前请阅读 [docs/DESIGN.md](docs/DESIGN.md)，并保持：新增远端命令必须有对应假主机用例；任何写入远端的操作必须幂等、可重试。

## English

`dsh-outpost` provisions a DeepSeek Harness runtime on a remote Linux/macOS host over SSH — probing it, installing dsh when missing (npm, or an uploaded self-contained executable for hosts without Node), starting `dsh web` under `nohup`, and opening a local port forward — so the whole agent runs remotely while your machine is a thin client. Zero runtime dependencies; runs its TypeScript source directly on Node ≥ 22.18. See [docs/DESIGN.md](docs/DESIGN.md) for the architecture and [the dsh repository](https://github.com/deepseek-ai/deepseek-harness) for the runtime itself.

## License

[MIT](LICENSE)
