// The guided start's one box: what you type or paste becomes three starts. A sentence
// describes the site (Jev picks the kind, the sections and the looks); pasted copy is
// placed word for word (a page from your words, in three arrangements). Both come back
// measured, like every start.

import type { GuideState, Kind, ProjectContent, SectionType, Slot } from '@/core/types'
import { DEFAULT_KEEP, type BlockEdit } from '@/core/types'
import { navForStart } from '@/core/startNav'
import { chromeFor, contentFor, guideFor, RECIPES, type StartCandidate, type StartInput } from '@/core/start'
import { describeRequest, readDescribe, sectionsFor, sureGoals, textMode, type Look, type TextMode } from '@/core/jev/describe'
import { MAIN_ACTION_FIELDS, briefFromKind, guessBrief } from '@/core/brief'
import type { HeardBrief } from '@/core/startFlow'
import { describeSections, pageSections } from '@/core/jev/pageFromWords'
import { preferredStartActions, startMaterial, type StartAction } from '@/core/jev/startMaterial'
import { makeSection, type Recipe } from '@/core/iterations'
import { mapSlots, siteFromSlots } from '@/core/site'
import { skinList, WIREFRAME } from '@/core/skins'
import { library, slotClip } from '@/data/library'
import { askJev } from './jev'
import { scoreStart, scoredStarts, type ScoredStart } from './start'
import { paragraphPlan, planPage, wordsPage, type PagePlan, type WordsPage } from '@/state/jevPage'

/** What Jev heard in the box (and, for the guided start, what the site is: format, industry, goals). */
export interface Heard extends HeardBrief {
  mode: TextMode
  /** The kind when Jev is sure; otherwise the chip waits for you. */
  kind: Kind | null
  /** Every kind, likeliest first. */
  kinds: Kind[]
  /** Home's sections: the kind's page as the description changes it, or the page your words make. */
  sections: SectionType[]
  /** Looks (skin ids) that fit a description, best first. */
  looks: string[]
  /** Pasted copy: the read, how many lines land and how many wait to be placed. */
  plan?: PagePlan
  actions?: StartAction[]
  name?: string
  lines?: number
  placed?: number
  waiting?: number
}

/** The looks Jev may pick from: every skin but the raw Wireframe. */
export const looksOnOffer = (): Look[] =>
  skinList()
    .filter((s) => s.id !== WIREFRAME)
    .map((s) => ({ id: s.id, name: s.name, words: s.words }))

/** Read a description with Jev, or place supplied copy using its headings and paragraphs when Jev is unavailable. */
export async function hearStart(text: string, fallbackKind: Kind = 'studio', mode = textMode(text)): Promise<Heard | null> {
  const t = text.trim()
  if (!t) return null
  if (mode === 'paste') {
    const material = startMaterial(t)
    const suggested = await planPage(material.text)
    const plan = suggested ?? paragraphPlan(material.text)
    const kind = plan.read.kind
    const made = wordsPage(plan, 1, contentFor({ kind: kind ?? fallbackKind, name: '' }), (i) => `preview${i}`)
    const b = briefFromKind(kind ?? undefined)
    const guess = guessBrief(t)
    return {
      mode,
      jev: !!suggested,
      kind,
      kinds: kind ? [kind] : [],
      sections: made.types,
      want: {},
      looks: [],
      format: b.format ?? guess.format ?? null,
      formats: [],
      industry: guess.industry ?? b.industry ?? null,
      industries: [],
      goals: guess.goals ?? [],
      plan,
      actions: material.actions,
      name: material.name,
      lines: plan.lines.length,
      placed: made.placed,
      waiting: made.tray.length,
    }
  }
  if (t.length < 3) return null
  const res = await askJev(describeRequest(t, looksOnOffer()), { timeoutMs: 6000 })
  const read = readDescribe(res)
  if (!read) return null
  const kind = read.kind ?? read.kinds[0]?.kind ?? fallbackKind
  return {
    mode,
    jev: true,
    kind: read.kind,
    kinds: read.kinds.map((k) => k.kind),
    sections: sectionsFor(kind, read.want),
    want: read.want,
    looks: read.looks,
    format: read.format,
    formats: read.formats,
    industry: read.industry,
    industries: read.industries,
    goals: sureGoals(read),
  }
}

/** A described start's sections for a kind you picked yourself: the kind's page, as the description changed it. */
export const sectionsForKind = (kind: Kind, heard: Heard | null) => (heard?.mode === 'describe' && heard.kind === kind ? heard.sections : RECIPES[kind].home)

const chromeSlot = (id: string, clipId: string): Slot => ({ id, type: library.clips[clipId].type, clipId, locked: false, keep: { ...DEFAULT_KEEP } })

function wordsStart(input: StartInput, made: WordsPage, content: ProjectContent, guide: GuideState, arrangement: number, firstDraft = false): StartCandidate {
  const chrome = chromeFor(library, arrangement - 1, input.seed)
  if (firstDraft) chrome.footer = 'footer.layout-minimal'
  const slots = [chrome.nav ? chromeSlot(`w${arrangement}nav`, chrome.nav) : null, ...made.slots, chrome.footer ? chromeSlot(`w${arrangement}footer`, chrome.footer) : null].filter((s): s is Slot => !!s)
  return {
    id: `words${arrangement}`,
    label: library.clips[made.slots.find((x) => x.type === 'hero')?.clipId ?? '']?.title ?? describeSections(made.types),
    from: 'words',
    ...navForStart(siteFromSlots(slots), made.tray.length ? { ...content, tray: made.tray } : content, library, firstDraft ? (slot) => slot.words?.heading : undefined),
    guide,
    shelves: { plain: slots.length, real: 0 },
  }
}

/** Your words in distinct whole-page arrangements, for callers requesting alternatives. */
export function wordsCandidates(input: StartInput, plan: PagePlan): StartCandidate[] {
  const guide = guideFor(input)
  const content = contentFor(input)
  const out: StartCandidate[] = []
  const seen = new Set<string>()
  for (const a of [1, 2, 3] as const) {
    const made = wordsPage(plan, a, content, (i) => `w${a}s${i}`)
    const sig = made.slots.map((s) => s.clipId).join()
    if (seen.has(sig)) continue
    seen.add(sig)
    out.push(wordsStart(input, made, content, guide, a))
  }
  return out
}

/** Photo spans by count. Each row fills the 12-column grid. */
const PHOTO_SPANS: Record<number, number[]> = {
  1: [12],
  2: [6, 6],
  3: [6, 3, 3],
  4: [6, 6, 6, 6],
  5: [4, 4, 4, 6, 6],
  6: [6, 3, 3, 4, 4, 4],
}
export const START_PHOTO_LIMIT = 6

function photoSection(photos: readonly string[], heading: string): Slot {
  const spans = PHOTO_SPANS[photos.length]
  const recipe: Recipe = {
    title: 'Photos',
    type: 'gallery',
    layout: { grid: [{ kind: 'heading', field: 'heading', span: 12 }, ...photos.map((_, i) => ({ kind: 'image' as const, media: `photo${i + 1}`, span: spans[i] }))] },
    controls: [],
  }
  const section = makeSection(recipe, 'wordsStartPhotos', library, { heading })
  const edits = Object.fromEntries(slotClip(section).blocks.filter((b) => b.kind === 'image').map((b, i): [string, BlockEdit] => [b.id, { media: { source: 'upload', asset: photos[i] } }]))
  return { ...section, edits: { [section.clipId]: edits } }
}

interface FirstWordsOptions {
  actions?: StartAction[]
  guide?: GuideState
  photos?: readonly string[]
}

/** One editable draft in the active theme, with the section supporting its primary action near the top. */
export function firstWordsDraft(input: StartInput, plan: PagePlan, { actions = [], guide = guideFor(input), photos = [] }: FirstWordsOptions = {}): StartCandidate {
  const content = contentFor(input)
  const made = wordsPage(plan, 1, content, (i) => `w1s${i}`)
  const goal = input.brief?.goals?.[0]
  const preferred = preferredStartActions(actions)
  const main = preferred.find((action) => action.goal === goal) ?? (!goal && preferred.length === 1 ? preferred[0] : undefined)
  let photoIndex = made.slots.findIndex((s) => s.type === 'hero') + 1
  if (main) {
    const sections = pageSections(plan.read)
    const match = sections.findIndex((s) => s.type !== 'hero' && s.chunk?.lines.some((l) => l.text === main.label))
    if (match > photoIndex) made.slots.splice(photoIndex, 0, ...made.slots.splice(match, 1))
    if (match >= 0) photoIndex++
  }
  if (photos.length) {
    const selected = photos.slice(0, START_PHOTO_LIMIT)
    made.slots.splice(photoIndex, 0, photoSection(selected, goal === 'showWork' ? 'Selected work' : 'Photos'))
  }
  const start = wordsStart(input, made, content, guide, 1, true)
  const linked = new Set<StartAction>()
  const site = mapSlots(start.site, (slot) => {
    const clip = slotClip(slot)
    const words = { ...slot.words }
    const edits = { ...slot.edits?.[clip.id] }
    let changed = false
    const primaryField = MAIN_ACTION_FIELDS.find(([type]) => type === slot.type)?.[1]
    for (const b of clip.blocks) {
      if (slot.type === 'footer' && (b.kind === 'list' || b.field === 'ctaHeading' || (b.field === primaryField && !main?.url))) {
        edits[b.id] = { ...edits[b.id], hidden: true }
        changed = true
      }
      if (!b.linkable || !b.field) continue
      const own = words[b.field]
      const suited = main?.url && b.field === primaryField && (!own || own === main.label) ? main : undefined
      const action = suited ?? actions.find((a) => a.label === own && a.url)
      if (!action?.url) continue
      words[b.field] = action.label
      const { hidden: _, ...existing } = edits[b.id] ?? {}
      edits[b.id] = { ...existing, link: { to: 'url', url: action.url } }
      linked.add(action)
      changed = true
    }
    return changed ? { ...slot, words, edits: { ...slot.edits, [clip.id]: edits } } : slot
  })
  // A link may have landed as plain text. Keep the full original link available in the tray in that case.
  const tray = (start.content.tray ?? []).filter((line) => !actions.some((a) => a.url && a.label === line.text))
  actions.forEach((action, index) => {
    if (action.url && !linked.has(action)) {
      tray.push({ id: `start-link-${index}`, text: `[${action.label}](${action.url})`, homes: [] })
    }
  })
  return { ...start, site, content: { ...start.content, tray } }
}

/** Three starts from the box, measured, best first. */
export async function startsFromText(input: StartInput, heard: Heard): Promise<ScoredStart[]> {
  if (heard.mode === 'describe' || !heard.plan) return scoredStarts({ ...input, sections: input.sections ?? sectionsForKind(input.kind, heard) })
  const candidates = wordsCandidates(input, heard.plan)
  const scored: ScoredStart[] = await Promise.all(candidates.map(async (c) => ({ ...c, score: await scoreStart(c) })))
  return scored.map((c, i) => ({ c, i })).sort((a, b) => b.c.score.score - a.c.score.score || a.i - b.i).map(({ c }) => c)
}
