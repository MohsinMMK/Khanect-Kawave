import { createContext, useContext, useEffect } from "react"

export type ReportSettingsDirty = (id: string, dirty: boolean) => void

/**
 * Lets inline settings cards report unsaved edits to the workspace, so
 * changing section or closing Settings can ask before discarding them.
 * Team keeps its own task guards; every other card reports here.
 */
export const SettingsDirtyContext = createContext<ReportSettingsDirty>(() => {})

export function useReportSettingsDirty(id: string, dirty: boolean) {
  const report = useContext(SettingsDirtyContext)
  useEffect(() => {
    report(id, dirty)
    return () => report(id, false)
  }, [id, dirty, report])
}
