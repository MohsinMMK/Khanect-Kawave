import { useEffect, useRef, useState } from "react"

/** How long typing waits before the search reaches the URL. */
export const SEARCH_SETTLE_MS = 250

/**
 * The search box text of a register whose search lives in the URL (`?q=`).
 *
 * Typing updates the box at once and reaches the URL after
 * {@link SEARCH_SETTLE_MS}, trimmed (`undefined` when empty). A query changed
 * from outside the page, such as a plain link to the register, replaces the
 * text. `commit` may be a new function on every render.
 */
export function useUrlSearchText(
  urlQuery: string,
  commit: (query: string | undefined) => void
): [text: string, setText: (text: string) => void] {
  const [text, setText] = useState(urlQuery)
  const latest = useRef({ commit, urlQuery })
  useEffect(() => {
    latest.current = { commit, urlQuery }
  })
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = text.trim()
      if (next !== latest.current.urlQuery.trim())
        latest.current.commit(next || undefined)
    }, SEARCH_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [text])
  const [previousUrlQuery, setPreviousUrlQuery] = useState(urlQuery)
  if (previousUrlQuery !== urlQuery) {
    setPreviousUrlQuery(urlQuery)
    if (urlQuery.trim() !== text.trim()) setText(urlQuery)
  }
  return [text, setText]
}
