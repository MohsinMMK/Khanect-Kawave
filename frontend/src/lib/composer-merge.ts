import {
  type ComposerPart,
  type ComposerValue,
  equalValue,
  getComposerText,
} from "@/lib/composer-document"

/** One replaced stretch: what `before` held from `start` to `end`. */
type Edit = { start: number; end: number; added: ComposerValue }

/** One part per character, so a place is an index; a mention stays whole. */
function split(value: ComposerValue): ComposerPart[] {
  return value.flatMap((part) =>
    part.type === "text"
      ? Array.from(part.text, (text): ComposerPart => ({ type: "text", text }))
      : [part]
  )
}

const same = (a: ComposerPart | undefined, b: ComposerPart | undefined) =>
  a !== undefined && b !== undefined && equalValue([a], [b])

function editBetween(before: ComposerPart[], after: ComposerPart[]): Edit {
  let start = 0
  while (same(before[start], after[start])) start += 1
  let kept = 0
  while (
    kept < before.length - start &&
    kept < after.length - start &&
    same(before[before.length - 1 - kept], after[after.length - 1 - kept])
  )
    kept += 1
  return {
    start,
    end: before.length - kept,
    added: after.slice(start, after.length - kept),
  }
}

/**
 * Puts what was just composed into a value that changed meanwhile. `before`
 * is the value the composition began with, `composed` what the box holds now
 * and `outside` the value the owner set since. `caret` is the place, counted
 * in the text, after the composed words.
 */
export function mergeComposition(
  before: ComposerValue,
  composed: ComposerValue,
  outside: ComposerValue
): { value: ComposerValue; caret: number } {
  const base = split(before)
  const target = split(outside)
  const typed = editBetween(base, split(composed))
  const moved = editBetween(base, target)
  const place = (index: number) =>
    index <= moved.start
      ? index
      : index >= moved.end
        ? index - moved.end + moved.start + moved.added.length
        : moved.start
  const start = place(typed.start)
  const upToCaret = [...target.slice(0, start), ...typed.added]
  return {
    value: [...upToCaret, ...target.slice(Math.max(start, place(typed.end)))],
    caret: getComposerText(upToCaret).length,
  }
}
