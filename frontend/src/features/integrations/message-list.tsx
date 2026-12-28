import { useState, type ReactNode } from "react"

import { SettingsList, SettingsListItem } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"

export type MessageRow = {
  id: string
  title: ReactNode
  description: ReactNode
  /** Read and shown only while the row is open. */
  details: () => ReactNode
}

/** Messages sent or received, newest first; one opens under its own row. */
export function MessageList({
  label,
  rows,
}: {
  label: string
  rows: readonly MessageRow[]
}) {
  const t = useT()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <SettingsList aria-label={label}>
      {rows.map((row) => {
        const shown = open === row.id
        const toggle = () => setOpen(shown ? null : row.id)
        return (
          <SettingsListItem
            key={row.id}
            onActivate={toggle}
            title={row.title}
            description={row.description}
            actions={
              <Button
                type="button"
                variant="ghost"
                aria-expanded={shown}
                onClick={toggle}
              >
                {t(
                  shown
                    ? "settings.integrations.hideBody"
                    : "settings.integrations.showBody"
                )}
              </Button>
            }
            details={shown ? row.details() : undefined}
          />
        )
      })}
    </SettingsList>
  )
}
