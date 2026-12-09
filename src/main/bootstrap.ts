import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog } from 'electron'
import { migrateLegacyUserData, preparePortableUserDataPaths } from './migration/legacyUserData'
import { preparePortableProfile, retireAcknowledgedPortableSource } from './migration/portableProfile'
import {
  initializeStoragePaths,
  prepareElectronBootstrapPaths,
  resolveApplicationCacheRoot,
  resolveApplicationRuntimeRoot,
  type ElectronBootstrapPaths,
} from './utils/storagePaths'

type BootstrapApp = Pick<typeof app, 'getPath' | 'setPath' | 'requestSingleInstanceLock' | 'exit'>
/**
 * A startup abort the user should be told about. Only raised after the Electron data folders are set:
 * showing a window means waiting for 'ready', which before that point would make Chromium create a
 * profile in its default location.
 */
interface StartupFailure {
  kind: 'legacy-migration' | 'portable-profile' | 'storage'
  dataPath: string
  error: unknown
}
interface BootstrapRuntime {
  platform: NodeJS.Platform
  env: Readonly<NodeJS.ProcessEnv>
  showStartupFailure?: (failure: StartupFailure) => Promise<void>
}

const describeError = (error: unknown): string => error instanceof Error ? error.message : String(error)

const startupFailureText = ({ kind, dataPath, error }: StartupFailure, zh: boolean): { title: string, lines: string[] } => {
  const reason = describeError(error)
  if (kind == 'legacy-migration') {
    return zh
      ? {
          title: '无法迁移旧版数据',
          lines: [
            '从旧版 LX Music 迁移数据失败，本次启动已中止，旧数据没有被改动。',
            '',
            `旧数据位置：${dataPath}`,
            `原因：${reason}`,
            '',
            '请关闭正在运行的旧版 LX Music 后重新打开本程序，迁移会自动重试。',
          ],
        }
      : {
          title: 'Could not migrate earlier data',
          lines: [
            'Migrating data from the earlier LX Music failed, so startup has stopped. The earlier data was not changed.',
            '',
            `Earlier data: ${dataPath}`,
            `Reason: ${reason}`,
            '',
            'Close any running earlier LX Music and open this app again; the migration will be retried.',
          ],
        }
  }
  return zh
    ? {
        title: '无法启动 LX Music',
        lines: [
          '启动前的数据检查没有通过，本次启动已中止。',
          '',
          `数据位置：${dataPath}`,
          `原因：${reason}`,
          '',
          '请保留这个文件夹，不要手动修改其中的文件，并把以上信息反馈给开发者。',
        ],
      }
    : {
        title: 'LX Music could not start',
        lines: [
          'A data check before startup did not pass, so startup has stopped.',
          '',
          `Data location: ${dataPath}`,
          `Reason: ${reason}`,
          '',
          'Keep this folder as it is, do not edit its files by hand, and send the details above to the developers.',
        ],
      }
}

const showStartupFailureDialog = async(failure: StartupFailure): Promise<void> => {
  // Before 'ready', Linux prints dialog.showErrorBox to stderr instead of showing a window.
  await app.whenReady()
  const { title, lines } = startupFailureText(failure, app.getLocale().toLowerCase().startsWith('zh'))
  dialog.showErrorBox(title, lines.join('\n'))
}

/**
 * Storage roots refuse any symbolic link anywhere in their ancestry, so a base folder the user linked
 * themselves (~/.config via a dotfiles tool, an AppData junction, macOS /var -> /private/var) stopped
 * the app from starting. Resolve each base path to its real location once, before any root is derived
 * from it. Folders the app creates below these bases are still refused when they are links.
 */
export const resolveRealBasePath = (value: string): string => {
  const resolved = path.resolve(value)
  const missing: string[] = []
  let current = resolved
  while (true) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing.reverse())
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      // Anything but a missing folder is left for the storage checks to report.
      if (code != 'ENOENT' && code != 'ENOTDIR') return resolved
      const parent = path.dirname(current)
      if (parent == current) return resolved
      missing.push(path.basename(current))
      current = parent
    }
  }
}

const BASE_PATH_ENV_KEYS = ['PORTABLE_EXECUTABLE_DIR', 'LOCALAPPDATA', 'XDG_CACHE_HOME'] as const

const resolveBasePathEnv = (env: Readonly<NodeJS.ProcessEnv>): Readonly<NodeJS.ProcessEnv> => {
  const next: NodeJS.ProcessEnv = { ...env }
  for (const key of BASE_PATH_ENV_KEYS) {
    const value = env[key]
    if (typeof value == 'string' && path.isAbsolute(value)) next[key] = resolveRealBasePath(value)
  }
  return next
}

const importApplication = async(): Promise<void> => {
  await import('./application')
}

export const bootstrap = async(
  electronApp: BootstrapApp = app,
  loadApplication: () => Promise<unknown> = importApplication,
  inputRuntime: BootstrapRuntime = { platform: process.platform, env: process.env },
): Promise<void> => {
  const runtime: BootstrapRuntime = { ...inputRuntime, env: resolveBasePathEnv(inputRuntime.env) }
  const getBasePath = (name: 'exe' | 'appData' | 'home' | 'temp') => resolveRealBasePath(electronApp.getPath(name))
  const abortStartup = async(message: string, failure: StartupFailure): Promise<void> => {
    console.error(`${message}; startup has been aborted.`, failure.error)
    try {
      await (runtime.showStartupFailure ?? showStartupFailureDialog)(failure)
    } catch (error) {
      console.error('Could not report the startup failure.', error)
    }
    electronApp.exit(1)
  }
  const executablePath = getBasePath('exe')
  let portablePaths
  try {
    portablePaths = preparePortableUserDataPaths({
      platform: runtime.platform,
      executablePath,
      portableExecutableDir: runtime.env.PORTABLE_EXECUTABLE_DIR,
    })
  } catch (error) {
    console.error('Portable root validation failed; startup has been aborted.', error)
    electronApp.exit(1)
    return
  }

  let profileRoot: string
  let legacyRoot: string
  let applicationCacheRoot: string
  let applicationRuntimeRoot: string
  let installedAppDataRoot: string | null = null
  let electronPaths: ElectronBootstrapPaths
  global.portableProfileStartup = null
  global.isPortableProfileCutoverStartup = false
  global.runTempReservation = null
  try {
    if (portablePaths != null) {
      applicationCacheRoot = portablePaths.appDataPath
      applicationRuntimeRoot = path.join(portablePaths.appDataPath, 'runtime')
    } else {
      installedAppDataRoot = getBasePath('appData')
      const installedHomePath = getBasePath('home')
      applicationCacheRoot = resolveApplicationCacheRoot({
        platform: runtime.platform,
        env: runtime.env,
        homePath: installedHomePath,
      })
      applicationRuntimeRoot = resolveApplicationRuntimeRoot({
        platform: runtime.platform,
        env: runtime.env,
        homePath: installedHomePath,
        appDataPath: installedAppDataRoot,
      })
    }
    electronPaths = prepareElectronBootstrapPaths({
      applicationRuntimeRoot,
      portableRoot: portablePaths?.appDataPath ?? null,
    })
    electronApp.setPath('userData', electronPaths.electronUserDataRoot)
    electronApp.setPath('sessionData', electronPaths.sessionDataRoot)
    if (!electronApp.requestSingleInstanceLock()) {
      electronApp.exit(0)
      return
    }
  } catch (error) {
    console.error('Electron storage root validation failed; startup has been aborted.', error)
    electronApp.exit(1)
    return
  }

  if (portablePaths != null) {
    const startupRunId = crypto.randomUUID()
    let retirement
    let preparation
    try {
      retirement = await retireAcknowledgedPortableSource({
        portableRoot: portablePaths.appDataPath,
        runId: startupRunId,
        logger: console,
      })
    } catch (error) {
      await abortStartup('Portable profile validation failed', { kind: 'portable-profile', dataPath: portablePaths.appDataPath, error })
      return
    }
    if (retirement.state == 'failed') {
      await abortStartup('Portable profile source retirement failed', {
        kind: 'portable-profile', dataPath: portablePaths.appDataPath, error: retirement.error,
      })
      return
    }
    try {
      preparation = await preparePortableProfile({
        portableRoot: portablePaths.appDataPath,
        runId: startupRunId,
        logger: console,
      })
    } catch (error) {
      await abortStartup('Portable profile validation failed', { kind: 'portable-profile', dataPath: portablePaths.appDataPath, error })
      return
    }
    if (preparation.state == 'failed') {
      await abortStartup('Portable profile migration failed', {
        kind: 'portable-profile', dataPath: portablePaths.appDataPath, error: preparation.error,
      })
      return
    }
    global.portableProfileStartup = preparation.token == null ? null : { token: preparation.token }
    global.isPortableProfileCutoverStartup = preparation.token != null || retirement.state == 'retired'
    profileRoot = path.join(portablePaths.appDataPath, 'profile')
    legacyRoot = portablePaths.userDataPath
  } else {
    if (installedAppDataRoot == null) {
      console.error('Installed application data root is unavailable; startup has been aborted.')
      electronApp.exit(1)
      return
    }
    const migration = await migrateLegacyUserData({ appDataPath: installedAppDataRoot, logger: console })
    if (!migration.userDataPathReady) {
      await abortStartup('User data is unavailable', {
        kind: 'legacy-migration', dataPath: migration.legacyPath, error: migration.error,
      })
      return
    }
    profileRoot = path.join(migration.userDataPath, 'LxDatas')
    legacyRoot = migration.userDataPath
  }

  let initialized
  try {
    initialized = await initializeStoragePaths({
      profileRoot,
      applicationCacheRoot,
      applicationRuntimeRoot,
      tempBase: getBasePath('temp'),
      portableRoot: portablePaths?.appDataPath ?? null,
    })
  } catch (error) {
    await abortStartup('Storage root validation failed', { kind: 'storage', dataPath: profileRoot, error })
    return
  }
  if (initialized.paths.electronUserDataRoot != electronPaths.electronUserDataRoot ||
    initialized.paths.sessionDataRoot != electronPaths.sessionDataRoot) {
    await abortStartup('Electron storage root changed during startup', {
      kind: 'storage',
      dataPath: electronPaths.electronUserDataRoot,
      error: new Error('The Electron data folder resolved differently during startup'),
    })
    return
  }
  global.storagePaths = initialized.paths
  global.runTempReservation = initialized.runTempReservation
  global.lxDataPath = initialized.paths.profileRoot
  global.lxOldDataPath = legacyRoot
  await loadApplication()
}
