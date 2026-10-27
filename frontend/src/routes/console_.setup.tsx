import { createFileRoute } from "@tanstack/react-router"

import { useState } from "react"

import { AccountPage } from "@/components/account-page"
import { ShellPreview } from "@/components/shell-preview"
import { StepDots } from "@/components/step-flow"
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
  const [stage, setStage] = useState<number | null>(null)
  return (
    <AccountPage
      title={t("console.title")}
      aside={<ShellPreview kind="console" />}
      progress={
        stage === null ? null : (
          <StepDots
            label={t("console.setup.progress")}
            step={stage}
            count={3}
          />
        )
      }
    >
      <ConsoleSetupFlow onProgress={setStage} />
    </AccountPage>
  )
}
