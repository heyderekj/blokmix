import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDockLayouts } from '../shell/Dock'
import { useLayoutPeek } from './peek'
import { groupOrderOf, moveIn } from '@/core/lists'
import { pastePicture, placePicture } from '../blocks/placePicture'
import { SpaceHandle } from './SpaceHandle'
import { GridGuide, GridResizeHandle, type GridResizePreview } from './GridResizeHandle'
import { upOf } from '@/core/blocks'
import { flushSync } from 'react-dom'
import { GripVertical, Plus, Copy, Minus } from 'lucide-react'
import type { Slot, TokenSet } from '@/core/types'
import { library, slotClip } from '@/data/library'
import { cycleIds } from '@/core/library'
import { currentWords } from '@/core/words'
import { editList as applyListEdit, extrasOf, listContext, listOrder, sectionClip } from '@/core/lists'
import { useTiles } from './tiles'
import { applyBindings, emptyTargets } from '@/core/collections'
import { entryPathFor, templateEntry, useCollections } from '@/state/collections'
import { createPortal } from 'react-dom'
import { onSection } from '@/core/notes'
import { useStore, currentSlots, mixClipIds } from '@/state/store'
import { useLayout } from '@/state/layout'
import { frameStateFor, usePageStyle, withoutShaders } from '@/state/derived'
import { postState, type BlockEvent, type FrameRect } from '@/frame/bridge'
import { useBlockPreview, withPreview } from '../blocks/preview'
import { BlockBar } from '../blocks/BlockBar'
import { SectionMarks, draftForBlock, useMarkDraft, type MarkDraft } from '../notes/Marks'
import { resolveFields, TYPE_LABEL } from '@/core/content'
import { useAssets } from '@/lib/assets'
import { ClipFrame } from '@/frame/ClipFrame'
import { canvasApi } from '../canvas/Canvas'
import { VIEW_W } from '../canvas/geometry'
import { useBarFloor } from '../canvas/useBarFloor'
import { SectionPill, SectionRail } from './SectionPill'
import { useLockMoment } from './LockGlyph'
import { edgePan, panBy } from '../canvas/dragPan'
import { reelPlan, reelTiles, reelTiming } from '@/core/reel'
import { fadeTile, prefersReducedMotion, spinStrip } from '../motion/reel'

/** Clip swaps: short, firm and settled, like flipping a card, not spinning a reel. */
const SWAP = '240ms cubic-bezier(0.2, 0.9, 0.25, 1)'
/** How far a clip travels as it swaps, as a share of the page width. */
const NUDGE = 0.08

interface Props {
  slot: Slot
  index: number
  count: number
  guide: TokenSet
  focused: boolean
}

/**
 * One section of the working mix: every clip of this section type sits side by side, and
 * the row slides between them. Neighbors peek out beside the page so it reads
 * like a sliding-tile puzzle.
 */
export const SlotRow = memo(function SlotRow({ slot: own, index, count, guide, focused }: Props) {
  // A section bound to your collections shows their entries: everything below draws (and selects in) that.
  const collections = useCollections((s) => s.bySlug)
  const pages = useStore((s) => s.site.pages)
  const picked = useStore((s) => s.ui.previewEntry)
  const { slot, targets } = useMemo(() => {
    if (!own.bind || !library.clips[own.clipId]) return { slot: own, targets: null }
    const targets = emptyTargets()
    // On a collection's template page, fields bound to "the entry" show the one it previews.
    const entry = templateEntry(pages.find((p) => p.slots.some((s) => s.id === own.id)), picked, collections)
    return { slot: applyBindings(own, library.clips[own.clipId], { collections, entryPath: entryPathFor({ pages }), entry }, targets), targets }
  }, [own, collections, pages, picked])
  const mode = useStore((s) => s.ui.mode)
  const viewport = useStore((s) => s.ui.viewport)
  const content = useStore((s) => s.content)
  const shuffleSeq = useStore((s) => s.shuffleSeq)
  const previewing = useStore((s) => s.ui.previewFrameId === 'mix')
  const tool = useStore((s) => s.ui.tool)
  const selectedBlock = useStore((s) => (focused ? s.ui.selectedBlockId : null))
  const page = usePageStyle()
  const pSlot = useBlockPreview((s) => s.slotId)
  const pBlock = useBlockPreview((s) => s.blockId)
  const pPatch = useBlockPreview((s) => s.patch)
  const pWords = useBlockPreview((s) => s.words)
  const pBackdrop = useBlockPreview((s) => s.backdrop)
  const pSlider = useBlockPreview((s) => s.slider)
  const pInserts = useBlockPreview((s) => s.inserts)
  const editText = useBlockPreview((s) => s.editText)
  const replays = useBlockPreview((s) => s.replays)
  // The slot as shown: with any look you're hovering in a picker applied, uncommitted.
  // While an item is dragged, the section shows the list as it would be with the item dropped where it is now.
  const [sorting, setSorting] = useState<Sorting | null>(null)
  const [resizing, setResizing] = useState<GridResizePreview | null>(null)
  const live = useMemo(() => {
    let s = withPreview(slot, { slotId: pSlot, blockId: pBlock, patch: pPatch, words: pWords, backdrop: pBackdrop, slider: pSlider, inserts: pInserts })
    // Something in a group: the group in the order it would have with it dropped here.
    const g = sorting?.group
    const order = g && sorting.to !== sorting.from ? moveIn(g.ids, sorting.itemId, sorting.to) : null
    if (g && order) s = { ...s, edits: { ...s.edits, [s.clipId]: { ...s.edits?.[s.clipId], [g.id]: { ...s.edits?.[s.clipId]?.[g.id], order } } } }
    else if (sorting && sorting.to !== sorting.from)
      try {
        s = applyListEdit(s, slotClip(s), content, { op: 'move', itemId: sorting.itemId, to: sorting.to })
      } catch {
        /* not movable after all: show it as it is */
      }
    if (resizing?.clipId === s.clipId) {
      s = withPreview(s, { slotId: s.id, blockId: resizing.blockId, patch: { gridSpan: resizing.span }, words: null })
    }
    return s
  }, [slot, pSlot, pBlock, pPatch, pWords, pBackdrop, pSlider, pInserts, sorting, resizing, content])
  // What the arrows step through: the layouts and this mix's own clips (never your other mixes').
  const mixKey = useStore((s) => mixClipIds(s).join(' '))
  const lockMoment = useLockMoment(slot.locked)
  const ids = useMemo(() => cycleIds(library, slot.type, mixKey.split(' '), slot.clipId), [slot.type, mixKey, slot.clipId])
  const W = VIEW_W[viewport]

  // `shown` trails the store so a Mix can roll like a slot machine's reel before landing (`core/reel.ts`): the row's
  // layouts sit side by side in one strip that slides once, and `shown` (the height, bars, "Layout n of m") changes
  // only when it lands.
  const [shown, setShown] = useState(slot.clipId)
  const [landed, setLanded] = useState(0)
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [reel, setReel] = useState<{ plan: string[]; key: number; rank: number; quick: boolean; reduced: boolean } | null>(null)
  // The render a reel lands (or is cut short) in: tiles jump to rest instead of sliding there.
  const [snap, setSnap] = useState(false)
  const spinning = !!reel
  const reelRef = useRef(reel)
  reelRef.current = reel
  const heightsRef = useRef(heights)
  heightsRef.current = heights
  const seqRef = useRef(shuffleSeq)
  const anim = useRef<Animation | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const reelKey = useRef(0)

  const settle = useCallback((to: string, replay: boolean) => {
    anim.current?.cancel()
    anim.current = null
    setShown(to)
    setReel(null)
    setSnap(true)
    if (replay) setLanded((n) => n + 1)
  }, [])
  useEffect(() => {
    if (!snap) return
    const f = requestAnimationFrame(() => setSnap(false))
    return () => cancelAnimationFrame(f)
  }, [snap])
  useEffect(() => () => anim.current?.cancel(), [])

  // Before paint, so a Mix during a spin lands the first in the same frame the next one starts.
  useLayoutEffect(() => {
    const active = reelRef.current
    const isShuffle = shuffleSeq !== seqRef.current
    seqRef.current = shuffleSeq
    // Where the row is now: a Mix during a spin counts from where that one was going.
    const from = active && isShuffle ? active.plan[active.plan.length - 1] : shown
    if (from === slot.clipId) {
      if (active) settle(from, isShuffle)
      return
    }
    // A step with the arrows, a pick, an undo (also mid-spin): no reel, today's small nudge.
    if (!isShuffle || ids.length < 2) {
      if (active) settle(slot.clipId, true)
      else {
        setShown(slot.clipId)
        setLanded((n) => n + 1)
      }
      return
    }
    const onScreen = (r: DOMRect | undefined) => !!r && r.bottom > 0 && r.top < window.innerHeight && r.height > 0
    // Rows out of sight swap at once.
    if (!onScreen(rowRef.current?.getBoundingClientRect())) return settle(slot.clipId, true)
    const rows = [...document.querySelectorAll<HTMLElement>('[data-slot]')].filter((el) => onScreen(el.getBoundingClientRect()))
    const rank = Math.max(0, rows.indexOf(rowRef.current!))
    const reduced = prefersReducedMotion()
    anim.current?.cancel()
    anim.current = null
    const plan = reduced
      ? [from, slot.clipId]
      : reelPlan(ids, from, slot.clipId, { ready: (id) => heightsRef.current[id] != null, pass: reelTiles(rows.length) - 2, seed: shuffleSeq * 7 + index })
    setShown(from)
    setReel({ plan, key: ++reelKey.current, rank, quick: !!active, reduced })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot.clipId, shuffleSeq])

  // Play the reel once its tiles are laid out; land it in the frame it ends.
  const timing = reel ? reelTiming(reel.rank, { quick: reel.quick, reduced: reel.reduced }) : null
  useLayoutEffect(() => {
    const r = reel
    const strip = stripRef.current
    if (!r || !strip || !timing) return
    const target = r.plan[r.plan.length - 1]
    const tile = strip.querySelector<HTMLElement>(`[data-reel-tile="${CSS.escape(target)}"]`)
    const a = r.reduced
      ? tile
        ? fadeTile(tile, { duration: timing.duration, delay: timing.delay })
        : null
      : spinStrip(strip, { distance: (r.plan.length - 1) * W, duration: timing.duration, delay: timing.delay, settle: timing.settle })
    if (!a) return settle(target, true)
    anim.current = a
    a.onfinish = () => {
      if (anim.current !== a || reelRef.current?.key !== r.key) return
      // The tiles go back to rest in the same commit the strip lets go, so nothing jumps.
      flushSync(() => {
        setShown(target)
        setReel(null)
        setSnap(true)
        setLanded((n) => n + 1)
      })
      a.cancel()
      anim.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reel?.key])

  // A layout pointed at in the section's row of layouts shows in front until you let go of it or pick it.
  // Only while its row of layouts is open, so a preview can never outlast it.
  const rowOpen = useDockLayouts((s) => s.slotId === slot.id)
  const peekId = useLayoutPeek((s) => (rowOpen && s.slotId === slot.id ? s.clipId : null))
  const peeking = !reel && !!peekId && peekId !== shown && ids.includes(peekId)
  const front = peeking ? peekId! : shown
  const height = heights[front] ?? heights[shown] ?? 520
  // While it rolls the row holds its height, then eases once to where it lands.
  const rowHeight = reel ? (heights[reel.plan[reel.plan.length - 1]] ?? height) : height
  const setRow = useLayout((s) => s.setRow)
  useLayoutEffect(() => {
    const el = rowRef.current
    if (!el) return
    const measure = () => setRow(slot.id, el.offsetTop, el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [slot.id, setRow, height, index])

  const [dropping, setDropping] = useState<'replace' | 'after' | null>(null)
  const prevRel = useRef<Record<string, number>>({})
  const shownIndex = ids.indexOf(front)
  const st = useStore.getState

  // ---- blocks: hover, select and edit inside the current clip; or mark them with the Note tool ----
  const current = !previewing && !spinning && !peeking && shown === slot.clipId
  // Every section takes clicks: one click picks the block under the pointer, focusing its section on the way.
  const canEdit = mode === 'unified' && tool === 'select' && current
  const noting = tool === 'note' && current
  const [hover, setHover] = useState<{ id: string; rect: FrameRect } | null>(null)
  const [selRect, setSelRect] = useState<FrameRect | null>(null)
  const [dropOver, setDropOver] = useState<{ id: string; rect: FrameRect } | null>(null)
  // While a look is previewed on the selected block, the bar stays where it was: a preview that changes the block's
  // size would otherwise move the menu under the pointer, which previews another look, and so on (jitter).
  const barRef = useRef<FrameRect | null>(null)
  const previewingHere = pSlot === slot.id && !!pPatch
  if (selRect && (!previewingHere || !barRef.current)) barRef.current = selRect
  const barAt = selRect ? barRef.current : null
  // The block bar hangs below the block; on a tall block, or one near the screen's edge, it stays on screen.
  const blockAnchor = useRef<HTMLDivElement>(null)
  const blockBar = useRef<HTMLDivElement>(null)
  const [typing, setTyping] = useState(false)
  // Re-measured whenever the bar comes back (after typing, a sort) as well as when the block moves.
  useBarFloor(blockAnchor, blockBar, rowRef, [barAt?.x, barAt?.y, barAt?.h, selectedBlock, typing, !!sorting], `${slot.id}:block`)
  const dragHandle = useRef<ItemDragHandle | null>(null)
  const [rects, setRects] = useState<Record<string, FrameRect>>({})
  const [drawing, setDrawing] = useState<FrameRect | null>(null)
  useEffect(() => {
    if (!canEdit && !noting) setHover(null)
  }, [canEdit, noting])
  useEffect(() => {
    if (!selectedBlock) setSelRect(null)
  }, [selectedBlock])
  // The selection's box, for the Style panel (which sits outside the section).
  useEffect(() => {
    if (focused) useBlockPreview.getState().setSelRect(selRect)
  }, [focused, selRect])
  // Block ids are by position in a layout: another layout's rects (and selection) mean other blocks.
  useEffect(() => setRects({}), [shown])
  const prevClip = useRef(own.clipId)
  useEffect(() => {
    if (prevClip.current === own.clipId) return
    prevClip.current = own.clipId
    const s = useStore.getState()
    if (s.ui.focusedSlotId === own.id && s.ui.selectedBlockId) s.selectBlock(null)
  }, [own.clipId, own.id])
  const sectioned = library.clips[shown] ? sectionClip(library.clips[shown], slot.lists, extrasOf(slot, shown)) : null
  const blocks = sectioned?.blocks ?? []
  const block = selectedBlock ? blocks.find((b) => b.id === selectedBlock) : undefined
  const gridId = canEdit && viewport === 'desktop' && block?.gridSpan !== undefined ? upOf(block) : undefined
  const gridRect = gridId ? rects[gridId] : undefined
  // List items can be dragged among their siblings: selecting anything inside an item shows its grip. The frame reports
  // where every movable item of the focused section is.
  const itemOf = useCallback(
    (id: string | null | undefined) => {
      for (let b = blocks.find((x) => x.id === id); b; b = blocks.find((x) => x.id === b!.parent)) if (b.kind === 'item') return b
      return undefined
    },
    [blocks],
  )
  const movable = useMemo(
    () => (canEdit && focused && sectioned ? blocks.filter((b) => b.kind === 'item' && listContext(sectioned, slot, b.id)?.count! > 1) : []),
    [canEdit, focused, sectioned, slot, blocks],
  )
  const grabbed = sorting?.itemId ?? itemOf(selectedBlock)?.id
  const items = useMemo((): DragItems | null => {
    const ctx = sectioned && grabbed && canEdit && focused ? listContext(sectioned, slot, grabbed) : null
    // Not in a list: what's selected in a group or card (a button in a row, a header's heading) moves among its own.
    const moving = sorting?.itemId ?? selectedBlock
    const g = !ctx?.item && sectioned && moving && canEdit && focused ? groupOrderOf(sectioned, moving) : null
    if (g && sectioned) {
      const b = blocks.find((x) => x.id === moving)
      return b ? { item: b, index: g.ids.indexOf(b.id), siblings: g.ids.map((id) => ({ id })), group: { id: g.holder, ids: g.ids } } : null
    }
    if (!ctx?.item || ctx.count < 2 || !sectioned) return null
    const order = listOrder(sectioned, ctx.list.id)
    const siblings = blocks.filter((b) => b.parent === ctx.list.id && b.kind === 'item' && b.n != null).sort((a, b) => order.indexOf(a.n!) - order.indexOf(b.n!))
    return { item: ctx.item, index: ctx.index, siblings }
  }, [sectioned, grabbed, canEdit, focused, slot, blocks, sorting?.itemId, selectedBlock])
  // Blocks with a pin on them: the frame reports where they are.
  const notes = useStore((s) => s.notes)
  const track = useMemo(
    () => [
      ...new Set(
        notes.flatMap((n) => (n.kind && (n.anchor.kind === 'block' || n.anchor.kind === 'words') && n.anchor.slotId === slot.id && n.anchor.clipId === shown && n.anchor.blockId ? [n.anchor.blockId] : [])),
      ),
    ],
    [notes, slot.id, shown],
  )
  // The sliding-tile arrows and ⌥ + arrow keys look for neighbours among the active item's siblings.
  useEffect(() => {
    if (!items) return
    const ids = items.siblings.map((b) => b.id)
    useTiles.getState().set(slot.id, ids, Object.fromEntries(ids.flatMap((id) => (rects[id] ? [[id, rects[id]]] : []))))
  }, [items, rects, slot.id])
  useEffect(() => {
    if (!items && useTiles.getState().slotId === slot.id) useTiles.getState().set(null, [], {})
  }, [items, slot.id])
  const trackAll = useMemo(
    () => [...new Set([...track, ...movable.map((b) => b.id), ...(items?.group?.ids ?? []), ...(gridId ? [gridId] : [])])],
    [track, movable, items, gridId],
  )
  const frameH = heights[shown] ?? 520
  const drafting = useMarkDraft((s) => s.draft?.slotId === slot.id)
  // When a note on selected words closes, let go of the text selection in the page.
  useEffect(() => {
    if (drafting) return
    rowRef.current?.querySelectorAll('iframe').forEach((f) => postState(f.contentWindow, { clearSelection: true }))
  }, [drafting])
  const openNote = useStore((s) => s.ui.openNoteId)
  const noteOpen = drafting || (!!openNote && notes.some((n) => n.id === openNote && onSection(n.anchor) === slot.id))
  const edit = useMemo(
    () => ({
      active: canEdit || noting,
      noteMode: noting,
      selected: canEdit ? selectedBlock : null,
      editText: canEdit && editText && blocks.some((b) => b.id === editText.id) ? editText : null,
      track: trackAll,
      onEvent: (e: BlockEvent) => {
        if ('hover' in e) setHover(e.hover ?? null)
        if ('pick' in e) {
          // A click in a section you weren't in focuses it on the way; a click on its empty space selects the section.
          if (st().ui.focusedSlotId !== slot.id) st().focusSlot(slot.id)
          st().selectBlock(e.pick ?? null)
          if (e.openMenu && e.pick) useBlockPreview.setState({ openMenuFor: e.pick })
          // A click on the page from the canvas goes back to reading it.
          if (st().ui.canvasMode === 'canvas') canvasApi.setMode('page', { slotId: slot.id })
        }
        if ('selRect' in e) setSelRect(e.selRect ?? null)
        // A file dragged over a picture: outline it; let go and it's placed there.
        if ('dropOver' in e) setDropOver(e.dropOver ?? null)
        if (e.dropFile) {
          st().focusSlot(slot.id)
          st().selectBlock(e.dropFile.id)
          void placePicture(slot.id, e.dropFile.id, e.dropFile.file)
        }
        if (e.pasteFile && !pastePicture(e.pasteFile)) st().showFlash('Select a picture, then paste to put it there')
        // Words typed into a field that shows a collection go to its entry.
        const bound = e.word ? targets?.fields.get(e.word.field) : undefined
        if (e.word && bound) {
          useCollections.getState().updateEntry(bound.collection, bound.entry, { data: { [bound.field]: e.word.value } })
        } else if (e.word) {
          // Clicking into words and out again posts them unchanged: that isn't a choice, so nothing is pinned (pinned
          // words follow the section to every other layout).
          const now = currentSlots(useStore.getState()).find((x) => x.id === slot.id)
          const same = !!now && !(e.word.field in (now.words ?? {})) && e.word.value === currentWords(slotClip(now), now, useStore.getState().content, e.word.field)
          if (!same) st().setWord(slot.id, e.word.field, e.word.value)
          // "Another way to say it": what you just wrote is kept as an option too.
          const k = useBlockPreview.getState().keepNext
          if (k && k.slotId === slot.id && k.field === e.word.field) {
            st().keepWords(slot.id, e.word.field, e.word.value)
            useBlockPreview.getState().setKeepNext(null)
          }
        }
        if (e.dragItem) dragHandle.current?.start(e.dragItem)
        if (e.dragMove) dragHandle.current?.move(e.dragMove)
        if (e.dragEnd) dragHandle.current?.end(e.dragEnd === 'drop')
        if ('editing' in e) setTyping(!!e.editing)
        if (e.rects) setRects((r) => ({ ...r, ...e.rects }))
        if ('drag' in e) setDrawing(e.drag ?? null)
        if (e.words) {
          const w = e.words
          const live = currentSlots(useStore.getState()).find((x) => x.id === slot.id)!
          const b = slotClip(live).blocks.find((x) => x.id === w.block)
          st().setUi({ openNoteId: null })
          useMarkDraft.getState().open({
            slotId: live.id,
            rect: w.rect,
            anchor: { kind: 'words', slotId: live.id, clipId: live.clipId, blockId: b?.id ?? '', label: b?.label ?? TYPE_LABEL[live.type], field: w.field, quote: w.quote },
          })
        } else if ('notePick' in e || e.area) {
          const live = currentSlots(useStore.getState()).find((x) => x.id === slot.id)!
          // Marking doesn't focus the section: the dock stays small and the page stays in view.
          st().setUi({ openNoteId: null })
          const clip = slotClip(live)
          const words = resolveFields(clip.type, clip.fields, useStore.getState().content, live.keep.content, live.words).fields
          let draft: MarkDraft | null = null
          if (e.notePick && e.rect) draft = draftForBlock(live, e.notePick, e.rect, words)
          else {
            // An area, or a click on something that isn't a block: mark a small area around the point.
            const r = e.area ?? (e.at ? { x: e.at.x - 24, y: e.at.y - 24, w: 48, h: 48 } : null)
            if (r) draft = { slotId: live.id, rect: r, anchor: { kind: 'area', slotId: live.id, clipId: live.clipId, rect: { x: r.x / W, y: r.y / frameH, w: r.w / W, h: r.h / frameH } } }
          }
          if (draft) useMarkDraft.getState().open(draft)
        }
        if (e.key) {
          const k = e.key
          window.dispatchEvent(new KeyboardEvent(k.up ? 'keyup' : 'keydown', { key: k.key, code: k.code, metaKey: k.meta, ctrlKey: k.ctrl, shiftKey: k.shift, altKey: k.alt, bubbles: true }))
        }
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, noting, selectedBlock, editText, shown, slot.id, trackAll, focused, W, frameH, targets],
  )

  return (
    <div
      ref={rowRef}
      // A section you aren't in yet takes the click to focus it (its frame ignores the pointer until then): say so.
      className={`group/row relative ${!canEdit && tool === 'select' ? 'cursor-pointer' : ''}`}
      style={{
        height: rowHeight,
        transition: timing
          ? `height ${timing.heightDuration}ms cubic-bezier(0.23, 1, 0.32, 1) ${timing.delay + timing.heightDelay}ms`
          : snap
            ? 'none'
            : `height ${SWAP}`,
        // Above its neighbours while it's focused or has a note open, so cards and menus aren't covered.
        // A section you're pointing into lifts too, so its outline isn't cut off by the next section.
        zIndex: focused || noteOpen ? 20 : hover ? 10 : 1,
      }}
      onPointerDown={() => st().focusSlot(slot.id)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-blokmix-clip')) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(e.dataTransfer.types.includes(`application/x-blokmix-type-${slot.type}`) ? 'replace' : 'after')
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(null)
      }}
      onDrop={(e) => {
        const clipId = e.dataTransfer.getData('application/x-blokmix-clip')
        setDropping(null)
        document.documentElement.removeAttribute('data-dragging-clip')
        const clip = library.clips[clipId]
        if (!clip) return
        e.preventDefault()
        e.stopPropagation()
        if (clip.type === slot.type) st().setClip(slot.id, clipId)
        else st().addSlot(clip.type, clipId, index + 1)
        st().focusSlot(clip.type === slot.type ? slot.id : useStore.getState().ui.focusedSlotId)
      }}
      data-slot={slot.id}
    >
      {/* the clips side by side, clipped to the current clip's height */}
      {/* slides happen inside the page: only the current clip is ever visible */}
      {/* Locking presses the section in and lets it settle; unlocking lifts it and lets go. */}
      <div className={`absolute inset-0 overflow-hidden ${index === 0 ? 'frame-r-top' : ''} ${index === count - 1 ? 'frame-r-bottom' : ''} ${lockMoment === 'lock' ? 'lock-press' : lockMoment === 'unlock' ? 'lock-lift' : ''}`}>
        {/* The reel's strip: tiles never move between parents (a moved frame reloads); a spin slides this instead. */}
        <div ref={stripRef} className="absolute inset-0" style={{ willChange: reel ? 'transform' : undefined }}>
        {ids.map((clipId, i) => {
          const n = ids.length
          let rel = (((i - shownIndex) % n) + n) % n
          if (rel > n / 2) rel -= n
          const jump = Math.abs(rel - (prevRel.current[clipId] ?? rel)) > 1
          prevRel.current[clipId] = rel
          const isCurrent = rel === 0
          const at = reel ? reel.plan.indexOf(clipId) : -1
          return (
            <Tile
              key={clipId}
              clipId={clipId}
              slot={live}
              page={page}
              edit={isCurrent ? edit : null}
              rel={rel}
              jump={jump}
              reel={at < 0 ? null : reel!.reduced ? { x: 0, z: at + 1 } : { x: at * W, z: at + 1 }}
              snap={snap}
              width={W}
              mode={mode}
              guide={guide}
              content={content}
              viewport={viewport}
              replayKey={isCurrent ? landed + (focused ? replays : 0) : 0}
              interactive={isCurrent && previewing}
              onHeight={(h) => setHeights((m) => (m[clipId] === h ? m : { ...m, [clipId]: h }))}
              onPick={() => st().setClip(slot.id, clipId)}
              edge={`${index === 0 ? 'frame-r-top' : ''} ${index === count - 1 ? 'frame-r-bottom' : ''}`}
            />
          )
        })}
        </div>
      </div>

      {dropping && (
        // Same kind of section: the drop replaces this one's layout. Any other: it goes in after this one.
        <div
          className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-key/15"
          style={{ boxShadow: dropping === 'replace' ? 'inset 0 0 0 calc(4px / var(--zl)) var(--color-key)' : 'inset 0 calc(-6px / var(--zl)) 0 var(--color-key)' }}
        >
          <span className="rounded-full bg-key px-3 py-1 text-[13px] font-semibold text-white shadow-lg" style={{ transform: 'scale(min(calc(1 / var(--zl)), 3.4))' }}>
            {dropping === 'replace' ? `Replace this ${TYPE_LABEL[slot.type].toLowerCase()}` : 'Add after this section'}
          </span>
        </div>
      )}

      {/* focus ring */}
      <div
        className={`pointer-events-none absolute inset-0 transition-opacity duration-200 ${index === 0 ? 'frame-r-top' : ''} ${index === count - 1 ? 'frame-r-bottom' : ''}`}
        style={{
          boxShadow: `inset 0 0 0 calc(3px / var(--zl)) var(--color-key)`,
          opacity: focused ? 1 : 0,
        }}
      />
      {!slot.keep.layout && mode === 'unified' && (
        <div className="absolute right-0 top-0 origin-top-right" style={{ transform: 'scale(calc(1 / var(--zl)))' }} data-chrome>
          <button
            type="button"
            title="Your agent may rearrange this section. Click to keep this layout."
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              st().toggleKeep(slot.id, 'layout')
            }}
            className="m-2 inline-block cursor-pointer rounded-md bg-zinc-900/80 px-2 py-1 text-[11px] font-medium text-white"
          >
            Layout may change ×
          </button>
        </div>
      )}

      {/* block outlines, in page pixels: the current frame sits at 0,0 at 1:1 */}
      {/* Koati's picker: one outline that glides to whatever's under the pointer, with a chip naming it */}
      {gridRect && (sorting?.group?.id === gridId || resizing?.blockId === block?.id) && <GridGuide rect={gridRect} />}
      <PickOutline rect={canEdit && !sorting && !resizing && hover && hover.id !== selectedBlock ? hover.rect : null} label={hover ? partLabel(blocks.find((b) => b.id === hover.id)?.label) : ''} top={index === 0} />
      {/* Note mode snaps to the block under the pointer; a drag lets go and draws an area instead */}
      {noting && hover && !drawing && (
        <div
          className="pointer-events-none absolute z-10 rounded-[3px] bg-problem/5"
          style={{ left: hover.rect.x, top: hover.rect.y, width: hover.rect.w, height: hover.rect.h, boxShadow: '0 0 0 calc(1.5px / var(--zl)) var(--color-problem)' }}
        >
          <span
            className="absolute bottom-full left-0 mb-1 origin-bottom-left whitespace-nowrap rounded-md bg-problem px-1.5 py-0.5 text-[11px] font-semibold text-white"
            style={{ transform: 'scale(min(calc(1 / var(--zl)), 3.4))' }}
          >
            {blocks.find((b) => b.id === hover.id)?.label.split(' · ').slice(1).join(' · ') || 'Block'}
          </span>
        </div>
      )}
      {dropOver && <PickOutline rect={dropOver.rect} picked label="Drop to place it here" />}
      {canEdit && block && selRect && !sorting && (
        <>
          <PickOutline rect={selRect} picked />
          {!typing && !resizing && <SpaceHandle slot={slot} block={block} rect={selRect} />}
          {!typing && !resizing && (
            // Below the block, menus opening downwards, so the block stays in view while you preview looks on it.
            <div ref={blockAnchor} className="absolute z-30" style={{ left: barAt!.x, top: barAt!.y + barAt!.h, width: 0, height: 0 }}>
              <div ref={blockBar} className="absolute left-0 top-0 w-max origin-top-left pt-2.5" style={{ transform: 'scale(min(calc(1 / var(--zl)), 3.4))' }}>
                <BlockBar slot={slot} block={block} rect={selRect} />
              </div>
            </div>
          )}
        </>
      )}

      {canEdit && block?.gridSpan !== undefined && selRect && gridRect && gridRect.w > 0 && !typing && !sorting && (
        <GridResizeHandle key={`${slot.clipId}:${block.id}`} slot={slot} blockId={block.id} defaultSpan={block.gridSpan} rect={selRect} grid={gridRect} onPreview={setResizing} />
      )}
      {items && rects[items.item.id] && !typing && !resizing && (
        <ItemDrag slotId={slot.id} items={items} rect={rects[items.item.id]} rects={rects} row={rowRef} pageW={W} sorting={sorting} onSort={setSorting} handle={dragHandle} grid={!!gridId} />
      )}

      <SectionMarks slot={slot} width={W} height={frameH} rects={rects} drawing={drawing} />

      <SectionRail slot={slot} index={index} focused={focused} />
      {focused && !block && <SectionPill slot={slot} count={count} focused={focused} pos={shownIndex + 1} total={ids.length} bottom={height} row={rowRef} />}
    </div>
  )
})

/** "Features · Feature 2 · Heading" → "Feature 2 · Heading": the section is already on screen. */
const partLabel = (label: string | undefined) => label?.split(' · ').slice(1).join(' · ') || 'Block'

/** A drag in progress: a list item, or something in a group (with the group's order when it started). */
type Sorting = { itemId: string; from: number; to: number; group?: { id: string; ids: string[] } }
/** What a drag moves among: a list's items, or what's in a group or card. */
type DragItems = { item: { id: string; label: string }; index: number; siblings: { id: string }[]; group?: { id: string; ids: string[] } }

/** Starting, moving and letting go of an item drag from outside (the frame, when you press on the item itself). */
export type ItemDragHandle = { start: (p: { x: number; y: number }) => void; move: (p: { x: number; y: number }) => void; end: (commit: boolean) => void }

/**
 * Drag a list item among its siblings, like a sortable list: grab the grip (or press on the item and move), and as the
 * pointer passes over another item the list reflows live in the section (the others make room); letting go keeps that
 * order (one undo step, like ⌥ + arrows). Escape puts it back. A screen-wide layer takes the pointer while dragging, so
 * the section's frame can't swallow it; the canvas pans near the window's edges and with the wheel.
 */
function ItemDrag({
  slotId,
  items,
  rect,
  rects,
  row,
  pageW,
  sorting,
  onSort,
  handle,
  grid,
}: {
  slotId: string
  items: DragItems
  rect: FrameRect
  rects: Record<string, FrameRect>
  row: React.RefObject<HTMLDivElement | null>
  pageW: number
  sorting: Sorting | null
  onSort: (s: Sorting | null) => void
  handle: React.MutableRefObject<ItemDragHandle | null>
  grid: boolean
}) {
  const [ghost, setGhost] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const state = useRef({ to: items.index, at: 0, grab: { x: 0, y: 0 }, rects, order: items.siblings.map((b) => b.id), client: { x: 0, y: 0 }, pan: null as ReturnType<typeof edgePan> | null })
  const gripPointer = useRef<number | null>(null)
  const gridTargets = useRef<Record<string, FrameRect> | null>(null)
  state.current.rects = rects
  const scale = () => {
    const box = row.current!.getBoundingClientRect()
    return { box, k: box.width / pageW }
  }
  // The pointer in page pixels (the row is drawn at the canvas zoom), from where it is on screen.
  const toPage = (c: { x: number; y: number }) => {
    const { box, k } = scale()
    return { x: (c.x - box.left) / k, y: (c.y - box.top) / k }
  }
  const toClient = (p: { x: number; y: number }) => {
    const { box, k } = scale()
    return { x: box.left + p.x * k, y: box.top + p.y * k }
  }
  const begin = (client: { x: number; y: number }) => {
    const st = state.current
    st.at = 0
    // The committed order, and where in the item the pointer took hold.
    st.order = items.siblings.map((b) => b.id)
    st.to = items.index
    st.client = client
    gridTargets.current = grid ? st.rects : null
    // A wide item travels as a compact card, held at the same spot.
    const p0 = toPage(client)
    const k = Math.min(1, 360 / rect.w)
    st.grab = { x: (p0.x - rect.x) * k, y: (p0.y - rect.y) * k }
    setGhost({ x: p0.x - st.grab.x, y: p0.y - st.grab.y, w: rect.w * k, h: rect.h * k })
    onSort({ itemId: items.item.id, from: items.index, to: items.index, group: items.group })
    st.pan?.stop()
    st.pan = edgePan(() => over(toPage(st.client)))
  }
  // Which place the item would take with the pointer here: the item under it, else the nearest (gaps count).
  const over = (p: { x: number; y: number }) => {
    const st = state.current
    setGhost((g) => (g ? { ...g, x: p.x - st.grab.x, y: p.y - st.grab.y } : g))
    // Grid drop targets stay put as the other blocks reflow around the preview.
    const targets = gridTargets.current
    if (!targets && performance.now() - st.at < 120) return
    const shown = targets ? st.order : moveIn(st.order, items.item.id, st.to) ?? st.order
    let best: string | null = null
    let dist = Infinity
    for (const id of shown) {
      const r = (targets ?? st.rects)[id]
      if (!r || r.w <= 0 || r.h <= 0) continue
      const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w))
      const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h))
      const d = Math.hypot(dx, dy)
      if (d < dist) {
        dist = d
        best = id
      }
    }
    if (!best || (!targets && best === items.item.id)) return
    const to = shown.indexOf(best)
    if (to === st.to) return
    st.to = to
    st.at = performance.now()
    onSort({ itemId: items.item.id, from: items.index, to, group: items.group })
  }
  const moveTo = (client: { x: number; y: number }) => {
    state.current.client = client
    state.current.pan?.move(client.x, client.y)
    over(toPage(client))
  }
  const end = (commit: boolean) => {
    const st = state.current
    if (!st.pan) return
    st.pan.stop()
    st.pan = null
    gripPointer.current = null
    gridTargets.current = null
    const to = st.to
    setGhost(null)
    if (commit && to !== items.index) {
      if (items.group) useStore.getState().moveInGroup(slotId, items.item.id, to)
      else useStore.getState().editList(slotId, { op: 'move', itemId: items.item.id, to })
    }
    onSort(null)
  }
  // The frame starts, moves and ends a drag from the item itself (its coordinates are page pixels).
  useLayoutEffect(() => {
    handle.current = {
      start: (p) => begin(toClient(p)),
      move: (p) => moveTo(toClient(p)),
      end,
    }
    return () => { handle.current = null }
  })
  useEffect(() => {
    const drag = state.current
    return () => {
      drag.pan?.stop()
      if (drag.pan) onSort(null)
    }
  }, [onSort])
  useEffect(() => {
    if (!sorting) return
    // Escape cancels the drag and nothing else (the selection stays where it is).
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      end(false)
    }
    window.addEventListener('keydown', esc, true)
    const blur = () => end(false)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', esc, true)
      window.removeEventListener('blur', blur)
    }
  })
  const dragging = !!ghost
  return (
    <>
      {/* The item's place: a dashed outline (and while dragging, the gap it will drop into). */}
      <div
        className="pointer-events-none absolute left-0 top-0 z-10"
        style={{
          width: rect.w,
          height: rect.h,
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1), width 160ms cubic-bezier(0.23, 1, 0.32, 1), height 160ms cubic-bezier(0.23, 1, 0.32, 1)',
          borderRadius: 'calc(6px / var(--zl))',
          outline: `calc(${dragging ? 2 : 1.5}px / var(--zl)) dashed color-mix(in oklab, var(--color-key) ${dragging ? 100 : 70}%, transparent)`,
          outlineOffset: 'calc(3px / var(--zl))',
          background: dragging ? 'color-mix(in oklab, var(--color-key) 8%, transparent)' : undefined,
        }}
      />
      {ghost && (
        // What you're carrying, under the pointer, with its name.
        <div
          className="pointer-events-none absolute left-0 top-0 z-40"
          style={{
            width: ghost.w,
            height: ghost.h,
            transform: `translate(${ghost.x}px, ${ghost.y}px) rotate(-1deg)`,
            borderRadius: 'calc(8px / var(--zl))',
            background: 'color-mix(in oklab, var(--color-key) 16%, transparent)',
            boxShadow: '0 0 0 calc(2px / var(--zl)) var(--color-key), 0 calc(24px / var(--zl)) calc(48px / var(--zl)) calc(-16px / var(--zl)) rgb(0 0 0 / 0.45)',
          }}
        >
          <span
            className="absolute left-0 top-0 origin-top-left whitespace-nowrap rounded-md bg-key px-2 py-0.5 text-[12px] font-semibold text-white"
            style={{ transform: 'translate(calc(6px / var(--zl)), calc(6px / var(--zl))) scale(min(calc(1 / var(--zl)), 3.4))' }}
          >
            {partLabel(items.item.label)}
          </span>
        </div>
      )}
      <div className="absolute z-30" style={{ left: rect.x, top: rect.y, width: 0, height: 0 }} data-chrome>
        <button
          type="button"
          title={grid ? 'Move block (drag or ⌥ + arrow keys)' : 'Move item (drag or ⌥ + arrow keys)'}
          aria-label={grid ? 'Move block' : 'Move item'}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary || state.current.pan) return
            e.stopPropagation()
            e.preventDefault()
            gripPointer.current = e.pointerId
            e.currentTarget.setPointerCapture(e.pointerId)
            begin({ x: e.clientX, y: e.clientY })
          }}
          onPointerMove={(e) => {
            if (e.pointerId === gripPointer.current) moveTo({ x: e.clientX, y: e.clientY })
          }}
          onPointerUp={(e) => {
            if (e.pointerId !== gripPointer.current) return
            moveTo({ x: e.clientX, y: e.clientY })
            end(true)
          }}
          onPointerCancel={(e) => { if (e.pointerId === gripPointer.current) end(false) }}
          onLostPointerCapture={(e) => { if (e.pointerId === gripPointer.current) end(false) }}
          className={`absolute left-0 top-0 grid origin-center -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-key text-white shadow-[0_4px_12px_-4px_rgb(0_0_0/0.4)] transition-transform ${dragging ? 'cursor-grabbing' : 'cursor-grab hover:scale-110'}`}
          style={{ width: 26, height: 26, scale: 'min(calc(1 / var(--zl)), 3.4)', touchAction: 'none' }}
        >
          <GripVertical size={14} />
        </button>
        {/* The item's own actions sit with its grip, on the item: add one after it, duplicate it, remove it. */}
        {!dragging && !items.group && <ItemActions slotId={slotId} itemId={items.item.id} />}
      </div>
      {dragging &&
        createPortal(
          // Takes the pointer for the whole drag, above the canvas frames; the wheel still pans.
          <div
            className="fixed inset-0 z-[100] cursor-grabbing"
            style={{ touchAction: 'none' }}
            onPointerMove={(e) => moveTo({ x: e.clientX, y: e.clientY })}
            onPointerUp={() => end(true)}
            onPointerCancel={() => end(false)}
            onWheel={(e) => {
              panBy(-e.deltaX, -e.deltaY)
              over(toPage(state.current.client))
            }}
            onContextMenu={(e) => e.preventDefault()}
          />,
          document.body,
        )}
    </>
  )
}

/** Add after, duplicate, remove: a small pill beside an item's grip, so the block bar keeps to the block. */
function ItemActions({ slotId, itemId }: { slotId: string; itemId: string }) {
  const slot = useStore((s) => currentSlots(s).find((x) => x.id === slotId))
  if (!slot) return null
  const ctx = listContext(slotClip(slot), slot, itemId)
  if (!ctx?.item) return null
  const st = useStore.getState
  const full = ctx.count >= ctx.max
  const noun = (ctx.item.label.split(' · ').at(-1) ?? 'item').replace(/\s*\d+$/, '').toLowerCase() || 'item'
  const pick = (r: { itemId: string | null } | null) => r?.itemId && st().selectBlock(r.itemId)
  const btn = (label: string, Icon: typeof Plus, onClick: () => void, off?: string) => (
    <button
      type="button"
      title={off ?? label}
      aria-label={label}
      aria-disabled={!!off || undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        if (!off) onClick()
      }}
      className={`grid size-7 place-items-center rounded-full transition-[background-color,color,scale] active:scale-[0.97] pointer-coarse:size-10 ${off ? 'cursor-default text-zinc-300' : 'cursor-pointer text-zinc-600 hover:bg-zinc-950/5 hover:text-zinc-900'}`}
    >
      <Icon size={14} />
    </button>
  )
  const max = `This layout holds up to ${ctx.max}`
  return (
    <div
      className="absolute left-0 top-0 flex origin-left items-center rounded-full p-0.5"
      style={{ transform: 'translate(16px, -50%) scale(min(calc(1 / var(--zl)), 3.4))', transformOrigin: '-16px 50%', backgroundColor: 'var(--lift)', boxShadow: '0 0 0 1px rgb(0 0 0 / 0.08), 0 6px 16px -8px rgb(0 0 0 / 0.35)' }}
      data-chrome
    >
      {btn(`Add a ${noun} after this one`, Plus, () => pick(st().editList(slotId, { op: 'add', listId: ctx.list.id, after: itemId })), full ? max : undefined)}
      {btn(`Duplicate this ${noun} (⌘D)`, Copy, () => pick(st().editList(slotId, { op: 'duplicate', itemId })), full ? max : undefined)}
      {btn(`Remove this ${noun} (⌫)`, Minus, () => {
        if (!st().editList(slotId, { op: 'remove', itemId })) return
        st().selectBlock(ctx.list.id)
        st().showFlash(`Removed the ${noun}`, { undo: true })
      }, ctx.count <= 1 ? 'A list keeps at least one item' : undefined)}
    </div>
  )
}

/**
 * The outline Koati's picker draws: a hairline on hover, a thin ring once picked, close around the element and following
 * its own corners, with no fill. Two tones (the line and a pale edge outside it) so it reads on light, dark and brand
 * bands alike. It stays mounted and glides between blocks instead of blinking from one to the next. Its name chip sits
 * above, or below (inside, on a tall block) when there's no room above: the top section, under the draft's header.
 */
function PickOutline({ rect, picked, label, top }: { rect: FrameRect | null; picked?: boolean; label?: string; top?: boolean }) {
  const last = useRef<FrameRect | null>(null)
  if (rect) last.current = rect
  const r = rect ?? last.current
  const box = useRef<HTMLDivElement>(null)
  const chip = useRef<HTMLSpanElement>(null)
  const [place, setPlace] = useState<'above' | 'below' | 'inside'>('above')
  useLayoutEffect(() => {
    const el = box.current
    const c = chip.current
    const row = el?.offsetParent
    if (!el || !c || !row || !top) return setPlace((p) => (p === 'above' ? p : 'above'))
    const b = el.getBoundingClientRect()
    const ch = c.getBoundingClientRect().height
    const next = b.top - ch - 8 >= row.getBoundingClientRect().top ? 'above' : b.height > ch * 3 ? 'inside' : 'below'
    setPlace((p) => (p === next ? p : next))
  })
  if (!r) return null
  const line = picked ? 'var(--color-key)' : 'rgb(24 24 27 / 0.9)'
  const edge = 'rgb(255 255 255 / 0.75)'
  const w = picked ? 1.5 : 1
  // A hair of room outside the element, the same on screen at any zoom; its corners grow by the same hair.
  const pad = picked ? 2 : 1.5
  return (
    <div
      ref={box}
      className="pointer-events-none absolute left-0 top-0 z-10"
      style={{
        width: `calc(${r.w}px + ${pad * 2}px / var(--z))`,
        height: `calc(${r.h}px + ${pad * 2}px / var(--z))`,
        transform: `translate(calc(${r.x}px - ${pad}px / var(--z)), calc(${r.y}px - ${pad}px / var(--z)))`,
        opacity: rect ? 1 : 0,
        borderRadius: `calc(${r.r ?? 0}px + ${pad}px / var(--z))`,
        boxShadow: `0 0 0 calc(${w}px / var(--zl)) ${line}, 0 0 0 calc(${w + 1}px / var(--zl)) ${edge}`,
        transition: 'opacity 140ms cubic-bezier(0.2, 0, 0, 1), transform 90ms cubic-bezier(0.2, 0, 0, 1), width 90ms cubic-bezier(0.2, 0, 0, 1), height 90ms cubic-bezier(0.2, 0, 0, 1), border-radius 90ms cubic-bezier(0.2, 0, 0, 1)',
      }}
    >
      {label && (
        <span
          ref={chip}
          className={`absolute left-0 whitespace-nowrap rounded-md px-1.5 py-px text-[11px] font-semibold text-white shadow-[0_2px_8px_-2px_rgb(0_0_0/0.3),0_0_0_1px_rgb(255_255_255/0.5)] ${
            place === 'above' ? 'bottom-full mb-[calc(6px/var(--z))] origin-bottom-left' : place === 'below' ? 'top-full mt-[calc(6px/var(--z))] origin-top-left' : 'top-[calc(4px/var(--z))] ml-[calc(4px/var(--z))] origin-top-left'
          } ${picked ? 'bg-key' : 'bg-zinc-900'}`}
          style={{ transform: 'scale(min(calc(1 / var(--zl)), 3.4))' }}
        >
          {label}
        </span>
      )}
    </div>
  )
}

const Tile = memo(function Tile(p: {
  clipId: string
  slot: Slot
  page: ReturnType<typeof usePageStyle>
  edit: Parameters<typeof ClipFrame>[0]['edit']
  rel: number
  jump: boolean
  /** Its place on the reel's strip while a Mix rolls (x in page px, stacked by z), else null. */
  reel: { x: number; z: number } | null
  /** Back to rest at once (the reel just landed). */
  snap: boolean
  width: number
  mode: 'captured' | 'unified'
  guide: TokenSet
  content: ReturnType<typeof useStore.getState>['content']
  viewport: 'desktop' | 'mobile'
  replayKey: number
  interactive: boolean
  onHeight: (h: number) => void
  onPick: () => void
  edge: string
}) {
  const clip = library.clips[p.clipId]
  // Uploads load from the browser's store after start-up; redraw when they arrive.
  const assets = useAssets((s) => s.assets)
  const isCurrent = p.rel === 0
  const state = useMemo(
    () => {
      const s = frameStateFor(clip, p.slot, p.mode, p.guide, p.content, p.viewport, p.page)
      // Live shaders run only in the clip on show: each one holds a WebGL context, and browsers allow a handful.
      return isCurrent ? s : withoutShaders(s)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clip, p.slot, p.mode, p.guide, p.content, p.viewport, p.page, assets, isCurrent],
  )
  // Alternatives waiting under the current clip are invisible anyway: once measured and faded out,
  // hide them for real so the browser stops painting them (and their animations) on every frame.
  const [measured, setMeasured] = useState(false)
  const onReel = !!p.reel
  const asleep = !isCurrent && measured && !onReel
  const parentOnHeight = p.onHeight
  const onHeight = useCallback(
    (h: number) => {
      setMeasured(true)
      parentOnHeight(h)
    },
    [parentOnHeight],
  )
  const transition =
    onReel || p.snap ? 'none' : `${p.jump ? 'opacity 200ms' : `transform ${SWAP}, opacity 160ms ease-out`}, visibility 0s linear ${asleep ? 280 : 0}ms`
  return (
    <div
      className={`absolute left-0 top-0 overflow-hidden ${p.edge}`}
      style={{
        // the outgoing clip shifts a little and fades while the next one shifts in from that side
        transform: `translateX(${p.reel ? p.reel.x : Math.sign(p.rel) * p.width * NUDGE}px)`,
        opacity: isCurrent || onReel ? 1 : 0,
        zIndex: p.reel?.z,
        visibility: asleep ? 'hidden' : 'visible',
        transition,
        pointerEvents: isCurrent ? 'auto' : 'none',
      }}
      data-reel-tile={onReel ? p.clipId : undefined}
      onClick={(e) => {
        if (isCurrent) return
        e.stopPropagation()
        p.onPick()
      }}
    >
      <ClipFrame
        clip={clip}
        width={p.width}
        state={state}
        replayKey={p.replayKey}
        interactive={p.interactive}
        onHeight={onHeight}
        edit={p.edit}
      />
    </div>
  )
})
