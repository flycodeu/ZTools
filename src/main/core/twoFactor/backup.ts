import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'

// v1 文件依次存放版本标识、盐、随机数、密文和认证标签。
const VERSION = Buffer.from('Z2FA\x01')
const SALT_SIZE = 16
const NONCE_SIZE = 12
const TAG_SIZE = 16
const HEADER_SIZE = VERSION.length + SALT_SIZE + NONCE_SIZE
const SCRYPT_OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }

/**
 * 按 Unicode 字符数检查备份密码，保留空格。
 * @param password 用户输入的密码。
 * @returns 无返回值。
 * @throws {Error} 密码类型或长度无效。
 */
function checkPassword(password: string): void {
  if (typeof password !== 'string' || !/^[\s\S]{8,128}$/u.test(password)) {
    throw new Error('备份密码须为 8 至 128 个字符')
  }
}

/**
 * 异步派生单个备份使用的密钥。
 * @param password 已校验的密码。
 * @param salt 备份文件的随机盐。
 * @returns 包含 32 字节密钥的 Promise。
 * @throws {Error} 密钥派生失败。
 */
function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  // 参数由版本固定，避免导入文件控制内存开销。
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

/**
 * 使用独立密码加密可跨设备恢复的 2FA 备份。
 * @param plaintext 序列化后的账号和分组。
 * @param password 备份密码。
 * @returns 包含完整备份文件的 Promise。
 * @throws {Error} 密码无效或加密失败。
 */
export async function encryptBackup(plaintext: string, password: string): Promise<Buffer> {
  checkPassword(password)
  let key: Buffer | undefined
  try {
    // 即使重复导出相同数据，也为每份备份生成独立的盐和随机数。
    const salt = randomBytes(SALT_SIZE)
    const nonce = randomBytes(NONCE_SIZE)
    const header = Buffer.concat([VERSION, salt, nonce])
    key = await deriveKey(password, salt)
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_SIZE })
    cipher.setAAD(header)
    const body = cipher.update(plaintext, 'utf8')
    return Buffer.concat([header, body, cipher.final(), cipher.getAuthTag()])
  } catch {
    throw new Error('备份加密失败')
  } finally {
    key?.fill(0)
  }
}

/**
 * 验证并解密 v1 备份。
 * @param data 完整备份文件。
 * @param password 导出时设置的备份密码。
 * @returns 包含已认证原文的 Promise。
 * @throws {Error} 密码错误、格式不支持或文件损坏。
 */
export async function decryptBackup(data: Buffer, password: string): Promise<string> {
  checkPassword(password)
  // 派生密钥前拒绝缺少文件头、标签或版本不兼容的文件。
  if (
    !Buffer.isBuffer(data) ||
    data.length < HEADER_SIZE + TAG_SIZE ||
    !data.subarray(0, VERSION.length).equals(VERSION)
  ) {
    throw new Error('备份格式或版本不支持')
  }

  let key: Buffer | undefined
  try {
    const header = data.subarray(0, HEADER_SIZE)
    const salt = header.subarray(VERSION.length, VERSION.length + SALT_SIZE)
    const nonce = header.subarray(-NONCE_SIZE)
    key = await deriveKey(password, salt)
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_SIZE })
    decipher.setAAD(header)
    decipher.setAuthTag(data.subarray(-TAG_SIZE))

    // 认证通过后才将数据转换成字符串交给调用方。
    const body = decipher.update(data.subarray(HEADER_SIZE, -TAG_SIZE))
    return Buffer.concat([body, decipher.final()]).toString('utf8')
  } catch {
    throw new Error('备份密码错误或文件已损坏')
  } finally {
    key?.fill(0)
  }
}
