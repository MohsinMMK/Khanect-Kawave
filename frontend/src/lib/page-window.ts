/** The page numbers to show: the ends and the current page's neighbours; null is a gap. */
export function pageWindow(page: number, pages: number): (number | null)[] {
  const shown = new Set(
    [1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages)
  )
  const sorted = [...shown].sort((a, b) => a - b)
  const out: (number | null)[] = []
  for (const [index, n] of sorted.entries()) {
    const before = sorted[index - 1]
    if (before !== undefined && n - before > 1) out.push(null)
    out.push(n)
  }
  return out
}
