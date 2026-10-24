import { createFileRoute } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { ConsoleConfirmEmail } from "@/features/console/console-setup"
import { loadMessages, useT } from "@/lib/i18n/i18n"

/** `/console/confirm-email#t=…`: a new sign-in email for a Console account. */
export const Route = createFileRoute("/console_/confirm-email")({
  loader: () => loadMessages("console"),
  component: ConsoleConfirmEmailPage,
})

function ConsoleConfirmEmailPage() {
  const t = useT()
  return (
    <AuthLayout variant="sign-in" title={t("console.confirmEmail.title")}>
      <ConsoleConfirmEmail />
    </AuthLayout>
  )
}
