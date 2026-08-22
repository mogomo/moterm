/**
 * The string arithmetic behind cut and paste in a text field.
 *
 * Kept apart from the DOM so the awkward parts — an inverted selection, a caret
 * with no selection at all — can be checked directly.
 */

export interface FieldSelection {
  value: string
  start: number
  end: number
}

/** The selection as the user sees it: in order, and inside the string. */
export function selectionRange(field: FieldSelection): { start: number; end: number } {
  const limit = field.value.length
  const a = Math.min(Math.max(field.start, 0), limit)
  const b = Math.min(Math.max(field.end, 0), limit)
  return a <= b ? { start: a, end: b } : { start: b, end: a }
}

/** The selected text, or '' when the field only has a caret. */
export function selectedTextOf(field: FieldSelection): string {
  const { start, end } = selectionRange(field)
  return field.value.slice(start, end)
}

/**
 * Replace the selection with `insert` — the one operation both paste (insert
 * text) and cut (insert nothing) need — and say where the caret ends up.
 */
export function spliceSelection(
  field: FieldSelection,
  insert: string
): { value: string; caret: number } {
  const { start, end } = selectionRange(field)
  return {
    value: field.value.slice(0, start) + insert + field.value.slice(end),
    caret: start + insert.length
  }
}
