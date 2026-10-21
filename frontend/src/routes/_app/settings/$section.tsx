import { createFileRoute, redirect } from "@tanstack/react-router"

import { SettingsPage } from "@/features/settings/settings-page"
import { isSettingsSection } from "@/features/settings/settings-sections"
import type { SettingsSection } from "@/features/settings/settings-model"
import { loadMessages } from "@/lib/i18n/i18n"
import { prefetchSettings } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/settings/$section")({
  params: {
    // beforeLoad sends unknown names to the Settings list.
    parse: (params) => ({ section: params.section as SettingsSection }),
    stringify: (params) => ({ section: params.section }),
  },
  // `?create=true` opens Team's add or invite form (the sidebar's shop menu).
  validateSearch: (search: Record<string, unknown>): { create?: true } =>
    search.create === true || search.create === "true" ? { create: true } : {},
  beforeLoad: ({ params }) => {
    if (!isSettingsSection(params.section)) {
      throw redirect({ to: "/settings", replace: true })
    }
  },
  // Settings text loads with the page, in the saved language only.
  loader: async ({ context }) => {
    await Promise.all([
      prefetchSettings(context.queryClient),
      loadMessages("settings"),
    ])
  },
  component: SettingsRoute,
})

function SettingsRoute() {
  const { section } = Route.useParams()
  const { create } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <SettingsPage
      section={section}
      createRequested={create === true}
      onCreateHandled={() =>
        void navigate({ search: { create: undefined }, replace: true })
      }
    />
  )
}
