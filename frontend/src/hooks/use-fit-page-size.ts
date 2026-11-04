import { useCallback, useLayoutEffect, useState } from "react"

import { watchFit } from "./fit-watch"

/** Rows per page when the height cannot be measured (tests, no ResizeObserver). */
export const FIT_ROWS_FALLBACK = 25
export const FIT_ROWS_MIN = 5
/** The most rows any server page returns. */
export const FIT_ROWS_MAX = 100
/** A register row (DESIGN.md), used before a row can be measured. */
const ROW_HEIGHT = 44
/** The pager bar under the frame, used before the frame exists. */
const PAGER_HEIGHT = 56
/** Waits for a resize to settle, so dragging a window does not refetch. */
const SETTLE_MS = 150

/**
 * Whole rows that fit `available` pixels under a heading row, kept within the
 * page limits. A List with several `columns` holds that many records a row.
 */
export function fitRowCount(
  available: number,
  rowHeight: number,
  headingHeight: number,
  columns = 1
): number {
  const rows = Math.floor(
    (available - headingHeight) / (rowHeight || ROW_HEIGHT)
  )
  return Math.min(FIT_ROWS_MAX, Math.max(FIT_ROWS_MIN, rows * columns))
}

/**
 * What the last drawn register measured. A register that is still loading
 * has no frame to measure, so its first guess uses these (the defaults
 * until a register has been drawn), which keeps that guess close and the
 * first load to one fetch.
 */
const learned = { row: ROW_HEIGHT, heading: ROW_HEIGHT, chrome: PAGER_HEIGHT }

/** Forgets what was measured (tests). */
export function forgetFitMeasurements() {
  learned.row = ROW_HEIGHT
  learned.heading = ROW_HEIGHT
  learned.chrome = PAGER_HEIGHT
}

/** The rows that fit in `area`, or null while it has no height. */
function measure(area: HTMLElement): number | null {
  const frame = area.querySelector<HTMLElement>('[data-slot="table-fit"]')
  const height = (selector: string) =>
    frame?.querySelector(selector)?.getBoundingClientRect().height ?? 0
  if (frame) {
    // Learn the real sizes: a row, the heading, and the room the area
    // keeps for the pager under the frame.
    learned.row = height("tbody tr") || learned.row
    learned.heading = height("thead") || learned.heading
    if (frame.clientHeight > 0 && area.clientHeight > frame.clientHeight)
      learned.chrome = area.clientHeight - frame.clientHeight
    const list = frame.querySelector('[data-slot="record-list"]')
    if (list && frame.clientHeight > 0)
      return fitRowCount(
        frame.clientHeight,
        height('[data-slot="record-list-entry"]'),
        0,
        getComputedStyle(list).gridTemplateColumns.split(" ").length
      )
  }
  // Before the frame is drawn (loading) the area less the pager is its height.
  const available = frame
    ? frame.clientHeight
    : area.clientHeight - learned.chrome
  if (available <= 0) return null
  // A table footer takes room from the rows too.
  return fitRowCount(available, learned.row, learned.heading + height("tfoot"))
}

/**
 * How many rows fill a register's page: the height of the table frame
 * (`DataTableFrame`) under the heading row, in whole rows of the first row's
 * height. Pass `attach` as the `ref` of the box that holds the register's table; it is
 * marked so the page frame gives it the height left under the header (see
 * index.css). A resize is measured after it settles. `ready` turns true
 * with the first measurement, so a register does not fetch a page it will
 * replace at once. Without ResizeObserver (tests) it stays at
 * `FIT_ROWS_FALLBACK` and is ready.
 */
export function useFitPageSize(): {
  attach: (element: HTMLElement | null) => void
  fitRows: number
  ready: boolean
} {
  const [area, setArea] = useState<HTMLElement | null>(null)
  const [fitRows, setFitRows] = useState(FIT_ROWS_FALLBACK)
  const [ready, setReady] = useState(typeof ResizeObserver === "undefined")
  const attach = useCallback((element: HTMLElement | null) => {
    if (element) element.dataset.tableArea = ""
    setArea(element)
  }, [])
  useLayoutEffect(() => {
    if (!area || typeof ResizeObserver === "undefined") return
    const box = area
    let timer: ReturnType<typeof setTimeout> | undefined
    let first = true
    function apply() {
      const next = measure(box)
      if (next === null) return
      setFitRows((current) => (current === next ? current : next))
      setReady(true)
    }
    const stop = watchFit(
      () => {
        if (first) {
          first = false
          apply()
          return
        }
        clearTimeout(timer)
        timer = setTimeout(apply, SETTLE_MS)
      },
      () => {
        const frame = box.querySelector('[data-slot="table-fit"]')
        return frame ? [box, frame] : [box]
      },
      box
    )
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [area])
  return { attach, fitRows, ready }
}
