export const SECTION_GRID_COLUMNS = 12

export function isGridSpan(span: unknown): span is number {
  return typeof span === 'number' && Number.isInteger(span) && span >= 1 && span <= SECTION_GRID_COLUMNS
}

/** Snap a pointer's horizontal travel to the columns of the rendered grid, including its gaps. */
export function resizedGridSpan(from: number, delta: number, gridWidth: number, gap: number): number {
  if (gridWidth <= 0) return from
  const pitch = (gridWidth + gap) / SECTION_GRID_COLUMNS
  const steps = Math.sign(delta) * Math.round(Math.abs(delta) / pitch)
  return Math.max(1, Math.min(SECTION_GRID_COLUMNS, from + steps))
}

/** Shared by authored and generated sections, in the editor and every export. */
export const SECTION_GRID_CSS = `
:where([data-section-grid]) { display: grid; gap: var(--mx-space-5) var(--mx-space-3); }
:where([data-section-grid] > *) { min-inline-size: 0; --mx-grid-span: initial; --mx-grid-span-default: ${SECTION_GRID_COLUMNS}; }
@container (min-width: 761px) {
  :where([data-section-grid]) { grid-template-columns: repeat(${SECTION_GRID_COLUMNS}, minmax(0, 1fr)); }
  :where([data-section-grid] > *) { grid-column: span var(--mx-grid-span, var(--mx-grid-span-default)); }
${Array.from({ length: SECTION_GRID_COLUMNS - 1 }, (_, i) => `  :where([data-section-grid] > [data-grid-span="${i + 1}"]) { --mx-grid-span-default: ${i + 1}; }`).join('\n')}
}
`
