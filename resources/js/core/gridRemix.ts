import { upOf } from './blocks'
import { isGridSpan, SECTION_GRID_COLUMNS } from './sectionGrid'
import type { BlockInfo, Slot } from './types'

interface GridBlock {
  id: string
  span: number
  image: boolean
}

interface Arrangement {
  id: string
  title: string
  blocks: GridBlock[]
}

/** Compose with the existing block IDs so text, media, links and treatments stay with their blocks. */
export function gridRemixes(slot: Slot, blocks: BlockInfo[]): { id: string; title: string; slot: Slot }[] {
  const edits = slot.edits?.[slot.clipId] ?? {}
  const holder = blocks.find((b) => b.gridSpan !== undefined && !edits[b.id]?.hidden && upOf(b))
  if (!holder) return []
  const group = upOf(holder)!
  if (edits[group]?.hidden) return []
  const children = blocks.filter((b) => b.gridSpan !== undefined && upOf(b) === group)
  const visible = children.filter((b) => !edits[b.id]?.hidden).map((b): GridBlock => {
    const span = edits[b.id]?.gridSpan
    return { id: b.id, span: isGridSpan(span) ? span : b.gridSpan!, image: b.kind === 'image' }
  })
  if (visible.length < 2) return []

  const columns = SECTION_GRID_COLUMNS
  const [first, second] = visible
  const lead = visible.reduce((best, b) => b.image && (!best.image || b.span > best.span) ? b : best, first)
  const rest = visible.filter((b) => b !== lead)
  const photos = visible.filter((b) => b.image)
  const details = visible.filter((b) => !b.image)
  const fit = (b: GridBlock, span: number) => ({ ...b, span })
  const pair = first.span + second.span === columns
  const firstWidth = pair ? first.span + (first.span < columns / 2 ? 1 : -1) : first.span === columns ? columns - 1 : first.span + 1
  const balanced = [fit(first, firstWidth), pair ? fit(second, columns - firstWidth) : second, ...visible.slice(2)]
  const usePhotoGrid = photos.length > 1
  const tiles = usePhotoGrid ? photos : visible
  const tileSpan = tiles.length > 2 ? 4 : 6

  const options: Arrangement[] = [
    { id: 'refine', title: 'Refine this layout', blocks: balanced },
    { id: 'feature', title: lead.image ? 'Lead with a photo' : 'Lead with one block', blocks: [fit(lead, columns), ...rest.map((b) => fit(b, b.image ? 6 : columns))] },
    { id: 'tiles', title: usePhotoGrid ? 'Even photo grid' : 'Balanced columns', blocks: [...(usePhotoGrid ? details.map((b) => fit(b, columns)) : []), ...tiles.map((b) => fit(b, tileSpan))] },
    { id: 'split', title: 'Feature at the side', blocks: [fit(rest[0], 4), fit(lead, 8), ...rest.slice(1).map((b) => fit(b, b.image ? 4 : columns))] },
    { id: 'stack', title: 'Full-width blocks', blocks: visible.map((b) => fit(b, columns)) },
    { id: 'offset', title: 'Asymmetric columns', blocks: [fit(lead, 8), fit(rest[0], 4), ...rest.slice(1)] },
  ]
  const signature = (items: GridBlock[]) => items.map(({ id, span }) => `${id}:${span}`).join(',')
  const seen = new Set([signature(visible)])
  const hidden = new Set(children.filter((b) => edits[b.id]?.hidden).map((b) => b.id))
  return options.filter((option) => {
    const key = signature(option.blocks)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 3).map((option) => {
    let index = 0
    const order = children.map((b) => hidden.has(b.id) ? b.id : option.blocks[index++].id)
    const widths = Object.fromEntries(option.blocks.map(({ id, span }) => [id, { ...edits[id], gridSpan: span }]))
    return {
      id: option.id,
      title: option.title,
      slot: { ...slot, edits: { ...slot.edits, [slot.clipId]: { ...edits, ...widths, [group]: { ...edits[group], order } } } },
    }
  })
}
