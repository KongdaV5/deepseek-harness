/** Native task authority metadata, optional only to readers without the task layer.
 * The V3-to-V4 Session format edge renames legacy V3 task events into these
 * `plugin:` records; current producers write the same records through
 * `appendPluginRecord`. Whole revisions remain authoritative to installed consumers.
 * @module @deepseek-ai/dsh-task-checkpoint/domain
 */

import type { ResultManifest, TaskCheckpoint } from './types.ts'

/** Whole task checkpoint revision carried by a durable Session event. */
export interface TaskCheckpointEventData {
  readonly kind: 'task/checkpoint'
  readonly version: 1
  readonly checkpoint: TaskCheckpoint
}

/** Whole result-manifest revision carried by a durable Session event. */
export interface ResultManifestEventData {
  readonly kind: 'task/result-manifest'
  readonly version: 1
  readonly manifest: ResultManifest
}

declare module '@deepseek-ai/dsh-session/types' {
  /** Record omission preserves conversation history but grants no task continuation authority. */
  interface PluginRecordMap {
    /** Whole task-progress revision; restore preserves identity, completed work and authority. */
    'plugin:task/checkpoint': TaskCheckpointEventData
    /** Whole output revision, separately owned from the task checkpoint referencing it. */
    'plugin:task/result-manifest': ResultManifestEventData
  }
}
