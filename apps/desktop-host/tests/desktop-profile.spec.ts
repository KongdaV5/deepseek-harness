import { expect, it } from 'vitest'
import { desktopProfileName } from '../src/desktop-profile.ts'

it('keeps the default Desktop profile and accepts the Custom launcher directory', () => {
  expect(desktopProfileName(undefined, '/profiles/desktop')).toBe('desktop')
  expect(desktopProfileName('desktop', '/profiles/desktop')).toBe('desktop')
  expect(desktopProfileName('desktop-custom', '/profiles/desktop-custom')).toBe('desktop-custom')
})

it('rejects unsupported names and mismatched Custom directories', () => {
  expect(() => desktopProfileName('web', '/profiles/web')).toThrow('Unsupported Desktop profile')
  expect(() => desktopProfileName('desktop-custom', '/profiles/desktop')).toThrow('Custom profile directory')
})
