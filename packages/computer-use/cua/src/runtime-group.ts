/** Native Computer Use rows owned by the active profile. */
import { DesktopSafety } from './desktop-safety.ts'
import { Inject, type Context } from '@deepseek-ai/cordis'
import { Group, type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'

/** Keep platform and permission overrides on their original row IDs. An independent frame consumer can
 * remove the frame receiver's cuaEnabled requirement to keep that row mounted while Computer Use is off.
 */
export default class ComputerUseGroup extends Group {
  private enabled = false

  constructor(ctx: Context, rows: EntryOptions[]) {
    super(ctx, rows)
    const safety = new DesktopSafety(ctx)
    ctx.provide('cuaDesktopSafety', safety)
    ctx.inject(['cuaEnabled'], async (scope) => {
      scope.effect(() => async () => {
        this.enabled = false
        await this.update(this.config)
      })
      safety.listen(scope)
      this.enabled = true
      await this.update(this.config)
    })
  }

  /** Reconcile the rows available in the current profile.
   * @param rows Composed entries with platform conditions and profile overrides.
   * @returns Completion of Loader reconciliation.
   */
  override update(rows: EntryOptions[]): Promise<void> {
    this.config = rows
    if (this.enabled) return super.update(rows)
    return super.update(rows.filter(row => !Object.hasOwn(Inject.resolve(row.inject), 'cuaEnabled')))
  }

  override stop(): void {
    this.config = []
    super.stop()
  }
}
