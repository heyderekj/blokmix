import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { isGridSpan, resizedGridSpan, SECTION_GRID_COLUMNS } from '@/core/sectionGrid'
import type { Slot } from '@/core/types'
import type { FrameRect } from '@/frame/bridge'
import { currentSlots, useStore } from '@/state/store'

export interface GridResizePreview {
  clipId: string
  blockId: string
  span: number
}

/** The editor's guides sit in the same tracks and gutters as the rendered section. */
export function GridGuide({ rect }: { rect: FrameRect }) {
  return (
    <div
      aria-hidden="true"
      data-section-grid-guide
      className="pointer-events-none absolute z-10 grid"
      style={{
        left: rect.x, top: rect.y, width: rect.w, height: rect.h,
        gridTemplateColumns: `repeat(${SECTION_GRID_COLUMNS}, minmax(0, 1fr))`,
        columnGap: rect.gridGap,
      }}
    >
      {Array.from({ length: SECTION_GRID_COLUMNS }, (_, i) => (
        <div
          key={i}
          style={{
            background: 'color-mix(in oklab, var(--color-key) 10%, transparent)',
            borderInline: 'calc(1px / var(--zl)) solid color-mix(in oklab, var(--color-key) 55%, transparent)',
          }}
        />
      ))}
    </div>
  )
}

interface ResizeGesture {
  pointer: number
  x: number
  from: number
  span: number
  width: number
  gap: number
}

export function GridResizeHandle({ slot, blockId, defaultSpan, rect, grid, onPreview }: {
  slot: Slot
  blockId: string
  defaultSpan: number
  rect: FrameRect
  grid: FrameRect
  onPreview: (value: GridResizePreview | null) => void
}) {
  const saved = slot.edits?.[slot.clipId]?.[blockId]?.gridSpan
  const span = isGridSpan(saved) ? saved : defaultSpan
  const live = useRef<ResizeGesture | null>(null)
  const [sizing, setSizing] = useState<number | null>(null)
  const commit = (next: number) => {
    if (next === span) return
    const state = useStore.getState()
    if (currentSlots(state).find((s) => s.id === slot.id)?.clipId !== slot.clipId) return
    state.editBlock(slot.id, blockId, { gridSpan: next === defaultSpan ? undefined : next })
  }
  const finish = (keep: boolean) => {
    const d = live.current
    if (!d) return
    live.current = null
    setSizing(null)
    onPreview(null)
    if (keep) commit(d.span)
  }
  useEffect(() => {
    if (sizing === null) return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      finish(false)
    }
    const blur = () => finish(false)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', blur)
    }
  }, [sizing === null]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    if (live.current) onPreview(null)
  }, [onPreview])

  const update = (clientX: number) => {
    const d = live.current
    if (!d) return
    const next = resizedGridSpan(d.from, clientX - d.x, d.width, d.gap)
    if (next === d.span) return
    d.span = next
    setSizing(next)
    onPreview({ clipId: slot.clipId, blockId, span: next })
  }

  const move = (event: PointerEvent) => {
    if (event.pointerId === live.current?.pointer) update(event.clientX)
  }
  const drop = (event: PointerEvent) => {
    if (event.pointerId !== live.current?.pointer) return
    update(event.clientX)
    finish(true)
  }
  const cancel = (event: PointerEvent) => {
    if (event.pointerId === live.current?.pointer) finish(false)
  }

  return (
    <div className="absolute z-40" style={{ left: rect.x + rect.w, top: rect.y + rect.h / 2, width: 0, height: 0 }} data-chrome>
      <div className="absolute left-0 top-0" style={{ transform: 'translate(-50%, -50%) scale(min(calc(1 / var(--zl)), 3.4))' }}>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Block width"
          aria-valuemin={1}
          aria-valuemax={SECTION_GRID_COLUMNS}
          aria-valuenow={sizing ?? span}
          aria-valuetext={`${sizing ?? span} of ${SECTION_GRID_COLUMNS} columns`}
          title="Drag to resize block"
          className="grid h-7 w-5 cursor-ew-resize touch-none place-items-center rounded-full bg-key shadow-[0_0_0_1.5px_white,0_2px_7px_#0005] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-key"
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary || live.current) return
            e.preventDefault()
            e.stopPropagation()
            e.currentTarget.setPointerCapture(e.pointerId)
            e.currentTarget.focus({ preventScroll: true })
            // The screen width follows the board's zoom, even at its smallest scale.
            const boardScale = e.currentTarget.closest('[data-slot]')?.getBoundingClientRect().width
            const pageWidth = e.currentTarget.closest<HTMLElement>('[data-slot]')?.offsetWidth
            const scale = boardScale && pageWidth ? boardScale / pageWidth : 1
            live.current = { pointer: e.pointerId, x: e.clientX, from: span, span, width: grid.w * scale, gap: (grid.gridGap ?? 0) * scale }
            setSizing(span)
            onPreview({ clipId: slot.clipId, blockId, span })
          }}
          onPointerMove={move}
          onPointerUp={drop}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onKeyDown={(e) => {
            const next = {
              ArrowLeft: span - 1, ArrowDown: span - 1, ArrowRight: span + 1, ArrowUp: span + 1,
              Home: 1, End: SECTION_GRID_COLUMNS,
            }[e.key]
            if (next === undefined || live.current) return
            e.preventDefault()
            e.stopPropagation()
            if (isGridSpan(next)) commit(next)
          }}
        >
          <span className="h-3 w-1.5 border-x border-white/90" />
        </div>
        {sizing !== null && (
          <span aria-hidden="true" className="pointer-events-none absolute left-full top-1/2 ml-1.5 -translate-y-1/2 whitespace-nowrap rounded-md bg-zinc-900 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">
            {sizing} of {SECTION_GRID_COLUMNS} columns
          </span>
        )}
      </div>
      {sizing !== null && createPortal(
        // Keep the whole gesture in the editor when the pointer crosses a sandboxed section.
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[100] cursor-ew-resize touch-none select-none"
          onPointerMove={move}
          onPointerUp={drop}
          onPointerCancel={cancel}
          onContextMenu={(e) => e.preventDefault()}
        />,
        document.body,
      )}
    </div>
  )
}
