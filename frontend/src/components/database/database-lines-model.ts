import { createContext } from "react"

/*
 * The lines table's plain parts (`database-lines-table.tsx`): what it tells
 * the shared cells, and the move it asks the parent to make.
 */

/**
 * What the table around a cell says about it: the lines table
 * (`database-lines-table.tsx`) makes every cell of a posted document read
 * only, and marks a cell with a problem invalid and names its message.
 * The number and picker cells read it; outside a lines table it is
 * empty.
 */
export type DatabaseCellState = {
  readOnly: boolean
  invalid: boolean
  /** The id of the cell's problem message. */
  describedBy?: string
}

export const DatabaseCellContext = createContext<DatabaseCellState>({
  readOnly: false,
  invalid: false,
})

/** Puts line `id` at `to` among the others: `onMove`'s change, applied. */
export function moveLine<R>(
  rows: readonly R[],
  rowId: (row: R) => string,
  id: string,
  to: number
): R[] {
  const moved = rows.find((row) => rowId(row) === id)
  if (!moved) return [...rows]
  const rest = rows.filter((row) => rowId(row) !== id)
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, moved)
  return rest
}
