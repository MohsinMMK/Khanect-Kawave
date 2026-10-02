export const KEYBOARD_WEDGE_STORAGE_KEY = "khanect.keyboard-wedge.v1"

export type KeyboardWedgeSuffix = "enter" | "tab"

export type KeyboardWedgeConfig = {
  suffix: KeyboardWedgeSuffix
}

export const DEFAULT_KEYBOARD_WEDGE_CONFIG: KeyboardWedgeConfig = {
  suffix: "enter",
}

export function readKeyboardWedgeConfig(): KeyboardWedgeConfig {
  try {
    const value = window.localStorage.getItem(KEYBOARD_WEDGE_STORAGE_KEY)
    if (!value) return DEFAULT_KEYBOARD_WEDGE_CONFIG
    const parsed: unknown = JSON.parse(value)
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "suffix" in parsed &&
      (parsed.suffix === "enter" || parsed.suffix === "tab")
    ) {
      return { suffix: parsed.suffix }
    }
  } catch {
    // Unavailable or malformed browser storage must not block scanner input.
  }
  return DEFAULT_KEYBOARD_WEDGE_CONFIG
}

export function writeKeyboardWedgeConfig(config: KeyboardWedgeConfig): void {
  try {
    window.localStorage.setItem(
      KEYBOARD_WEDGE_STORAGE_KEY,
      JSON.stringify(config)
    )
  } catch {
    // Device-local preference is optional; never make sales depend on storage.
  }
}

export function isKeyboardWedgeSuffix(
  key: string,
  suffix: KeyboardWedgeSuffix
): boolean {
  return (
    (suffix === "enter" && key === "Enter") ||
    (suffix === "tab" && key === "Tab")
  )
}

export function shouldSubmitKeyboardWedge({
  key,
  suffix,
  value,
  shiftKey = false,
  altKey = false,
  ctrlKey = false,
  metaKey = false,
}: {
  key: string
  suffix: KeyboardWedgeSuffix
  value: string
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
}): boolean {
  return (
    value.trim().length > 0 &&
    !shiftKey &&
    !altKey &&
    !ctrlKey &&
    !metaKey &&
    isKeyboardWedgeSuffix(key, suffix)
  )
}
