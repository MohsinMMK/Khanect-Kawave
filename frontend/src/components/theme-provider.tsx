/* oxlint-disable react-refresh/only-export-components */
import type { ReactNode } from "react"

import { AppearanceProvider, useAppearance } from "@/lib/appearance-context"
import type { AppearanceTheme } from "@/lib/appearance"

export function ThemeProvider({
  children,
  defaultTheme = "system",
}: {
  children: ReactNode
  defaultTheme?: AppearanceTheme
}) {
  return (
    <AppearanceProvider defaultTheme={defaultTheme}>
      {children}
    </AppearanceProvider>
  )
}

export function useTheme() {
  const { preferences, resolvedTheme, setPreferences } = useAppearance()
  return {
    theme: preferences.theme,
    resolvedTheme,
    setTheme: (theme: AppearanceTheme) =>
      setPreferences((current) => ({ ...current, theme })),
  }
}
