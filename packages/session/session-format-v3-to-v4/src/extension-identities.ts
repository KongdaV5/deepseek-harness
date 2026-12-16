/** Fixed V3 event vocabulary and namespaced historical opaque events. */

import { isSessionFormatJsonObject, SessionFormatError } from '@deepseek-ai/dsh-session-format'
import type { SessionFormatEvent } from '@deepseek-ai/dsh-session-format'

const customFields = new Map([
  ['codex/subscription-state', 'state'],
  ['task/checkpoint', 'checkpoint'],
  ['task/result-manifest', 'manifest'],
])

/**
 * Reject malformed metadata before recoverable tail handling.
 * @param row - historical event or physical V4 row.
 * @returns the plugin record identity for recognized metadata.
 */
export function validateCustomRecord(row: Readonly<Record<string, unknown>>): string | undefined {
  const type = row['type']
  if (typeof type !== 'string') return undefined
  const qualified = type.startsWith('plugin:')
  if (qualified && row['ignorable'] === true) return undefined
  const name = qualified ? type.slice(7) : type
  const field = customFields.get(name)
  if (field === undefined) return undefined
  const data = row['data']
  if (row['surfaceOp'] !== undefined || row['sourceEventSeqs'] !== undefined
    || !isSessionFormatJsonObject(data) || !isSessionFormatJsonObject(data[field])) {
    throw new SessionFormatError(`invalid Custom metadata for ${type}`)
  }
  return `plugin:${name}`
}

/**
 * Retain historical non-message metadata as V4 plugin records.
 * @param event - decoded event with current coordinates.
 * @returns a namespaced record or the unchanged event.
 */
export function customRecord(event: SessionFormatEvent): SessionFormatEvent {
  const type = validateCustomRecord(event)
  return type === undefined ? event : { ...event, type, ignorable: true }
}

// This historical list must not inherit additions or removals from the current Session event list.
/* jscpd:ignore-start */
/** First-party event names understood by the released V3 reader, independent of the installed writer. */
export const RELEASED_V3_EVENT_TYPES: ReadonlySet<string> = new Set([
  'agent-preset/selected',
  'agent/inbox/spliced',
  'approval/asked',
  'approval/decided',
  'approval/policy',
  'assistant/attempt',
  'assistant/message',
  ...customFields.keys(),
  'command/done',
  'command/run',
  'compaction/end',
  'compaction/prune',
  'compaction/start',
  'compaction/summary',
  'deliverables/presented',
  'feedback/message-delete',
  'feedback/message-put',
  'feedback/record',
  'goal/change',
  'hook/invoked',
  'hook/result',
  'image/offload',
  'llm/retry',
  'llm/retry-started',
  'model/selection',
  'permission/preset',
  'plan/mode',
  'request/context',
  'request/header',
  'sandbox/mode',
  'schedule/change',
  'session-log-deepseek/delivery-accepted',
  'session/end-seed',
  'session/title',
  'session/title-llm-request',
  'step/end',
  'step/start',
  'subagent/catalog',
  'subagent/descriptor',
  'subagent/model-selection-policy',
  'system/message',
  'team/member',
  'team/message/delivered',
  'team/message/queued',
  'team/task',
  'todo/write',
  'tool-workflow/agent-end',
  'tool-workflow/agent-start',
  'tool-workflow/run-end',
  'tool-workflow/run-start',
  'tool/call',
  'tool/ptc-dispatch',
  'tool/ptc-dispatch-start',
  'tool/result',
  'turn/end',
  'turn/start',
  'user/message',
  'web/deepseek-search-llm-request',
  'workspace/changes',
])
/* jscpd:ignore-end */

/**
 * Keep unknown ignorable events opaque after header promotion.
 * @param event - original V3 event; this incoming identity conversion is applied once.
 * @returns the same event or an ignorable namespaced event retaining its payload and coordinates.
 */
export function namespaceV3OpaqueEvent(event: SessionFormatEvent): SessionFormatEvent {
  return event['ignorable'] === true && !RELEASED_V3_EVENT_TYPES.has(event.type)
    ? { ...event, type: `plugin:${event.type}`, ignorable: true }
    : event
}
