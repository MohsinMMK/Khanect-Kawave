import { RecordPanel } from "@/components/ui/record-panel"
import {
  ArrowRight01Icon,
  Copy01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { toast } from "sonner"

import { MoneyText } from "@/components/money-text"
import { ReadOnlyDetailDrawer } from "@/components/read-only-detail-drawer"
import { StatusBadge } from "@/components/staff-status"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { locationLabel } from "@/lib/location-label"
import { staffLabel } from "@/lib/staff-labels"
import type { DeviceView, IdentifierView } from "@/lib/types"

type DeviceRegisterDetailsProps = {
  device: DeviceView | null
  productName: string
  sku: string
  canViewCost: boolean
  wide: boolean
  onClose: () => void
}

function identifierLabels(identifiers: IdentifierView[]) {
  const imeiCount = identifiers.filter(
    (identifier) => identifier.identifier_type === "imei"
  ).length
  let imeiIndex = 0
  return identifiers.map((identifier) => {
    if (identifier.identifier_type === "imei") {
      imeiIndex += 1
      return imeiCount > 1 ? `IMEI ${imeiIndex}` : "IMEI"
    }
    const scope = identifier.manufacturer_scope
      ? ` (${identifier.manufacturer_scope})`
      : ""
    return `${staffLabel(identifier.identifier_type)}${scope}`
  })
}

async function copyIdentifier(label: string, value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} copied`)
  } catch (error) {
    console.error("Could not copy the IMEI or serial number", error)
    toast.error("Could not copy. Select the number and copy it manually.")
  }
}

function DetailRow({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-2 border-b border-border/70 py-2.5 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium break-words" dir="auto">
        {children}
      </dd>
    </div>
  )
}

function DetailsBody({
  device,
  productName,
  sku,
  canViewCost,
}: Omit<DeviceRegisterDetailsProps, "wide" | "onClose"> & {
  device: DeviceView
}) {
  const labels = identifierLabels(device.identifiers)
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 text-sm sm:px-6">
        <div className="mb-6 flex min-w-0 items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <HugeiconsIcon
              icon={SmartPhone01Icon}
              size={22}
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </span>
          <div className="min-w-0">
            <h3
              className="font-heading text-base leading-snug font-semibold break-words"
              dir="auto"
            >
              {productName}
            </h3>
            <div className="mt-2">
              <StatusBadge value={device.status} />
            </div>
          </div>
        </div>

        <section aria-label="IMEI and serial numbers" className="mb-6">
          <h4 className="border-b pb-2 font-semibold">
            IMEI and serial numbers
          </h4>
          {device.identifiers.length > 0 ? (
            <dl>
              {device.identifiers.map((identifier, index) => (
                <div
                  key={identifier.id}
                  className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)_2rem] items-center gap-2 border-b border-border/70 py-2.5 last:border-0"
                >
                  <dt className="text-muted-foreground">{labels[index]}</dt>
                  <dd
                    className="min-w-0 font-medium break-all tabular-nums"
                    dir="ltr"
                  >
                    {identifier.value}
                  </dd>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-8"
                    aria-label={`Copy ${labels[index]}`}
                    onClick={() =>
                      void copyIdentifier(labels[index], identifier.value)
                    }
                  >
                    <HugeiconsIcon
                      icon={Copy01Icon}
                      size={16}
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              ))}
            </dl>
          ) : (
            <p className="py-3 text-muted-foreground">
              No IMEI or serial number recorded.
            </p>
          )}
        </section>

        <section aria-label="Product details">
          <h4 className="border-b pb-2 font-semibold">Product details</h4>
          <dl>
            <DetailRow label="Item code">{sku || "Unavailable"}</DetailRow>
            <DetailRow label="Condition">
              {staffLabel(device.condition_at_acquisition)}
            </DetailRow>
            <DetailRow label="Location">
              {device.location_name || device.location_code
                ? locationLabel({
                    id: device.location_id,
                    code: device.location_code,
                    name: device.location_name,
                  })
                : "Not recorded"}
            </DetailRow>
          </dl>
        </section>

        {canViewCost ? (
          <section aria-label="Inventory value" className="mt-6">
            <h4 className="border-b pb-2 font-semibold">Inventory value</h4>
            <dl>
              <DetailRow label="Cost">
                {device.current_cost !== null ? (
                  <MoneyText value={device.current_cost} />
                ) : (
                  "Cost unavailable"
                )}
              </DetailRow>
            </dl>
          </section>
        ) : null}
      </div>
      <div className="shrink-0 border-t bg-background px-5 py-4 sm:px-6">
        {/* A route link stays a link: style it with the button variant
            rather than rendering Base UI's Button as an anchor. */}
        <Link
          to="/devices/$deviceId"
          params={{ deviceId: device.id }}
          className={cn(
            buttonVariants({ variant: "outline" }),
            "w-full justify-between"
          )}
        >
          Open full device
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={16}
            strokeWidth={1.8}
            className="rtl:rotate-180"
            aria-hidden="true"
          />
        </Link>
      </div>
    </>
  )
}

export function DeviceRegisterDetails({
  device,
  productName,
  sku,
  canViewCost,
  wide,
  onClose,
}: DeviceRegisterDetailsProps) {
  if (wide) {
    return device ? (
      <RecordPanel
        aria-label="Selected device details"
        render={<aside />}
        className="flex min-h-[30rem] min-w-0 flex-col"
      >
        <div className="shrink-0 border-b px-5 py-4 sm:px-6">
          <h2 className="font-heading text-lg font-semibold">Device details</h2>
        </div>
        <DetailsBody
          device={device}
          productName={productName}
          sku={sku}
          canViewCost={canViewCost}
        />
      </RecordPanel>
    ) : null
  }

  return (
    <ReadOnlyDetailDrawer
      open={device !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Device details"
      description="IMEI or serial numbers and stock details for the selected device."
      closeLabel="Close device details"
      height="expanded"
    >
      {device ? (
        <DetailsBody
          device={device}
          productName={productName}
          sku={sku}
          canViewCost={canViewCost}
        />
      ) : null}
    </ReadOnlyDetailDrawer>
  )
}
