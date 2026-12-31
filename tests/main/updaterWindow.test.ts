import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type IPCListener = (...args: unknown[]) => void

const mocks = vi.hoisted(() => {
  const ipcListeners = new Map<string, IPCListener>()
  const navigationListeners = new Map<string, IPCListener>()
  const latestWindow = { current: null as any }
  const openExternal = vi.fn(() => Promise.resolve())
  const windowOpenHandler = { current: null as null | ((details: { url: string }) => unknown) }
  const browserWindow = vi.fn(function BrowserWindowMock(
    options: Electron.BrowserWindowConstructorOptions
  ) {
    const handlers = new Map<string, () => void>()
    const win = {
      options,
      getNativeWindowHandle: vi.fn(() => Buffer.alloc(8)),
      webContents: {
        send: vi.fn(),
        once: vi.fn(),
        on: vi.fn((event: string, handler: IPCListener) => navigationListeners.set(event, handler)),
        setWindowOpenHandler: vi.fn((handler: (details: { url: string }) => unknown) => {
          windowOpenHandler.current = handler
        })
      },
      isDestroyed: vi.fn(() => false),
      isVisible: vi.fn(() => false),
      loadURL: vi.fn(),
      loadFile: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
      minimize: vi.fn(),
      close: vi.fn(),
      once: vi.fn((event: string, handler: () => void) => handlers.set(event, handler)),
      on: vi.fn((event: string, handler: () => void) => handlers.set(event, handler))
    }
    latestWindow.current = win
    return win
  })

  return {
    update: {
      analysis: {
        currentVersion: '3.1.0',
        mySource: { hasUpdate: false },
        officialSource: { latestVersion: '3.2.0', hasNewerThanBase: true }
      },
      myRelease: { latestVersion: null },
      officialServerUpdate: { available: true, latestVersion: '3.2.0' },
      officialPlatformInfo: { version: '3.2.0', changelog: 'Changes' },
      mergedSources: []
    },
    browserWindow,
    ipcListeners,
    latestWindow,
    navigationListeners,
    openExternal,
    windowOpenHandler
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn(() => 'D:\\ztools'),
    getVersion: vi.fn(() => '3.1.0'),
    isPackaged: false
  },
  BrowserWindow: mocks.browserWindow,
  dialog: {
    showMessageBox: vi.fn()
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn((channel: string, listener: IPCListener) => {
      mocks.ipcListeners.set(channel, listener)
    })
  },
  screen: {
    getPrimaryDisplay: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 }
    }))
  },
  shell: {
    openExternal: mocks.openExternal
  }
}))

vi.mock('@electron-toolkit/utils', () => ({
  is: { dev: false }
}))

vi.mock('@platform-updater', () => ({
  default: vi.fn(() => ({
    initialize: vi.fn(() => Promise.resolve()),
    cleanup: vi.fn(),
    getDownloadStatus: vi.fn(() => ({ hasDownloaded: false, status: 'idle' })),
    checkForUpdates: vi.fn(),
    startUpdate: vi.fn(),
    cancelUpdate: vi.fn(),
    installDownloadedUpdate: vi.fn()
  }))
}))

vi.mock('../../src/main/api/shared/database.js', () => ({
  default: {
    dbGet: vi.fn(() => null)
  }
}))

vi.mock('../../src/main/core/native/index.js', () => ({
  WindowManager: { setNativeWindowRoundedCorners: vi.fn() }
}))

vi.mock('../../src/main/utils/windowMaterial', () => ({
  getWindowsHostWindowOptions: vi.fn(() => ({})),
  initializeWindowsHostWindowMaterial: vi.fn()
}))

// 在双源查询入口隔离网络，避免定时器测试依赖真实发布记录。
vi.mock('../../src/main/api/forkUpdateAnalyzer', () => ({
  checkForkAndOfficialUpdates: vi.fn(async () => mocks.update)
}))

import { UpdaterAPI } from '../../src/main/api/updater'
import createPlatformUpdater from '@platform-updater'
import databaseAPI from '../../src/main/api/shared/database.js'
import { checkForkAndOfficialUpdates } from '../../src/main/api/forkUpdateAnalyzer'

describe('updater window controls', () => {
  const prepareQuit = vi.fn()
  let updater: UpdaterAPI

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.stubEnv('ZTOOLS_E2E', '1')
    vi.mocked(databaseAPI.dbGet).mockReturnValue(null)
    mocks.ipcListeners.clear()
    mocks.navigationListeners.clear()
    mocks.latestWindow.current = null
    mocks.windowOpenHandler.current = null
    updater = new UpdaterAPI()
    updater.setBeforeQuitForInstall(prepareQuit)
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('checks the update catalog on startup and every 30 minutes without heartbeat responses', async () => {
    vi.stubEnv('ZTOOLS_E2E', '0')
    updater.init({ webContents: { send: vi.fn() } } as any)
    await vi.advanceTimersByTimeAsync(0)
    expect(checkForkAndOfficialUpdates).toHaveBeenCalledTimes(1)
    expect(mocks.browserWindow).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    expect(checkForkAndOfficialUpdates).toHaveBeenCalledTimes(2)
    expect(mocks.browserWindow).toHaveBeenCalledTimes(1)

    updater.setAutoCheck(false)
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    expect(checkForkAndOfficialUpdates).toHaveBeenCalledTimes(2)

    updater.setAutoCheck(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(checkForkAndOfficialUpdates).toHaveBeenCalledTimes(3)
    updater.cleanup()
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    expect(checkForkAndOfficialUpdates).toHaveBeenCalledTimes(3)
  })

  it('keeps automatic checks off when disabled while allowing manual checks', async () => {
    vi.stubEnv('ZTOOLS_E2E', '0')
    vi.mocked(databaseAPI.dbGet).mockReturnValue({ autoCheckUpdate: false })
    updater.init({ webContents: { send: vi.fn() } } as any)
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    expect(checkForkAndOfficialUpdates).not.toHaveBeenCalled()

    expect(await updater.checkUpdate()).toMatchObject({ success: true, hasUpdate: true })
    expect(checkForkAndOfficialUpdates).toHaveBeenCalledOnce()
    updater.cleanup()
  })

  it('does not notify when automatic checks are disabled during an in-flight request', async () => {
    vi.stubEnv('ZTOOLS_E2E', '0')
    let resolveUpdate!: (value: any) => void
    vi.mocked(checkForkAndOfficialUpdates).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve
        })
    )
    updater.init({ webContents: { send: vi.fn() } } as any)
    updater.setAutoCheck(false)
    resolveUpdate(mocks.update)
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.browserWindow).not.toHaveBeenCalled()
    updater.cleanup()
  })

  it('creates a minimizable window and minimizes it through IPC', async () => {
    updater.init({ webContents: { send: vi.fn() } } as any)

    const result = await updater.checkUpdate()

    expect(result.error).toBeUndefined()
    expect(result).toMatchObject({ success: true })
    expect(mocks.browserWindow).toHaveBeenCalledWith(expect.objectContaining({ minimizable: true }))
    // 更新窗口加载后再显示，同时接收当前双源偏好和比对结果。
    const win = mocks.latestWindow.current
    expect(win.show).not.toHaveBeenCalled()
    mocks.ipcListeners.get('updater:window-ready')?.()
    expect(win.webContents.send).toHaveBeenCalledWith(
      'update-info',
      expect.objectContaining({
        currentVersion: '3.1.0',
        forkAnalysis: mocks.update.analysis,
        preferences: { preferredUpdateSource: 'mine', ignoreOfficialUpdateNotice: false }
      })
    )
    expect(win.show).toHaveBeenCalledOnce()
    const minimizeListener = mocks.ipcListeners.get('updater:minimize-window')
    expect(minimizeListener).toBeTypeOf('function')

    minimizeListener?.()

    expect(mocks.latestWindow.current.minimize).toHaveBeenCalledOnce()
  })

  it('opens changelog links in the system browser without navigating the update window', async () => {
    updater.init({ webContents: { send: vi.fn() } } as any)
    await updater.checkUpdate()

    const navigationListener = mocks.navigationListeners.get('will-navigate')
    const navigationEvent = { preventDefault: vi.fn() }
    expect(navigationListener).toBeTypeOf('function')

    navigationListener?.(navigationEvent, 'https://github.com/ZToolsCenter/ZTools/issues/642')

    expect(navigationEvent.preventDefault).toHaveBeenCalledOnce()
    expect(mocks.openExternal).toHaveBeenCalledWith(
      'https://github.com/ZToolsCenter/ZTools/issues/642'
    )

    const windowOpenResult = mocks.windowOpenHandler.current?.({
      url: 'http://example.com/release-notes'
    })
    expect(windowOpenResult).toEqual({ action: 'deny' })
    expect(mocks.openExternal).toHaveBeenCalledWith('http://example.com/release-notes')

    // 非网页协议必须被拦截，但不能交由操作系统执行。
    navigationListener?.({ preventDefault: vi.fn() }, 'file:///tmp/untrusted-release-note')
    expect(mocks.openExternal).toHaveBeenCalledTimes(2)
  })
  it('passes the bound quit hook to the platform updater for installation', () => {
    updater.init({ webContents: { send: vi.fn() } } as any)
    const [hooks] = vi.mocked(createPlatformUpdater).mock.calls[0]
    expect(prepareQuit).not.toHaveBeenCalled()
    hooks.onBeforeInstall()
    expect(prepareQuit).toHaveBeenCalledOnce()
  })
})
