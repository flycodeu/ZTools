import { FORK_GITHUB_LATEST_RELEASE_URL, GITHUB_LATEST_RELEASE_URL } from '@shared/updateSource'

export const EXPECTED_ELECTRON_VERSION = __ZTOOLS_TARGET_ELECTRON_VERSION__
// 启动受阻时还无法读取更新偏好，Windows 完整安装包应保留本仓库的内置插件。
export const FULL_INSTALL_RELEASE_URL =
  process.platform === 'win32' ? FORK_GITHUB_LATEST_RELEASE_URL : GITHUB_LATEST_RELEASE_URL

export interface RuntimeCompatibilityInput {
  platform: NodeJS.Platform
  isPackaged: boolean
  runtimeElectronVersion: string
  expectedElectronVersion?: string
}

export interface RuntimeCompatibilityResult {
  compatible: boolean
  blocked: boolean
  reason?: string
}

export function checkRuntimeCompatibility({
  platform,
  isPackaged,
  runtimeElectronVersion,
  expectedElectronVersion = EXPECTED_ELECTRON_VERSION
}: RuntimeCompatibilityInput): RuntimeCompatibilityResult {
  if (!isPackaged || (platform !== 'win32' && platform !== 'darwin')) {
    return { compatible: true, blocked: false }
  }

  if (runtimeElectronVersion === expectedElectronVersion) {
    return { compatible: true, blocked: false }
  }

  return {
    compatible: false,
    blocked: true,
    reason: `Electron 版本不匹配（当前 ${runtimeElectronVersion}，需要 ${expectedElectronVersion}）`
  }
}
