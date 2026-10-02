export type TextDirection = "ltr" | "rtl"

const LEGACY_STORAGE_KEY = "khanect-text-direction"

export function readStoredDirection(): TextDirection {
  if (typeof window === "undefined") return "ltr"
  try {
    return window.localStorage.getItem(LEGACY_STORAGE_KEY) === "rtl"
      ? "rtl"
      : "ltr"
  } catch {
    return "ltr"
  }
}

export function persistDirection(direction: TextDirection) {
  try {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, direction)
  } catch {
    // Older callers remain usable when browser storage is blocked.
  }
}

export function applyDocumentDirection(direction: TextDirection) {
  const root = document.documentElement
  root.lang = "en"
  root.dir = direction
}
