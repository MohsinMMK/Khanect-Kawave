import { createFileRoute, redirect } from "@tanstack/react-router"

import { SettingsIndexPage } from "@/features/settings/settings-page"
import { isSettingsSection } from "@/features/settings/settings-sections"
import type { SettingsSection } from "@/features/settings/settings-model"
import { loadMessages } from "@/lib/i18n/i18n"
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
  // Settings text loads with the page, in the saved language only.
  loader: async ({ context }) => {
    await Promise.all([
      prefetchSettings(context.queryClient),
      loadMessages("settings"),
    ])
  },
  component: SettingsIndexPage,
})
