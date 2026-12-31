import { Secret, TOTP } from 'otpauth'

export interface TotpSettings {
  secret: string
  algorithm: 'SHA1' | 'SHA256' | 'SHA512'
  digits: 6 | 8
  period: number
}

/**
 * 规范化分段输入的 Base32 密钥。
 * @param input 原始密钥。
 * @returns 无填充的大写 Base32 密钥。
 * @throws {Error} 密钥过短、编码或填充无效。
 */
function normalizeSecret(input: string): string {
  const compact = input.replace(/\s/g, '')
  if (!/^[a-z2-7]{16,}={0,6}$/i.test(compact)) {
    throw new Error('请输入至少 16 位的 Base32 密钥')
  }

  // 回编码校验尾部比特，防止解码时静默截断残缺的密钥。
  const secret = compact.replace(/=+$/, '').toUpperCase()
  if (
    (compact.includes('=') && compact.length % 8 !== 0) ||
    Secret.fromBase32(secret).base32 !== secret
  ) {
    throw new Error('Base32 密钥格式有误')
  }
  return secret
}

/**
 * 校验解密后的配置，仅保留验证码生成参数。
 * @param settings 待校验的 JSON 值。
 * @returns 规范化的 TOTP 配置。
 * @throws {Error} 配置缺失、字段类型或取值不合法。
 */
export function validateTotp(settings: unknown): TotpSettings {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('TOTP 配置无效')
  }

  // 已保存的配置必须完整，避免缺失字段被默认值覆盖。
  const { secret, algorithm, digits, period } = settings as Record<string, unknown>
  if (typeof secret !== 'string' || secret.length > 4096) throw new Error('2FA 密钥无效')
  if (algorithm !== 'SHA1' && algorithm !== 'SHA256' && algorithm !== 'SHA512') {
    throw new Error('仅支持 SHA1、SHA256 或 SHA512')
  }
  if (digits !== 6 && digits !== 8) throw new Error('验证码须为 6 位或 8 位')
  if (typeof period !== 'number' || !Number.isInteger(period) || period < 1 || period > 300) {
    throw new Error('验证码周期须为 1 至 300 秒')
  }
  return { secret: normalizeSecret(secret), algorithm, digits, period }
}

/**
 * 解析手动输入的密钥或 TOTP 配置链接。
 * @param input Base32 密钥或 otpauth 链接。
 * @returns 生成验证码所需的配置。
 * @throws {Error} 密钥、链接或配置参数无效。
 */
export function parseTotp(input: string): TotpSettings {
  if (typeof input !== 'string' || input.length > 4096) {
    throw new Error('请输入有效的 2FA 密钥或链接')
  }
  const value = input.trim()
  if (!/^otpauth:/i.test(value)) {
    return validateTotp({ secret: value, algorithm: 'SHA1', digits: 6, period: 30 })
  }

  // 仅接收按时间生成的验证码，避免误用 HOTP 计数器。
  const match = /^otpauth:\/\/totp\/[^?#]+\?([^#]+)$/i.exec(value)
  if (!match) throw new Error('请输入有效的 TOTP 链接')
  const params = new Map<string, string>()
  for (const [key, field] of new URLSearchParams(match[1])) {
    const name = key.toLowerCase()
    if (params.has(name)) throw new Error('TOTP 链接包含重复参数')
    params.set(name, field)
  }

  // 仅为省略的字段补默认值，拒绝空值和无效参数。
  const algorithm = (params.get('algorithm') ?? 'SHA1').toUpperCase().replace(/^SHA-/, 'SHA')
  const digits = params.get('digits') ?? '6'
  const period = params.get('period') ?? '30'
  if (!/^\d$/.test(digits) || !/^[1-9]\d*$/.test(period)) {
    throw new Error('验证码位数和周期须为正整数')
  }
  return validateTotp({
    secret: params.get('secret'),
    algorithm,
    digits: Number(digits),
    period: Number(period)
  })
}

/**
 * 按指定时间生成保留前导零的动态验证码。
 * @param settings 已校验的 TOTP 配置。
 * @param now Unix 毫秒时间戳。
 * @returns 当前周期的验证码。
 * @throws {Error} 时间无效或生成失败。
 */
export function generateTotp(settings: TotpSettings, now: number): string {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('请检查系统时间')
  try {
    return new TOTP(settings).generate({ timestamp: now })
  } catch {
    // 第三方库错误可能带有原始输入。
    throw new Error('验证码生成失败')
  }
}
