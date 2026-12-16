import { getComposerText, type ComposerValue } from "@/lib/composer-editor"

/** The longest message the server saves. */
export const MAX_MESSAGE_LENGTH = 4000

/** Plain text as the message box's value. */
export function composerValue(text: string): ComposerValue {
  return text ? [{ type: "text", text }] : []
}

/** Puts the cursor in the box, after the words it holds. */
export function focusBoxEnd(box: HTMLElement | null) {
  if (!box) return
  box.focus({ preventScroll: true })
  if (!box.textContent) return
  const selection = window.getSelection()
  selection?.selectAllChildren(box)
  selection?.collapseToEnd()
}

/** What is sent: a mention is its "@Name" words, with no outer spaces. */
export function messageText(value: ComposerValue): string {
  return getComposerText(value).trim()
}

/** The names mentioned in the box, without the "@". */
export function mentionedNames(value: ComposerValue): string[] {
  return value.flatMap((part) => (part.type === "mention" ? [part.label] : []))
}

/** The value without its characters from `start` to `end`; a cut mention goes whole. */
function cut(value: ComposerValue, start: number, end: number): ComposerValue {
  let at = 0
  return value.flatMap((part) => {
    const from = at
    const length = getComposerText([part]).length
    at += length
    if (from >= end || at <= start) return [part]
    if (part.type !== "text") return []
    const text =
      part.text.slice(0, Math.max(0, start - from)) +
      part.text.slice(Math.min(length, end - from))
    return text ? [{ ...part, text }] : []
  })
}

/**
 * The box once `sent` is saved: those words go, and what was typed after them
 * while they were on their way stays. Changed words are a new message and stay
 * whole.
 */
export function withoutSent(value: ComposerValue, sent: string): ComposerValue {
  const text = getComposerText(value)
  const lead = text.length - text.trimStart().length
  if (!text.startsWith(sent, lead)) return value
  const end = lead + sent.length
  const after = text.slice(end)
  return cut(value, 0, end + after.length - after.trimStart().length)
}

/** How long a text is as the server counts it: an emoji is one character. */
export function messageLength(text: string): number {
  return Array.from(text).length
}

/**
 * Keeps the box within `limit` characters: what was just typed or pasted is
 * shortened, and the words already there stay.
 */
export function limitValue(
  previous: ComposerValue,
  next: ComposerValue,
  limit: number = MAX_MESSAGE_LENGTH
): ComposerValue {
  const text = getComposerText(next)
  if (text.length <= limit) return next
  // Whole characters, so a cut never leaves half an emoji behind.
  const after = Array.from(text)
  if (after.length <= limit) return next
  const before = Array.from(getComposerText(previous))
  let prefix = 0
  while (
    prefix < before.length &&
    prefix < after.length &&
    before[prefix] === after[prefix]
  )
    prefix += 1
  let suffix = 0
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix += 1
  const end = after.length - suffix
  const start = Math.max(0, end - (after.length - limit))
  // `cut` counts as strings do, where an emoji is two.
  const place = (characters: number) =>
    after.slice(0, characters).join("").length
  const shorter = cut(next, place(start), place(end))
  return messageLength(getComposerText(shorter)) <= limit ? shorter : previous
}

/** Words put after the ones already in the box, one space apart. */
export function joinWords(
  value: ComposerValue,
  added: ComposerValue
): ComposerValue {
  const text = getComposerText(value)
  if (!text.trim()) return added
  if (!getComposerText(added).trim()) return value
  const space: ComposerValue = /\s$/u.test(text) ? [] : composerValue(" ")
  return limitValue(value, [...value, ...space, ...added])
}
