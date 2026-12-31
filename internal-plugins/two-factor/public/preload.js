const { ipcRenderer } = require('electron')

/**
 * 将账号操作发送到主进程的专属通道。
 * @param {object} request 操作和表单字段。
 * @returns {Promise<object>} 账号摘要或操作结果。
 */
window.twoFactor = function twoFactor(request) {
  return ipcRenderer.invoke('two-factor:request', request)
}
