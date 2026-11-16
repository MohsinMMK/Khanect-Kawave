import { useQueryClient } from "@tanstack/react-query"
import { Money03Icon, Wrench01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  DatabasePageTitle,
  DatabasePeek,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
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
import { PeekMoreMenu, SheetLayoutMenu } from "@/components/record-sheet-parts"
import {
  useRecordAddMode,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { updateService } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Service } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { ServiceProperties } from "./catalog-properties"
import type { CatalogPeekNav } from "./catalog-views"

/** The viewer's Drawer or Full page choice for services. */
export const SERVICE_LAYOUT_STORAGE_KEY = "kawave.catalog.service-sheet-layout"

/**
 * A service fee as a record, like a brand: the shared side peek
 * (`DatabasePeek`) or, with `presentation="page"`, a full page in place of
 * the register. Its name, notes and status save in place as the register's
 * own properties; its price is set in Pricing.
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
  nav,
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
  /** Previous and next among the register's rows. */
  nav?: CatalogPeekNav
}) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const { open, viewId } = useRecordAddMode({ recordId: serviceId })
  const page = presentation === "page"
  const exit = useDatabasePeekExit(open && !page)
  const service = services.find((entry) => entry.id === viewId)

  async function save(patch: Parameters<typeof updateService>[1]) {
    if (!service) return
    await businessAction(() => updateService(service.id, patch))
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.services }),
      client.invalidateQueries({ queryKey: keys.sellServices }),
      // A lookup on another record may show the service's name.
      client.invalidateQueries({ queryKey: keys.allCustomProperties }),
    ])
  }

  const priceRow = service ? (
    <RecordRow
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

  const missing =
    viewId && loading ? (
      <LoadingBlock label="Loading service" />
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
      <SheetLayoutMenu layout="page" onLayoutChange={sheetLayout.setLayout} />
    ) : undefined

  const icon = (
    <IconTile size="hero" aria-hidden="true">
      <HugeiconsIcon
        icon={Wrench01Icon}
        aria-hidden="true"
        className="size-7"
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
              leading={icon}
              title={<bdi dir="auto">{service.name}</bdi>}
              description={service.is_active ? undefined : "Inactive"}
            />
            <RecordPageDetails>
              <ServiceProperties
                service={service}
                canWrite={canWrite}
                save={save}
                omit={["price"]}
              />
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

  if (!exit.shown || !viewId) return null
  return (
    <DatabasePeek
      label={`${service?.name ?? "Service"}, service page`}
      noun="service"
      ids={nav?.ids}
      currentId={nav?.currentId ?? viewId}
      history={{ kind: "catalog_service", id: nav?.currentId ?? viewId }}
      onSwitch={nav?.onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        service ? (
          <PeekMoreMenu label="More service actions" sheetLayout={sheetLayout}>
            {canWrite ? (
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={onManagePricing}>
                  <HugeiconsIcon icon={Money03Icon} aria-hidden="true" />
                  Pricing
                </DropdownMenuItem>
              </DropdownMenuGroup>
            ) : null}
          </PeekMoreMenu>
        ) : null
      }
    >
      {service ? (
        <div key={service.id} className="flex min-w-0 flex-col gap-4">
          <DatabasePageTitle
            leading={icon}
            value={service.name}
            label="Service name"
            placeholder="Service name"
            after={
              service.is_active ? null : (
                <Badge variant="outline">Inactive</Badge>
              )
            }
            onSave={
              canWrite
                ? (value) => {
                    if (!value) throw new Error("Enter the service name.")
                    return save({ name: value })
                  }
                : undefined
            }
          />
          <ServiceProperties
            service={service}
            canWrite={canWrite}
            save={save}
            nameInTitle
          />
        </div>
      ) : (
        missing
      )}
    </DatabasePeek>
  )
}
