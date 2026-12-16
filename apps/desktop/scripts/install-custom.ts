/** Install the verified local Custom flavor without touching the formal Desktop. */

import { execFileSync } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { CUSTOM_APP_ID } from '../src/custom-identity.ts'
import { hasCustomBuild, isCustomDesktop } from '../src/custom-build.ts'

const PRODUCT_NAME = 'DS Harness'
const DISPLAY_NAME = 'DeepSeek Harness'
const appRoot = join(import.meta.dirname, '..')
const source = join(appRoot, '.desktop-build', 'targets', 'mac-arm64', 'custom-artifacts', 'mac-arm64', `${DISPLAY_NAME}.app`)
const applications = '/Applications'
const destination = join(applications, `${DISPLAY_NAME}.app`)
const legacyDestination = join(applications, `${PRODUCT_NAME}.app`)
const stagingDirectory = join(applications, `.${PRODUCT_NAME}.install`)
const staging = join(stagingDirectory, `${DISPLAY_NAME}.app`)
const backup = join(applications, `.${PRODUCT_NAME}.rollback-${process.pid}.app`)

interface BundleInfo {
  readonly CFBundleExecutable?: unknown
  readonly CFBundleDisplayName?: unknown
  readonly CFBundleIdentifier?: unknown
  readonly CFBundleName?: unknown
}

function readManifest(resources: string, existing: boolean): unknown {
  const archive = join(resources, 'app.asar')
  const archiveInfo = lstatSync(archive, { throwIfNoEntry: false })
  let manifest: string
  if (archiveInfo === undefined) {
    const path = join(resources, 'app', 'package.json')
    if (!existing || !lstatSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`Expected a regular archive at ${archive}`)
    manifest = readFileSync(path, 'utf8')
  } else {
    if (!archiveInfo.isFile()) throw new Error(`DS Harness install: expected a regular ASAR file at ${archive}`)
    // Resolve the ASAR reader from the same builder that creates the archive.
    const builderRequire = createRequire(createRequire(import.meta.url).resolve('app-builder-lib'))
    const { extractFile } = builderRequire('@electron/asar') as {
      extractFile(archive: string, entry: string): Buffer
    }
    manifest = extractFile(archive, 'package.json').toString('utf8')
  }
  return JSON.parse(manifest)
}

/** Require the specific Custom product before replacing anything in /Applications. */
function assertVerifiedCustomBundle(path: string, role: 'source' | 'staging copy' | 'existing installation'): void {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`DS Harness install: expected a ${role} bundle directory at ${path}`)
  }
  const plist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(path, 'Contents', 'Info.plist')], { encoding: 'utf8' })) as BundleInfo | null
  const unrecognized = `DS Harness install: unrecognized ${role} at ${path}`
  if (plist === null || plist.CFBundleIdentifier !== CUSTOM_APP_ID) throw new Error(unrecognized)

  const resources = join(path, 'Contents', 'Resources')
  const existing = role === 'existing installation'
  const manifest = readManifest(resources, existing)
  if (existing) {
    const legacy = manifest as { dshDesktopProductFlavor?: unknown; dshDesktopAppId?: unknown } | null
    if (typeof legacy !== 'object' || legacy === null || Array.isArray(legacy)) throw new Error(unrecognized)
    if (legacy.dshDesktopAppId !== undefined && legacy.dshDesktopAppId !== CUSTOM_APP_ID) throw new Error(unrecognized)
    if (!hasCustomBuild(resources)) {
      if (legacy.dshDesktopProductFlavor !== 'ds-harness') throw new Error(unrecognized)
      return
    }
    if (legacy.dshDesktopProductFlavor !== undefined && legacy.dshDesktopProductFlavor !== 'ds-harness') throw new Error(unrecognized)
  } else if (!isCustomDesktop(manifest, resources)) throw new Error(unrecognized)
  const validDisplayName = plist.CFBundleDisplayName === DISPLAY_NAME
    || (role === 'existing installation' && plist.CFBundleDisplayName === PRODUCT_NAME)
  const validBundleName = plist.CFBundleName === DISPLAY_NAME
    || (role === 'existing installation' && plist.CFBundleName === PRODUCT_NAME)
  if (
    (role !== 'existing installation' && plist.CFBundleExecutable !== DISPLAY_NAME)
    || !validDisplayName
    || !validBundleName
  ) throw new Error(unrecognized)
}

function verifySignature(path: string): void {
  execFileSync('codesign', ['--verify', '--deep', '--strict', path], { stdio: 'inherit' })
}

function main(): void {
  if (process.platform !== 'darwin') throw new Error('DS Harness install: macOS only')
  if (lstatSync(legacyDestination, { throwIfNoEntry: false }) !== undefined) {
    throw new Error(`DS Harness install: found the old application path ${legacyDestination}. Move that installation out of /Applications before installing to ${destination}.`)
  }
  assertVerifiedCustomBundle(source, 'source')
  verifySignature(source)

  // The exclusive staging directory serializes installs on the destination volume.
  mkdirSync(stagingDirectory, { mode: 0o700 })
  const runtime = join(staging, 'Contents', 'Resources', 'runtime', 'primary-runtime')
  let protectedRuntime = false
  let backedUp = false
  try {
    const upgrading = lstatSync(destination, { throwIfNoEntry: false }) !== undefined
    if (upgrading) {
      assertVerifiedCustomBundle(destination, 'existing installation')
      if (lstatSync(backup, { throwIfNoEntry: false }) !== undefined) {
        throw new Error(`DS Harness install: rollback path already exists at ${backup}`)
      }
    }
    // Electron's versioned framework symlinks are part of the signed bundle.
    if (process.env.DSH_INSTALL_NO_HFS_COMPRESSION === '1') {
      cpSync(source, staging, {
        recursive: true, preserveTimestamps: true, verbatimSymlinks: true, force: false, errorOnExist: true,
      })
    } else {
      execFileSync('/usr/bin/ditto', ['--hfsCompression', source, staging], { stdio: 'inherit' })
    }
    assertVerifiedCustomBundle(staging, 'staging copy')
    // Python otherwise creates __pycache__ beside modules in the signed payload.
    if (!lstatSync(runtime, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Expected a runtime directory at ${runtime}`)
    protectedRuntime = true
    execFileSync('/bin/chmod', ['-R', '-P', 'a-w', runtime], { stdio: 'inherit' })
    verifySignature(staging)
    if (upgrading) {
      renameSync(destination, backup)
      backedUp = true
    }
    let replaced = false
    try {
      renameSync(staging, destination)
      replaced = true
      verifySignature(destination)
    } catch (installError) {
      try {
        if (replaced) renameSync(destination, staging)
        if (backedUp) renameSync(backup, destination)
      } catch (restoreError) {
        const detail = backedUp ? `The previous application is at ${backup}.` : `Check ${destination}.`
        throw new AggregateError([installError, restoreError],
          `DS Harness install: replacement and rollback failed. ${detail}`)
      }
      throw installError
    }
  } finally {
    try {
      if (protectedRuntime && lstatSync(staging, { throwIfNoEntry: false })?.isDirectory()) {
        execFileSync('/bin/chmod', ['-R', '-P', 'u+w', runtime], { stdio: 'inherit' })
      }
      rmSync(stagingDirectory, { recursive: true, force: true })
    } catch (error) {
      console.warn(`DS Harness install: could not clean staging directory at ${stagingDirectory}`, error)
    }
  }
  console.log(`Installed ${basename(destination)} at ${destination}`)
  if (backedUp) console.log(`Previous installation retained at ${backup}`)
}

main()
