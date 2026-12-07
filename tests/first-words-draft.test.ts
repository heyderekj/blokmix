import { describe, expect, it } from 'vitest'
import type { Goal } from '@/core/brief'
import { startMaterial } from '@/core/jev/startMaterial'
import { allSlots } from '@/core/site'
import { slotClip } from '@/data/library'
import { firstWordsDraft } from '@/lib/startFromText'
import { paragraphPlan } from '@/state/jevPage'

const COPY = `# Kiln House
Clay for everyday rituals.

## Commissions
We make vessels to order.
[Request a commission](https://example.com/commissions)

## Workshops
Try the wheel for an afternoon.
Email to book
[Book a class](https://example.com/classes)`

describe('the first draft from pasted words', () => {
  it('expands structured shorthand and leaves prose untouched', () => {
    const material = startMaterial('Clay for everyday rituals.\n\nSat pottery class / beginners / $85 / email me to book')
    expect(material.text).toBe('Clay for everyday rituals.\n\nSaturday pottery class for beginners\n$85\nEmail to book')
    expect(material.actions).toEqual([{ label: 'Email to book', goal: 'bookings' }])
  })

  it('reads distinct actions and keeps the finished wording', () => {
    const material = startMaterial(COPY)
    expect(material.name).toBe('Kiln House')
    expect(material.actions).toEqual([
      { label: 'Request a commission', goal: 'hire', url: 'https://example.com/commissions' },
      { label: 'Email to book', goal: 'bookings' },
      { label: 'Book a class', goal: 'bookings', url: 'https://example.com/classes' },
    ])
    expect(material.text).toContain('Clay for everyday rituals.')
    expect(material.text).toContain('We make vessels to order.')
  })

  it('arranges all six supplied photos in the editable grid without sample photo blocks', () => {
    const photos = Array.from({ length: 6 }, (_, i) => `img_${String(i).padStart(8, '0')}`)
    const start = firstWordsDraft({ kind: 'studio', name: 'Kiln House' }, paragraphPlan('Kiln House\nClay for everyday rituals.'), { photos })
    const gallery = start.site.pages[0].slots.find((slot) => slot.type === 'gallery')!
    const blocks = slotClip(gallery).blocks.filter((block) => block.kind === 'image')
    expect(blocks.map((block) => block.gridSpan)).toEqual([6, 3, 3, 4, 4, 4])
    expect(blocks.map((block) => gallery.edits?.[gallery.clipId][block.id].media?.asset)).toEqual(photos)
    expect(gallery.recipe?.layout).toHaveProperty('grid')
  })

  it.each([
    ['hire', 'Commissions', 'https://example.com/commissions'],
    ['bookings', 'Workshops', 'https://example.com/classes'],
  ] as const)('puts the %s goal up front and keeps its supplied URL', (goal: Goal, heading, url) => {
    const material = startMaterial(COPY)
    const start = firstWordsDraft({ kind: 'studio', name: 'Kiln House', brief: { goals: [goal] } }, paragraphPlan(material.text), { actions: material.actions })
    const slots = start.site.pages[0].slots
    const hero = slots[0]
    const button = slotClip(hero).blocks.find((b) => b.field === 'ctaPrimary' && b.linkable)!
    expect(hero.type).toBe('hero')
    expect(hero.edits?.[hero.clipId][button.id].link).toEqual({ to: 'url', url })
    expect(slots[1].words?.heading).toBe(heading)
    expect(start.content.fields.nav?.link1).toBe(heading)
    const footer = start.site.shared.footer!
    expect(footer.clipId).toBe('footer.layout-minimal')
    const placeholderList = slotClip(footer).blocks.find((b) => b.kind === 'list')!
    expect(footer.edits?.[footer.clipId][placeholderList.id].hidden).toBe(true)
    const other = material.actions.find((action) => action.goal !== goal && action.url)!
    expect(start.content.tray?.map((line) => line.text)).toContain(`[${other.label}](${other.url})`)
    expect(slots.slice(1)).toHaveLength(2)
    expect(allSlots(start.site).some((s) => Object.values(s.words ?? {}).includes('Clay for everyday rituals.'))).toBe(true)
  })
})
