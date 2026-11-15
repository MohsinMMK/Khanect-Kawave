import { useState } from "react"

/** How far a sub-item's name sits in from its parent's (Notion's step). */
export const SUB_ROW_INDENT = 24

/** Room before a top row's name for its fold button (28px). */
const FOLD_ROOM_PX = 28
/** Where a top row's fold button sits in its name cell (4px). */
const FOLD_START_PX = 4

/**
 * Where a row's name starts in its title cell at a depth (0 for a top
 * row): room for the fold button, then one indent step per level.
 */
export function nameStart(depth: number) {
  return FOLD_ROOM_PX + SUB_ROW_INDENT * depth
}

/** Where a row's fold button sits at a depth, one indent step per level. */
export function foldStart(depth: number) {
  return FOLD_START_PX + SUB_ROW_INDENT * depth
}

/**
 * Which rows show their children or inner area (`database-tree.ts`), kept while the
 * page is open; pass `controlled` and `onChange` to keep it elsewhere.
 */
export function useUnfolded(
  controlled?: readonly string[],
  onChange?: (ids: string[]) => void
) {
  const [own, setOwn] = useState<string[]>([])
  const unfolded = controlled ?? own
  const setUnfolded = (ids: string[]) => {
    if (onChange) onChange(ids)
    if (!controlled) setOwn(ids)
  }
  const toggleUnfolded = (id: string, open = !unfolded.includes(id)) =>
    setUnfolded(
      open
        ? unfolded.includes(id)
          ? [...unfolded]
          : [...unfolded, id]
        : unfolded.filter((other) => other !== id)
    )
  return { unfolded, setUnfolded, toggleUnfolded }
}
