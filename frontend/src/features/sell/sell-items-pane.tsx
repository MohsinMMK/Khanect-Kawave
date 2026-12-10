import { cn } from "@/lib/utils"
import { RecordPanel } from "@/components/ui/record-panel"
import { DatabaseBar } from "@/components/ui/database"
import { type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { SectionTitle } from "@/components/workspace-heading"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { type CartLineOption } from "./item-options"
import { SellAddonPanel } from "./sell-addon-panel"
import { SellQuickKeys } from "./sell-quick-keys"
import { useAddonsPanel, type AddonsOpen } from "./use-addons-panel"
import { ENTRY_BODY } from "./sell-entry-forms"
import { IdentifierCameraScanner } from "./identifier-camera-scanner"
import { catalogSectionName, KEYS_SECTION } from "./sell-catalog"
import {
  SellCatalogBrands,
  SellCatalogTools,
  SellViewMenu,
} from "./sell-catalog-filters"
import { SellEmptySection, SellSectionTabs } from "./sell-section-tabs"
import { SellItemsPin } from "./sell-sale-panes"
import { SellCatalogGrid } from "./sell-catalog-grid"
import type { RefObject } from "react"
import type { SaleEntry, SaleEntryKind } from "./sale-entry"
import { SellEntryMenu, SellSaleHelp } from "./sell-entry-menu"
import type { useScanDraft } from "./use-scan-draft"
import type { useSellBrowse } from "./use-sell-browse"
import type { useSellCards } from "./use-sell-cards"
import type { useSellItemTab } from "./use-sell-item-tab"

/** What the seller picks from: the search field, the sections, the cards or
 * quick keys, and the form for an item entered by hand. */
export function SellItemsPane({
  itemTab,
  browse,
  cards,
  addonsPanel,
  scanDraft,
  shown,
  disabled,
  itemsLocked,
  wide,
  cartShown,
  itemEntryRef,
  entry,
  onOpenEntry,
  pageScanField,
  forms,
  addedItemMessage,
  deviceIdentity,
  taxApplied,
  canEditCatalog,
  confirmAddons,
  quickKeyError,
  quickKeysBusy,
  quickKeyAvailable,
  quickKeySoldOut,
  keyAddonPanel,
  onAddQuickKey,
  onStepQuickKey,
  onKeyAddons,
  cardAddonPanel,
  onPickCatalogItem,
  onStepCatalogItem,
  onCardAddons,
  acceptScannedIdentifier,
}: {
  itemTab: ReturnType<typeof useSellItemTab>
  browse: ReturnType<typeof useSellBrowse>
  cards: ReturnType<typeof useSellCards>
  addonsPanel: ReturnType<typeof useAddonsPanel>
  scanDraft: ReturnType<typeof useScanDraft>
  shown: boolean
  disabled: boolean
  itemsLocked: boolean
  wide: boolean
  cartShown: boolean
  itemEntryRef: RefObject<HTMLFieldSetElement | null>
  entry: SaleEntry | null
  onOpenEntry: (kind: SaleEntryKind | null) => void
  pageScanField: ReactNode
  forms: ReactNode
  addedItemMessage: string
  deviceIdentity: boolean
  taxApplied: boolean | undefined
  canEditCatalog: boolean
  confirmAddons: (
    open: AddonsOpen,
    options: CartLineOption[],
    quantity: string
  ) => void
  quickKeyError: string | null
  quickKeysBusy: number
  quickKeyAvailable: Parameters<typeof SellQuickKeys>[0]["isAvailable"]
  quickKeySoldOut: Parameters<typeof SellQuickKeys>[0]["isSoldOut"]
  keyAddonPanel: Parameters<typeof SellQuickKeys>[0]["renderPanel"]
  onAddQuickKey: Parameters<typeof SellQuickKeys>[0]["onAdd"]
  onStepQuickKey: Parameters<typeof SellQuickKeys>[0]["onStep"]
  onKeyAddons: Parameters<typeof SellQuickKeys>[0]["onAddons"]
  cardAddonPanel: Parameters<typeof SellCatalogGrid>[0]["renderPanel"]
  onPickCatalogItem: Parameters<typeof SellCatalogGrid>[0]["onAdd"]
  onStepCatalogItem: Parameters<typeof SellCatalogGrid>[0]["onStep"]
  onCardAddons: Parameters<typeof SellCatalogGrid>[0]["onAddons"]
  acceptScannedIdentifier: (identifier: string) => void
}) {
  const {
    servicesOn,
    quickKeyPages,
    hasQuickKeys,
    variants,
    catalogView,
    changeCatalogView,
    shownItemTab,
  } = itemTab
  const {
    sellSections,
    sectionTab,
    browsedView,
    pageFieldShown,
    catalogShown,
    browsedSection,
    emptySection,
    browsedItems,
    browsedProducts,
    itemTitles,
  } = browse
  const {
    catalogCounts,
    itemCounts,
    itemsById,
    sellView,
    setSellView,
    chosenSizes,
    chooseSize,
    cardAddons,
  } = cards
  const { addons, changeAddonDraft, markAddonsFocused, showAddons } =
    addonsPanel
  const { pageScanError, identifierScannerOpen, setIdentifierScannerOpen } =
    scanDraft
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {shown ? (
        <fieldset
          disabled={disabled || itemsLocked}
          // Beside the cart the items stay in sight through Review and
          // Sale complete, but out of reach, so the sale cannot change
          // under its payment.
          inert={itemsLocked}
          ref={itemEntryRef}
          aria-label="Add sale items"
          className={cn(
            "flex min-w-0 flex-col gap-4",
            itemsLocked && "opacity-60"
          )}
        >
          <RecordPanel
            aria-labelledby="sell-add-heading"
            render={<section />}
            variant="plain"
            // Clipped without becoming a scroller, so its controls
            // can pin to the items pane.
            className="w-full min-w-0 overflow-clip"
          >
            <SellItemsPin
              revealHead={Boolean(pageScanError)}
              head={
                <>
                  <SectionTitle id="sell-add-heading" className="sr-only">
                    Add an item
                  </SectionTitle>
                  {/* Row 1: Back from a form, the search-or-scan
                  field, + Item and the help (owner decision, 5 Dec
                  2026). */}
                  <div className="flex min-w-0 items-start gap-2">
                    {entry ? (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenEntry(null)}
                      >
                        <HugeiconsIcon
                          icon={ArrowLeft01Icon}
                          data-icon="inline-start"
                          className="rtl:rotate-180"
                        />
                        Back
                      </Button>
                    ) : null}
                    {pageFieldShown ? (
                      // Part of the page body: arrival puts focus here.
                      <div data-sell-body="" className="min-w-0 flex-1">
                        {pageScanField}
                      </div>
                    ) : (
                      <div className="flex-1" />
                    )}
                    <SellEntryMenu
                      deviceIdentity={deviceIdentity}
                      servicesOn={servicesOn}
                      shownItemTab={shownItemTab}
                      onOpen={onOpenEntry}
                    />
                    <SellSaleHelp taxApplied={taxApplied} />
                  </div>
                  {/* With the cart open beside the items the line is only
                  heard, since the cart shows it; showing it would push
                  the cards down. */}
                  <p
                    role="status"
                    className={cn(
                      "text-xs font-medium text-muted-foreground not-empty:pt-2",
                      wide && cartShown && "sr-only"
                    )}
                  >
                    {addedItemMessage}
                  </p>
                </>
              }
            >
              {/* Row 2: the sections, then Filter, Sort and View. */}
              <DatabaseBar>
                <SellSectionTabs
                  // With a form open no section is shown, so its tab
                  // goes back to the section rather than opening its
                  // menu.
                  value={entry ? undefined : sectionTab}
                  sections={sellSections}
                  keys={hasQuickKeys}
                  services={servicesOn}
                  canEdit={canEditCatalog}
                  onChange={(section) => {
                    onOpenEntry(null)
                    if (section !== catalogView.section)
                      // A new section starts with its own brands;
                      // Keys drops a search, which only cards use.
                      changeCatalogView({
                        section,
                        brand: undefined,
                        ...(section === KEYS_SECTION ? { q: undefined } : {}),
                      })
                  }}
                />
                {catalogShown ? (
                  <SellCatalogTools
                    view={browsedView}
                    sectionItems={browsedSection}
                    onChange={changeCatalogView}
                  />
                ) : null}
                {pageFieldShown ? (
                  <SellViewMenu value={sellView} onChange={setSellView} />
                ) : null}
              </DatabaseBar>
              {/* Row 3: the count and the section's brands. */}
              {catalogShown ? (
                <SellCatalogBrands
                  view={browsedView}
                  sectionItems={browsedSection}
                  shown={browsedProducts}
                  onChange={changeCatalogView}
                />
              ) : null}
            </SellItemsPin>
            <div className="flex min-w-0 flex-col gap-4">
              {addons?.place === "page" ? (
                <SellAddonPanel
                  id="sell-addons-page"
                  title={addons.title}
                  basePrice={addons.basePrice}
                  groups={addons.groups}
                  draft={addons.draft}
                  onDraftChange={changeAddonDraft}
                  autoFocus={!addons.focused}
                  onFocused={markAddonsFocused}
                  withQuantity={addons.withQuantity}
                  message={addons.message}
                  onCancel={() => showAddons(null)}
                  onConfirm={(options, quantity) =>
                    confirmAddons(addons, options, quantity)
                  }
                />
              ) : null}
              {shownItemTab === "keys" && !catalogShown ? (
                <section
                  aria-label="Quick keys"
                  data-sell-body=""
                  className={ENTRY_BODY}
                >
                  <SellQuickKeys
                    pages={quickKeyPages}
                    items={itemsById}
                    titles={itemTitles}
                    inSale={itemCounts.inSale}
                    plain={itemCounts.plain}
                    addons={cardAddons}
                    isAvailable={quickKeyAvailable}
                    isSoldOut={quickKeySoldOut}
                    busy={quickKeysBusy > 0}
                    error={quickKeyError}
                    openId={addons?.place === "card" ? addons.cardId : null}
                    layout={sellView}
                    renderPanel={keyAddonPanel}
                    onAdd={onAddQuickKey}
                    onStep={onStepQuickKey}
                    onAddons={onKeyAddons}
                  />
                </section>
              ) : null}
              {catalogShown ? (
                <section
                  aria-label="Browse items"
                  data-sell-body=""
                  className={ENTRY_BODY}
                >
                  <div className="flex min-w-0 flex-col gap-4">
                    {quickKeyError ? (
                      <FieldError>{quickKeyError}</FieldError>
                    ) : null}
                    {browsedItems.length ? (
                      <SellCatalogGrid
                        label={catalogSectionName(
                          sellSections.sections,
                          browsedView.section
                        )}
                        items={browsedItems}
                        chosen={chosenSizes}
                        inSale={catalogCounts.inSale}
                        plain={catalogCounts.plain}
                        busy={quickKeysBusy > 0}
                        layout={sellView}
                        addons={cardAddons}
                        openProduct={
                          addons?.place === "card" ? addons.cardId : null
                        }
                        renderPanel={cardAddonPanel}
                        onChoose={chooseSize}
                        onAdd={onPickCatalogItem}
                        onStep={onStepCatalogItem}
                        onAddons={onCardAddons}
                      />
                    ) : emptySection ? (
                      <SellEmptySection
                        sectionId={emptySection.id}
                        name={emptySection.name}
                        items={variants.data ?? []}
                        canEdit={canEditCatalog}
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {variants.isPending
                          ? "Loading items…"
                          : "No items match. Clear a filter to see more."}
                      </p>
                    )}
                  </div>
                </section>
              ) : null}
              {forms}
            </div>
          </RecordPanel>
        </fieldset>
      ) : null}
      {identifierScannerOpen ? (
        <IdentifierCameraScanner
          onOpenChange={setIdentifierScannerOpen}
          onScan={acceptScannedIdentifier}
        />
      ) : null}
    </div>
  )
}
