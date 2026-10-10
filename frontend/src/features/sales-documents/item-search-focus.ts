/** Continue scanning only while focus remains on the input or the body. */
export function canKeepScanFocus(input: HTMLInputElement | null): boolean {
  return Boolean(
    input &&
    (document.activeElement === input ||
      document.activeElement === document.body)
  )
}
