import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { useT } from "@/lib/i18n/i18n"
import { jobChoices, jobDescription, jobLabel } from "@/lib/jobs"
import type { Job } from "@/lib/types"
import { useShop } from "@/lib/business-type"

/**
 * Team › Jobs: every job this shop offers (`lib/jobs.ts`), what it can do and
 * how many people hold it, each row opening Roles & permissions where the
 * details change. Jobs without people still show, with 0.
 */
export function TeamJobsList({
  counts,
  onOpenRoles,
}: {
  /** People per job; a job missing here counts 0. */
  counts: Partial<Record<Job, number>>
  /** Opens Roles & permissions; without it the rows only read. */
  onOpenRoles?: () => void
}) {
  const t = useT()
  const features = useShop().features
  const jobs = jobChoices(features)
  return (
    <SettingsGroup
      title={t("settings.team.jobs.title")}
      description={t("settings.team.jobs.help")}
    >
      <SettingsList aria-label={t("settings.team.jobs.title")}>
        {jobs.map((job) => {
          const count = counts[job] ?? 0
          const people =
            count === 1
              ? t("settings.roles.onePerson")
              : t("settings.roles.people", { count: String(count) })
          return (
            <SettingsListItem
              key={job}
              title={t(jobLabel(job))}
              description={t(jobDescription(job))}
              onActivate={onOpenRoles}
              actions={
                <>
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {people}
                  </span>
                  {onOpenRoles ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onOpenRoles}
                      aria-label={t("settings.team.jobs.open", {
                        job: t(jobLabel(job)),
                        people,
                      })}
                    >
                      <HugeiconsIcon
                        icon={ArrowRight01Icon}
                        aria-hidden="true"
                        className="rtl:rotate-180"
                      />
                    </Button>
                  ) : null}
                </>
              }
            />
          )
        })}
      </SettingsList>
    </SettingsGroup>
  )
}
