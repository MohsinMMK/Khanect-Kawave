import type { ReactNode } from "react"

import { FieldError } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { PosQuickKey, PosQuickKeyPage, SellVariant } from "@/lib/types"

import { useLanguage } from "@/lib/i18n/i18n"

import { quickKeyCardId, sellCardNames } from "./sell-catalog"
import { SellCardGrid } from "./sell-catalog-grid"
import { SellKeyCard, type SellAddons, type SellLayout } from "./sell-item-card"

/**
 * The shop's quick keys in Sell (owner decision, 4 Dec 2026): each key is
 * the same card as the Sell page's products, on the same grid, so Add, the
 * stepper and add-ons work alike. Pages with keys only; more than one page
 * shows a page tab row above the grid. A sold-out or archived key says so
 * and does not add. A refused tap is said above the cards, where it is seen.
 */
export function SellQuickKeys({
  pages,
  items,
  titles,
  inSale,
  plain,
  addons,
  isAvailable,
  isSoldOut = () => false,
  busy,
  error,
  openId = null,
  layout = "gallery",
  viewSwitch,
  renderPanel,
  onAdd,
  onStep,
  onAddons,
}: {
  pages: PosQuickKeyPage[]
  /** The items on sale, by item id. */
  items: ReadonlyMap<string, SellVariant>
  /** Each item's name in the cart, by item id. */
  titles: ReadonlyMap<string, string>
  /** How much of each item the sale holds, by item id. */
  inSale: ReadonlyMap<string, number>
  /** Each item's plain line quantity, by item id. */
  plain: ReadonlyMap<string, string>
  /** Products with add-ons, by product id. */
  addons: ReadonlyMap<string, Exclude<SellAddons, "none">>
  isAvailable: (key: PosQuickKey) => boolean
  /** Sold out for now (owner decision D5): the key says so. */
  isSoldOut?: (key: PosQuickKey) => boolean
  /** True while tapped keys are still being priced and added. */
  busy: boolean
  error: string | null
  /** The key card whose add-on panel is open. */
  openId?: string | null
  layout?: SellLayout
  /** The Gallery/List switch, at the end of the page tabs. */
  viewSwitch?: ReactNode
  renderPanel?: (key: PosQuickKey, width: number) => ReactNode
  onAdd: (key: PosQuickKey) => void
  onStep: (key: PosQuickKey, direction: 1 | -1) => void
  onAddons: (key: PosQuickKey) => void
}) {
  const language = useLanguage()
  const keyItem = (key: PosQuickKey) =>
    key.kind === "variant" ? items.get(key.id) : undefined
  // Keys have no brand line, so only an Arabic name needs the quiet line.
  const keepsMeta = (page: PosQuickKeyPage) =>
    page.keys.some((key) => {
      const item = keyItem(key)
      return (
        sellCardNames({
          productName: item?.product_name ?? key.name,
          localName: item?.local_name,
          brand: "",
          language,
        }).meta !== ""
      )
    })
  const card = (key: PosQuickKey, width: number, metaRow: boolean) => {
    const item = keyItem(key)
    const id = quickKeyCardId(key)
    const keyAddons = item ? (addons.get(item.product_id) ?? "none") : "none"
    return (
      <SellKeyCard
        cardId={id}
        quickKey={key}
        item={item}
        title={
          key.kind === "variant" ? (titles.get(key.id) ?? key.name) : key.name
        }
        inSale={key.kind === "variant" ? (inSale.get(key.id) ?? 0) : 0}
        quantity={key.kind === "variant" ? (plain.get(key.id) ?? null) : null}
        available={isAvailable(key)}
        soldOut={isSoldOut(key)}
        language={language}
        metaRow={metaRow}
        addons={keyAddons}
        open={openId === id}
        layout={layout}
        width={width}
        onAdd={onAdd}
        onStep={onStep}
        onAddons={keyAddons === "none" ? undefined : onAddons}
      />
    )
  }
  const grid = (page: PosQuickKeyPage) => {
    const metaRow = keepsMeta(page)
    return (
      <SellCardGrid
        label={page.name}
        entries={page.keys}
        idOf={quickKeyCardId}
        layout={layout}
        busy={busy}
        openId={openId}
        metaRow={metaRow}
        renderCard={(key, width) => card(key, width, metaRow)}
        renderPanel={renderPanel}
      />
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <FieldError>{error}</FieldError>
      {pages.length > 1 ? (
        <Tabs defaultValue={pages[0].name}>
          {/* Pinned just under the Sell page's own controls as the keys
              scroll; the background hides the keys passing beneath. */}
          <div className="sticky top-(--sell-items-held,0px) z-10 flex min-w-0 items-center gap-2 bg-background pb-3">
            <div className="min-w-0 flex-1">
              <TabsList variant="scroll" aria-label="Quick key page">
                {pages.map((page) => (
                  <TabsTrigger key={page.name} value={page.name}>
                    {page.name}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            {viewSwitch}
          </div>
          {pages.map((page) => (
            <TabsContent key={page.name} value={page.name}>
              {grid(page)}
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <>
          {viewSwitch ? (
            <div className="flex justify-end">{viewSwitch}</div>
          ) : null}
          {grid(pages[0])}
        </>
      )}
    </div>
  )
}
