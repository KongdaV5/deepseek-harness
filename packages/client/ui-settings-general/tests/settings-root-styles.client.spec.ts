/** Settings carrier geometry is independent of contributed launcher markup. */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/SettingsRoot.module.css', import.meta.url), 'utf8')

it('keeps the indicator carrier full-width without inspecting account state', () => {
  expect(css).toMatch(/\.triggerRow\s*\{[^}]*width: 100%;[^}]*margin: 4px 0;/)
  expect(css).not.toContain('data-signed-out')
  expect(css).toMatch(/\.triggerRow\.railRow\s*\{[^}]*width: 36px;/)
})

it('scales the navigation text with the content font size and lets cells grow', () => {
  expect(css).toMatch(/\n\.navTitle\s*\{[^}]*font-size: clamp\(14px, calc\(var\(--dsh-content-font-size, 14px\) \+ 2px\), 22px\);/)
  const cell = /\n\.navCell\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
  expect(cell).toContain('font-size: clamp(12px, var(--dsh-content-font-size, 14px), 20px);')
  expect(cell).toContain('line-height: max(22px, calc(1em + 8px));')
  expect(cell).toContain('min-height: 40px;')
  expect(cell).not.toMatch(/(^|[^-])height: 40px/)
})
