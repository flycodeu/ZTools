import { safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getPluginDataPath } from '../appData/appDataPaths'
import { parseVault, type Vault } from './vault'

const vaultFile = path.join(getPluginDataPath('two-factor'), 'vault.bin')
const maxBytes = 4 * 1024 * 1024

export class UnreadableVaultError extends Error {}

/**
 * 验证当前系统账户可使用安全存储。
 * @returns 无返回值。
 * @throws {Error} 系统密钥服务不可用。
 */
function checkStorage(): void {
  // Linux 缺少密钥环时会回退到固定口令。
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  ) {
    throw new Error('请先启用系统密钥服务')
  }
}

/**
 * 读取本机账号库，首次使用时提供默认分组。
 * @param recover 是否已确认保留无法解密的原文件并从备份恢复。
 * @returns 已解密的账号库。
 * @throws {Error} 无法读取或解密已有文件。
 */
export function readVault(recover = false): Vault {
  checkStorage()
  const empty: Vault = { version: 1, groups: ['Google', 'ChatGPT'], accounts: [] }
  let data: Buffer
  try {
    data = fs.readFileSync(vaultFile)
  } catch (error) {
    // 权限异常不能当成首次启动。
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty
    throw new Error('无法读取本机 2FA 数据')
  }
  try {
    return parseVault(safeStorage.decryptString(data))
  } catch {
    if (!recover) throw new UnreadableVaultError('本机数据无法解密，请检查系统账户或导入备份')
    // 确认恢复后仍需保留原密文，副本写入失败即中止。
    fs.copyFileSync(vaultFile, vaultFile + '.' + randomUUID() + '.bak', fs.constants.COPYFILE_EXCL)
    return empty
  }
}

/**
 * 用同目录临时文件原子替换密文。
 * @param file 目标路径。
 * @param data 本机或导出密文。
 * @returns 无返回值。
 * @throws {Error} 文件写入或替换失败。
 */
export function writeEncryptedFile(file: string, data: Buffer): void {
  const temp = path.join(path.dirname(file), randomUUID() + '.tmp')
  try {
    fs.writeFileSync(temp, data, { mode: 0o600, flag: 'wx', flush: true })
    fs.renameSync(temp, file)
  } catch {
    // 替换失败时保留上一版文件。
    fs.rmSync(temp, { force: true })
    throw new Error('写入失败，请检查目录权限和磁盘空间')
  }
}

/**
 * 加密并提交本次账号变更。
 * @param vault 已校验的账号库。
 * @returns 无返回值。
 * @throws {Error} 账号库超过限制或系统无法加密保存。
 */
export function writeVault(vault: Vault): void {
  checkStorage()
  const text = JSON.stringify(vault)
  if (Buffer.byteLength(text) > maxBytes) throw new Error('2FA 数据超过 4 MB')
  try {
    // 明文只交给系统密钥服务，磁盘文件始终为密文。
    const data = safeStorage.encryptString(text)
    fs.mkdirSync(path.dirname(vaultFile), { recursive: true, mode: 0o700 })
    writeEncryptedFile(vaultFile, data)
  } catch {
    throw new Error('无法加密保存，请检查系统密钥服务和目录权限')
  }
}
