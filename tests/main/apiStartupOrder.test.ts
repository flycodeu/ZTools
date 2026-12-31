import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { PluginManager } from '../../src/main/managers/pluginManager'

const order = vi.hoisted(() => [] as string[])
const mocks = vi.hoisted(() => ({
  getMainWindow: vi.fn<() => BrowserWindow | null>(() => null),
  initTwoFactor: vi.fn<(getWindow: () => BrowserWindow | null, manager: PluginManager) => void>(),
  stopScheduledTasks: vi.fn(),
  settingsCleanup: vi.fn(),
  stopMouseMonitor: vi.fn(),
  clipboardCleanup: vi.fn(),
  stopProviderBridgeHost: vi.fn(),
  settingsInit: vi.fn(() => {
    order.push('settingsAPI.init')
  }),
  restoreSavedShortcuts: vi.fn(() => {
    order.push('settingsAPI.restoreSavedShortcuts')
    return Promise.resolve()
  }),
  initializeCommandService: vi.fn(() => {
    order.push('initializeCommandService')
    return {
      getCatalog: vi.fn(),
      invalidate: vi.fn()
    }
  }),
  setCatalogProvider: vi.fn(() => {
    order.push('appsAPI.setCatalogProvider')
  }),
  systemSettingsInit: vi.fn(() => {
    order.push('systemSettingsAPI.init')
  })
}))

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  Notification: vi.fn()
}))

vi.mock('../../src/main/api/shared/clipboard', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/shared/database', () => ({
  default: { init: vi.fn(), dbGet: vi.fn(), dbPut: vi.fn(() => ({ ok: true })) }
}))
vi.mock('../../src/main/api/shared/imageAnalysis', () => ({ setupImageAnalysisAPI: vi.fn() }))
vi.mock('../../src/main/api/updater', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/renderer/aiModels', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/renderer/commands', () => ({
  default: {
    init: vi.fn(),
    setWindowCallbacks: vi.fn(),
    setCatalogProvider: mocks.setCatalogProvider,
    invalidateCommandsCache: vi.fn(),
    getApps: vi.fn(async () => []),
    readPersistedApps: vi.fn(() => []),
    launch: vi.fn()
  }
}))
vi.mock('../../src/main/api/renderer/localShortcuts', () => ({
  default: { init: vi.fn(), setCommandsCacheInvalidator: vi.fn() }
}))
vi.mock('../../src/main/api/renderer/plugins', () => ({
  default: {
    init: vi.fn(),
    setCommandsCacheInvalidator: vi.fn(),
    getAllPlugins: vi.fn(async () => [])
  }
}))
vi.mock('../../src/main/api/renderer/settings', () => ({
  default: {
    init: mocks.settingsInit,
    cleanup: mocks.settingsCleanup,
    restoreSavedShortcuts: mocks.restoreSavedShortcuts
  }
}))
vi.mock('../../src/main/api/renderer/storage', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/renderer/sync', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/renderer/system', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/renderer/systemSettings', () => ({
  systemSettingsAPI: {
    init: mocks.systemSettingsInit,
    getSystemSettings: vi.fn(() => []),
    isWindows: vi.fn(() => false)
  }
}))
vi.mock('../../src/main/api/renderer/window', () => ({
  default: { init: vi.fn(), setupWindowEvents: vi.fn() }
}))
vi.mock('../../src/main/managers/clipboardManager', () => ({
  default: { cleanup: mocks.clipboardCleanup }
}))
vi.mock('../../src/main/managers/windowManager', () => ({
  default: {
    getMainWindow: mocks.getMainWindow,
    showWindow: vi.fn(),
    ensureMainWindowReady: vi.fn()
  }
}))
vi.mock('../../src/main/api/plugin/ai', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/clipboard', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/device', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/dialog', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/feature', () => ({
  pluginFeatureAPI: { init: vi.fn(), setCommandsCacheInvalidator: vi.fn() }
}))
vi.mock('../../src/main/api/plugin/http', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/input', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/internal', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/internalApiPermissions', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/lifecycle', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/pluginApiDispatcher', () => ({
  initPluginApiDispatcher: vi.fn()
}))
vi.mock('../../src/main/api/plugin/providers', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/redirect', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/screen', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/shell', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/toast', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/tools', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/twoFactor', () => ({ initTwoFactor: mocks.initTwoFactor }))
vi.mock('../../src/main/api/plugin/ui', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/user', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/payment', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/scheduledTasks', () => ({
  registerPluginScheduledTasks: vi.fn()
}))
vi.mock('../../src/main/api/plugin/window', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/zbrowser', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/api/plugin/ffmpeg', () => ({ default: { init: vi.fn() } }))
vi.mock('../../src/main/core/httpServer', () => ({
  default: { setPluginLauncher: vi.fn(), init: vi.fn(async () => {}) }
}))
vi.mock('../../src/main/core/mcpServer', () => ({ default: { init: vi.fn(async () => {}) } }))
vi.mock('../../src/main/core/provider/providerManager', () => ({
  default: { init: vi.fn(), registerBuiltinProvider: vi.fn() }
}))
vi.mock('../../src/main/core/provider/providerBridgeHost', () => ({
  startProviderBridgeHost: vi.fn(),
  stopProviderBridgeHost: mocks.stopProviderBridgeHost
}))
vi.mock('../../src/main/core/startupDataMigrations', () => ({
  runStartupDataMigrations: vi.fn()
}))
vi.mock('../../src/main/core/superPanelManager', () => ({
  default: { init: vi.fn(), stopMonitor: mocks.stopMouseMonitor }
}))
vi.mock('../../src/main/core/translationManager', () => ({
  default: { init: vi.fn(), getStatus: vi.fn(() => ({ enabled: false })), translate: vi.fn() }
}))
vi.mock('../../src/main/core/commands/runtime', () => ({
  initializeCommandService: mocks.initializeCommandService,
  getCommandService: vi.fn(),
  registerCommandHost: vi.fn()
}))
vi.mock('../../src/main/core/scheduledTasks/runtime', () => ({
  startScheduledTasks: vi.fn(),
  stopScheduledTasks: mocks.stopScheduledTasks
}))

const { default: api } = await import('../../src/main/api/index')

describe('APIManager 生产初始化顺序', () => {
  beforeEach(() => {
    order.length = 0
    vi.clearAllMocks()
  })

  it('2FA 只注册一次并在休眠后获取重建的主窗口', () => {
    const initial = { webContents: { id: 1 } } as BrowserWindow
    const recreated = { webContents: { id: 2 } } as BrowserWindow
    const manager = {} as PluginManager
    api.init(initial, manager)

    const [getWindow, registeredManager] = mocks.initTwoFactor.mock.calls[0]
    expect(registeredManager).toBe(manager)
    expect(getWindow()).toBeNull()
    api.bindRecreatedMainWindow(recreated)
    mocks.getMainWindow.mockReturnValueOnce(recreated)
    expect(getWindow()).toBe(recreated)
    expect(mocks.initTwoFactor).toHaveBeenCalledOnce()
  })

  it('单个监听器注销失败时仍释放其余资源', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.stopMouseMonitor.mockImplementationOnce(() => {
      throw new Error('停止失败')
    })
    try {
      api.cleanup()
      expect(mocks.stopScheduledTasks).toHaveBeenCalledOnce()
      expect(mocks.settingsCleanup).toHaveBeenCalledOnce()
      expect(mocks.stopMouseMonitor).toHaveBeenCalledOnce()
      expect(mocks.clipboardCleanup).toHaveBeenCalledOnce()
      expect(mocks.stopProviderBridgeHost).toHaveBeenCalledOnce()
      expect(log).toHaveBeenCalledOnce()
    } finally {
      log.mockRestore()
    }
  })

  it('在指令服务与目录提供器初始化完成后再触发已保存快捷键恢复', () => {
    const mainWindow = { webContents: { id: 1 } } as unknown as BrowserWindow
    const pluginManager = {} as unknown as PluginManager

    api.init(mainWindow, pluginManager)

    expect(mocks.settingsInit).toHaveBeenCalledOnce()
    expect(mocks.initializeCommandService).toHaveBeenCalledOnce()
    expect(mocks.setCatalogProvider).toHaveBeenCalledOnce()
    expect(mocks.restoreSavedShortcuts).toHaveBeenCalledOnce()
    expect(order).toEqual([
      'settingsAPI.init',
      'initializeCommandService',
      'systemSettingsAPI.init',
      'appsAPI.setCatalogProvider',
      'settingsAPI.restoreSavedShortcuts'
    ])
  })
})
