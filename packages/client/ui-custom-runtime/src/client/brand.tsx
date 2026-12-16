/** Product name occupant for the sidebar brand-name slot. */
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CopyKey } from './locales.ts'
import css from './brand.module.css'
/** Locale lookup bound to the Custom runtime namespace. */
export interface BrandNameInjected {
  t: (key: CopyKey) => string
}
/** Render the product name without build identity or version decorations.
 * @param props - Bound locale lookup.
 * @returns The sidebar product name.
 */
export function BrandName({ t }: InjectFace<BrandNameInjected>) {
  return <span className={css.name}>{t('brandName')}</span>
}
