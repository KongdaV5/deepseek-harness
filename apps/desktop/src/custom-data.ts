/** Custom Desktop storage and isolated macOS qualification runs. */
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { userInfo } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { resolveDesktopPaths } from './paths.ts'

function directory(path: string): string {
  let current = '/'
  for (const segment of path.split('/').filter(Boolean)) {
    current = join(current, segment)
    const info = lstatSync(current, { throwIfNoEntry: false })
    if (info === undefined) mkdirSync(current, { mode: 0o700 })
    else if (!info.isDirectory()) throw new HarnessError(`Custom Desktop requires a real directory at ${current}`, 'DESKTOP_CUSTOM_STORAGE')
  }
  return current
}

function canonicalRoot(value: string): string {
  if (!isAbsolute(value) || resolve(value) === '/') throw new HarnessError('Expected an absolute qualification directory below /', 'DESKTOP_CUSTOM_STORAGE')
  const path = resolve(value)
  // macOS exposes the system temporary directories through these two aliases.
  for (const alias of ['/tmp', '/var']) {
    if (path.startsWith(`${alias}/`)) return join(realpathSync(alias), path.slice(alias.length + 1))
  }
  return path
}

function qualificationRoot(args: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  const flag = '--dsh-qualification-root'
  const matches = args.filter(arg => arg === flag || arg.startsWith(`${flag}=`))
  if (matches.length > 1) throw new HarnessError('Duplicate qualification root', 'DESKTOP_CUSTOM_STORAGE')
  const argument = matches[0]?.slice(flag.length + 1)
  const configured = env.DSH_DESKTOP_REHEARSAL_ROOT
  const mode = env.DSH_DESKTOP_DATA_MODE
  if (mode && mode !== 'candidate-rehearsal') throw new HarnessError('Unsupported Custom Desktop data mode', 'DESKTOP_CUSTOM_STORAGE')
  const selected = argument ?? configured
  if (selected === undefined) {
    if (mode || env.DSH_DESKTOP_REHEARSAL_DSH_HOME !== undefined) throw new HarnessError('Missing qualification root', 'DESKTOP_CUSTOM_STORAGE')
    return undefined
  }
  const root = canonicalRoot(selected)
  if (configured !== undefined && root !== canonicalRoot(configured)) throw new HarnessError('Conflicting qualification roots', 'DESKTOP_CUSTOM_STORAGE')
  return root
}

/**
 * Select storage before the locale cache, instance lock and crash reporter access Electron paths.
 * @param app Electron application.
 * @param args Launch arguments.
 * @param env Inherited environment before login-shell discovery.
 * @returns Profile paths and Host overrides applied after login-shell discovery.
 */
export function prepareCustomData(app: Electron.App, args: readonly string[], env: NodeJS.ProcessEnv) {
  const machineResourceHome = userInfo().homedir
  const root = qualificationRoot(args, env)
  const rehearsal: NodeJS.ProcessEnv = {}
  let home = join(app.getPath('appData'), '@deepseek-ai', 'dsh-harness-custom')
  let electron = join(home, 'electron')
  if (root !== undefined) {
    home = canonicalRoot(env.DSH_DESKTOP_REHEARSAL_DSH_HOME ?? join(root, 'dsh-home'))
    if (!home.startsWith(`${root}/`)) throw new HarnessError('Qualification DSH home escapes its root', 'DESKTOP_CUSTOM_STORAGE')
    electron = join(root, 'electron', 'ds-harness')
    app.setPath('appData', directory(join(root, 'electron', 'appData')))
    Object.assign(rehearsal, {
      HOME: directory(join(root, 'home')), TMPDIR: directory(join(root, 'tmp')),
      DSH_AGENTS_HOME: directory(join(root, 'home', '.agents')),
      XDG_CONFIG_HOME: directory(join(root, 'xdg-config')), XDG_DATA_HOME: directory(join(root, 'xdg-data')),
      XDG_CACHE_HOME: directory(join(root, 'xdg-cache')), DSH_DESKTOP_DATA_MODE: 'candidate-rehearsal',
      DSH_DESKTOP_REHEARSAL_ROOT: root, DSH_DESKTOP_WORKSPACE_ROOT: directory(join(root, 'workspace')),
      DSH_DESKTOP_MAINTENANCE_ROOT: directory(join(root, 'maintenance')),
    })
  }
  const paths = resolveDesktopPaths(home, 'desktop-custom')
  directory(paths.profile)
  app.setPath('userData', directory(electron))
  app.setPath('sessionData', electron)
  app.setPath('crashDumps', directory(join(root ?? electron, 'crash-dumps')))
  app.setAppLogsPath(directory(join(root ?? electron, 'logs')))
  return {
    paths,
    environment: {
      ...rehearsal, DSH_HOME: home, DSH_DESKTOP_PROFILE: 'desktop-custom', DSH_DESKTOP_PROFILE_PATH: paths.profile,
      DSH_DESKTOP_SESSION_ROOT: directory(join(home, 'sessions')), DSH_DESKTOP_ELECTRON_USER_DATA: electron,
      DSH_DESKTOP_MACHINE_RESOURCE_HOME: machineResourceHome, DSH_DESKTOP_CODEX_HOME_ALLOWED_ROOT: home,
    },
  }
}
