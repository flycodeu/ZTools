import { setImmediate as nextTurn } from 'node:timers/promises'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { WindowsSettingsTasks } from '../../src/main/core/systemSettings/windowsSettingsTasks'

/**
 * 隔离各用例的退出状态与 Electron 回调。
 * @returns 任务管理器、退出事件和恢复退出的回调。
 */
function createExitContext(): {
  tasks: WindowsSettingsTasks
  event: { preventDefault: Mock }
  quit: Mock
} {
  return {
    tasks: new WindowsSettingsTasks(),
    event: { preventDefault: vi.fn() },
    quit: vi.fn()
  }
}

describe('Windows 设置原生任务退出清理', () => {
  it('无原生任务时直接放行退出并停止接收新任务', async () => {
    const { tasks, event, quit } = createExitContext()
    const start = vi.fn(async () => '新任务')

    // 旧版原生模块未实现的方法不会留下待完成任务。
    expect(tasks.run(() => undefined)).toBeUndefined()
    tasks.beforeQuit(event, quit)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(tasks.run(start)).toBeUndefined()
    expect(start).not.toHaveBeenCalled()
    await nextTurn()
    expect(quit).not.toHaveBeenCalled()
  })

  it('已完成和已失败的任务都不阻塞退出', async () => {
    const { tasks, event, quit } = createExitContext()
    const error = new Error('读取失败')

    await expect(tasks.run(() => Promise.resolve('设置'))).resolves.toBe('设置')
    await expect(tasks.run(() => Promise.reject(error))).rejects.toBe(error)
    expect(() =>
      tasks.run(() => {
        throw error
      })
    ).toThrow(error)
    tasks.beforeQuit(event, quit)
    expect(event.preventDefault).not.toHaveBeenCalled()
    await nextTurn()
    expect(quit).not.toHaveBeenCalled()
  })

  it.each(['成功', '失败'])('最后一个任务%s后只在下一轮恢复一次退出', async (outcome) => {
    const { tasks, event, quit } = createExitContext()
    const first = Promise.withResolvers<string>()
    const last = Promise.withResolvers<number>()
    const firstResult = tasks.run(() => first.promise)
    const lastResult = tasks.run(() => last.promise)
    const start = vi.fn(async () => '新任务')

    // 退出请求必须同步拦截，等待期间不能再启动下一批读取。
    tasks.beforeQuit(event, quit)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(tasks.run(start)).toBeUndefined()
    expect(start).not.toHaveBeenCalled()
    first.resolve('设置')
    await expect(firstResult).resolves.toBe('设置')
    await nextTurn()
    expect(quit).not.toHaveBeenCalled()

    tasks.beforeQuit(event, quit)
    expect(event.preventDefault).toHaveBeenCalledTimes(2)
    if (outcome === '成功') {
      last.resolve(42)
      await expect(lastResult).resolves.toBe(42)
    } else {
      const error = new Error('读取失败')
      last.reject(error)
      await expect(lastResult).rejects.toBe(error)
    }

    // 让原生回调先返回，再重新进入 Electron 退出流程。
    expect(quit).not.toHaveBeenCalled()
    await nextTurn()
    expect(quit).toHaveBeenCalledOnce()
    const resumed = { preventDefault: vi.fn() }
    tasks.beforeQuit(resumed, quit)
    expect(resumed.preventDefault).not.toHaveBeenCalled()
    expect(tasks.run(start)).toBeUndefined()
    expect(start).not.toHaveBeenCalled()
    await nextTurn()
    expect(quit).toHaveBeenCalledOnce()
  })
})
