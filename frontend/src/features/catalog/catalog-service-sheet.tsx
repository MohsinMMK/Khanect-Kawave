import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  CheckmarkCircle02Icon,
  Money03Icon,
  Note01Icon,
  TextIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { InlineField } from "@/components/inline-field"
import { MoneyText } from "@/components/money-text"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { useRecordAddMode } from "@/components/record-sheet-model"
import { StatusDot } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import { updateService } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Service } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

/**
 * A service fee as a small record sheet: its name and notes edited in
 * place, its price (set in Pricing) and Deactivate or Activate.
 */
export function CatalogServiceSheet({
  serviceId,
  services,
  loading = false,
  canWrite,
  onClose,
  onManagePricing,
}: {
  serviceId: string | undefined
  services: readonly Service[]
  /** Services are still loading, so a linked service may yet appear. */
  loading?: boolean
  canWrite: boolean
  onClose: () => void
  onManagePricing: () => void
}) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const { open, viewId } = useRecordAddMode({ recordId: serviceId })
  const service = services.find((entry) => entry.id === viewId)
  const [statusPending, setStatusPending] = useState(false)

  async function save(patch: Parameters<typeof updateService>[1]) {
    if (!service) return
    await businessAction(() => updateService(service.id, patch))
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.services }),
      client.invalidateQueries({ queryKey: keys.sellServices }),
    ])
  }

  async function changeStatus() {
    if (!service || statusPending) return
    setStatusPending(true)
    try {
      await save({ is_active: !service.is_active })
      toast.success(
        service.is_active ? "Service deactivated." : "Service activated."
      )
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setStatusPending(false)
    }
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={service?.name ?? "Service"}
      description={service && !service.is_active ? "Inactive" : undefined}
      headerLayout="record"
      titleLeading={
        <IconTile size="drawer" aria-hidden="true">
          <HugeiconsIcon
            icon={Wrench01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {service ? (
        <RecordSections>
          <RecordSection title="Service">
            <InlineField
              icon={TextIcon}
              label="Name"
              value={service.name}
              addLabel="Add name"
              editor={{ kind: "text", maxLength: 200 }}
              canEdit={canWrite}
              validate={(value) =>
                value.trim() ? undefined : "Enter the service name."
              }
              onSave={(value) => save({ name: value.trim() })}
            />
            <RecordRow
              icon={Money03Icon}
              label="Selling price"
              actions={
                canWrite ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onManagePricing}
                  >
                    Pricing
                  </Button>
                ) : null
              }
            >
              {service.base_selling_price ? (
                <MoneyText value={service.base_selling_price} />
              ) : (
                <NotAdded>Manual at sale</NotAdded>
              )}
            </RecordRow>
            <InlineField
              icon={Note01Icon}
              label="Notes"
              value={service.notes}
              addLabel="Add notes"
              editor={{ kind: "multiline", maxLength: 2000 }}
              canEdit={canWrite}
              onSave={(value) => save({ notes: value.trim() })}
              onRemove={service.notes ? () => save({ notes: "" }) : undefined}
            />
            <RecordRow
              icon={CheckmarkCircle02Icon}
              label="Status"
              actions={
                canWrite ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={statusPending}
                    onClick={() => void changeStatus()}
                  >
                    {service.is_active ? "Deactivate" : "Activate"}
                  </Button>
                ) : null
              }
            >
              <StatusDot tone={service.is_active ? "success" : "muted"}>
                {service.is_active ? "Active" : "Inactive"}
              </StatusDot>
            </RecordRow>
          </RecordSection>
        </RecordSections>
      ) : viewId && loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading service…
        </p>
      ) : viewId ? (
        <p role="alert" className="text-sm text-foreground/70">
          This service could not be found. It may have been removed.
        </p>
      ) : null}
    </FormSheet>
  )
}
