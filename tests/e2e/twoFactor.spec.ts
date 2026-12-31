import { expect, test, _electron as electron, type ElectronApplication } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const projectRoot = path.resolve(__dirname, '../..')
const pluginPath = '/internal-plugins/two-factor/public/index.html'
const account = { name: 'alex@example.com', secret: 'GEZDGNBVGY3TQOJQ'.repeat(2), note: '个人账号' }
const password = 'Backup-test-2026'
const chatGPT = '#groups [data-group="ChatGPT"]'
const customGroup = '#groups [data-group="工作"]'

/**
 * 在 2FA 插件视图中执行操作，加载期间返回空值供断言重试。
 * @param app 隔离的 Electron 实例。
 * @param script 页面脚本，$ 用于选择插件内的元素。
 * @returns 页面脚本的结果。
 */
async function run(app: ElectronApplication, script: string): Promise<unknown> {
  return app.evaluate(
    ({ webContents }, { pluginPath, script }) => {
      const plugin = webContents
        .getAllWebContents()
        .find((view) => view.getURL().includes(pluginPath))
      if (!plugin || plugin.isLoading()) return null
      return plugin.executeJavaScript(
        `(($) => { ${script} })(document.querySelector.bind(document))`
      )
    },
    { pluginPath, script }
  )
}

/**
 * 启动源码应用并通过主窗口搜索打开 2FA 插件。
 * @param root 测试数据目录，重启后沿用。
 * @param backup 模拟系统文件选择器返回的备份路径。
 * @param recreate 是否在启动插件前回收并重建主窗口。
 * @returns 已打开 2FA 的应用实例。
 * @throws {Error} 插件未能正常打开。
 */
async function openPlugin(
  root: string,
  backup: string,
  recreate = false
): Promise<ElectronApplication> {
  // 同时隔离现有数据和迁移来源。
  const app = await electron.launch({
    args: [projectRoot],
    cwd: projectRoot,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter((entry): entry is [string, string] => Boolean(entry[1]))
      ),
      ZTOOLS_DATA_ROOT: root,
      ZTOOLS_LEGACY_USER_DATA_PATH: path.join(root, 'legacy'),
      ZTOOLS_E2E: '1',
      ZTOOLS_SETTING_DEV_SERVER_URL: 'http://127.0.0.1:15177'
    }
  })
  try {
    // 确认 Chromium 的系统密钥配置也使用隔离目录。
    expect(await app.evaluate(({ app }) => app.getPath('sessionData'))).toBe(root)
    // 只有对话框绑定到正确的活动窗口才返回备份路径。
    await app.evaluate(({ BrowserWindow, dialog }, filePath) => {
      dialog.showSaveDialog = async (owner) => {
        if (!(owner instanceof BrowserWindow) || owner.isDestroyed()) {
          throw new Error('导出未使用重建后的主窗口')
        }
        return { canceled: false, filePath }
      }
      dialog.showOpenDialog = async (owner) => {
        if (
          !(owner instanceof BrowserWindow) ||
          !owner.webContents.getURL().includes('detached-titlebar.html')
        ) {
          throw new Error('导入未使用分离窗口')
        }
        return { canceled: false, filePaths: [filePath] }
      }
    }, backup)
    let page = await app.firstWindow()
    await expect(page.locator('.search-input')).toBeVisible()
    // 等待首次唤醒完成，避免窗口显示时清空提前输入的查询。
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((window) => window.isVisible())
        )
      )
      .toBe(true)
    if (recreate) {
      // 销毁原宿主，确保导出对话框没有持有启动时的窗口引用。
      const url = page.url()
      await page.evaluate(async () => {
        const settings = await window.ztools.dbGet('settings-general')
        await window.ztools.dbPut('settings-general', {
          ...settings,
          mainWindowSleepEnabled: true,
          mainWindowSleepSeconds: 1
        })
        await window.ztools.hideWindow()
      })
      await expect.poll(() => page.isClosed()).toBe(true)
      await app.evaluate(({ app }) => app.emit('second-instance', {}, [], '', {}))
      await expect.poll(() => app.windows().some((p) => p.url() === url)).toBe(true)
      page = app.windows().find((p) => p.url() === url)!
      await expect(page.locator('.search-input')).toBeFocused()
    }
    const search = page.locator('.search-input')
    await search.fill('2FA')
    await expect(page.locator('.app-item.selected, .list-item.selected').first()).toContainText(
      /2FA/i
    )
    await search.press('Enter')
    await expect
      .poll(() => run(app, `return Boolean($('${chatGPT}'))`), { timeout: 15_000 })
      .toBe(true)
    return app
  } catch (error) {
    // 启动失败时调用方还未拿到实例。
    await app.close()
    throw error
  }
}

/**
 * 提交当前弹窗并等待成功关闭或表单报错。
 * @param app 当前应用实例。
 * @param fields 以输入框 ID 为键的表单数据。
 * @param invalid 是否预期提交失败。
 * @returns 提交结果出现后结束的 Promise。
 */
async function submit(
  app: ElectronApplication,
  fields: Record<string, string> = {},
  invalid = false
): Promise<void> {
  await expect.poll(() => run(app, "return $('#dialog')?.checkVisibility()")).toBe(true)
  await run(
    app,
    `
    for (const [id, value] of Object.entries(${JSON.stringify(fields)})) {
      const input = $('#' + id)
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    $('#submit').click()
  `
  )
  // 失败时必须保留表单，便于修正输入。
  if (invalid) {
    await expect.poll(() => run(app, "return $('#error')?.innerText.trim()")).toMatch(/\S/)
  } else {
    await expect.poll(() => run(app, "return Boolean($('#dialog')?.checkVisibility())")).toBe(false)
  }
}

/**
 * 等待账号正文和动态码完整显示。
 * @param app 当前应用实例。
 * @returns 账号内容匹配后结束的 Promise。
 */
async function expectAccount(app: ElectronApplication): Promise<void> {
  await expect
    .poll(() =>
      run(
        app,
        `
        return {
          name: $('.account .name')?.innerText,
          note: $('.account .note')?.innerText,
          code: $('.account .code')?.innerText,
          timer: $('.account .timer')?.textContent.trim()
        }
      `
      )
    )
    .toEqual({
      name: account.name,
      note: account.note,
      code: expect.stringMatching(/^\d{3}\s*\d{3}$/),
      timer: expect.stringMatching(/^(?:[1-9]|[12]\d|30)$/)
    })
}

test('2FA 分组、账号持久化和加密备份恢复', async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(60_000)
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ztools-2fa-'))
  const backup = path.join(root, 'test.z2fa')
  const vault = path.join(root, 'plugins-data', 'two-factor', 'vault.bin')
  let app: ElectronApplication | undefined
  try {
    await fs.mkdir(path.join(root, 'legacy'))
    app = await openPlugin(root, backup)
    await run(app, `$('${chatGPT}').click(); $('#add-account').click()`)
    await submit(app, { ...account, secret: '123456' }, true)
    await submit(app, account)
    await expectAccount(app)

    // 等待下一次倒计时刷新，避免静态占位内容通过测试。
    const readTimer = "return $('.account .timer')?.textContent"
    const timer = await run(app, readTimer)
    await expect.poll(() => run(app!, readTimer)).not.toBe(timer)
    await expectAccount(app)

    // 只截取已显示验证码的插件可见区域。
    const screenshot = await app.evaluate(async ({ webContents }, url) => {
      const plugin = webContents.getAllWebContents().find((view) => view.getURL().includes(url))!
      return (await plugin.capturePage()).toPNG().toString('base64')
    }, pluginPath)
    const imagePath = testInfo.outputPath('two-factor.png')
    await fs.writeFile(imagePath, Buffer.from(screenshot, 'base64'))
    await testInfo.attach('two-factor', { path: imagePath, contentType: 'image/png' })

    // 新分组应为空，切回 ChatGPT 时原账号仍可用。
    await run(app, "$('#add-group').click()")
    await submit(app, { 'group-name': '工作' })
    await run(app, `$('${customGroup}').click()`)
    expect(await run(app, "return $('.account') === null")).toBe(true)

    // 冷启动后从同一隔离目录读取，排除只保存在内存的情况。
    const firstProcess = app.process()
    await app.close()
    app = undefined
    expect(firstProcess.exitCode).toBe(0)
    app = await openPlugin(root, backup, true)
    expect(await run(app, `return Boolean($('${customGroup}'))`)).toBe(true)
    await run(app, `$('${chatGPT}').click()`)
    await expectAccount(app)

    // 用内存剪贴板截获复制结果，不改动系统剪贴板。
    await app.evaluate(({ clipboard }) => {
      let copied = ''
      clipboard.writeText = (text) => {
        copied = text
      }
      clipboard.readText = () => copied
    })
    const displayed = await run(
      app,
      "const copy = $('.copy'); copy.click(); return $('.code').innerText.replaceAll(' ', '')"
    )
    await expect.poll(() => run(app!, "return $('#toast').innerText")).toBe('已复制')
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
    const latest = await run(app, "return $('.code').innerText.replaceAll(' ', '')")
    expect([displayed, latest]).toContain(copied)

    await run(app, "$('#export').click()")
    await submit(app, { password, 'confirm-password': password })
    for (const file of [vault, backup]) {
      const bytes = await fs.readFile(file)
      expect(bytes.length).toBeGreaterThan(0)
      for (const value of [...Object.values(account), password, '工作']) {
        expect(bytes.includes(value)).toBe(false)
      }
    }

    // 分离后仍可读取账号，后续导入应使用独立窗口。
    const host = app.windows().find((page) => page.url().endsWith('/renderer/index.html'))!
    expect(await host.evaluate(() => window.ztools.detachPlugin())).toMatchObject({ success: true })
    await expect
      .poll(() => app!.windows().some((page) => page.url().includes('detached-titlebar.html')))
      .toBe(true)
    await expectAccount(app)

    // 从全部账号确认删除，再通过加密备份恢复原分组。
    await run(app, "$('.account .delete').click()")
    await submit(app)
    await run(app, `$('#groups [data-group=""]').click()`)
    expect(await run(app, "return $('.account') === null")).toBe(true)
    await run(app, "$('#import').click()")
    await submit(app, { password: 'wrong-password' }, true)
    expect(await run(app, "return $('.account') === null")).toBe(true)
    await submit(app, { password })
    await run(app, `$('${chatGPT}').click()`)
    await expectAccount(app)

    // 用短周期检查自动换码，同时确保编辑没有回显密钥。
    await run(app, "$('.edit').click()")
    expect(await run(app, "return $('#secret').value")).toBe('')
    await submit(app, {
      secret: 'otpauth://totp/Example?secret=' + account.secret + '&period=2&digits=8'
    })
    const readCode = "return $('.code')?.innerText"
    const first = await run(app, readCode)
    expect(first).toMatch(/^\d{4} \d{4}$/)
    await expect.poll(() => run(app!, readCode)).not.toBe(first)
    expect(await run(app, readCode)).toMatch(/^\d{4} \d{4}$/)

    // 无法解密时，只在确认恢复后保留原文件并重建本机账号库。
    const damaged = Buffer.from('damaged-test-data')
    await fs.writeFile(vault, damaged)
    await expect.poll(() => run(app!, "return $('#retry').checkVisibility()")).toBe(true)
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    })
    await run(app, "$('#import').click()")
    await submit(app, { password })
    await expectAccount(app)
    const saved = (await fs.readdir(path.dirname(vault))).find((file) => file.endsWith('.bak'))
    expect(await fs.readFile(path.join(path.dirname(vault), saved!))).toEqual(damaged)

    // 加密服务不可用时禁止写入，保留原有密文。
    const original = await fs.readFile(vault)
    await app.evaluate(({ safeStorage }) => {
      safeStorage.isEncryptionAvailable = () => false
    })
    await run(app, "$('.delete').click()")
    await submit(app, {}, true)
    expect(await fs.readFile(vault)).toEqual(original)
  } finally {
    await app?.close()
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
