import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"

import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useT, type Translate } from "@/lib/i18n/i18n"
import type { ShopSettings } from "@/lib/types"
import { SectionHeader } from "./settings-chrome"

/** Readable fallback for stored status values the screen has no wording for. */
function formatStatusLabel(value: string): string {
  const readableValue = value.replaceAll("_", " ")
  return readableValue.charAt(0).toUpperCase() + readableValue.slice(1)
}

/**
 * The stored cost policy status is an internal marker, so staff read the cost
 * method instead. Per-location moving average is the approved quantity policy.
 */
function accessoryValuation(
  settings: ShopSettings,
  t: Translate
): {
  label: string
  description: string
} {
  if (settings.accessory_cost_method === "moving_weighted_average")
    return {
      label: t("settings.system.averageCost"),
      description: t("settings.system.averageCostHelp"),
    }
  const method = formatStatusLabel(settings.accessory_cost_method)
  return { label: method, description: t("settings.system.otherCostHelp") }
}

export function SystemSection({ settings }: { settings: ShopSettings }) {
  const t = useT()
  const taxLabel = settings.tax_applied
    ? t("settings.system.taxApplied")
    : settings.tax_configured
      ? formatStatusLabel(settings.tax_status)
      : t("settings.system.taxNotApplied")
  const taxDescription = settings.tax_applied
    ? t("settings.system.taxAppliedHelp")
    : settings.tax_configured
      ? t("settings.system.taxConfiguredHelp")
      : t("settings.system.taxNotSetUpHelp")
  const valuation = accessoryValuation(settings, t)

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="system-heading"
    >
      <SectionHeader
        id="system-heading"
        title={t("settings.section.system")}
        description={t("settings.system.description")}
      />
      <SettingsGroup title={t("settings.system.aboutGroup")}>
        <SettingsRow
          label={t("settings.system.tax")}
          description={taxDescription}
        >
          <Collapsible>
            <div className="flex flex-col items-start gap-1">
              <Badge variant="outline">{taxLabel}</Badge>
              <CollapsibleTrigger
                render={
                  <Button type="button" variant="link" size="text-link" />
                }
              >
                {t("settings.system.viewDetails")}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <p className="max-w-prose text-sm text-muted-foreground">
                  {settings.compliance_certified
                    ? t("settings.system.certified")
                    : t("settings.system.notCertificate")}{" "}
                  {settings.not_legal_guidance
                    ? t("settings.system.notLegalAdvice")
                    : t("settings.system.checkAdviser")}
                </p>
              </CollapsibleContent>
            </div>
          </Collapsible>
        </SettingsRow>
        <SettingsRow
          label={t("settings.system.costMethod")}
          description={valuation.description}
        >
          <div>
            <Badge variant="secondary" className="whitespace-normal">
              {valuation.label}
            </Badge>
          </div>
        </SettingsRow>
        <SettingsRow
          label={t("settings.system.checks")}
          description={t("settings.system.checksHelp")}
        >
          <div>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link to="/check" />}
            >
              <HugeiconsIcon
                icon={ArrowUpRight01Icon}
                data-icon="inline-start"
                className="rtl:-scale-x-100"
                aria-hidden="true"
              />
              {t("settings.system.openChecks")}
            </Button>
          </div>
        </SettingsRow>
      </SettingsGroup>
    </section>
  )
}
