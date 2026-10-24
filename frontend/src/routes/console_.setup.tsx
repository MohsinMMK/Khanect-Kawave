import { createFileRoute } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { ConsoleSetupFlow } from "@/features/console/console-setup"
import { loadMessages, useT } from "@/lib/i18n/i18n"

/** `/console/setup#t=…`: a new Console account's password and authenticator. */
export const Route = createFileRoute("/console_/setup")({
  loader: () =>
    Promise.all([loadMessages("console"), loadMessages("settings")]),
  component: ConsoleSetupPage,
})

function ConsoleSetupPage() {
  const t = useT()
  return (
    <AuthLayout variant="sign-in" title={t("console.setup.title")}>
      <ConsoleSetupFlow />
    </AuthLayout>
  )
}
