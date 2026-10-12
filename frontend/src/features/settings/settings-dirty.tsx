import { createContext, useContext, useEffect } from "react"

export type ReportSettingsDirty = (id: string, dirty: boolean) => void

/**
 * Lets a Settings page (or a part of one) report unsaved edits, so changing
 * section or leaving Settings asks before discarding them. A page that shows
 * `SettingsSaveBar` reports `count > 0` here under one id. Team keeps its own
 * task guards; every other page reports here.
 */
export const SettingsDirtyContext = createContext<ReportSettingsDirty>(() => {})

/** Reports `dirty` under `id` while mounted; clears it on unmount. */
export function useReportSettingsDirty(id: string, dirty: boolean) {
  const report = useContext(SettingsDirtyContext)
  useEffect(() => {
    report(id, dirty)
    return () => report(id, false)
  }, [id, dirty, report])
}
