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
import { ErrorAlert } from "@/components/query-state"
import { MoneyText } from "@/components/money-text"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import {
  useRecordAddMode,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { StatusDot } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import { updateService } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Service } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

/** The viewer's Drawer or Full page choice for services. */
export const SERVICE_LAYOUT_STORAGE_KEY = "kawave.catalog.service-sheet-layout"

/**
 * A service fee as a record, like a customer: a drawer or, with
 * `presentation="page"`, a full page in place of the register. Its name and
 * notes are edited in place; its price is set in Pricing; Deactivate or
 * Activate changes its status.
 */
export function CatalogServiceSheet({
  serviceId,
  services,
  loading = false,
  loadError = null,
  onRetryLoad,
  retrying = false,
  canWrite,
  onClose,
  onManagePricing,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
  serviceId: string | undefined
  services: readonly Service[]
  /** Services are still loading, so a linked service may yet appear. */
  loading?: boolean
  /** Services could not load, so a linked service cannot be shown yet. */
  loadError?: unknown
  onRetryLoad?: () => void
  retrying?: boolean
  canWrite: boolean
  onClose: () => void
  onManagePricing: () => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; the drawer closes instead. */
  onBack?: () => void
}) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const { open, viewId } = useRecordAddMode({ recordId: serviceId })
  const page = presentation === "page"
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

  const nameRow = service ? (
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
  ) : null
  const priceRow = service ? (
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
  ) : null
  const otherRows = service ? (
    <>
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
    </>
  ) : null

  const missing =
    viewId && loading ? (
      <p role="status" className="text-sm text-muted-foreground">
        Loading service…
      </p>
    ) : viewId && loadError ? (
      <ErrorAlert
        error={loadError}
        title="Services could not load"
        onRetry={onRetryLoad}
        isRetrying={retrying}
      />
    ) : viewId ? (
      <p role="alert" className="text-sm text-foreground/70">
        This service could not be found. It may have been removed.
      </p>
    ) : null

  const headerActions =
    service && sheetLayout.showMenu ? (
      <SheetLayoutMenu
        layout={page ? "page" : "drawer"}
        onLayoutChange={sheetLayout.setLayout}
      />
    ) : undefined

  const icon = (size: "drawer" | "hero") => (
    <IconTile size={size} aria-hidden="true">
      <HugeiconsIcon
        icon={Wrench01Icon}
        aria-hidden="true"
        className={size === "hero" ? "size-7" : "size-5"}
      />
    </IconTile>
  )

  // The full page, like a customer's: the name, notes and status on the
  // left, and the price beside them as the record's one section.
  if (page)
    return (
      <RecordPage
        label="Service"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          service ? (
            <RecordPageSection icon={Money03Icon} label="Pricing">
              <RecordSections>
                <RecordSection title="Price">{priceRow}</RecordSection>
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {service ? (
          <>
            <RecordPageIdentity
              leading={icon("hero")}
              title={<bdi dir="auto">{service.name}</bdi>}
              description={service.is_active ? undefined : "Inactive"}
            />
            <RecordPageDetails>
              <RecordSections>
                <RecordSection title="Service">
                  {nameRow}
                  {otherRows}
                </RecordSection>
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={service?.name ?? "Service"}
      description={service && !service.is_active ? "Inactive" : undefined}
      headerLayout="record"
      titleLeading={icon("drawer")}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions ?? null}
      footer={null}
    >
      {service ? (
        <RecordSections>
          <RecordSection title="Service">
            {nameRow}
            {priceRow}
            {otherRows}
          </RecordSection>
        </RecordSections>
      ) : (
        missing
      )}
    </FormSheet>
  )
}
