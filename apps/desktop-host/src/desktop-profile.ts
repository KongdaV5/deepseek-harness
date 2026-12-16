/** Desktop profile selection for the directory supplied by Electron. */
import { basename } from 'node:path'

/**
 * @param name - DSH_DESKTOP_PROFILE supplied by the launcher.
 * @param projectDir - Profile directory passed to the Host.
 * @returns The profile name for application startup.
 */
export function desktopProfileName(name: string | undefined, projectDir: string): 'desktop' | 'desktop-custom' {
  if (name === undefined || name === 'desktop') return 'desktop'
  if (name !== 'desktop-custom') throw new Error('Unsupported Desktop profile')
  if (basename(projectDir) !== name) throw new Error('Custom profile directory disagrees with Host selection')
  return name
}
