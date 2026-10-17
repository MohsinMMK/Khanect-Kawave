import { DashboardSquare01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"

import { useConsoleWaiting } from "./console-api"

/**
 * The account menu's Console row, with the number of shops waiting for
 * approval. `AppShell` keeps that count fresh (`useConsoleSummaryPolling`);
 * the row only reads it. Rendered only for the product owner.
 */
export function ConsoleMenuRow({ onNavigate }: { onNavigate: () => void }) {
  const t = useT()
  const waiting = useConsoleWaiting(true)
  return (
    <Button
      role="link"
      nativeButton={false}
      variant="menu-row"
      size="menu-row"
      className="text-start"
      aria-label={
        waiting > 0
          ? t("shell.consoleWaiting", { count: waiting })
          : t("shell.console")
      }
      render={<Link to="/console" onClick={onNavigate} />}
    >
      <HugeiconsIcon
        icon={DashboardSquare01Icon}
        strokeWidth={2}
        className="size-4 shrink-0"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">{t("shell.console")}</span>
      {waiting > 0 ? <Badge variant="count">{waiting}</Badge> : null}
    </Button>
  )
}
