import { app, clipboard, dialog, ipcMain, type BrowserWindow } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { getInternalPluginPath } from '../../core/internalPlugins'
import detachedWindowManager from '../../core/detachedWindowManager'
import clipboardManager from '../../managers/clipboardManager'
import windowManager from '../../managers/windowManager'
import type { PluginManager } from '../../managers/pluginManager'
import { decryptBackup, encryptBackup } from '../../core/twoFactor/backup'
import { generateTotp } from '../../core/twoFactor/totp'
import {
  readVault,
  UnreadableVaultError,
  writeEncryptedFile,
  writeVault
} from '../../core/twoFactor/storage'
import {
  applyChange,
  mergeBackup,
  parseVault,
  snapshot,
  type Change
} from '../../core/twoFactor/vault'

type Transfer =
  | { action: 'export'; group: string; password: string }
  | { action: 'import'; password: string }
type Request = Change | Transfer | { action: 'list' } | { action: 'copy'; id: string }

const filters = [{ name: '2FA 加密备份', extensions: ['z2fa'] }]
let transferring = false

/**
 * 通过系统对话框导出或恢复加密备份。
 * @param getOwner 打开对话框时解析当前插件所在窗口。
 * @param request 备份操作及口令。
 * @returns 结果提示，取消选择时返回空字符串。
 * @throws {Error} 窗口不可用、文件读写、密码或内容校验失败。
 */
async function transfer(getOwner: () => BrowserWindow, request: Transfer): Promise<string> {
  if (transferring) throw new Error('正在处理另一份备份')
  transferring = true
  try {
    if (request.action === 'export') {
      const vault = readVault()
      if (request.group) {
        vault.groups = [request.group]
        vault.accounts = vault.accounts.filter((a) => a.group === request.group)
      }
      if (!vault.accounts.length) throw new Error('没有可导出的账号')
      const data = await encryptBackup(JSON.stringify(vault), request.password)
      const result = await windowManager.withBlurHideSuppressed(() =>
        dialog.showSaveDialog(getOwner(), {
          title: '导出加密备份',
          defaultPath: 'ZTools-2FA.z2fa',
          filters
        })
      )
      if (result.canceled || !result.filePath) return ''
      // 仅写入专用扩展名，避免覆盖本机账号库。
      if (path.extname(result.filePath).toLowerCase() !== '.z2fa')
        throw new Error('请使用 .z2fa 扩展名')
      writeEncryptedFile(result.filePath, data)
      return '已导出 ' + vault.accounts.length + ' 个账号'
    }

    const result = await windowManager.withBlurHideSuppressed(() =>
      dialog.showOpenDialog(getOwner(), {
        title: '导入加密备份',
        properties: ['openFile'],
        filters
      })
    )
    if (result.canceled || !result.filePaths.length) return ''
    const file = result.filePaths[0]
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) throw new Error('备份文件无效')
    const incoming = parseVault(await decryptBackup(await fs.readFile(file), request.password))

    // 选文件和解密期间可能有其他窗口写入，合并前重新读取。
    let vault
    try {
      vault = readVault()
    } catch (error) {
      if (!(error instanceof UnreadableVaultError)) throw error
      const choice = await windowManager.withBlurHideSuppressed(() =>
        dialog.showMessageBox(getOwner(), {
          type: 'warning',
          buttons: ['取消', '恢复'],
          defaultId: 0,
          cancelId: 0,
          message: '本机数据无法解密，是否从备份恢复？',
          detail: '原密文将另存为 .bak 文件。'
        })
      )
      if (choice.response !== 1) return ''
      vault = readVault(true)
    }
    const added = mergeBackup(vault, incoming)
    writeVault(vault)
    const skipped = incoming.accounts.length - added
    return '已导入 ' + added + ' 个账号' + (skipped ? '，跳过 ' + skipped + ' 个已有账号' : '')
  } finally {
    transferring = false
  }
}

/**
 * 注册内置 2FA 页面的专属操作，密钥留在主进程。
 * @param getMainWindow 主搜索窗口提供器。
 * @param manager 插件运行实例管理器。
 * @returns 无返回值。
 * @throws {Error} IPC 通道注册失败。
 */
export function initTwoFactor(
  getMainWindow: () => BrowserWindow | null,
  manager: PluginManager
): void {
  const directory = path.join(getInternalPluginPath('two-factor'), app.isPackaged ? '' : 'public')
  const entry = pathToFileURL(path.join(directory, 'index.html')).href

  ipcMain.handle('two-factor:request', async (event, request: Request) => {
    // 同名外部插件、子框架和跳转后的页面均无权访问。
    const plugin = manager.getPluginInfoByWebContents(event.sender)
    if (
      plugin?.name !== 'two-factor' ||
      plugin.path !== directory ||
      event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame?.url !== entry
    ) {
      return { error: '请从内置 2FA 管理打开' }
    }

    try {
      if (request.action === 'export' || request.action === 'import') {
        /**
         * 查找仍在显示该插件的宿主。
         * @returns 当前分离窗口或主窗口。
         * @throws {Error} 插件或窗口已关闭。
         */
        function getOwner(): BrowserWindow {
          // 加解密等待期间，插件可能已分离或随主窗口休眠。
          if (event.sender.isDestroyed()) throw new Error('2FA 窗口已关闭')
          const owner =
            detachedWindowManager.getWindowByPluginWebContents(event.sender.id) ?? getMainWindow()
          if (!owner || owner.isDestroyed()) throw new Error('2FA 窗口已关闭')
          return owner
        }
        const message = await transfer(getOwner, request)
        return message ? { message, ...snapshot(readVault(), Date.now()) } : { canceled: true }
      }

      const vault = readVault()
      if (request.action === 'copy') {
        const account = vault.accounts.find((a) => a.id === request.id)
        if (!account) return { error: '账号不存在' }
        // 以点击时的周期为准，暂停宿主剪贴板历史采集。
        const code = generateTotp(account.totp, Date.now())
        clipboardManager.temporaryCancelWatch()
        clipboard.writeText(code)
        return { message: '已复制' }
      }
      if (request.action !== 'list') {
        applyChange(vault, request)
        writeVault(vault)
      }
      return snapshot(vault, Date.now())
    } catch (error) {
      // 文件系统错误包含路径，不能将底层异常直接透传。
      return {
        error:
          error instanceof Error && !('code' in error) ? error.message : '操作失败，请检查文件权限'
      }
    }
  })
}
