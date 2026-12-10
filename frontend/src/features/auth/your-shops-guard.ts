import { redirect } from "@tanstack/react-router"

import { needsFirstPassword } from "@/features/auth/first-password"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import type { RouterContext } from "@/routes/__root"

/** Your shops needs a signed-in person, whatever state their shop is in. */
export async function requireSignedIn({ context }: { context: RouterContext }) {
  const user = await (
    context.authQueryClient ?? context.queryClient
  ).fetchQuery({
    queryKey: keys.me,
    queryFn: readCurrentSession,
    staleTime: 0,
  })
  if (!user) throw redirect({ to: "/login" })
  if (needsFirstPassword(user)) throw redirect({ to: "/create-password" })
}
