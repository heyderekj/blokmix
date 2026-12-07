import { guessBrief, type Goal } from '../brief'
import { splitLines } from './pour'

export interface StartAction {
  label: string
  goal: Goal
  url?: string
}

/** Keep the first action for each goal, preferring one the visitor can actually follow. */
export function preferredStartActions(actions: readonly StartAction[]): StartAction[] {
  const preferred = new Map<Goal, StartAction>()
  for (const action of actions) {
    const previous = preferred.get(action.goal)
    if (!previous || (!previous.url && action.url)) preferred.set(action.goal, action)
  }
  return [...preferred.values()]
}

const ACTION = /^(?:book|reserve|request|schedule|see|browse|view|explore|join|subscribe|shop|order|buy|get|donate|call|contact|email|inquire|enquire|sign up)\b/i
const MARKDOWN_LINK = /^\[([^\]\n]+)\]\((https?:\/\/[^\s]+)\)$/i

const WEEKDAYS: Record<string, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
}
const AUDIENCE = /^(?:beginners|first[- ]timers|all levels|families|adults|kids|children)$/i

/** Expand unmistakable workshop-style shorthand while leaving prose and titles verbatim. */
function polishNote(line: string): string[] {
  const parts = line.split(/\s+\/\s+/)
  if (parts.length < 3) return [line]
  const topic = parts[0].trim()
  const details = parts.slice(1).map((part) => part.trim())
  const audience = details.find((part) => AUDIENCE.test(part))
  if (!audience || !details.some((part) => splitLines(part)[0]?.sure === 'price') || !topic || /[.!?:#]/.test(topic)) return [line]
  const title = topic.replace(/^(mon|tue|wed|thu|fri|sat|sun)\b/i, (day) => WEEKDAYS[day.toLowerCase()])
  const heading = title.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase())
  return [`${heading} for ${audience.toLowerCase()}`, ...details.filter((part) => part !== audience).map((part) => /^email me to book$/i.test(part) ? 'Email to book' : part)]
}

/** Read standalone calls to action. URLs stay with their labels when the copy is placed. */
export function startMaterial(source: string): { text: string; actions: StartAction[]; name?: string } {
  const name = /^#\s+([^\n]{1,48})(?:\r?\n|$)/.exec(source.trim())?.[1].trim()
  const actions: StartAction[] = []
  const text = source.split(/\r?\n/).flatMap(polishNote).map((line) => {
    const clean = line.trim().replace(/^[-*]\s+/, '')
    const link = MARKDOWN_LINK.exec(clean)
    const label = link?.[1] ?? clean
    if (label.length > 100 || !ACTION.test(label)) return line
    const goals = guessBrief(label).goals ?? []
    const goal = goals.includes('calls') && goals.includes('bookings') ? 'calls' : goals[0]
    if (!goal) return line

    let url: string | undefined
    if (link) {
      try {
        url = new URL(link[2]).href
      } catch {
        return line
      }
    }
    if (!actions.some((a) => a.label === label && a.url === url)) actions.push({ label, goal, ...(url ? { url } : {}) })
    return url ? label : line
  }).join('\n')
  return { text, actions, name }
}
