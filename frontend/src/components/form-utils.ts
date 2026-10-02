export function requiredTrimmed(value: string, label: string) {
  if (!value.trim()) {
    return `${label} is required`
  }
  return undefined
}

export function toFieldErrors(errors: unknown[]) {
  return errors.map((error) =>
    typeof error === "string" ? { message: error } : undefined
  )
}

export function errorMessage(error: unknown, fallback = "Save failed") {
  return error instanceof Error ? error.message : fallback
}
