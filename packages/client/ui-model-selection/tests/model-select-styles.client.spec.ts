/** Model selector text follows the Settings content font size; jsdom has no layout, so these read the declarations. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/ModelSelect.module.css', import.meta.url), 'utf8')

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  expect(match, `missing ${selector} rule`).not.toBeNull()
  return match?.[1] ?? ''
}

const SECONDARY = 'font-size: clamp(11px, calc(var(--dsh-content-font-size, 14px) - 1px), 19px);'

describe('model selector font-size axis', () => {
  it('scales the trigger, root cells, and model names one step under the content size', () => {
    expect(rule('.trigger')).toContain(SECONDARY)
    expect(rule('.cell')).toContain(SECONDARY)
    expect(rule('.modelName')).toContain(SECONDARY)
  })

  it('scales the search input and provider headings two and three steps under the content size', () => {
    expect(rule('.searchRow .search input')).toContain('font-size: clamp(11px, calc(var(--dsh-content-font-size, 14px) - 2px), 18px);')
    expect(rule('.groups [data-menu-group-heading]')).toContain('font-size: clamp(10px, calc(var(--dsh-content-font-size, 14px) - 3px), 17px);')
  })

  it('grows line heights with the text and keeps the default leading as the floor', () => {
    expect(rule('.trigger')).toContain('line-height: max(20px, calc(1em + 7px));')
    expect(rule('.modelName')).toContain('line-height: max(18px, calc(1em + 5px));')
  })
})
