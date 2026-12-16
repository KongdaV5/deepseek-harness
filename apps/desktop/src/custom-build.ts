/** Identity shared by local macOS packaging, installation and startup. */
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { CUSTOM_APP_ID, CUSTOM_BUILD } from './custom-identity.ts'

/**
 * Read the Custom marker without following links.
 * @param resources Bundle resources directory.
 * @returns False only for an absent marker, including legacy installations.
 */
export function hasCustomBuild(resources: string): boolean {
  const path = join(resources, 'custom-build.json')
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (info === undefined) return false
  if (!info.isFile()) throw new HarnessError(`Expected a regular file at ${path}`, 'DESKTOP_CUSTOM_IDENTITY')
  let data: Record<string, unknown> | null
  try {
    data = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> | null
  } catch (cause) {
    throw new HarnessError(`Cannot read Custom build metadata at ${path}`, 'DESKTOP_CUSTOM_IDENTITY', { cause })
  }
  if (!Object.entries(CUSTOM_BUILD).every(([key, value]) => data?.[key] === value)) {
    throw new HarnessError(`Invalid Custom build metadata at ${path}`, 'DESKTOP_CUSTOM_IDENTITY')
  }
  return true
}

/**
 * Require matching packaged identity before opening either product's data.
 * @param manifest Packaged application manifest.
 * @param resources Electron resources directory.
 * @returns Whether this is a local Custom build.
 */
export function isCustomDesktop(manifest: unknown, resources: string): boolean {
  const data = manifest as { dshDesktopAppId?: unknown; dshDesktopProductFlavor?: unknown } | null
  const custom = data?.dshDesktopAppId === CUSTOM_APP_ID
  if (custom !== (data?.dshDesktopProductFlavor === 'ds-harness') || custom !== hasCustomBuild(resources)) {
    throw new HarnessError('Desktop startup: inconsistent Custom application identity', 'DESKTOP_CUSTOM_IDENTITY')
  }
  return custom
}
