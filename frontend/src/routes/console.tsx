import { Outlet, createFileRoute } from "@tanstack/react-router"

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
  beforeLoad: ({ context }) =>
    import("@/features/console/console-me").then((guard) =>
      guard.requireConsole(context.authQueryClient ?? context.queryClient)
    ),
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
