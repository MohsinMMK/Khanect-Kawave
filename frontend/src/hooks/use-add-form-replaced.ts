import { useEffect, useEffectEvent, useRef } from "react"

/**
 * Clears a record sheet's add form when another record takes its place (a
 * row, a link, browser Back), as closing it does: what was typed has been
 * discarded, so the next New starts empty. For a form whose values live
 * beside the sheet and outlast it. A form still saving is left to its save.
 */
export function useAddFormReplaced({
  recordId,
  addMode,
  saving,
  reset,
}: {
  recordId: string | undefined
  /** The add form is open (`useRecordAddMode`). */
  addMode: boolean
  saving: boolean
  reset: () => void
}) {
  const wasAdding = useRef(addMode)
  const clear = useEffectEvent(() => {
    if (!saving) reset()
  })
  useEffect(() => {
    if (recordId && wasAdding.current) clear()
    wasAdding.current = addMode
  }, [recordId, addMode])
}
