import { createFileRoute } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { ShellPreview } from "@/components/shell-preview"
import { ConsoleSignInForm } from "@/features/console/console-sign-in"
import { loadMessages, useT } from "@/lib/i18n/i18n"

/**
 * The Console's own sign-in, linked only from the landing page footer. It
 * takes Console accounts only (`khanect-console create`); a shop account's
 * email and password do not work here. A live Console session goes straight
 * to the Console.
 */
export const Route = createFileRoute("/console_/sign-in")({
  beforeLoad: ({ context }) =>
    import("@/features/console/console-me").then((guard) =>
      guard.skipConsoleSignIn(context.authQueryClient ?? context.queryClient)
    ),
  loader: () =>
    Promise.all([loadMessages("console"), loadMessages("settings")]),
  component: ConsoleSignInPage,
})

function ConsoleSignInPage() {
  const t = useT()
  return (
    <AccountPage
      title={t("console.title")}
      aside={<ShellPreview kind="console" />}
    >
      <ConsoleSignInForm />
    </AccountPage>
  )
}
