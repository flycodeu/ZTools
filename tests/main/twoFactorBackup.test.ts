import { beforeAll, describe, expect, it } from 'vitest'
import { decryptBackup, encryptBackup } from '../../src/main/core/twoFactor/backup'

const plaintext = JSON.stringify({ group: '自定义', name: '测试账号', secret: 'GEZDGNBVGY3TQOJQ' })
const password = '测试密码🔒123'

describe('2FA 加密备份', () => {
  let backup: Buffer

  beforeAll(async () => {
    backup = await encryptBackup(plaintext, password)
  })

  it('兼容固定的 v1 备份样本', async () => {
    // 锁定文件布局和密钥派生参数，避免导入导出同时变更后丢失兼容性。
    const sample = Buffer.from(
      'WjJGQQGyuFj0DIkPru4GJYx9G2kxVwnd/H6IR9bFHGVMz6DurGQr4CWCDl2IkLcSUyPKgiu/P5nEI03gMek=',
      'base64'
    )
    await expect(decryptBackup(sample, 'v1-testing')).resolves.toBe('{"groups":[]}')
  })

  it('按 v1 格式保存密文并完整还原中文数据', async () => {
    expect(backup.subarray(0, 5)).toEqual(Buffer.from('Z2FA\x01'))
    expect(backup.length).toBe(Buffer.byteLength(plaintext) + 49)
    expect(backup.includes('GEZDGNBVGY3TQOJQ')).toBe(false)
    expect(backup.includes('测试账号')).toBe(false)
    expect(backup.includes(password)).toBe(false)
    await expect(decryptBackup(backup, password)).resolves.toBe(plaintext)
  })

  it('重复导出使用新的盐和随机数', async () => {
    const another = await encryptBackup(plaintext, password)
    expect(another.subarray(5, 21)).not.toEqual(backup.subarray(5, 21))
    expect(another.subarray(21, 33)).not.toEqual(backup.subarray(21, 33))
    expect(another.subarray(33)).not.toEqual(backup.subarray(33))
  })

  it('接受 128 个字符且保留首尾空格', async () => {
    const longPassword = ` ${'🔒'.repeat(126)} `
    const data = await encryptBackup(plaintext, longPassword)
    await expect(decryptBackup(data, longPassword)).resolves.toBe(plaintext)
    await expect(decryptBackup(data, longPassword.trim())).rejects.toThrow(
      '备份密码错误或文件已损坏'
    )
  })

  it.each(['', '🔒'.repeat(7), 'a'.repeat(129)])('拒绝密码长度越界 #%#', async (input) => {
    await expect(encryptBackup(plaintext, input)).rejects.toThrow('备份密码须为 8 至 128 个字符')
    await expect(decryptBackup(backup, input)).rejects.toThrow('备份密码须为 8 至 128 个字符')
  })

  it('拒绝截断文件或不支持的版本', async () => {
    const unknown = Buffer.from(backup)
    unknown[4] = 2
    for (const data of [Buffer.alloc(0), backup.subarray(0, 48), unknown]) {
      await expect(decryptBackup(data, password)).rejects.toThrow('备份格式或版本不支持')
    }
  })

  it.each([5, 21, 33, -1])('拒绝盐、随机数、密文或标签被修改的备份 #%#', async (offset) => {
    const changed = Buffer.from(backup)
    const index = offset < 0 ? changed.length + offset : offset
    changed[index] ^= 1
    await expect(decryptBackup(changed, password)).rejects.toThrow(/^备份密码错误或文件已损坏$/)
  })
})
