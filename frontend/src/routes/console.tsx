import {
  Outlet,
  createFileRoute,
  notFound,
  redirect,
} from "@tanstack/react-router"

import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { shellOnboardingRedirect } from "@/features/onboarding/onboarding-access"
import { ConsolePageFrame } from "@/features/console/console-page-frame"
import { loadMessages } from "@/lib/i18n/i18n"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

/**
 * The product owner's Console. Only the owner's session says
 * `identity.console`. Everyone else is sent where `/_app` would send them
 * (shop setup, then the waiting page) or gets the normal not-found page. It
 * sits outside the shop workspace and, unlike `/_app`, stays open for the
 * owner while their own current shop waits or finishes setup.
 */
export const Route = createFileRoute("/console")({
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) throw redirect({ to: "/console/sign-in" })
    if (needsFirstPassword(user)) throw redirect({ to: "/create-password" })
    if (user.identity?.console !== true) {
      if (shellOnboardingRedirect(user)) throw redirect({ to: "/onboarding" })
      if (waitingForAccess(user)) throw redirect({ to: "/access" })
      throw notFound()
    }
  },
  // Console text loads with the page, in the saved language only.
  loader: () => loadMessages("console"),
  component: ConsoleLayout,
})

function ConsoleLayout() {
  return (
    <ConsolePageFrame>
      <Outlet />
    </ConsolePageFrame>
  )
}
