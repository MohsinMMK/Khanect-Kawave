/**
 * Shared pending flag for the `g` + letter navigation sequence. The palette
 * sets it when `g` is pressed and clears it when the sequence resolves or
 * expires; the appearance shortcut reads it so a `g d` second key never
 * toggles the theme (R4-03: `g d` is intentionally unbound).
 *
 * A consumed sequence stays visible through the current event dispatch and
 * clears in a microtask, so suppression never depends on listener
 * registration order.
 */
const SEQUENCE_TIMEOUT_MS = 1500

let pending = false
let timer: number | null = null

function clearTimer(): void {
  if (timer !== null) {
    window.clearTimeout(timer)
    timer = null
  }
}

export function beginKeySequence(): void {
  pending = true
  clearTimer()
  timer = window.setTimeout(() => {
    pending = false
    timer = null
  }, SEQUENCE_TIMEOUT_MS)
}

export function endKeySequence(): void {
  pending = false
  clearTimer()
}

/**
 * Read the pending state before clearing it. When a sequence is pending the
 * flag is kept through the current event dispatch (cleared in a microtask)
 * so every other listener on the same event still sees it.
 */
export function consumeKeySequence(): boolean {
  if (!pending) return false
  clearTimer()
  queueMicrotask(() => {
    pending = false
  })
  return true
}

export function isKeySequencePending(): boolean {
  return pending
}
