import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CalendarCheckOut01Icon,
  CheckmarkBadge01Icon,
  Note01Icon,
  Shield01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { NotAdded, RecordRow, RecordSection } from "@/components/record-profile"
import { StatusDot, type StatusTone } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { staffLabel } from "@/lib/staff-labels"
import type { DeviceWarrantyView } from "@/lib/types"

import {
  formatDate,
  isClaimStatus,
  warrantyStatusLabel,
  type ClaimStatus,
  type DeviceIdentity,
} from "./warranty-shared-model"

/** Open claims wait on the shop, so they take the warning tone. */
const CLAIM_TONE: Record<ClaimStatus, StatusTone> = {
  open: "warning",
  noted: "primary",
  closed: "muted",
}

/** A claim's status as registers and rows show it: a dot and a word. */
export function ClaimStatusDot({ value }: { value: string }) {
  return (
    <StatusDot tone={isClaimStatus(value) ? CLAIM_TONE[value] : "muted"}>
      {staffLabel(value)}
    </StatusDot>
  )
}

/** A saved warranty's status: active in the success tone, the rest muted. */
export function WarrantyStatusDot({ value }: { value: string }) {
  return (
    <StatusDot tone={value === "active" ? "success" : "muted"}>
      {warrantyStatusLabel(value)}
    </StatusDot>
  )
}

/**
 * A claim note's or device warranty's picture: the small tile in the record
 * header, the hero tile on its full page.
 */
export function WarrantyTile({ size }: { size: "sm" | "hero" }) {
  return size === "hero" ? (
    <IconTile size="hero">
      <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
    </IconTile>
  ) : (
    <IconTile size="sm" className="size-8">
      <HugeiconsIcon
        icon={Shield01Icon}
        aria-hidden="true"
        className="size-5"
      />
    </IconTile>
  )
}

/** The register's empty state, with Clear filters when filters hide rows. */
export function WarrantyEmpty({
  title,
  description,
  kind,
  action,
}: {
  title: string
  /** At most one short sentence. */
  description?: string
  kind: "nothing-yet" | "no-results" | "read-only"
  action?: ReactNode
}) {
  return (
    <Empty className="min-h-64" kind={kind}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {title}
        </EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

export function ClearFiltersButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="outline" onClick={onClick}>
      Clear filters
    </Button>
  )
}

/** The device's IMEI and serial numbers, one row each with its brand. */
export function DeviceSection({ device }: { device: DeviceIdentity | null }) {
  return (
    <RecordSection title="Device">
      {device?.identifiers.length ? (
        device.identifiers.map((identifier) => {
          const scope = identifier.manufacturer_scope?.trim()
          return (
            <RecordRow
              key={identifier.id}
              icon={SmartPhone01Icon}
              label={staffLabel(identifier.identifier_type)}
            >
              <span className="min-w-0 break-all">
                <bdi>{identifier.value}</bdi>
                {scope ? (
                  <span className="text-muted-foreground"> · {scope}</span>
                ) : null}
              </span>
            </RecordRow>
          )
        })
      ) : (
        <RecordRow icon={SmartPhone01Icon} label="IMEI or serial">
          <NotAdded>
            {device ? "No IMEI or serial number" : "Open the device to see it"}
          </NotAdded>
        </RecordRow>
      )}
    </RecordSection>
  )
}

/**
 * The warranty saved when the device was sold (not today's warranty terms):
 * status, dates and the coverage wording.
 */
export function CoverageSection({
  snapshot,
}: {
  snapshot: Pick<
    DeviceWarrantyView,
    "status" | "starts_on" | "ends_on" | "coverage_text"
  > | null
}) {
  return (
    <RecordSection title="Saved warranty coverage">
      {snapshot ? (
        <>
          {snapshot.status ? (
            <RecordRow icon={CheckmarkBadge01Icon} label="Warranty">
              <WarrantyStatusDot value={snapshot.status} />
            </RecordRow>
          ) : null}
          <RecordRow icon={Calendar03Icon} label="Starts">
            {formatDate(snapshot.starts_on)}
          </RecordRow>
          <RecordRow icon={CalendarCheckOut01Icon} label="Ends">
            {formatDate(snapshot.ends_on)}
          </RecordRow>
          <RecordRow icon={Note01Icon} label="Coverage">
            {snapshot.coverage_text.trim() || (
              <NotAdded>No saved coverage text</NotAdded>
            )}
          </RecordRow>
        </>
      ) : (
        <RecordRow icon={CheckmarkBadge01Icon} label="Warranty">
          <NotAdded>Unavailable</NotAdded>
        </RecordRow>
      )}
    </RecordSection>
  )
}
