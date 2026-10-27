import { createContext, useContext } from "react"

export const SettlingContext = createContext(false)

/** Whether the rows around this are the last ones, kept while the next load (see `SettlingRows`). */
export function useSettling(): boolean {
  return useContext(SettlingContext)
}
