import { describe, expect, it } from 'vitest'
import {
  applyChange,
  mergeBackup,
  parseVault,
  snapshot,
  type Vault
} from '../../src/main/core/twoFactor/vault'

const secret = 'GEZDGNBVGY3TQOJQ'.repeat(2)
const account = {
  action: 'save',
  id: '',
  name: 'alice@example.com',
  group: 'ChatGPT',
  note: '工作',
  secret
} as const

/**
 * 为每个用例创建独立的内存账号库。
 * @returns 包含一个 ChatGPT 账号的账号库。
 */
function createVault(): Vault {
  const vault: Vault = { version: 1, groups: ['Google', 'ChatGPT'], accounts: [] }
  applyChange(vault, account)
  return vault
}

describe('2FA 分组和账号', () => {
  it('新增分组并随分组改名更新其下的全部账号', () => {
    const vault = createVault()
    applyChange(vault, { action: 'group', previous: '', group: '  研发  ' })
    applyChange(vault, { ...account, group: '研发' })
    applyChange(vault, { ...account, group: '研发', name: 'bob' })
    applyChange(vault, { action: 'group', previous: '研发', group: '项目组' })
    expect(vault.groups).toEqual(['Google', 'ChatGPT', '项目组'])
    expect(vault.accounts.map((a) => a.group)).toEqual(['项目组', '项目组', 'ChatGPT'])
  })

  it('拒绝大小写不同的重复分组、保留名称和改名冲突', () => {
    const vault = createVault()
    const before = structuredClone(vault)
    for (const group of [' google ', '全部']) {
      expect(() => applyChange(vault, { action: 'group', previous: '', group })).toThrow()
    }
    expect(() =>
      applyChange(vault, { action: 'group', previous: 'ChatGPT', group: 'Google' })
    ).toThrow()
    expect(vault).toEqual(before)
  })

  it('删除账号后才能删除空分组，始终保留一个分组', () => {
    const vault = createVault()
    const remove = { action: 'remove-group', group: 'ChatGPT' } as const
    expect(() => applyChange(vault, remove)).toThrow('请先移出该分组下的账号')
    const id = vault.accounts[0].id
    applyChange(vault, { action: 'delete', id })
    applyChange(vault, remove)
    expect(vault.accounts).toEqual([])
    expect(vault.groups).toEqual(['Google'])
    expect(() => applyChange(vault, { ...remove, group: 'Google' })).toThrow('至少保留一个分组')
    expect(() => applyChange(vault, { ...account, id, group: 'Google' })).toThrow('账号不存在')
  })

  it('同名账号可分属不同分组，新增时必须填写密钥', () => {
    const vault = createVault()
    expect(() => applyChange(vault, account)).toThrow('此分组已有同名账号')
    expect(() => applyChange(vault, { ...account, group: 'Google', secret: '' })).toThrow()
    applyChange(vault, { ...account, group: 'Google' })
    expect(vault.accounts).toHaveLength(2)
    expect(vault.accounts[0].id).not.toBe(vault.accounts[1].id)
  })

  it('编辑账号时留空密钥会保留原算法、位数和周期', () => {
    const vault = createVault()
    const id = vault.accounts[0].id
    const uri = `otpauth://totp/Test?secret=${secret}&algorithm=SHA256&digits=8&period=60`
    applyChange(vault, { ...account, id, secret: uri })
    const totp = structuredClone(vault.accounts[0].totp)
    applyChange(vault, { ...account, id, secret: '', group: 'Google', name: ' bob ', note: '' })
    expect(vault.accounts).toEqual([{ id, group: 'Google', name: 'bob', note: '', totp }])
  })

  it('快照只返回展示字段和当期验证码，周期切换时更新过期时间', () => {
    const vault = createVault()
    const view = snapshot(vault, 59_999)
    expect(view.accounts).toStrictEqual([
      {
        id: vault.accounts[0].id,
        group: account.group,
        name: account.name,
        note: account.note,
        code: '287082',
        period: 30,
        expires: 60_000
      }
    ])
    expect(JSON.stringify(view)).not.toContain(secret)
    expect(snapshot(vault, 60_000).accounts[0]).toMatchObject({ code: '359152', expires: 90_000 })
  })
})

describe('2FA 备份数据', () => {
  it('读取备份只保留已校验字段', () => {
    const vault = createVault()
    const original = vault.accounts[0]
    const extra = { ...original, unknown: secret, totp: { ...original.totp, unknown: secret } }
    const text = JSON.stringify({ ...vault, accounts: [extra], unknown: secret })
    expect(parseVault(text)).toStrictEqual(vault)
  })

  it('拒绝错误版本、重复分组、无效账号和损坏的密钥，错误不回显原文', () => {
    const vault = createVault()
    applyChange(vault, { ...account, name: 'bob' })
    const [first, second] = vault.accounts
    const invalid = [
      { ...vault, version: 2 },
      { ...vault, groups: ['ChatGPT', 'chatgpt'] },
      { ...vault, groups: ['Google'] },
      { ...vault, accounts: [first, { ...second, id: first.id }] },
      { ...vault, accounts: [first, { ...second, name: first.name }] },
      { ...vault, accounts: [first, { ...second, totp: { ...second.totp, secret: '0' } }] }
    ]
    for (const text of [secret, ...invalid.map((value) => JSON.stringify(value))]) {
      expect(() => parseVault(text)).toThrow(/^2FA 数据损坏或版本不支持$/)
    }
  })

  it('合并分组时保留同名的本地账号，重复恢复不覆盖已改名和换密钥的账号', () => {
    const local = createVault()
    const backup = createVault()
    applyChange(backup, { action: 'group', previous: 'ChatGPT', group: 'chatgpt' })
    applyChange(backup, { action: 'group', previous: '', group: '研发' })
    applyChange(backup, { ...account, group: '研发' })
    const incoming = parseVault(JSON.stringify(backup))

    // 同名但 ID 不同的账号需保留本地版本。
    const original = structuredClone(local.accounts[0])
    expect(mergeBackup(local, incoming)).toBe(1)
    expect(local.groups).toEqual(['Google', 'ChatGPT', '研发'])
    expect(local.accounts[0]).toEqual(original)

    // 同 ID 账号在本地改名、换密钥后，旧备份不能重新添加它。
    const id = local.accounts[1].id
    applyChange(local, { ...account, id, group: '研发', name: 'bob', secret: 'JBSWY3DPEHPK3PXP' })
    const updated = structuredClone(local)
    expect(mergeBackup(local, incoming)).toBe(0)
    expect(local).toEqual(updated)
  })
})
