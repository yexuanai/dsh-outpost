/**
 * Copy of the outpost settings page, one dictionary per locale.
 */

/** Type-only: the dictionary namespace registry the slot renderer merges locales into. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Outpost settings page copy. */
    outpost: OutpostLocaleKey
  }
}

/** Keys of the outpost dictionary. */
export type OutpostLocaleKey =
  | 'title'
  | 'description'
  | 'noHosts'
  | 'host'
  | 'status'
  | 'running'
  | 'stopped'
  | 'probe'
  | 'setup'
  | 'connect'
  | 'stop'
  | 'refresh'
  | 'open'
  | 'copy'
  | 'copied'
  | 'phase.trust'
  | 'phase.connect'
  | 'phase.probe'
  | 'phase.install'
  | 'phase.configure'
  | 'phase.start'
  | 'phase.tunnel'
  | 'phase.ready'
  | 'working'
  | 'idle'
  | 'failed'
  | 'nodeUnsupported'
  | 'report'
  | 'hostId'
  | 'user'
  | 'identityFile'
  | 'nodePath'
  | 'acceptUnknownHost'
  | 'addHost'
  | 'rejected'
  | 'mounting'
  | 'mountFailed'

/** English copy. */
export const en: Record<OutpostLocaleKey, string> = {
  title: 'Remote dsh outposts',
  description: 'Provisions a DeepSeek Harness runtime on a remote host over SSH and connects to it from here.',
  noHosts: 'No outpost host is configured. Add one under "hosts" in the plugin configuration.',
  host: 'Host',
  status: 'Status',
  running: 'running',
  stopped: 'stopped',
  probe: 'Probe',
  setup: 'Install and connect',
  connect: 'Connect',
  stop: 'Stop',
  refresh: 'Refresh',
  open: 'Open',
  copy: 'Copy link',
  copied: 'Copied',
  'phase.trust': 'Verifying the host key',
  'phase.connect': 'Connecting over SSH',
  'phase.probe': 'Checking Node and dsh',
  'phase.install': 'Installing dsh',
  'phase.configure': 'Preparing the Harness home',
  'phase.start': 'Starting dsh on the host',
  'phase.tunnel': 'Forwarding the local port',
  'phase.ready': 'Ready',
  working: 'Working…',
  idle: 'Idle',
  failed: 'Failed',
  nodeUnsupported: 'Node on the host is unsupported; setup installs a self-contained dsh instead.',
  report: 'Last report',
  hostId: 'Host id',
  user: 'User',
  identityFile: 'Identity file',
  nodePath: 'Node path (optional)',
  acceptUnknownHost: 'Trust the host key on first connection',
  addHost: 'Add host',
  rejected: 'The Host rejected the host; check the id and values.',
  mounting: 'Connecting to the Host service…',
  mountFailed: 'The Host service is unavailable',
}

/** Simplified Chinese copy. */
export const zh: Record<OutpostLocaleKey, string> = {
  title: '远程 dsh 前哨',
  description: '通过 SSH 在远程主机上部署 DeepSeek Harness，并从这里连接到它。',
  noHosts: '尚未配置前哨主机。请在插件配置的 "hosts" 中添加。',
  host: '主机',
  status: '状态',
  running: '运行中',
  stopped: '已停止',
  probe: '探测',
  setup: '安装并连接',
  connect: '连接',
  stop: '停止',
  refresh: '刷新',
  open: '打开',
  copy: '复制链接',
  copied: '已复制',
  'phase.trust': '正在验证主机密钥',
  'phase.connect': '正在通过 SSH 连接',
  'phase.probe': '正在检查 Node 与 dsh',
  'phase.install': '正在安装 dsh',
  'phase.configure': '正在准备 Harness 主目录',
  'phase.start': '正在主机上启动 dsh',
  'phase.tunnel': '正在转发本地端口',
  'phase.ready': '就绪',
  working: '处理中…',
  idle: '空闲',
  failed: '失败',
  nodeUnsupported: '主机上的 Node 版本不受支持，安装将改用自包含的 dsh。',
  report: '最近一次探测',
  hostId: '主机标识',
  user: '用户名',
  identityFile: '私钥文件',
  nodePath: 'Node 路径（可选）',
  acceptUnknownHost: '首次连接时信任该主机密钥',
  addHost: '添加主机',
  rejected: 'Host 拒绝了该主机，请检查标识和各项取值。',
  mounting: '正在连接 Host 服务…',
  mountFailed: 'Host 服务不可用',
}
