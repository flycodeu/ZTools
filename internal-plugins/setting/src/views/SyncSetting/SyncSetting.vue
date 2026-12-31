<script setup lang="ts">
import { useIntervalFn, useTimeoutFn } from '@vueuse/core'
import {
  ZAlert,
  ZBadge,
  ZButton,
  ZCard,
  ZEmpty,
  ZInput,
  ZNavigationStack,
  ZPageShell,
  ZSettingGroup,
  ZSettingRow,
  ZTabs,
  type ZTabItem
} from '@ui'
import { onActivated, onMounted, onUnmounted, ref, computed } from 'vue'
import { HeaderServiceToggle, useToast, DetailPanel } from '@/components'
import { ONLINE_SYNC_SERVER_URL } from '@/composables/useZToolsAccount'
import {
  DEFAULT_WEBDAV_REMOTE_DIR,
  normalizeSyncServerUrl,
  normalizeWebdavRemoteDir,
  normalizeWebdavServerUrl
} from '@shared/syncServerUrl'
import OfficialSyncSubscription from './OfficialSyncSubscription.vue'
import ConflictDiffView from './ConflictDiffView.vue'
import {
  buildJsonSideBySideDiff,
  formatConflictDiffSummary,
  type ConflictDiffResult
} from './conflictDiff'

const { success, error, warning, confirm } = useToast()
type DeploymentMode = 'official' | 'private' | 'webdav'

// 同步配置
const syncEnabled = ref(false)
const config = ref({
  provider: 'official' as DeploymentMode,
  serverUrl: ONLINE_SYNC_SERVER_URL,
  remoteDir: DEFAULT_WEBDAV_REMOTE_DIR,
  syncInterval: 30,
  lastSyncTime: 0
})
const deploymentMode = ref<DeploymentMode>('official')
const deploymentSwitching = ref(false)
const privateFormDirty = ref(false)
const privateServerUrl = ref('')
const privateUsername = ref('')
const privatePassword = ref('')
const privateLoginLoading = ref(false)
const privateLogoutLoading = ref(false)
const privateConnectionTesting = ref(false)
const privateConnectionMessage = ref('')
const privateConnectionSucceeded = ref(false)
const webdavFormDirty = ref(false)
const webdavServerUrl = ref('')
const webdavRemoteDir = ref(DEFAULT_WEBDAV_REMOTE_DIR)
const webdavUsername = ref('')
const webdavPassword = ref('')
const webdavLoginLoading = ref(false)
const webdavLogoutLoading = ref(false)
const webdavConnectionTesting = ref(false)
const webdavConnectionMessage = ref('')
const webdavConnectionSucceeded = ref(false)
const officialAccountLoggedIn = ref(false)
const officialAccountUsername = ref('')
const privateSessionLoggedIn = ref(false)
const savedPrivateServerUrl = ref('')
const savedPrivateUsername = ref('')
const webdavSessionConfigured = ref(false)
const savedWebdavServerUrl = ref('')
const savedWebdavRemoteDir = ref(DEFAULT_WEBDAV_REMOTE_DIR)
const savedWebdavUsername = ref('')

// 当前服务是否已完成认证。
const loggedIn = ref(false)
const loggedUser = ref('')

// 状态
const syncState = ref<string>('disconnected')
const unsyncedCount = ref(0)
const conflictCount = ref(0)
const retryStatus = ref<{
  pendingPushBatches: number
  pendingUploads: number
  pendingDownloads: number
  failedPermanent: number
  authRequired: number
  lastError?: string
  nextRetryAt?: number
} | null>(null)
const currentLevel = ref<'main' | 'conflictList' | 'conflictDetail'>('main')
const conflictItems = ref<
  Array<{
    docId: string
    winningRev?: string
    conflictCount: number
    deleted: boolean
    lastModified?: number
  }>
>([])
const selectedConflictDocId = ref('')
const conflictDetail = ref<{
  docId: string
  winningRev?: string
  deleted: boolean
  winner: any
  conflicts: any[]
} | null>(null)
let conflictDiffCache = new WeakMap<object, ConflictDiffResult>()

// 状态映射
const stateLabels: Record<string, string> = {
  disconnected: '未连接',
  connecting: '连接中...',
  authenticating: '认证中...',
  pulling: '拉取数据...',
  pushing: '推送数据...',
  live: '实时同步中',
  'subscription-required': '同步已暂停，请开通或续费',
  error: '连接异常'
}

const stateColors: Record<string, string> = {
  disconnected: 'var(--z-fg-secondary)',
  connecting: 'var(--z-warning)',
  authenticating: 'var(--z-warning)',
  pulling: 'var(--z-accent)',
  pushing: 'var(--z-accent)',
  live: 'var(--z-success)',
  'subscription-required': 'var(--z-warning)',
  error: 'var(--z-danger)'
}

const stateLabel = computed(() => stateLabels[syncState.value] || syncState.value)
const stateColor = computed(() => stateColors[syncState.value] || 'var(--z-fg-secondary)')
const isConnected = computed(() => syncState.value === 'live')
const subscriptionRequired = computed(
  () => deploymentMode.value === 'official' && syncState.value === 'subscription-required'
)
const isPrivateMode = computed(() => deploymentMode.value === 'private')
const isWebdavMode = computed(() => deploymentMode.value === 'webdav')
const webdavRetryable = computed(() => isWebdavMode.value && syncState.value === 'error')
const isLikelyWebdavInput = computed(() => {
  const url = privateServerUrl.value.trim().toLowerCase()
  return (
    privateConnectionMessage.value.includes('子路径') ||
    url.includes('jianguoyun.com') ||
    url.includes('/dav')
  )
})
const serviceBusy = computed(
  () =>
    deploymentSwitching.value ||
    privateLoginLoading.value ||
    privateLogoutLoading.value ||
    webdavLoginLoading.value ||
    webdavLogoutLoading.value
)
const deploymentModeTabs = computed<ZTabItem[]>(() => {
  const disabled = serviceBusy.value
  return [
    { value: 'official', label: '官方服务', testId: 'sync-mode-official', disabled },
    { value: 'private', label: '私有部署', testId: 'sync-mode-private', disabled },
    { value: 'webdav', label: 'WebDAV', testId: 'sync-mode-webdav', disabled }
  ]
})

/**
 * 响应服务模式分段标签切换并交由带确认弹窗的切换流程处理。
 *
 * @param value ZTabs 派发的目标服务模式键值。
 * @returns 无返回值。
 */
function handleDeploymentTabChange(value: string): void {
  // 受控模式下仅在用户确认并持久化成功后才真正变更 deploymentMode。
  if (value === 'official' || value === 'private' || value === 'webdav') {
    void handleDeploymentModeChange(value)
  }
}
const retryPendingTotal = computed(() => {
  const status = retryStatus.value
  if (!status) return 0
  return status.pendingPushBatches + status.pendingUploads + status.pendingDownloads
})
const retryNextTime = computed(() => {
  const next = retryStatus.value?.nextRetryAt
  if (!next) return ''
  const diff = Math.max(0, next - Date.now())
  if (diff < 1000) return '即将重试'
  return `${Math.ceil(diff / 1000)} 秒后重试`
})

/**
 * 汇总弱网重试队列数量、鉴权提示与最近一次错误文案。
 *
 * @returns 用于设置行副标题展示的重试摘要。
 */
const retrySummary = computed(() => {
  // 拼接待处理批次与上传下载计数作为基础描述。
  const parts = [
    `文档批次 ${retryStatus.value?.pendingPushBatches || 0}`,
    `上传 ${retryStatus.value?.pendingUploads || 0}`,
    `下载 ${retryStatus.value?.pendingDownloads || 0}`
  ]
  // 追加鉴权失效、永久失败、倒计时及错误详情。
  if (retryStatus.value?.authRequired) parts.push('需要重新登录')
  if (retryStatus.value?.failedPermanent) {
    parts.push(`${retryStatus.value.failedPermanent} 个失败`)
  }
  if (retryNextTime.value) parts.push(retryNextTime.value)
  if (retryStatus.value?.lastError) parts.push(retryStatus.value.lastError)
  return parts.join('，')
})

const lastSyncTime = computed(() => {
  if (!config.value.lastSyncTime) return '从未同步'
  const diff = Date.now() - config.value.lastSyncTime
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
})

/**
 * 恢复当前服务的同步状态，轮询时保留用户正在编辑的表单。
 * @param status 主进程返回的同步状态快照。
 * @returns 无返回值。
 */
function applySyncStatus(status: any): void {
  const nextConfig = status?.profile || status?.config || null
  const nextMode: DeploymentMode =
    nextConfig?.provider === 'private' || nextConfig?.provider === 'webdav'
      ? nextConfig.provider
      : 'official'

  if (nextConfig) {
    deploymentMode.value = nextMode
  }
  const configMatchesSelection = Boolean(nextConfig && deploymentMode.value === nextMode)

  syncEnabled.value = Boolean(configMatchesSelection && nextConfig?.enabled)
  config.value.provider = nextMode
  config.value.serverUrl =
    nextMode === 'official' ? ONLINE_SYNC_SERVER_URL : nextConfig?.serverUrl || ''
  config.value.remoteDir = normalizeWebdavRemoteDir(
    nextConfig?.remoteDir ?? status?.webdavSession?.remoteDir
  )
  config.value.syncInterval = nextConfig?.syncInterval || 30
  config.value.lastSyncTime = status?.lastSyncTime || nextConfig?.lastSyncTime || 0
  syncState.value = status?.state || 'disconnected'
  unsyncedCount.value = status?.unsyncedCount || 0
  conflictCount.value = status?.conflictCount || 0
  retryStatus.value = status?.retryStatus || null

  officialAccountLoggedIn.value = Boolean(status?.officialAccount?.loggedIn)
  officialAccountUsername.value = status?.officialAccount?.username || ''
  privateSessionLoggedIn.value = Boolean(status?.privateSession?.loggedIn)
  savedPrivateServerUrl.value = status?.privateSession?.serverUrl || ''
  savedPrivateUsername.value = status?.privateSession?.username || ''
  webdavSessionConfigured.value = Boolean(status?.webdavSession?.configured)
  savedWebdavServerUrl.value = status?.webdavSession?.serverUrl || ''
  savedWebdavRemoteDir.value = normalizeWebdavRemoteDir(status?.webdavSession?.remoteDir)
  savedWebdavUsername.value = status?.webdavSession?.username || ''

  if (!privateFormDirty.value) {
    privateServerUrl.value = savedPrivateServerUrl.value
    privateUsername.value = savedPrivateUsername.value
  }
  if (!webdavFormDirty.value) {
    webdavServerUrl.value = savedWebdavServerUrl.value
    webdavRemoteDir.value = savedWebdavRemoteDir.value
    webdavUsername.value = savedWebdavUsername.value
  }
  updateSelectedLoginState()
}

/**
 * 根据当前选择的服务类型展示对应且彼此独立的登录状态。
 * @returns 无返回值。
 */
function updateSelectedLoginState(): void {
  if (deploymentMode.value === 'official') {
    loggedIn.value = officialAccountLoggedIn.value
    loggedUser.value = officialAccountUsername.value
    return
  }
  if (deploymentMode.value === 'webdav') {
    loggedIn.value = webdavSessionConfigured.value
    loggedUser.value = savedWebdavUsername.value
    return
  }
  loggedIn.value = privateSessionLoggedIn.value
  loggedUser.value = savedPrivateUsername.value
}

/**
 * 标记私服表单已被用户编辑，防止后台状态轮询覆盖输入。
 * @returns 无返回值。
 */
function markPrivateFormDirty(): void {
  privateFormDirty.value = true
  privateConnectionMessage.value = ''
  privateConnectionSucceeded.value = false
}

/**
 * 标记 WebDAV 表单已被用户编辑，防止后台轮询覆盖正在修改的地址或目录。
 * @returns 无返回值。
 */
function markWebdavFormDirty(): void {
  webdavFormDirty.value = true
  webdavConnectionMessage.value = ''
  webdavConnectionSucceeded.value = false
}

/**
 * 在 WebDAV 表单中一键填入坚果云标准 WebDAV 地址及推荐同步子目录。
 * @returns 无返回值。
 */
function fillNutstorePreset(): void {
  webdavServerUrl.value = 'https://dav.jianguoyun.com/dav/'
  if (!webdavRemoteDir.value.trim()) {
    webdavRemoteDir.value = DEFAULT_WEBDAV_REMOTE_DIR
  }
  markWebdavFormDirty()
}

/**
 * 从私有部署输入框直接切换至 WebDAV 模式并继承当前填写的地址与用户名，方便用户纠偏。
 * @returns 模式切换与预填完成后结束的 Promise。
 */
async function switchFromPrivateToWebdav(): Promise<void> {
  const prefillUrl = privateServerUrl.value.trim()
  const prefillUser = privateUsername.value.trim()
  await handleDeploymentModeChange('webdav', true)
  if (deploymentMode.value === 'webdav') {
    if (prefillUrl) webdavServerUrl.value = prefillUrl
    if (prefillUser) webdavUsername.value = prefillUser
    webdavRemoteDir.value = webdavRemoteDir.value || DEFAULT_WEBDAV_REMOTE_DIR
    markWebdavFormDirty()
  }
}

/**
 * 返回同步服务类型对应的中文标签。
 * @param mode 同步服务类型枚举值。
 * @returns 中文界面名称。
 */
function getProviderLabel(mode: DeploymentMode): string {
  if (mode === 'private') return '私有部署'
  if (mode === 'webdav') return 'WebDAV'
  return '官方服务'
}

/**
 * 提示用户确认并持久化目标同步服务，成功后再切换页面状态。
 * @param mode 用户选择的同步服务类型。
 * @param skipConfirm 是否跳过二次弹窗（用于从错误提示快速纠偏切换到 WebDAV）。
 * @returns 服务模式切换完成后的 Promise。
 */
async function handleDeploymentModeChange(
  mode: DeploymentMode,
  skipConfirm = false
): Promise<void> {
  if (mode === deploymentMode.value || serviceBusy.value) return

  deploymentSwitching.value = true
  try {
    const targetLabel = getProviderLabel(mode)
    if (!skipConfirm) {
      const confirmed = await confirm({
        title: '切换同步服务',
        message: syncEnabled.value
          ? `切换到${targetLabel}将停止当前同步。请确认目标账号后重新开启同步。`
          : `确定切换到${targetLabel}吗？各服务的登录信息独立保存。`,
        type: 'warning',
        confirmText: `切换到${targetLabel}`,
        cancelText: '取消'
      })
      if (!confirmed) return
    }

    // 将服务选择和关闭状态一次性保存；主进程会在保存成功后停止或切换同步客户端。
    const targetServerUrl =
      mode === 'official'
        ? ONLINE_SYNC_SERVER_URL
        : mode === 'webdav'
          ? savedWebdavServerUrl.value
          : savedPrivateServerUrl.value
    const result = await window.ztools.internal.syncSaveConfig({
      provider: mode,
      enabled: false,
      serverUrl: targetServerUrl,
      ...(mode === 'webdav'
        ? { remoteDir: savedWebdavRemoteDir.value || DEFAULT_WEBDAV_REMOTE_DIR }
        : {}),
      syncInterval: mode === 'webdav' ? Math.max(config.value.syncInterval || 60, 60) : 30
    })
    if (!result.success) throw new Error(result.error || '保存同步服务失败')

    // 持久化成功后再更新界面，失败时保持原服务和开关状态。
    deploymentMode.value = mode
    syncEnabled.value = false
    config.value.provider = mode
    config.value.serverUrl = targetServerUrl
    syncState.value = 'disconnected'
    privateConnectionMessage.value = ''
    privateConnectionSucceeded.value = false
    privatePassword.value = ''
    webdavConnectionMessage.value = ''
    webdavConnectionSucceeded.value = false
    webdavPassword.value = ''

    if (mode === 'private' && !savedPrivateServerUrl.value) {
      privateServerUrl.value = ''
      privateUsername.value = ''
      privateFormDirty.value = false
    }
    if (mode === 'webdav' && !savedWebdavServerUrl.value) {
      webdavServerUrl.value = ''
      webdavRemoteDir.value = DEFAULT_WEBDAV_REMOTE_DIR
      webdavUsername.value = ''
      webdavFormDirty.value = false
    }
    updateSelectedLoginState()
    success(`已切换到${targetLabel}，同步保持关闭`)
  } catch (err: any) {
    error(`切换同步服务失败：${err.message}`)
  } finally {
    deploymentSwitching.value = false
  }
}

/**
 * 校验私服表单并返回规范化后的连接参数。
 * @returns 规范化的服务器地址和已去除首尾空格的用户名。
 * @throws 当服务器地址、用户名或密码缺失或不合法时抛出错误。
 */
function validatePrivateLoginForm(): { serverUrl: string; username: string } {
  const serverUrl = normalizeSyncServerUrl(privateServerUrl.value)
  const username = privateUsername.value.trim()
  if (!username) throw new Error('请填写用户名')
  if (!privatePassword.value) throw new Error('请填写密码')
  return { serverUrl, username }
}

/**
 * 测试当前私服地址是否能建立 WebSocket 连接。
 * @returns 连接测试完成后的 Promise。
 */
async function handlePrivateConnectionTest(): Promise<void> {
  privateConnectionTesting.value = true
  privateConnectionMessage.value = ''
  privateConnectionSucceeded.value = false
  try {
    const serverUrl = normalizeSyncServerUrl(privateServerUrl.value)
    const result = await window.ztools.internal.syncTestConnection({ serverUrl })
    if (!result.success) throw new Error(result.error || '无法连接服务器')
    privateServerUrl.value = serverUrl
    privateConnectionSucceeded.value = true
    privateConnectionMessage.value = '连接正常'
  } catch (err: any) {
    privateConnectionMessage.value = err.message
  } finally {
    privateConnectionTesting.value = false
  }
}

/**
 * 使用账号密码登录私有同步服务器，并保存不包含明文密码的同步配置。
 * @returns 私服登录和配置切换完成后的 Promise。
 */
async function handlePrivateLogin(): Promise<void> {
  privateLoginLoading.value = true
  privateConnectionMessage.value = ''
  try {
    const { serverUrl, username } = validatePrivateLoginForm()

    // 登录前先验证 WebSocket 入口，给地址或反向代理配置错误更明确的反馈。
    const connection = await window.ztools.internal.syncTestConnection({ serverUrl })
    if (!connection.success) throw new Error(connection.error || '无法连接服务器')

    const login = await window.ztools.internal.syncLoginPrivate({
      serverUrl,
      username,
      password: privatePassword.value
    })
    if (!login.success || !login.token) throw new Error(login.error || '登录失败')

    let previousServerUrl = savedPrivateServerUrl.value
    try {
      previousServerUrl = normalizeSyncServerUrl(previousServerUrl)
    } catch {
      // 历史配置无法规范化时按服务已切换处理，确保不会复用旧同步状态。
    }
    const serverChanged = previousServerUrl !== serverUrl
    const saved = await window.ztools.internal.syncSaveConfig({
      provider: 'private',
      enabled: false,
      serverUrl,
      syncInterval: config.value.syncInterval
    })
    if (!saved.success) throw new Error(saved.error || '保存登录状态失败')

    // 服务地址变化时自动重置本机进度，让文档和附件完整进入新服务的同步队列。
    if (serverChanged) {
      const reset = await window.ztools.internal.syncResetLocalSyncState()
      if (!reset.success) {
        warning(`已登录，但重置本机同步状态失败：${reset.error || '未知错误'}`)
      }
    }

    privateSessionLoggedIn.value = true
    savedPrivateServerUrl.value = serverUrl
    savedPrivateUsername.value = username
    privateServerUrl.value = serverUrl
    privateUsername.value = username
    privatePassword.value = ''
    privateFormDirty.value = false
    privateConnectionSucceeded.value = true
    privateConnectionMessage.value = '已登录'
    updateSelectedLoginState()
    success('私有同步服务器登录成功')
    await refreshSyncStatus()
  } catch (err: any) {
    error(`私有服务器登录失败：${err.message}`)
  } finally {
    // 密码只用于本次认证请求，成功或失败后都不继续保留在页面内存中。
    privatePassword.value = ''
    privateLoginLoading.value = false
  }
}

/**
 * 确认后注销当前私服会话，并保留服务器地址和用户名供再次登录。
 * @returns 私服注销和状态刷新完成后的 Promise。
 */
async function handlePrivateLogout(): Promise<void> {
  const confirmed = await confirm({
    title: '注销私有同步服务器',
    message: '注销会停止当前私服同步并清除登录令牌，但不会删除本地文档和附件。',
    type: 'danger',
    confirmText: '注销登录',
    cancelText: '取消'
  })
  if (!confirmed) return

  privateLogoutLoading.value = true
  try {
    const result = await window.ztools.internal.syncLogoutPrivate()
    if (!result.success) throw new Error(result.error || '注销失败')

    // 立即收敛本地界面状态，避免等待状态通知期间仍显示已连接。
    syncEnabled.value = false
    syncState.value = 'disconnected'
    privateSessionLoggedIn.value = false
    loggedIn.value = false
    privatePassword.value = ''
    privateConnectionMessage.value = ''
    privateConnectionSucceeded.value = false
    privateFormDirty.value = false
    privateServerUrl.value = savedPrivateServerUrl.value
    privateUsername.value = savedPrivateUsername.value

    await refreshSyncStatus()
    success('已注销私有同步服务器')
  } catch (err: any) {
    error(`注销失败：${err.message}`)
  } finally {
    privateLogoutLoading.value = false
  }
}

/**
 * 校验 WebDAV 表单连接参数，支持带子路径地址与自定义同步子目录。
 * @returns 规范化后的连接参数。
 * @throws 地址、目录、用户名或密码为空/不合法时抛出错误。
 */
function validateWebdavForm(): {
  serverUrl: string
  remoteDir: string
  username: string
} {
  const serverUrl = normalizeWebdavServerUrl(webdavServerUrl.value)
  const remoteDir = normalizeWebdavRemoteDir(webdavRemoteDir.value)
  const username = webdavUsername.value.trim()
  if (!username) throw new Error('请填写 WebDAV 用户名')
  if (!webdavPassword.value) throw new Error('请填写密码或应用密码')
  return { serverUrl, remoteDir, username }
}

/**
 * 测试 WebDAV 服务器连接（执行 PROPFIND 认证与同步子目录读写准备检查）。
 * @returns 测试连接完成后的 Promise。
 */
async function handleWebdavConnectionTest(): Promise<void> {
  webdavConnectionTesting.value = true
  webdavConnectionMessage.value = ''
  webdavConnectionSucceeded.value = false
  try {
    const serverUrl = normalizeWebdavServerUrl(webdavServerUrl.value)
    const remoteDir = normalizeWebdavRemoteDir(webdavRemoteDir.value)
    const username = webdavUsername.value.trim()
    if (!username) throw new Error('请先填写用户名')
    if (!webdavPassword.value) throw new Error('请先填写密码或应用密码')

    const result = await window.ztools.internal.syncTestWebdavConnection({
      serverUrl,
      remoteDir,
      username,
      password: webdavPassword.value
    })
    if (!result.success) throw new Error(result.error || 'WebDAV 连接失败')

    webdavServerUrl.value = result.serverUrl || serverUrl
    webdavRemoteDir.value = result.remoteDir || remoteDir
    webdavConnectionSucceeded.value = true
    webdavConnectionMessage.value = `连接成功，已就绪同步目录 /${webdavRemoteDir.value}`
  } catch (err: any) {
    webdavConnectionMessage.value = err.message
  } finally {
    webdavConnectionTesting.value = false
  }
}

/**
 * 验证并加密保存 WebDAV 连接凭据；若服务端目标发生变化则自动重置该目标的本地同步游标。
 * @returns 保存与状态刷新完成后结束的 Promise。
 */
async function handleWebdavLogin(): Promise<void> {
  webdavLoginLoading.value = true
  webdavConnectionMessage.value = ''
  try {
    const { serverUrl, remoteDir, username } = validateWebdavForm()
    const login = await window.ztools.internal.syncLoginWebdav({
      serverUrl,
      remoteDir,
      username,
      password: webdavPassword.value
    })
    if (!login.success) throw new Error(login.error || 'WebDAV 登录验证失败')

    const targetUrl = login.serverUrl || serverUrl
    const targetDir = login.remoteDir || remoteDir
    const serverChanged =
      savedWebdavServerUrl.value !== targetUrl || savedWebdavRemoteDir.value !== targetDir
    const nextInterval = Math.max(config.value.syncInterval || 60, 15)

    const saved = await window.ztools.internal.syncSaveConfig({
      provider: 'webdav',
      enabled: false,
      serverUrl: targetUrl,
      remoteDir: targetDir,
      syncInterval: nextInterval
    })
    if (!saved.success) throw new Error(saved.error || '保存 WebDAV 配置失败')

    // 若切换了 WebDAV 服务地址或同步子目录，先重置该目标本地进度以便完整同步现有数据。
    if (serverChanged) {
      const reset = await window.ztools.internal.syncResetLocalSyncState()
      if (!reset.success) {
        warning(`已保存配置，但重置本机同步状态失败：${reset.error || '未知错误'}`)
      }
    }

    webdavSessionConfigured.value = true
    savedWebdavServerUrl.value = targetUrl
    savedWebdavRemoteDir.value = targetDir
    savedWebdavUsername.value = username
    webdavServerUrl.value = targetUrl
    webdavRemoteDir.value = targetDir
    webdavUsername.value = username
    webdavPassword.value = ''
    webdavFormDirty.value = false
    webdavConnectionSucceeded.value = true
    webdavConnectionMessage.value = '已保存凭据'
    updateSelectedLoginState()
    success('已登录 WebDAV，可开启同步')
    await refreshSyncStatus()
  } catch (err: any) {
    error(`WebDAV 验证失败：${err.message}`)
  } finally {
    webdavPassword.value = ''
    webdavLoginLoading.value = false
  }
}

/**
 * 清除 WebDAV 持久化密码并停止后台同步，保留服务器地址和用户名便于重新登录。
 * @returns 清理完成后结束的 Promise。
 */
async function handleWebdavLogout(): Promise<void> {
  const confirmed = await confirm({
    title: '退出 WebDAV 同步',
    message: '退出后会停止 WebDAV 自动同步并清除本地加密保存的应用密码，本地文档与附件不会丢失。',
    type: 'danger',
    confirmText: '确认退出',
    cancelText: '取消'
  })
  if (!confirmed) return

  webdavLogoutLoading.value = true
  try {
    const result = await window.ztools.internal.syncLogoutWebdav()
    if (!result.success) throw new Error(result.error || '退出失败')

    syncEnabled.value = false
    syncState.value = 'disconnected'
    webdavSessionConfigured.value = false
    loggedIn.value = false
    webdavPassword.value = ''
    webdavConnectionMessage.value = ''
    webdavConnectionSucceeded.value = false
    webdavFormDirty.value = false
    webdavServerUrl.value = savedWebdavServerUrl.value
    webdavRemoteDir.value = savedWebdavRemoteDir.value
    webdavUsername.value = savedWebdavUsername.value

    await refreshSyncStatus()
    success('已退出 WebDAV 同步')
  } catch (err: any) {
    error(`退出失败：${err.message}`)
  } finally {
    webdavLogoutLoading.value = false
  }
}

async function refreshSyncStatus(): Promise<void> {
  try {
    const result = await window.ztools.internal.syncGetStatus()
    if (result.success) {
      applySyncStatus(result.status || {})
      await refreshVisibleConflictPanel()
    }
  } catch (err) {
    console.error('加载同步状态失败:', err)
  }
}

async function refreshVisibleConflictPanel(): Promise<void> {
  if (currentLevel.value === 'conflictList') {
    await loadConflictList()
    return
  }
  if (currentLevel.value === 'conflictDetail' && selectedConflictDocId.value) {
    const result = await window.ztools.internal.syncGetConflictDetail(selectedConflictDocId.value)
    if (result.success) {
      conflictDiffCache = new WeakMap<object, ConflictDiffResult>()
      conflictDetail.value = result.detail || null
    }
  }
}

async function loadConflictList(): Promise<void> {
  try {
    const result = await window.ztools.internal.syncListConflicts()
    if (result.success) {
      conflictItems.value = result.items || []
    }
  } catch (err) {
    console.error('加载冲突列表失败:', err)
  }
}

async function openConflictList(): Promise<void> {
  await loadConflictList()
  currentLevel.value = 'conflictList'
}

async function openConflictDetail(docId: string): Promise<void> {
  selectedConflictDocId.value = docId
  try {
    const result = await window.ztools.internal.syncGetConflictDetail(docId)
    if (result.success) {
      conflictDiffCache = new WeakMap<object, ConflictDiffResult>()
      conflictDetail.value = result.detail || null
      currentLevel.value = 'conflictDetail'
    }
  } catch (err) {
    console.error('加载冲突详情失败:', err)
  }
}

function closeConflictList(): void {
  currentLevel.value = 'main'
}

function closeConflictDetail(): void {
  currentLevel.value = 'conflictList'
  conflictDetail.value = null
  selectedConflictDocId.value = ''
}

async function handleResolveConflict(
  sourceRev: string,
  mode: 'winner' | 'conflict' = 'conflict'
): Promise<void> {
  if (!selectedConflictDocId.value) return

  const keepWinner = mode === 'winner'
  const confirmed = await confirm({
    title: keepWinner ? '保留当前版本' : '使用冲突版本',
    message: keepWinner
      ? `确定保留当前 winner ${sourceRev} 并解决冲突吗？这会生成一个新的 resolve revision，并清理其他冲突版本。`
      : `确定要将 revision ${sourceRev} 设为当前结果吗？这会生成一个新的 resolve revision 并继续同步到其他设备。`,
    type: 'warning',
    confirmText: keepWinner ? '保留当前版本' : '确认切换',
    cancelText: '取消'
  })
  if (!confirmed) return

  try {
    const result = await window.ztools.internal.syncResolveConflict(
      selectedConflictDocId.value,
      sourceRev
    )
    if (!result.success) {
      error(`解决冲突失败：${result.error || '未知错误'}`)
      return
    }

    success(keepWinner ? '已保留当前版本并解决冲突' : '已生成新的当前版本')
    await refreshSyncStatus()
    await loadConflictList()
    await openConflictDetail(selectedConflictDocId.value)
  } catch (err: any) {
    error(`解决冲突失败：${err.message}`)
  }
}

/**
 * 读取或计算指定冲突分支与当前 winner 的并排 Diff 结果，并按冲突对象引用缓存。
 *
 * @param conflict 待对比的冲突分支文档对象。
 * @returns 包含并排行数据与统计计数的对比结果。
 */
function getConflictDiffView(conflict: any): ConflictDiffResult {
  if (conflict && typeof conflict === 'object') {
    const cached = conflictDiffCache.get(conflict)
    if (cached) return cached
    // 使用基于 jsdiff 的纯模块计算并缓存，避免模板重渲染反复执行 Diff。
    const next = buildJsonSideBySideDiff(conflictDetail.value?.winner, conflict)
    conflictDiffCache.set(conflict, next)
    return next
  }
  return buildJsonSideBySideDiff(conflictDetail.value?.winner, conflict)
}

/**
 * 生成冲突卡片头部展示的中文变更摘要。
 *
 * @param conflict 待汇总的冲突分支文档对象。
 * @returns 形如“修改 X 行 · 新增 Y 行 · 删除 Z 行”的摘要文案。
 */
function summaryLabel(conflict: any): string {
  return formatConflictDiffSummary(getConflictDiffView(conflict))
}

/**
 * 保存当前服务的同步启停状态，并在未登录时阻止误开启。
 * @returns 配置保存和状态刷新完成后的 Promise。
 */
async function handleSyncToggle(): Promise<void> {
  try {
    if (!syncEnabled.value) {
      syncState.value = 'disconnected'
      await window.ztools.internal.syncStopAutoSync()
    }

    if (syncEnabled.value && !loggedIn.value) {
      warning(
        isWebdavMode.value
          ? '请先配置并登录 WebDAV 服务'
          : isPrivateMode.value
            ? '请先登录私有同步服务器'
            : '请先通过左下角登录 ZTools 账号'
      )
      syncEnabled.value = false
      return
    }

    if (syncEnabled.value) {
      syncState.value = 'connecting'
    }

    const result = await window.ztools.internal.syncSaveConfig({
      provider: deploymentMode.value,
      enabled: syncEnabled.value,
      serverUrl: isWebdavMode.value
        ? normalizeWebdavServerUrl(webdavServerUrl.value || savedWebdavServerUrl.value)
        : isPrivateMode.value
          ? normalizeSyncServerUrl(privateServerUrl.value || savedPrivateServerUrl.value)
          : ONLINE_SYNC_SERVER_URL,
      ...(isWebdavMode.value
        ? {
            remoteDir: normalizeWebdavRemoteDir(webdavRemoteDir.value || savedWebdavRemoteDir.value)
          }
        : {}),
      syncInterval: config.value.syncInterval
    })
    if (!result.success) {
      error(`保存失败：${result.error}`)
      syncEnabled.value = !syncEnabled.value
      await refreshSyncStatus()
    }
  } catch (err: any) {
    error(`操作失败：${err.message}`)
    syncEnabled.value = !syncEnabled.value
    await refreshSyncStatus()
  }
}

/**
 * 手动重新连接，并按当前状态提示用户操作结果。
 * @returns 启动同步或重新连接后的 Promise。
 */
async function syncNow(): Promise<void> {
  const reconnecting = subscriptionRequired.value
  try {
    const result = await window.ztools.internal.syncPerformSync()
    if (result.success) {
      success(reconnecting ? '正在尝试重新连接' : '已触发重新同步')
      setTimeout(() => {
        void refreshSyncStatus()
      }, 3000)
    } else {
      error(`同步失败：${result.error}`)
    }
  } catch (err: any) {
    error(`同步失败：${err.message}`)
  }
}

async function retryNow(): Promise<void> {
  try {
    const result = await window.ztools.internal.syncRetryNow()
    if (result.success) {
      success('已触发重试')
      await refreshSyncStatus()
    } else {
      error(`重试失败：${result.error}`)
    }
  } catch (err: any) {
    error(`重试失败：${err.message}`)
  }
}

// 强制全量推送
const forcePushing = ref(false)
async function forcePushAll(): Promise<void> {
  forcePushing.value = true
  try {
    const result = await window.ztools.internal.syncForcePushAll()
    if (result.success) {
      success('已触发全量推送，请等待完成')
      setTimeout(() => {
        void refreshSyncStatus()
      }, 5000)
    } else {
      error(`推送失败：${result.error}`)
    }
  } catch (err: any) {
    error(`推送失败：${err.message}`)
  } finally {
    forcePushing.value = false
  }
}

const resettingSyncState = ref(false)
/**
 * 重置当前服务的本地 checkpoint，并触发该目标重新同步本地快照。
 * @returns 操作和状态刷新完成后的 Promise。
 */
async function resetLocalSyncState(): Promise<void> {
  const confirmed = await confirm({
    title: '重置本机同步状态',
    message:
      '确定要重置当前服务的本机同步进度吗？这不会删除本地文档、附件或其他同步服务的进度；下次同步会重新上传当前数据。',
    type: 'warning',
    confirmText: '重置进度',
    cancelText: '取消'
  })
  if (!confirmed) return

  resettingSyncState.value = true
  try {
    const result = await window.ztools.internal.syncResetLocalSyncState()
    if (!result.success) {
      error(`重置失败：${result.error || '未知错误'}`)
      return
    }

    success(`已将 ${result.documentsQueued || 0} 个文档加入当前服务的同步队列`)
    await refreshSyncStatus()
  } catch (err: any) {
    error(`重置失败：${err.message}`)
  } finally {
    resettingSyncState.value = false
  }
}

// 轮询与延迟刷新（通过 VueUse 托管，卸载时自动清理定时器）
let stopSyncStatusListener: (() => void) | null = null
let pendingRefreshDelay = 120

const { start: startStatusRefreshTimer, stop: stopStatusRefreshTimer } = useTimeoutFn(
  () => {
    void refreshSyncStatus()
  },
  () => pendingRefreshDelay,
  { immediate: false }
)

const { resume: startStatePolling } = useIntervalFn(
  () => {
    scheduleStatusRefresh(0)
  },
  5000,
  { immediate: false }
)

/**
 * 按指定延迟合并并触发一次同步状态刷新。
 *
 * @param delay 延迟毫秒数，默认 120ms 用于防抖连续事件。
 * @returns 无返回值。
 */
function scheduleStatusRefresh(delay = 120): void {
  // 重置已有倒计时并按最新延迟重新安排刷新。
  stopStatusRefreshTimer()
  pendingRefreshDelay = delay
  startStatusRefreshTimer()
}

function bindSyncStatusListener(): void {
  if (typeof window.ztools.internal.onSyncStatusChanged !== 'function') return
  stopSyncStatusListener =
    window.ztools.internal.onSyncStatusChanged((payload = {}) => {
      if ('state' in payload) {
        syncState.value = payload.state || 'disconnected'
      }
      if ('retryStatus' in payload) {
        retryStatus.value = payload.retryStatus || null
      }
      if ('lastSyncTime' in payload) {
        config.value.lastSyncTime = payload.lastSyncTime || 0
      }
      if (payload.refresh !== false) {
        scheduleStatusRefresh()
      }
    }) || null
}

onMounted(() => {
  void refreshSyncStatus()
  bindSyncStatusListener()
  startStatePolling()
})

onActivated(() => {
  scheduleStatusRefresh(0)
})

onUnmounted(() => {
  stopSyncStatusListener?.()
})
</script>

<template>
  <ZNavigationStack
    :depth="currentLevel === 'conflictDetail' ? 2 : currentLevel === 'conflictList' ? 1 : 0"
    :has-level1="currentLevel !== 'main'"
  >
    <ZPageShell title="数据同步" description="跨设备同步插件数据与配置">
      <template #actions>
        <HeaderServiceToggle
          id="sync-master-toggle"
          v-model="syncEnabled"
          label="数据同步"
          aria-label="开启同步"
          :disabled="!loggedIn || serviceBusy"
          :status-color="syncEnabled ? stateColor : 'var(--z-fg-muted)'"
          @change="handleSyncToggle"
        />
      </template>

      <!-- 服务模式分段控制（受控 ZTabs，保留确认弹窗拦截与 data-testid） -->
      <template #toolbar>
        <ZTabs
          :model-value="deploymentMode"
          :items="deploymentModeTabs"
          aria-label="同步服务"
          @update:model-value="handleDeploymentTabChange"
        />
      </template>

      <ZCard padding="lg" :hoverable="false" data-testid="sync-service-settings">
        <div v-if="deploymentMode === 'official'" class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <span class="font-medium text-[var(--z-fg)]">使用 ZTools 官方同步服务</span>
            <span class="text-[12px] text-[var(--z-fg-secondary)]">
              {{ loggedIn ? `当前账号：${loggedUser}` : '请通过左下角登录 ZTools 账号' }}
            </span>
          </div>
          <ZAlert tone="info" compact>
            <p class="m-0">
              官方同步将于
              <time datetime="2027-01-01" class="font-medium whitespace-nowrap text-[var(--z-fg)]"
                >2027 年 1 月 1 日</time
              >起收费，标准月费为
              <strong class="font-medium whitespace-nowrap text-[var(--z-fg)]"
                >20 Z 币（约 2 元）</strong
              >。
            </p>
            <p class="m-0">随着服务器开销增加，免费服务已难以持续。感谢你的理解与支持。</p>
          </ZAlert>
          <OfficialSyncSubscription :key="loggedUser" :uid="loggedIn ? loggedUser : ''" />
        </div>

        <div
          v-else-if="isWebdavMode ? webdavSessionConfigured : privateSessionLoggedIn"
          class="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center"
          :data-testid="isWebdavMode ? 'webdav-sync-session' : 'private-sync-session'"
        >
          <div class="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:gap-10">
            <div class="flex min-w-0 flex-1 flex-col gap-1">
              <span class="text-[12px] text-[var(--z-fg-secondary)]">
                {{ isWebdavMode ? 'WebDAV 地址与目录' : '同步服务器' }}
              </span>
              <span
                class="break-all font-mono text-[13px] leading-snug text-[var(--z-fg)]"
                :data-testid="
                  isWebdavMode ? 'webdav-sync-current-server' : 'private-sync-current-server'
                "
              >
                {{
                  isWebdavMode
                    ? `${savedWebdavServerUrl}/${savedWebdavRemoteDir}`
                    : savedPrivateServerUrl
                }}
              </span>
            </div>
            <div class="flex min-w-0 flex-col gap-1">
              <span class="text-[12px] text-[var(--z-fg-secondary)]">当前登录用户</span>
              <span
                class="break-all text-[13px] leading-snug text-[var(--z-fg)]"
                :data-testid="
                  isWebdavMode ? 'webdav-sync-current-user' : 'private-sync-current-user'
                "
              >
                {{ loggedUser }}
              </span>
            </div>
          </div>
          <ZButton
            variant="danger"
            size="sm"
            type="button"
            :data-testid="isWebdavMode ? 'webdav-sync-logout' : 'private-sync-logout'"
            class="shrink-0 self-end sm:self-center"
            :disabled="serviceBusy"
            @click="isWebdavMode ? handleWebdavLogout() : handlePrivateLogout()"
          >
            {{
              isWebdavMode
                ? webdavLogoutLoading
                  ? '退出中...'
                  : '修改/退出'
                : privateLogoutLoading
                  ? '注销中...'
                  : '注销登录'
            }}
          </ZButton>
        </div>

        <form
          v-else-if="isWebdavMode"
          class="grid grid-cols-1 items-end gap-3 sm:grid-cols-2"
          @submit.prevent="handleWebdavLogin"
        >
          <div class="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label
                for="webdav-sync-server"
                class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
              >
                WebDAV 地址
              </label>
              <ZButton type="button" size="sm" :disabled="serviceBusy" @click="fillNutstorePreset">
                填入坚果云地址
              </ZButton>
            </div>
            <ZInput
              id="webdav-sync-server"
              v-model.trim="webdavServerUrl"
              data-testid="webdav-sync-server"
              type="url"
              inputmode="url"
              autocomplete="url"
              placeholder="https://dav.jianguoyun.com/dav/"
              class="box-border font-mono text-[13px]"
              @input="markWebdavFormDirty"
            />
          </div>
          <div class="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <label
              for="webdav-sync-remote-dir"
              class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
            >
              远端同步目录
            </label>
            <ZInput
              id="webdav-sync-remote-dir"
              v-model.trim="webdavRemoteDir"
              data-testid="webdav-sync-remote-dir"
              placeholder="ZTools"
              @input="markWebdavFormDirty"
            />
          </div>
          <div class="flex min-w-0 flex-col gap-1.5">
            <label
              for="webdav-sync-username"
              class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
            >
              用户名
            </label>
            <ZInput
              id="webdav-sync-username"
              v-model.trim="webdavUsername"
              data-testid="webdav-sync-username"
              autocomplete="username"
              placeholder="WebDAV 账号"
              @input="markWebdavFormDirty"
            />
          </div>
          <div class="flex min-w-0 flex-col gap-1.5">
            <label
              for="webdav-sync-password"
              class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
            >
              应用密码
            </label>
            <ZInput
              id="webdav-sync-password"
              v-model="webdavPassword"
              data-testid="webdav-sync-password"
              type="password"
              autocomplete="current-password"
              placeholder="坚果云请使用第三方应用密码"
              @input="markWebdavFormDirty"
            />
          </div>
          <div class="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
            <span
              v-if="webdavConnectionMessage"
              role="status"
              class="flex-1 text-[12px] break-all"
              :class="
                webdavConnectionSucceeded ? 'text-[var(--z-success)]' : 'text-[var(--z-danger)]'
              "
            >
              {{ webdavConnectionMessage }}
            </span>
            <ZButton
              type="button"
              size="sm"
              data-testid="webdav-sync-test"
              :disabled="webdavConnectionTesting || serviceBusy || !webdavServerUrl"
              @click="handleWebdavConnectionTest"
            >
              {{ webdavConnectionTesting ? '测试中...' : '测试连接' }}
            </ZButton>
            <ZButton
              type="submit"
              size="sm"
              variant="solid"
              data-testid="webdav-sync-login"
              :disabled="webdavConnectionTesting || serviceBusy"
            >
              {{ webdavLoginLoading ? '验证中...' : '保存并登录' }}
            </ZButton>
          </div>
        </form>

        <form
          v-else
          class="grid grid-cols-1 items-end gap-3 sm:grid-cols-2"
          @submit.prevent="handlePrivateLogin"
        >
          <div class="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <label
              for="private-sync-server"
              class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
            >
              服务器地址
            </label>
            <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <ZInput
                id="private-sync-server"
                v-model.trim="privateServerUrl"
                data-testid="private-sync-server"
                inputmode="url"
                autocomplete="url"
                class="box-border font-mono text-[13px]"
                type="url"
                placeholder="https://sync.example.com"
                @input="markPrivateFormDirty"
              />
              <ZButton
                type="button"
                :disabled="privateConnectionTesting || !privateServerUrl"
                @click="handlePrivateConnectionTest"
              >
                {{ privateConnectionTesting ? '测试中...' : '测试连接' }}
              </ZButton>
            </div>
          </div>
          <div class="flex min-w-0 flex-col gap-1.5">
            <label
              for="private-sync-username"
              class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
            >
              用户名
            </label>
            <ZInput
              id="private-sync-username"
              v-model.trim="privateUsername"
              data-testid="private-sync-username"
              autocomplete="username"
              class="box-border"
              type="text"
              placeholder="同步服务器账号"
              @input="markPrivateFormDirty"
            />
          </div>
          <div class="flex min-w-0 flex-col gap-1.5">
            <label
              for="private-sync-password"
              class="text-[12px] font-medium text-[var(--z-fg-secondary)]"
            >
              密码
            </label>
            <ZInput
              id="private-sync-password"
              v-model="privatePassword"
              data-testid="private-sync-password"
              autocomplete="current-password"
              class="box-border"
              type="password"
              placeholder="输入密码"
              @input="markPrivateFormDirty"
            />
          </div>
          <div class="flex min-h-[30px] items-center justify-end gap-3 sm:col-span-2">
            <span
              v-if="privateConnectionMessage"
              class="flex-1 text-[12px]"
              :class="
                privateConnectionSucceeded ? 'text-[var(--z-success)]' : 'text-[var(--z-danger)]'
              "
            >
              {{ privateConnectionMessage }}
            </span>
            <ZButton
              v-if="isLikelyWebdavInput"
              type="button"
              size="sm"
              data-testid="private-switch-webdav"
              :disabled="serviceBusy"
              @click="switchFromPrivateToWebdav"
            >
              改用 WebDAV 模式
            </ZButton>
            <ZButton
              variant="solid"
              size="sm"
              type="submit"
              data-testid="private-sync-login"
              :disabled="privateLoginLoading"
            >
              {{ privateLoginLoading ? '登录中...' : '登录服务器' }}
            </ZButton>
          </div>
        </form>
      </ZCard>

      <!-- ==================== 同步状态与维护 ==================== -->
      <ZSettingGroup title="同步状态与操作">
        <template v-if="syncEnabled">
          <ZSettingRow label="同步状态">
            <template #badge>
              <span class="inline-flex items-center gap-1.5 text-[12px]">
                <span class="size-2 shrink-0 rounded-full" :style="{ background: stateColor }" />
                <span :style="{ color: stateColor }">{{ stateLabel }}</span>
              </span>
              <ZBadge v-if="unsyncedCount > 0" tone="warning" class="tabular-nums">
                {{ unsyncedCount }} 待同步
              </ZBadge>
              <ZBadge v-if="conflictCount > 0" tone="danger" class="tabular-nums">
                {{ conflictCount }} 冲突
              </ZBadge>
            </template>
            <ZButton
              :variant="subscriptionRequired ? 'default' : 'solid'"
              size="sm"
              :disabled="!isConnected && !subscriptionRequired && !webdavRetryable"
              @click="syncNow"
            >
              {{ subscriptionRequired ? '重新连接' : '立即同步' }}
            </ZButton>
          </ZSettingRow>

          <ZSettingRow label="最后同步">
            <span class="text-[13px] tabular-nums text-[var(--z-fg-secondary)]">
              {{ lastSyncTime }}
            </span>
          </ZSettingRow>

          <ZSettingRow label="待同步文档">
            <span class="text-[13px] tabular-nums text-[var(--z-fg-secondary)]">
              {{ unsyncedCount }} 个
            </span>
          </ZSettingRow>

          <ZSettingRow label="弱网重试" :description="retrySummary">
            <ZButton
              size="sm"
              :disabled="(retryPendingTotal === 0 && !webdavRetryable) || subscriptionRequired"
              @click="retryNow"
            >
              立即重试
            </ZButton>
          </ZSettingRow>

          <ZSettingRow
            clickable
            chevron
            label="冲突文档"
            description="查看当前保留的冲突文档与 revisions"
            @click="openConflictList"
          >
            <span class="text-[13px] tabular-nums text-[var(--z-fg-secondary)]">
              {{ conflictCount }} 个
            </span>
          </ZSettingRow>

          <ZSettingRow
            v-if="unsyncedCount > 0"
            label="全量推送"
            description="将本地所有数据强制推送到云端（首次同步或数据不一致时使用）"
          >
            <ZButton size="sm" :disabled="!isConnected || forcePushing" @click="forcePushAll">
              {{ forcePushing ? '推送中...' : '强制推送' }}
            </ZButton>
          </ZSettingRow>
        </template>

        <ZSettingRow
          label="重置同步状态"
          description="重置当前服务的本机进度，保留本地数据和其他服务的同步进度"
        >
          <ZButton
            variant="warning"
            size="sm"
            :disabled="!loggedIn || resettingSyncState"
            @click="resetLocalSyncState"
          >
            {{ resettingSyncState ? '重置中...' : '重置进度' }}
          </ZButton>
        </ZSettingRow>
      </ZSettingGroup>
    </ZPageShell>

    <!-- 二级页面：冲突文档列表 -->
    <template #level1="{ visible }">
      <DetailPanel v-show="visible" title="冲突文档" @back="closeConflictList">
        <div class="mx-auto flex min-h-full w-full max-w-[840px] flex-col px-5 py-4">
          <ZEmpty
            v-if="conflictItems.length === 0"
            title="当前没有冲突文档"
            description="所有设备数据版本保持一致"
            framed
            class="min-h-[280px] flex-1"
          />
          <ZSettingGroup v-else>
            <ZSettingRow
              v-for="item in conflictItems"
              :key="item.docId"
              clickable
              chevron
              :label="item.docId"
              label-class="font-mono text-[13px] font-semibold truncate"
              @click="openConflictDetail(item.docId)"
            >
              <template #description>
                <div class="flex flex-wrap items-center gap-2.5 text-[12px]">
                  <span class="font-mono">当前 winner: {{ item.winningRev || '未知' }}</span>
                  <span class="tabular-nums">冲突 leaf: {{ item.conflictCount }}</span>
                  <ZBadge v-if="item.deleted" tone="danger">已删除</ZBadge>
                </div>
              </template>
            </ZSettingRow>
          </ZSettingGroup>
        </div>
      </DetailPanel>
    </template>

    <!-- 三级页面：冲突详情 -->
    <template #detail>
      <DetailPanel
        v-if="currentLevel === 'conflictDetail'"
        :title="selectedConflictDocId || '冲突详情'"
        class="z-20"
        @back="closeConflictDetail"
      >
        <div class="mx-auto flex min-h-full w-full max-w-[980px] flex-col px-5 py-4">
          <ZEmpty v-if="!conflictDetail" title="暂无冲突详情" framed class="min-h-[280px] flex-1" />
          <div v-else class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-col gap-1">
                <div class="text-[14px] font-semibold text-[var(--z-fg)]">版本对比</div>
                <div
                  class="flex flex-wrap items-center gap-2 text-[12px] text-[var(--z-fg-secondary)]"
                >
                  <span class="font-mono">Winner: {{ conflictDetail.winningRev || '未知' }}</span>
                  <ZBadge v-if="conflictDetail.deleted" tone="warning">
                    当前 winner 为 tombstone
                  </ZBadge>
                </div>
              </div>
              <ZButton
                variant="solid"
                size="sm"
                :disabled="!conflictDetail.winningRev"
                @click="handleResolveConflict(conflictDetail.winningRev!, 'winner')"
              >
                保留当前版本并解决冲突
              </ZButton>
            </div>

            <ZEmpty v-if="conflictDetail.conflicts.length === 0" framed title="暂无冲突分支" />
            <div v-else class="flex flex-col gap-3">
              <ZCard
                v-for="(item, index) in conflictDetail.conflicts"
                :key="item._rev || index"
                padding="md"
                :hoverable="false"
              >
                <div class="mb-2.5 flex items-start justify-between gap-3">
                  <div class="flex flex-col gap-1">
                    <div class="font-mono text-[13px] font-semibold text-[var(--z-fg)]">
                      Conflict: {{ item._rev || '未知' }}
                    </div>
                    <div
                      class="flex flex-wrap items-center gap-2 text-[12px] text-[var(--z-fg-secondary)]"
                    >
                      <span class="tabular-nums">{{ summaryLabel(item) }}</span>
                      <ZBadge v-if="item._deleted" tone="warning">tombstone</ZBadge>
                    </div>
                  </div>
                  <ZButton size="sm" @click="handleResolveConflict(item._rev)">
                    使用此版本
                  </ZButton>
                </div>

                <ConflictDiffView :diff="getConflictDiffView(item)" />
              </ZCard>
            </div>
          </div>
        </div>
      </DetailPanel>
    </template>
  </ZNavigationStack>
</template>
