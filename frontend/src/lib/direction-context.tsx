/* oxlint-disable react-refresh/only-export-components */
import type { ReactNode } from "react"

import { useAppearance } from "@/lib/appearance-context"
import type { TextDirection } from "@/lib/direction"

export function AppDirectionProvider({ children }: { children: ReactNode }) {
  return children
}

export function useDirectionSetting() {
  const { preferences, setPreferences } = useAppearance()
  return {
    direction: preferences.direction,
    setDirection: (direction: TextDirection) =>
      setPreferences((current) => ({ ...current, direction })),
  }
}
