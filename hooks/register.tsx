import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Limit, Reading } from '../types'

const reading = atom({ plugin: 'usage-band', key: 'reading' } as const, null)

const GREEN = '#2e9e5b'
const AMBER = '#d98e00'
const RED = '#d9382e'

// Right-to-left isolate, so a Hebrew label with digits reads in order inside a left-to-right row.
const rtl = (text: string) => `⁧${text}⁩`

const LABELS: Record<string, string> = {
  five_hour: '5 שעות',
  seven_day: 'שבועי',
  seven_day_opus: 'שבועי Opus',
  seven_day_sonnet: 'שבועי Sonnet',
  spend_limit: 'תקרת הוצאה',
}

const ORDER = ['five_hour', 'seven_day']

const rank = (kind: string) => {
  const at = ORDER.indexOf(kind)

  return at === -1 ? ORDER.length : at
}

const tone = (percent: number, amberAt: number, redAt: number) =>
  percent >= redAt ? RED : percent >= amberAt ? AMBER : GREEN

const CELLS = 5

const bar = (percent: number) => {
  const filled = Math.max(0, Math.min(CELLS, Math.round((percent / 100) * CELLS)))

  return { on: '▰'.repeat(filled), off: '▱'.repeat(CELLS - filled) }
}

const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']

// The day of the month of a month's last Sunday (month 0-based).
const lastSunday = (year: number, month: number) => {
  const last = new Date(Date.UTC(year, month + 1, 0))

  return last.getUTCDate() - last.getUTCDay()
}

// Israel's hours ahead of UTC: 3 in summer time, which runs from the Friday before the
// last Sunday of March at 02:00 to the last Sunday of October at 02:00; otherwise 2.
const israelOffset = (ms: number) => {
  const year = new Date(ms).getUTCFullYear()
  const start = Date.UTC(year, 2, lastSunday(year, 2) - 2, 0)
  const end = Date.UTC(year, 9, lastSunday(year, 9) - 1, 23)

  return ms >= start && ms < end ? 3 : 2
}

// Israel's wall clock for a moment, to be read with the getUTC* methods.
const israel = (ms: number) => new Date(ms + israelOffset(ms) * 3600000)

const pad = (n: number) => String(n).padStart(2, '0')

const resetAt = (resetsAt: string | undefined, now: number) => {
  if (!resetsAt) {
    return ''
  }

  const at = Date.parse(resetsAt)

  if (!(at > now)) {
    return ''
  }

  const then = israel(at)
  const today = israel(now)
  const time = `${pad(then.getUTCHours())}:${pad(then.getUTCMinutes())}`
  const isToday = then.getUTCDate() === today.getUTCDate() && then.getUTCMonth() === today.getUTCMonth()

  return isToday ? time : `${DAYS[then.getUTCDay()]} ${time}`
}

const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n))

// Context is compacted at about 400K, so that is the real ceiling, even in a 1M window.
const COMPACT_AT = 400_000

const budget = (window: number) => Math.min(window, COMPACT_AT)

// Tokens used as a share of the budget, not of the whole window; may pass 100.
const contextPercent = (context: Reading['context']) => {
  const used = context.tokens ?? (context.percent === undefined ? undefined : (context.percent / 100) * context.window)

  return used === undefined || !(context.window > 0) ? undefined : (used / budget(context.window)) * 100
}

// The session's permission mode, as a short tag.
const MODES: Record<string, string> = {
  plan: 'PLAN',
  auto: 'AUTO',
  bypassPermissions: 'BYPASS',
  acceptEdits: 'EDITS',
  dontAsk: 'DONT-ASK',
  default: 'ASK',
}

// Draws the band again at the next reset, so a session left open shows the reset on time.
// Armed from the session hooks, never while drawing: a render hook whose calls stay pending is skipped.
let resetTimer: Timer | undefined

async function armReset($: EngineInterface, limits: readonly Limit[]) {
  const now = await $.clock.now()
  const upcoming = limits.map(limit => (limit.resetsAt ? Date.parse(limit.resetsAt) : NaN)).filter(at => at > now)
  resetTimer?.cancel()
  resetTimer = upcoming.length
    ? $.clock.after(Math.min(...upcoming) - now + 1000, () => {
        $.ui.invalidate('ui.render')
        void armReset($, limits)
      })
    : undefined
}

export const register: Register = on => {
  // Which units already raised their toast, so one crossing toasts once.
  const alerted: Record<string, boolean> = {}

  // True the first time a unit is at or past its threshold; armed again once it drops below.
  const crossed = (key: string, percent: number, at: number) => {
    const isNew = percent >= at && !alerted[key]
    alerted[key] = percent >= at

    return isNew
  }

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const usage = await $.session.usage()
    const first: Reading = { context: usage.context, limits: usage.rateLimits }
    await update($, reading, () => first)
    await armReset($, first.limits)

    return result
  })

  on('session.measure', async ($, e, next) => {
    const latest: Reading = { context: e.context, limits: e.rateLimits }
    await update($, reading, () => latest)
    await armReset($, latest.limits)

    const percent = contextPercent(e.context)

    if (percent !== undefined && crossed('context', percent, 80)) {
      $.ui.toast(rtl(`הקשר: ${Math.round(percent)}% מתוך ${tokens(budget(e.context.window))} — כדאי /compact`))
    }

    for (const limit of e.rateLimits) {
      if (crossed(limit.kind, limit.percentUsed, 90)) {
        $.ui.toast(rtl(`${LABELS[limit.kind] ?? limit.kind}: ${Math.round(limit.percentUsed)}%`))
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, reading)
    const { value: modeName } = await $.state.get({ plugin: 'engine', key: 'mode' } as const)

    if (e.props.hasSurvey || (current === null && !modeName)) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    const limits: Limit[] = current === null ? [] : [...current.limits].sort((a, b) => rank(a.kind) - rank(b.kind))
    const percent = current === null ? undefined : contextPercent(current.context)
    const mode = modeName ? (MODES[modeName] ?? modeName.toUpperCase()) : undefined

    // Right to left: the band starts at the right edge, each meter reads label, bar, percent,
    // note from right to left, and its bar fills from the right.
    // `value` null: the reading is stale (its limit has reset since), so no number is shown.
    const meter = (key: string, label: string, value: number | null, color: string, note: string) => {
      const cells = bar(value ?? 0)

      return (
        <Box key={key} gap={1} flexDirection="row-reverse" flexShrink={1} minWidth={0}>
          {/* Word by word, laid out right to left, so "5 שעות" keeps its digit first on any surface. */}
          {/* Nothing here may wrap: where room runs out the note is cut with an ellipsis. */}
          <Box gap={1} flexDirection="row-reverse" flexShrink={0}>
            {label.split(' ').map((word, i) => (
              <Text key={String(i)} dimColor wrap="truncate-end">
                {word}
              </Text>
            ))}
          </Box>
          <Box flexDirection="row-reverse" flexShrink={0}>
            <Text color={color} wrap="truncate-end">
              {cells.on}
            </Text>
            <Text dimColor wrap="truncate-end">
              {cells.off}
            </Text>
          </Box>
          {value === null ? (
            <Text dimColor bold wrap="truncate-end">
              ?
            </Text>
          ) : (
            <Text color={color} bold wrap="truncate-end">
              {Math.round(value)}%
            </Text>
          )}
          {note ? (
            <Box flexShrink={1} minWidth={0} overflow="hidden">
              <Text dimColor wrap="truncate-end">
                {rtl(`(${note})`)}
              </Text>
            </Box>
          ) : null}
        </Box>
      )
    }

    const items = [
      mode ? (
        <Box key="mode" flexShrink={0}>
          <Text size="footnote" weight="semibold">
            {mode}
          </Text>
        </Box>
      ) : null,
      percent === undefined || current === null
          ? null
          : meter(
              'context',
              'הקשר',
              percent,
              tone(percent, 50, 80),
              current.context.tokens === undefined
                ? ''
                : `${tokens(current.context.tokens)}/${tokens(budget(current.context.window))}`,
            ),
      ...limits.map(limit => {
        const label = LABELS[limit.kind] ?? limit.kind
        // The band hears usage only at session start and after each answer: a session left open
        // past a reset still holds the old figure, so show that it has reset instead.
        const at = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN

        if (at <= now) {
          return meter(limit.kind, label, null, GREEN, 'התאפס')
        }

        return meter(
          limit.kind,
          label,
          limit.percentUsed,
          tone(limit.percentUsed, 60, 85),
          // A reset time says nothing while nothing is used.
          Math.round(limit.percentUsed) === 0 ? '' : resetAt(limit.resetsAt, now),
        )
      }),
    ].filter(item => item !== null)

    // One line always, with a thin divider between items so each note stays with its own meter.
    return (
      <Box columnGap={1} flexWrap="nowrap" flexDirection="row-reverse" overflow="hidden">
        {items.flatMap((item, i) =>
          i === 0
            ? [item]
            : [
                <Box key={`divider-${i}`} flexShrink={0}>
                  <Text dimColor>│</Text>
                </Box>,
                item,
              ],
        )}
      </Box>
    )
  })
}
