import { describe, expect, it } from 'vitest'
import { gridRemixes } from '@/core/gridRemix'
import { resizedGridSpan } from '@/core/sectionGrid'
import { layoutClip, recipeSchema } from '@/core/iterations'
import { publishFiles } from '@/core/export/publish'
import { library, slotClip } from '@/data/library'
import { packetInputFor } from '@/lib/packet'
import { blankMix } from '@/state/seed'
import { useStore } from '@/state/store'

describe('editable section grids', () => {
  it('snaps resize travel to the rendered columns, including gutters and the width limits', () => {
    // A 960px grid with 12px gaps: every column plus its gap covers 81px.
    expect(resizedGridSpan(5, 40, 960, 12)).toBe(5)
    expect(resizedGridSpan(5, 41, 960, 12)).toBe(6)
    expect(resizedGridSpan(5, -41, 960, 12)).toBe(4)
    expect(resizedGridSpan(5, 162, 960, 12)).toBe(7)
    expect(resizedGridSpan(5, 2000, 960, 12)).toBe(12)
    expect(resizedGridSpan(5, -2000, 960, 12)).toBe(1)
  })

  it('offers three different remixes and applies one without replacing content or style', () => {
    const store = useStore.getState
    store().openMixData(blankMix('Kiln House'))
    store().addSlot('gallery', 'gallery.layout-editorial-spread')
    const initial = store().site.pages[0].slots[0]
    const blocks = slotClip(initial).blocks
    const photo = blocks.find((b) => b.kind === 'image')!
    const button = blocks.find((b) => b.kind === 'button')!
    const link = { to: 'url' as const, url: 'https://example.com/book' }
    const media = { source: 'placeholder' as const, style: 'mesh' as const, alt: 'A glazed bowl' }
    store().setWord(initial.id, 'heading', 'Throw your first bowl')
    store().editBlock(initial.id, photo.id, { media, gridSpan: 9 })
    store().editBlock(initial.id, button.id, { link, variant: 'outline' })
    const section = store().site.pages[0].slots[0]
    const guide = store().guide

    const choices = gridRemixes(section, slotClip(section).blocks)
    expect(choices).toHaveLength(3)
    expect(new Set(choices.map((choice) => JSON.stringify(choice.slot.edits))).size).toBe(3)
    for (const choice of choices) {
      expect(slotClip(choice.slot).blocks.map((b) => b.id).sort()).toEqual(blocks.map((b) => b.id).sort())
      expect(choice.slot.words).toBe(section.words)
      expect(choice.slot.edits?.[section.clipId][photo.id].media).toEqual(media)
      expect(choice.slot.edits?.[section.clipId][button.id]).toMatchObject({ link, variant: 'outline' })
    }
    expect(store().remixGrid(section.id, choices[1].id)).toBe(true)
    expect(store().site.pages[0].slots[0]).toEqual(choices[1].slot)
    expect(store().guide).toBe(guide)
  })

  it('compiles an agent recipe to the same editable grid and rejects invalid spans', () => {
    const input = {
      type: 'gallery',
      title: 'Workshop',
      layout: { grid: [{ kind: 'heading', field: 'heading', span: 5 }, { kind: 'image', media: 'leadPhoto', span: 7 }] },
    }
    const recipe = recipeSchema.parse(input)
    const clip = layoutClip(recipe, library)
    expect(clip.blocks.find((b) => b.field === 'heading')).toMatchObject({ gridSpan: 5 })
    expect(clip.blocks.find((b) => b.media === 'leadPhoto')).toMatchObject({ gridSpan: 7 })
    expect(clip.html).toContain('data-section-grid')
    expect(recipeSchema.safeParse({ ...input, layout: { grid: [{ kind: 'image', media: 'leadPhoto', span: 13 }] } }).success).toBe(false)
  })


  it('keeps photo, link, width and order edits in a saved publication after a draft switch', () => {
    useStore.getState().openMixData(blankMix('Kiln House'))
    const store = useStore.getState
    store().addSlot('gallery', 'gallery.layout-editorial-spread')

    const section = store().site.pages[0].slots[0]
    const blocks = slotClip(section).blocks
    const photos = blocks.filter((b) => b.kind === 'image')
    const featured = photos[0]
    const action = blocks.find((b) => b.kind === 'button')!
    expect(photos.map((b) => b.gridSpan)).toEqual([7, 4, 4, 4, 6, 6])
    expect(action.gridSpan).toBeUndefined()
    store().setWord(section.id, 'heading', 'Throw your first bowl')
    store().setWord(section.id, 'cta', 'Book a class')
    store().editBlock(section.id, action.id, { link: { to: 'url', url: 'https://example.com/book' } })
    store().editBlock(section.id, featured.id, { gridSpan: 9, media: { source: 'placeholder', style: 'mesh', alt: 'A glazed bowl' } })
    expect(store().moveInGroup(section.id, featured.id, 0)).toBe(true)
    expect(store().applySkin('liner-notes')).toBe(true)

    const saved = store().pressVersion()
    expect(store().addDraft()).toBeTruthy()
    store().setWord(section.id, 'heading', 'Another draft')

    const version = JSON.parse(JSON.stringify(store().versions[saved])) as (ReturnType<typeof store>)['versions'][string]
    const storedSection = version.snapshot.site.pages[0].slots[0]
    const storedBlocks = slotClip(storedSection).blocks
    expect(storedBlocks.filter((b) => b.kind === 'image')).toHaveLength(6)
    expect(storedBlocks.findIndex((b) => b.id === featured.id)).toBeLessThan(storedBlocks.findIndex((b) => b.id === action.id))
    const files = publishFiles(packetInputFor(store(), { version, targets: [], expandCollections: true }).page)
    const html = files['index.html'] as string
    expect(html).toMatch(/<div[^>]+data-section-grid/)
    expect(html).toContain('grid-template-columns: repeat(12, minmax(0, 1fr))')
    expect(html).toContain('--mx-grid-span: 9;')
    expect(html).toContain('href="https://example.com/book"')
    expect(html).toContain('alt="A glazed bowl"')
    expect(html).toContain('Throw your first bowl')
    expect(html).not.toContain('Another draft')
  })
})
