import { createFileRoute, redirect } from "@tanstack/react-router"

import { RoutePending } from "@/components/route-pending"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { ConnectPage } from "@/features/integrations/connect-page"
import {
  connectRequest,
  rememberConnect,
} from "@/features/integrations/connect-return"
import { shellOnboardingRedirect } from "@/features/onboarding/onboarding-access"
import { loadMessages } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"

/**
 * Where another application sends the owner to allow it
 * (`docs/specs/integrations.md`). Someone who first has to sign in, choose a
 * password or finish setup comes back here afterwards.
 */
export const Route = createFileRoute("/connect")({
  validateSearch: connectRequest,
  pendingComponent: RoutePending,
  beforeLoad: async ({ context, search }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    const first = !user
      ? "/login"
      : needsFirstPassword(user)
        ? "/create-password"
        : shellOnboardingRedirect(user)
          ? "/onboarding"
          : waitingForAccess(user)
            ? "/access"
            : null
    if (first) {
      rememberConnect(search)
      throw redirect({ to: first })
    }
  },
  loader: () => loadMessages("integrations"),
  component: Connect,
})

function Connect() {
  return <ConnectPage asked={Route.useSearch()} />
}
