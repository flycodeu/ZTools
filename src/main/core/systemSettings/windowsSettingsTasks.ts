/** 在 Electron 销毁 Node 环境前结束 Windows 设置的原生回调。 */
export class WindowsSettingsTasks {
  private readonly pending = new Set<Promise<unknown>>()
  private closing = false

  /**
   * 跟踪一次原生查询，退出期间停止提交后续批次。
   * @param start 创建原生请求，旧模块缺少接口时返回 undefined。
   * @returns 原请求的结果，未提交时返回 undefined。
   * @throws 原生模块同步调用失败时透传异常。
   */
  run<T>(start: () => Promise<T> | undefined): Promise<T> | undefined {
    if (this.closing) return undefined
    const task = start()
    if (!task) return undefined

    this.pending.add(task)
    /**
     * 在请求成功或失败后释放引用，保留调用方原有的错误处理。
     * @returns 无返回值。
     */
    const release = (): void => {
      this.pending.delete(task)
    }
    void task.then(release, release)
    return task
  }

  /**
   * 允许当前批次完成后再退出，避免原生回调中断 Chromium 写入本机加密配置。
   * @param event 已确认退出的 Electron 事件。
   * @param quit 重新发起正常退出的回调。
   * @returns 无返回值。
   */
  beforeQuit(event: { preventDefault: () => void }, quit: () => void): void {
    const waiting = this.closing
    this.closing = true
    if (!this.pending.size) return

    // 反复点击退出时只安排一次重试，让 Node 先处理完当前轮原生回调。
    event.preventDefault()
    if (waiting) return
    void Promise.allSettled(this.pending).then(() => setImmediate(quit))
  }
}

export const windowsSettingsTasks = new WindowsSettingsTasks()
