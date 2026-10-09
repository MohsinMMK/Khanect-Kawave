import { RecordPanel } from "@/components/ui/record-panel"
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { ShopSettings } from "@/lib/types"
import { SectionHeader } from "./settings-chrome"

function formatStatusLabel(value: string): string {
  const readableValue = value.replaceAll("_", " ")
  return readableValue.charAt(0).toUpperCase() + readableValue.slice(1)
}

export function SystemSection({ settings }: { settings: ShopSettings }) {
  const taxLabel = settings.tax_applied
    ? "Applied"
    : settings.tax_configured
      ? formatStatusLabel(settings.tax_status)
      : "Not applied"
  const taxDescription = settings.tax_applied
    ? "Sales currently post using the configured tax treatment."
    : settings.tax_configured
      ? "Tax is configured, but sales currently post without applied tax."
      : "Tax is not configured. Sales currently post without tax."
  const valuationLabel = formatStatusLabel(
    settings.accessory_cost_policy_status
  )

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="system-heading"
    >
      <SectionHeader
        id="system-heading"
        title="System information"
        description="Current operating status and technical checks."
      />
      <RecordPanel>
        <section className="px-4 py-3" aria-labelledby="tax-heading">
          <h3 id="tax-heading" className="font-medium">
            Tax treatment
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant="outline">{taxLabel}</Badge>
            <p dir="ltr" className="text-sm text-muted-foreground">
              {taxDescription}
            </p>
          </div>
          <details className="mt-3 border-t pt-3 text-sm">
            <summary className="cursor-pointer font-medium underline-offset-4 hover:underline">
              View details
            </summary>
            <p dir="ltr" className="mt-2 max-w-prose text-muted-foreground">
              {settings.compliance_certified
                ? "The service marks this configuration as compliance certified."
                : "This status is informational and is not a compliance certification."}{" "}
              {settings.not_legal_guidance
                ? "It is not legal guidance."
                : "Confirm legal requirements independently."}
            </p>
          </details>
        </section>
        <section
          className="border-t px-4 py-3"
          aria-labelledby="valuation-heading"
        >
          <h3 id="valuation-heading" className="font-medium">
            Inventory valuation
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="whitespace-normal">
              {valuationLabel}
            </Badge>
            <p dir="ltr" className="text-sm text-muted-foreground">
              {settings.accessory_cost_policy_status === "provisional"
                ? "Accessory average cost applies. Accountant review still required."
                : "Accessory cost method: " +
                  settings.accessory_cost_method.replaceAll("_", " ") +
                  "."}
            </p>
          </div>
        </section>
        <section
          className="flex flex-col gap-3 border-t px-4 py-3 @lg/settings:flex-row @lg/settings:items-center @lg/settings:justify-between"
          aria-labelledby="checks-heading"
        >
          <div>
            <h3 id="checks-heading" className="font-medium">
              Technical checks
            </h3>
            <p dir="ltr" className="mt-1 text-sm text-muted-foreground">
              Open diagnostic checks for troubleshooting.
            </p>
          </div>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/check" />}
          >
            <HugeiconsIcon
              icon={ArrowUpRight01Icon}
              data-icon="inline-start"
              aria-hidden="true"
            />
            Open developer checks
          </Button>
        </section>
      </RecordPanel>
    </section>
  )
}
