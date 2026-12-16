import { execFileSync } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { extractFile } = vi.hoisted(() => ({ extractFile: vi.fn() }))

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('node:fs', () => ({
  cpSync: vi.fn(), lstatSync: vi.fn(), mkdirSync: vi.fn(),
  readFileSync: vi.fn(), renameSync: vi.fn(), rmSync: vi.fn(),
}))
vi.mock('node:module', () => ({
  createRequire: () => Object.assign(() => ({ extractFile }), { resolve: () => 'mock-builder' }),
}))

const source = join(import.meta.dirname, '..', '.desktop-build', 'targets', 'mac-arm64', 'custom-artifacts', 'mac-arm64', 'DeepSeek Harness.app')
const destination = '/Applications/DeepSeek Harness.app'
const oldDestination = '/Applications/DS Harness.app'
const stagingDirectory = '/Applications/.DS Harness.install'
const staging = join(stagingDirectory, 'DeepSeek Harness.app')
const backup = `/Applications/.DS Harness.rollback-${process.pid}.app`
const resource = (bundle: string, entry: string): string => join(bundle, 'Contents', 'Resources', entry)
const customBuild = JSON.stringify({
  schemaVersion: 1, buildFlavor: 'custom', product: 'DS Harness', productName: 'DS Harness',
})
const legacyManifest = JSON.stringify({ dshDesktopProductFlavor: 'ds-harness' })
const plist = {
  CFBundleIdentifier: 'dev.dsh.desktop.custom',
  CFBundleExecutable: 'DeepSeek Harness',
  CFBundleDisplayName: 'DeepSeek Harness',
  CFBundleName: 'DeepSeek Harness',
}

const files = new Map<string, string>()
const bundles = new Map<string, string>()
const renameFailures = new Map<string, Error>()
let installedBundleId: string
let failDitto: boolean
let invalidSignature: string | undefined

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubGlobal('process', { ...process, platform: 'darwin', env: { ...process.env, DSH_INSTALL_NO_HFS_COMPRESSION: '0' } })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  files.clear()
  bundles.clear()
  renameFailures.clear()
  failDitto = false
  invalidSignature = undefined
  installedBundleId = plist.CFBundleIdentifier
  files.set(resource(source, 'custom-build.json'), customBuild)
  files.set(resource(source, 'app.asar'), '')
  extractFile.mockImplementation((archive: string) => Buffer.from(archive === resource(destination, 'app.asar')
    ? legacyManifest : JSON.stringify({ dshDesktopProductFlavor: 'ds-harness', dshDesktopAppId: plist.CFBundleIdentifier })))
  files.set(resource(destination, 'app/package.json'), legacyManifest)
  bundles.set(source, 'new')
  bundles.set(destination, 'previous')
  vi.mocked(lstatSync).mockImplementation((path) => {
    const key = String(path)
    if (!bundles.has(key) && !files.has(key)) return undefined
    return { isDirectory: () => bundles.has(key), isFile: () => files.has(key) } as ReturnType<typeof lstatSync>
  })
  vi.mocked(readFileSync).mockImplementation((path) => {
    const contents = files.get(String(path))
    if (contents === undefined) throw new Error(`Unexpected read of ${String(path)}`)
    return contents
  })
  function copyBundle(): void {
    bundles.set(resource(staging, 'runtime/primary-runtime'), 'runtime')
    bundles.set(staging, 'new')
    files.set(resource(staging, 'app.asar'), '')
    files.set(resource(staging, 'custom-build.json'), customBuild)
  }
  vi.mocked(execFileSync).mockImplementation((command, args) => {
    if (command === '/usr/bin/ditto') {
      if (failDitto) throw new Error('ditto failed')
      copyBundle()
      return ''
    }
    if (command === '/bin/chmod') return ''
    if (command === 'codesign' && args?.at(-1) === invalidSignature) throw new Error('invalid staged signature')
    if (command === 'codesign') return ''
    if (command !== 'plutil') throw new Error(`Unexpected command ${command}`)
    return JSON.stringify(args?.at(-1) === join(destination, 'Contents', 'Info.plist')
      ? { ...plist, CFBundleIdentifier: installedBundleId, CFBundleExecutable: 'DS Harness' }
      : plist)
  })
  vi.mocked(cpSync).mockImplementation(copyBundle)
  vi.mocked(renameSync).mockImplementation((from, to) => {
    const origin = String(from)
    const target = String(to)
    const failure = renameFailures.get(origin)
    if (failure !== undefined) throw failure
    const bundle = bundles.get(origin)
    if (bundle === undefined || bundles.has(target)) throw new Error(`Unexpected rename from ${origin} to ${target}`)
    bundles.delete(origin)
    bundles.set(target, bundle)
  })
  vi.mocked(rmSync).mockImplementation((path) => {
    if (path !== stagingDirectory) throw new Error(`Unexpected cleanup of ${String(path)}`)
    bundles.delete(staging)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Custom macOS installer', () => {
  it('installs a verified source without creating a backup on first install', async () => {
    bundles.delete(destination)
    await import('../scripts/install-custom.ts')
    expect(bundles.get(destination)).toBe('new')
    expect(renameSync).toHaveBeenCalledOnce()
    expect(cpSync).not.toHaveBeenCalled()
    expect(execFileSync).toHaveBeenCalledWith('/usr/bin/ditto', ['--hfsCompression', source, staging], { stdio: 'inherit' })
    expect(execFileSync).toHaveBeenCalledWith('/bin/chmod', ['-R', '-P', 'a-w', resource(staging, 'runtime/primary-runtime')], { stdio: 'inherit' })
    expect(execFileSync).toHaveBeenLastCalledWith('codesign', ['--verify', '--deep', '--strict', destination], { stdio: 'inherit' })
  })

  it('uses ordinary copying when compression is disabled', async () => {
    process.env.DSH_INSTALL_NO_HFS_COMPRESSION = '1'
    await import('../scripts/install-custom.ts')
    expect(cpSync).toHaveBeenCalledWith(source, staging, expect.objectContaining({ verbatimSymlinks: true }))
    expect(vi.mocked(execFileSync).mock.calls.some(([command]) => command === '/usr/bin/ditto')).toBe(false)
  })

  it('restores the backup when the installed signature fails', async () => {
    invalidSignature = destination
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(/invalid staged signature/u)
    expect(bundles.get(destination)).toBe('previous')
    expect(renameSync).toHaveBeenNthCalledWith(3, destination, staging)
    expect(renameSync).toHaveBeenNthCalledWith(4, backup, destination)
  })

  it('stops before replacement when ditto fails', async () => {
    failDitto = true
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow('ditto failed')
    expect(cpSync).not.toHaveBeenCalled()
    expect(renameSync).not.toHaveBeenCalled()
    expect(bundles.get(destination)).toBe('previous')
  })

  it('withdraws an invalid first installation without a backup', async () => {
    bundles.delete(destination)
    invalidSignature = destination
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(/invalid staged signature/u)
    expect(bundles.has(destination)).toBe(false)
    expect(bundles.has(backup)).toBe(false)
  })

  it('rejects a source without an ASAR even with valid metadata', async () => {
    files.delete(resource(source, 'app.asar'))
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(/regular archive/u)
    expect(mkdirSync).not.toHaveBeenCalled()
  })

  it('rejects a mismatched source manifest before staging', async () => {
    extractFile.mockReturnValueOnce(Buffer.from('{"dshDesktopAppId":"com.deepseek.harness"}'))
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(/inconsistent Custom/u)
    expect(mkdirSync).not.toHaveBeenCalled()
  })

  it('keeps the installed bundle in place if the staged signature fails', async () => {
    invalidSignature = staging
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(/invalid staged signature/u)
    expect(renameSync).not.toHaveBeenCalled()
  })

  it.each(['app/package.json', 'app.asar'])('upgrades a legacy Custom bundle identified by %s', async (entry) => {
    if (entry === 'app.asar') {
      files.delete(resource(destination, 'app/package.json'))
      files.set(resource(destination, entry), '')
    }

    await import('../scripts/install-custom.ts')

    expect(bundles.get(destination)).toBe('new')
    expect(bundles.get(backup)).toBe('previous')
    expect(renameSync).toHaveBeenNthCalledWith(1, destination, backup)
    expect(renameSync).toHaveBeenNthCalledWith(2, staging, destination)
    if (entry === 'app.asar') expect(extractFile).toHaveBeenCalledWith(resource(destination, entry), 'package.json')
    expect(execFileSync).toHaveBeenCalledWith('codesign', ['--verify', '--deep', '--strict', staging], { stdio: 'inherit' })
    expect(rmSync).toHaveBeenCalledWith(stagingDirectory, { recursive: true, force: true })
  })

  it.each([
    ['another Bundle ID', 'com.example.desktop', legacyManifest],
    ['another product flavor', plist.CFBundleIdentifier, '{"dshDesktopProductFlavor":"desktop"}'],
  ])('refuses to upgrade an installation with %s', async (_reason, bundleId, manifest) => {
    installedBundleId = bundleId
    files.set(resource(destination, 'app/package.json'), manifest)
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(`unrecognized existing installation at ${destination}`)
    expect(bundles.get(destination)).toBe('previous')
    expect(cpSync).not.toHaveBeenCalled()
    expect(renameSync).not.toHaveBeenCalled()
  })

  it('reports the legacy application path before opening the staging directory', async () => {
    bundles.delete(destination)
    bundles.set(oldDestination, 'previous')
    await expect(import('../scripts/install-custom.ts')).rejects.toThrow(`found the old application path ${oldDestination}`)
    expect(mkdirSync).not.toHaveBeenCalled()
  })

  it('cleans its partially copied bundle if copying fails', async () => {
    process.env.DSH_INSTALL_NO_HFS_COMPRESSION = '1'
    const copyError = new Error('copy failed')
    vi.mocked(cpSync).mockImplementationOnce(() => {
      bundles.set(staging, 'partial')
      throw copyError
    })
    await expect(import('../scripts/install-custom.ts')).rejects.toBe(copyError)
    expect(bundles.has(staging)).toBe(false)
    expect(bundles.get(destination)).toBe('previous')
    expect(renameSync).not.toHaveBeenCalled()
  })

  it('restores the previous installation if renaming the staged bundle fails', async () => {
    const renameError = new Error('replacement rename failed')
    renameFailures.set(staging, renameError)
    await expect(import('../scripts/install-custom.ts')).rejects.toBe(renameError)
    expect(renameSync).toHaveBeenNthCalledWith(3, backup, destination)
    expect(bundles.get(destination)).toBe('previous')
    expect(bundles.has(backup)).toBe(false)
    expect(bundles.has(staging)).toBe(false)
  })

  it('retains the backup and reports its path if both renames fail', async () => {
    const renameError = new Error('replacement rename failed')
    const restoreError = new Error('rollback rename failed')
    renameFailures.set(staging, renameError)
    renameFailures.set(backup, restoreError)
    await expect(import('../scripts/install-custom.ts')).rejects.toMatchObject({
      message: `DS Harness install: replacement and rollback failed. The previous application is at ${backup}.`,
      errors: [renameError, restoreError],
    })
    expect(bundles.get(backup)).toBe('previous')
    expect(bundles.has(staging)).toBe(false)
  })

  it('reports cleanup failure without hiding a failed replacement and rollback', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const cleanupError = new Error('staging cleanup failed')
    const renameError = new Error('replacement rename failed')
    const restoreError = new Error('rollback rename failed')
    vi.mocked(rmSync).mockImplementationOnce(() => { throw cleanupError })
    renameFailures.set(staging, renameError)
    renameFailures.set(backup, restoreError)
    await expect(import('../scripts/install-custom.ts')).rejects.toMatchObject({
      errors: [renameError, restoreError],
    })
    expect(warn).toHaveBeenCalledWith(
      `DS Harness install: could not clean staging directory at ${stagingDirectory}`, cleanupError)
    expect(bundles.get(backup)).toBe('previous')
  })
})
