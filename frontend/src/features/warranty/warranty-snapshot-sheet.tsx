import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Invoice01Icon,
  Note01Icon,
  Shield01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { RecordSections } from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import type { WarrantySnapshotPageRecord } from "@/lib/types"

import { SNAPSHOT_ACTIONS_STORAGE_KEY } from "./warranty-register-views"
import { CoverageSection, DeviceSection } from "./warranty-shared"
import {
  primaryDeviceLabel,
  warrantyStatusLabel,
} from "./warranty-shared-model"

type SnapshotAction = "claim" | "sale" | "device"

const SNAPSHOT_ACTIONS: readonly RegisterViewDefinition<SnapshotAction>[] = [
  {
    value: "claim",
    label: "Claim note",
    description: "Record a claim note on this warranty",
    icon: Note01Icon,
  },
  {
    value: "sale",
    label: "Sale",
    description: "Open the sale the warranty came from",
    icon: Invoice01Icon,
  },
  {
    value: "device",
    label: "Device",
    description: "Open the device",
    icon: SmartPhone01Icon,
  },
]

const DEFAULT_SNAPSHOT_ACTIONS: readonly SnapshotAction[] = [
  "claim",
  "sale",
  "device",
]

/**
 * A device warranty over the register: the warranty saved at sale and the
 * device it covers. It is read-only; an active warranty can take a new
 * claim note.
 */
export function WarrantySnapshotSheet({
  record,
  onClose,
  onRecordClaim,
}: {
  record: WarrantySnapshotPageRecord | null
  onClose: () => void
  onRecordClaim: (record: WarrantySnapshotPageRecord) => void
}) {
  const open = Boolean(record)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(record)
  if (record && record !== shown) setShown(record)
  const view = record ?? shown
  const snapshot = view?.snapshot
  const device = view?.device ?? null
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={() => setShown(null)}
      title={view ? primaryDeviceLabel(device) : "Device warranty"}
      description={
        snapshot
          ? `${warrantyStatusLabel(snapshot.status)} device warranty`
          : undefined
      }
      headerLayout="record"
      titleLeading={
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      }
      headerRow={
        view && snapshot ? (
          <RecordActionChips
            label="Device warranty actions"
            actions={SNAPSHOT_ACTIONS}
            defaults={DEFAULT_SNAPSHOT_ACTIONS}
            storageKey={SNAPSHOT_ACTIONS_STORAGE_KEY}
            words={ACTION_PICKER_WORDS}
            chip={(action) => {
              switch (action) {
                case "claim":
                  return snapshot.status === "active" ? (
                    <Button
                      type="button"
                      variant="view-chip"
                      size="view-chip"
                      aria-label="New claim note"
                      onClick={() => onRecordClaim(view)}
                    >
                      <ActionChipLabel icon={Note01Icon} label="Claim note" />
                    </Button>
                  ) : null
                case "sale":
                  return snapshot.sale_document_id ? (
                    <Link
                      to="/documents/$documentId"
                      params={{ documentId: snapshot.sale_document_id }}
                      aria-label="View sale"
                      className={ACTION_CHIP_CLASS}
                    >
                      <ActionChipLabel icon={Invoice01Icon} label="Sale" />
                    </Link>
                  ) : null
                case "device":
                  return device ? (
                    <Link
                      to="/devices/$deviceId"
                      params={{ deviceId: device.id }}
                      aria-label="View device"
                      className={ACTION_CHIP_CLASS}
                    >
                      <ActionChipLabel icon={SmartPhone01Icon} label="Device" />
                    </Link>
                  ) : null
              }
            }}
          />
        ) : undefined
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {snapshot ? (
        <RecordSections>
          <CoverageSection snapshot={snapshot} />
          <DeviceSection device={device} />
        </RecordSections>
      ) : null}
    </FormSheet>
  )
}
