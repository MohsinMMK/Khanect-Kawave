import { Alert02Icon, Key01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  SettingsGroup,
  SettingsMediaRow,
  SettingsRow,
} from "@/components/settings-rows"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useLanguage, useT } from "@/lib/i18n/i18n"

import type { AiKey } from "./ai-api"
import { AI_PROVIDER_NAMES, aiDay, aiMoment } from "./ai-format"
import { AiValue } from "./ai-kawave-groups"

const STATUS = {
  ok: { label: "settings.ai.key.ok", variant: "success" },
  refused: { label: "settings.ai.key.refused", variant: "error" },
  no_credit: { label: "settings.ai.key.noCredit", variant: "error" },
} as const

/** The saved key: whose it is, its last four signs and whether it works. */
export function AiKeyGroup({
  value,
  checking,
  canReplace,
  onCheck,
  onReplace,
  onRemove,
}: {
  value: AiKey
  checking: boolean
  /** False while this server takes no keys; one that is saved can still go. */
  canReplace: boolean
  onCheck: () => void
  onReplace: () => void
  onRemove: () => void
}) {
  const t = useT()
  const language = useLanguage()
  const company = AI_PROVIDER_NAMES[value.provider]
  const status = STATUS[value.status]
  const added = aiDay(value.added_at, language, true) ?? ""
  return (
    <>
      {value.status === "ok" ? null : (
        <Alert variant="destructive">
          <HugeiconsIcon icon={Alert02Icon} aria-hidden="true" />
          <AlertTitle>
            {t(
              value.status === "refused"
                ? "settings.ai.key.refusedTitle"
                : "settings.ai.key.noCreditTitle",
              { company }
            )}
          </AlertTitle>
          <AlertDescription>
            {t(
              value.status === "refused"
                ? "settings.ai.key.refusedText"
                : "settings.ai.key.noCreditText"
            )}
          </AlertDescription>
        </Alert>
      )}
      <SettingsGroup title={t("settings.ai.key")}>
        <SettingsMediaRow
          media={
            <HugeiconsIcon
              icon={Key01Icon}
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
          }
          title={company}
          description={
            // Kept together and left to right inside Arabic.
            t("settings.ai.key.ends", {
              digits: `\u2066${value.last_four}\u2069`,
            })
          }
          actions={<Badge variant={status.variant}>{t(status.label)}</Badge>}
        />
        <SettingsRow label={t("settings.ai.key.added")} inline>
          <AiValue>
            {value.added_by
              ? t("settings.ai.key.addedBy", {
                  date: added,
                  name: value.added_by,
                })
              : added}
          </AiValue>
        </SettingsRow>
        <SettingsRow label={t("settings.ai.key.checked")} inline>
          <AiValue>
            {value.checked_at
              ? aiMoment(value.checked_at, t, language)
              : t("settings.ai.key.never")}
          </AiValue>
        </SettingsRow>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={checking}
            aria-busy={checking || undefined}
            onClick={onCheck}
          >
            {t(checking ? "settings.ai.key.checking" : "settings.ai.key.check")}
          </Button>
          {canReplace ? (
            <Button type="button" variant="outline" onClick={onReplace}>
              {t("settings.ai.key.replace")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="destructive-outline"
            onClick={onRemove}
          >
            {t("settings.ai.key.remove")}
          </Button>
        </div>
      </SettingsGroup>
    </>
  )
}
