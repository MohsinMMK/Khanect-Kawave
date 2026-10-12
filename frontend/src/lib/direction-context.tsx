/* oxlint-disable react-refresh/only-export-components */
import type { ReactNode } from "react"

import { directionForLanguage } from "@/lib/appearance"
import { useAppearance } from "@/lib/appearance-context"
import type { TextDirection } from "@/lib/direction"

export function AppDirectionProvider({ children }: { children: ReactNode }) {
  return children
}

/** The layout direction, which follows the interface language. */
export function useDirectionSetting(): { direction: TextDirection } {
  const { preferences } = useAppearance()
  return { direction: directionForLanguage(preferences.language) }
}
