import {
  Outlet,
  createFileRoute,
  notFound,
  redirect,
} from "@tanstack/react-router"

import {
  consoleGone,
  consoleKeys,
  consoleSignedOut,
  fetchConsoleMe,
} from "@/features/console/console-api"
import { ConsolePageFrame } from "@/features/console/console-page-frame"
import { loadMessages } from "@/lib/i18n/i18n"

/**
 * The Console: its own operator accounts and sessions, apart from every
 * shop (`docs/specs/platform.md`, Console). Without a Console session the
 * sign-in page shows; on a server without the Console (no `console_key`),
 * every address is the normal not-found page. A shop session changes
 * nothing here.
 */
export const Route = createFileRoute("/console")({
  beforeLoad: async ({ context }) => {
    try {
      await (context.authQueryClient ?? context.queryClient).fetchQuery({
        queryKey: consoleKeys.me,
        queryFn: ({ signal }) => fetchConsoleMe(signal),
        staleTime: 0,
      })
    } catch (error) {
      if (consoleSignedOut(error)) throw redirect({ to: "/console/sign-in" })
      if (consoleGone(error)) throw notFound()
      throw error
    }
  },
  // Console text loads with the page, in the saved language only; its
  // Profile and Security pages share the Settings words.
  loader: () =>
    Promise.all([loadMessages("console"), loadMessages("settings")]),
  component: ConsoleLayout,
})

function ConsoleLayout() {
  return (
    <ConsolePageFrame>
      <Outlet />
    </ConsolePageFrame>
  )
}
