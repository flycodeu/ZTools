import { describe, expect, it } from 'vitest'
import { generateTotp, parseTotp, validateTotp } from '../../src/main/core/twoFactor/totp'

// RFC 6238 附录 A 的 20、32、64 字节测试密钥，按 Base32 编码。
const block = 'GEZDGNBVGY3TQOJQ'
const keys = {
  SHA1: block.repeat(2),
  SHA256: block.repeat(3) + 'GEZA',
  SHA512: block.repeat(6) + 'GEZDGNA'
}
const uri = `otpauth://totp/Example%3Aalice?secret=${keys.SHA1}`

describe('2FA 配置', () => {
  it('从已解密配置中只保留规范化的 TOTP 参数', () => {
    const settings = parseTotp(uri)
    expect(validateTotp({ ...settings, secret: keys.SHA1.toLowerCase(), extra: true })).toEqual(
      settings
    )
  })

  it('拒绝缺失字段、错误类型及越界的 JSON 配置', () => {
    const settings = parseTotp(uri)
    expect(() => validateTotp(null)).toThrow()
    expect(() => validateTotp({ secret: keys.SHA1 })).toThrow()
    expect(() => validateTotp({ ...settings, secret: uri })).toThrow()
    expect(() => validateTotp({ ...settings, digits: '6' })).toThrow()
    expect(() => validateTotp({ ...settings, period: 2.5 })).toThrow()
    expect(() => validateTotp({ ...settings, period: 301 })).toThrow()
  })

  it('接受分段、大小写混合或带合法填充的密钥', () => {
    expect(parseTotp('  gezd gnbv GY3T QOJQ ge====== ')).toEqual({
      secret: block + 'GE',
      algorithm: 'SHA1',
      digits: 6,
      period: 30
    })
    expect(parseTotp(uri)).toEqual(parseTotp(keys.SHA1))
  })

  it('解析链接的算法、位数和周期', () => {
    expect(parseTotp(`${uri}&issuer=Example&algorithm=sha-256&digits=8&period=60`)).toEqual({
      secret: keys.SHA1,
      algorithm: 'SHA256',
      digits: 8,
      period: 60
    })
  })

  it.each(['', '123456', 'short', block + '0', block + 'A', block + 'GF', block + 'GE='])(
    '拒绝错误或不完整的 Base32 密钥 #%#',
    (input) => {
      expect(() => parseTotp(input)).toThrow(/Base32/)
    }
  )

  it.each([
    uri.replace('totp', 'hotp'),
    'otpauth://totp/Example?issuer=Example',
    `${uri}&SECRET=${keys.SHA1}`,
    `${uri}&algorithm=MD5`,
    `${uri}&digits=7`,
    `${uri}&digits=6.0`,
    `${uri}&period=`,
    `${uri}&period=0`,
    `${uri}&period=-1`,
    `${uri}&period=1e2`,
    `${uri}&period=301`
  ])('拒绝无效链接且报错不包含密钥 #%#', (input) => {
    expect(() => parseTotp(input)).toThrow(/^(?!.*GEZDGNBV)[\s\S]+$/)
  })
})

describe('动态验证码', () => {
  it.each([
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826']
  ])('匹配 RFC 6238 附录 B 在 %i 秒的测试向量', (seconds, SHA1, SHA256, SHA512) => {
    const expected = { SHA1, SHA256, SHA512 }
    for (const algorithm of ['SHA1', 'SHA256', 'SHA512'] as const) {
      const settings = parseTotp(
        `otpauth://totp/Test?secret=${keys[algorithm]}&algorithm=${algorithm}&digits=8`
      )
      expect(generateTotp(settings, seconds * 1000)).toBe(expected[algorithm])
    }
  })

  it('按毫秒时间戳在自定义周期边界切换六位验证码', () => {
    const settings = parseTotp(`${uri}&period=60`)
    expect(generateTotp(settings, 59_999)).toBe('755224')
    expect(generateTotp(settings, 60_000)).toBe('287082')
    expect(() => generateTotp(settings, NaN)).toThrow('请检查系统时间')
  })
})
