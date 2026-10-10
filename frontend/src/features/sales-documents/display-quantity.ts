/** Display recorded quantities without padding; keep every significant decimal. */
export function displayQuantity(value: string): string {
  return value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")
}
