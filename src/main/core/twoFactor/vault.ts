import { randomUUID } from 'node:crypto'
import { generateTotp, parseTotp, validateTotp, type TotpSettings } from './totp'

interface Account {
  id: string
  group: string
  name: string
  note: string
  totp: TotpSettings
}

export interface Vault {
  version: 1
  groups: string[]
  accounts: Account[]
}

interface Snapshot {
  groups: string[]
  accounts: Array<Omit<Account, 'totp'> & { code: string; period: number; expires: number }>
}

export type Change =
  | { action: 'group'; group: string; previous: string }
  | { action: 'remove-group'; group: string }
  | { action: 'save'; id: string; group: string; name: string; secret: string; note: string }
  | { action: 'delete'; id: string }

/**
 * 验证账号资料，保留可选的空备注。
 * @param value 表单或备份中的文本。
 * @param max 最大长度。
 * @param field 字段名。
 * @returns 去掉首尾空格的文本。
 * @throws {Error} 内容缺失或超长。
 */
function fieldText(value: string, max: number, field: string): string {
  if (typeof value !== 'string' || value.length > max) throw new Error(field + '格式有误')
  const text = value.trim()
  if (!text && field !== '备注') throw new Error('请填写' + field)
  return text
}

/**
 * 读取本机密文或备份解密后的账号库。
 * @param text 账号库 JSON。
 * @returns 已校验的分组和账号。
 * @throws {Error} 数据不完整或版本不支持。
 */
export function parseVault(text: string): Vault {
  try {
    const data: Vault = JSON.parse(text)
    if (data.version !== 1 || !Array.isArray(data.groups) || !Array.isArray(data.accounts)) {
      throw new Error()
    }
    const groups = data.groups.map((name) => fieldText(name, 32, '分组名称'))
    const names = new Set(groups.map((name) => name.toLowerCase()))
    if (
      !groups.length ||
      names.size !== groups.length ||
      names.has('全部') ||
      names.has('全部账号')
    )
      throw new Error()

    // 仅接受有效分组下的唯一账号，禁止将备份的额外字段带入界面。
    const ids = new Set<string>()
    const keys = new Set<string>()
    const accounts = data.accounts.map(({ id, group, name, note, totp }) => {
      if (
        typeof id !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) ||
        ids.has(id)
      )
        throw new Error()
      if (!groups.includes(group)) throw new Error()
      const cleanName = fieldText(name, 100, '账号名称')
      const key = JSON.stringify([group, cleanName])
      if (keys.has(key)) throw new Error()
      ids.add(id)
      keys.add(key)
      return {
        id,
        group,
        name: cleanName,
        note: fieldText(note, 200, '备注'),
        totp: validateTotp(totp)
      }
    })
    return { version: 1, groups, accounts }
  } catch {
    // JSON 解析错误可能包含原始密钥片段。
    throw new Error('2FA 数据损坏或版本不支持')
  }
}

/**
 * 将一次表单操作应用到本次读取的账号库。
 * @param vault 尚未落盘的账号库。
 * @param change 分组或账号变更。
 * @returns 无返回值。
 * @throws {Error} 输入无效、目标已删除或分组仍有账号。
 */
export function applyChange(vault: Vault, change: Change): void {
  const { groups, accounts } = vault
  switch (change.action) {
    case 'group': {
      const name = fieldText(change.group, 32, '分组名称')
      const previous = change.previous
      if (previous !== '' && !groups.includes(previous)) throw new Error('分组不存在')
      if (
        name === '全部' ||
        name === '全部账号' ||
        groups.some((g) => g !== previous && g.toLowerCase() === name.toLowerCase())
      ) {
        throw new Error('分组名称已存在')
      }
      // 分组改名与所属账号一起保存。
      if (!previous) groups.push(name)
      else {
        groups[groups.indexOf(previous)] = name
        for (const account of accounts) {
          if (account.group === previous) account.group = name
        }
      }
      break
    }
    case 'remove-group': {
      if (!groups.includes(change.group)) throw new Error('分组不存在')
      if (groups.length === 1) throw new Error('请至少保留一个分组')
      if (accounts.some((a) => a.group === change.group)) throw new Error('请先移出该分组下的账号')
      groups.splice(groups.indexOf(change.group), 1)
      break
    }
    case 'save': {
      const { id, group, secret } = change
      const current = accounts.find((a) => a.id === id)
      if (id !== '' && !current) throw new Error('账号不存在')
      if (!groups.includes(group)) throw new Error('请选择分组')
      const name = fieldText(change.name, 100, '账号名称')
      const note = fieldText(change.note, 200, '备注')
      if (accounts.some((a) => a.id !== id && a.group === group && a.name === name)) {
        throw new Error('此分组已有同名账号')
      }
      // 编辑时空密钥表示保留原配置，页面无需取回原密钥。
      const totp = current && secret === '' ? current.totp : parseTotp(secret)
      const account = { id: current?.id ?? randomUUID(), group, name, note, totp }
      if (current) accounts[accounts.indexOf(current)] = account
      else accounts.unshift(account)
      break
    }
    case 'delete': {
      const index = accounts.findIndex((a) => a.id === change.id)
      if (index < 0) throw new Error('账号不存在')
      accounts.splice(index, 1)
      break
    }
    default:
      throw new Error('不支持的操作')
  }
}

/**
 * 合并备份并保留本地同名账号。
 * @param vault 当前账号库。
 * @param incoming 经校验的备份。
 * @returns 实际加入的账号数量。
 */
export function mergeBackup(vault: Vault, incoming: Vault): number {
  const names = new Map(vault.groups.map((group) => [group.toLowerCase(), group]))
  for (const group of incoming.groups) {
    if (!names.has(group.toLowerCase())) {
      vault.groups.push(group)
      names.set(group.toLowerCase(), group)
    }
  }

  // 重复恢复不会覆盖已经更换的密钥。
  const existing = new Set(vault.accounts.map((a) => JSON.stringify([a.group, a.name])))
  const ids = new Set(vault.accounts.map((a) => a.id))
  const before = vault.accounts.length
  for (const account of incoming.accounts) {
    const group = names.get(account.group.toLowerCase())!
    if (ids.has(account.id) || existing.has(JSON.stringify([group, account.name]))) continue
    vault.accounts.push({ ...account, group })
  }
  return vault.accounts.length - before
}

/**
 * 生成可交给插件显示的账号列表。
 * @param vault 本机账号库。
 * @param now 当前时间戳，单位毫秒。
 * @returns 分组、账号摘要和本周期验证码，不包含密钥。
 * @throws {Error} 生成验证码失败。
 */
export function snapshot(vault: Vault, now: number): Snapshot {
  // 同一批验证码使用同一时刻，避免刷新时跨周期。
  return {
    groups: vault.groups,
    accounts: vault.accounts.map(({ id, group, name, note, totp }) => ({
      id,
      group,
      name,
      note,
      code: generateTotp(totp, now),
      period: totp.period,
      expires: now - (now % (totp.period * 1000)) + totp.period * 1000
    }))
  }
}
