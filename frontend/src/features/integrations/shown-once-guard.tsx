import { useRouter } from "@tanstack/react-router"

import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { useLeaveGuard } from "@/hooks/use-leave-guard"
import { useT } from "@/lib/i18n/i18n"

/**
 * Asks before Back, a link or a reload takes away a secret that is on screen
 * and cannot be read again. Outside the router there is nowhere to go.
 */
export function ShownOnceGuard() {
  const router = useRouter({ warn: false })
  return router ? <RoutedGuard /> : null
}

function RoutedGuard() {
  const t = useT()
  const guard = useLeaveGuard({ when: true })
  return (
    <LeaveGuardDialog
      guard={guard}
      description={t("settings.integrations.shownOnce")}
      words={{
        title: t("settings.integrations.leave.title"),
        stay: t("settings.integrations.leave.stay"),
        leave: t("settings.integrations.leave.go"),
      }}
    />
  )
}
