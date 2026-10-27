import { createFileRoute } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { ShellPreview } from "@/components/shell-preview"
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
    <AccountPage
      title={t("console.title")}
      aside={<ShellPreview kind="console" />}
    >
      <ConsoleConfirmEmail />
    </AccountPage>
  )
}
