import { createFileRoute, redirect } from "@tanstack/react-router"

import { SettingsIndexPage } from "@/features/settings/settings-page"
import { isSettingsSection } from "@/features/settings/settings-sections"
import type { SettingsSection } from "@/features/settings/settings-model"
import { prefetchSettings } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/settings/")({
  // Saved `/settings?section=` links continue to that page.
  validateSearch: (
    search: Record<string, unknown>
  ): { section?: SettingsSection } =>
    isSettingsSection(search.section) ? { section: search.section } : {},
  beforeLoad: ({ search }) => {
    if (search.section) {
      throw redirect({
        to: "/settings/$section",
        params: { section: search.section },
        replace: true,
      })
    }
  },
  loader: ({ context }) => prefetchSettings(context.queryClient),
  component: SettingsIndexPage,
})
