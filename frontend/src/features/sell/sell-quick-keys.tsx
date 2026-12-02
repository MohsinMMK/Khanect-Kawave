import { IconTile } from "@/components/icon-tile"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { variantImageUrl } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import { quickKeyId } from "@/lib/pos-quick-keys"
import type { PosQuickKey, PosQuickKeyPage } from "@/lib/types"

/**
 * The shop's quick keys in Sell: one tap adds the item or service. Pages
 * with keys only; more than one page shows a page tab row above the grid.
 * Each key shows the item's picture when it has one and its saved price; a
 * sold-out or archived key says so instead and does not add.
 */
export function SellQuickKeys({
  pages,
  isAvailable,
  isSoldOut = () => false,
  busy,
  error,
  onTap,
}: {
  pages: PosQuickKeyPage[]
  isAvailable: (key: PosQuickKey) => boolean
  /** Sold out for now (owner decision D5): the key says so. */
  isSoldOut?: (key: PosQuickKey) => boolean
  /** True while tapped keys are still being priced and added. */
  busy: boolean
  error: string | null
  onTap: (key: PosQuickKey) => void
}) {
  const grid = (page: PosQuickKeyPage) => (
    <div
      role="group"
      aria-label={page.name}
      aria-busy={busy}
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
    >
      {page.keys.map((key) => {
        const available = isAvailable(key)
        const note = isSoldOut(key)
          ? "Sold out"
          : !available
            ? "Not selling"
            : key.price
              ? formatMoney(key.price)
              : null
        const words = (
          <>
            <span className="line-clamp-2 break-words">{key.name}</span>
            {note ? (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {note}
              </span>
            ) : null}
          </>
        )
        return (
          <Button
            key={quickKeyId(key)}
            type="button"
            variant="outline"
            size="quick-key"
            disabled={!available}
            onClick={() => onTap(key)}
          >
            {key.image_id && key.kind === "variant" ? (
              <span className="flex w-full min-w-0 items-center gap-2">
                <IconTile size="sm" aria-hidden="true">
                  <img
                    src={variantImageUrl(key.id, key.image_id)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                  />
                </IconTile>
                <span className="flex min-w-0 flex-1 flex-col">{words}</span>
              </span>
            ) : (
              words
            )}
          </Button>
        )
      })}
    </div>
  )
  return (
    <div className="flex flex-col gap-3">
      {pages.length > 1 ? (
        <Tabs defaultValue={pages[0].name}>
          <TabsList variant="scroll" aria-label="Quick key page">
            {pages.map((page) => (
              <TabsTrigger key={page.name} value={page.name}>
                {page.name}
              </TabsTrigger>
            ))}
          </TabsList>
          {pages.map((page) => (
            <TabsContent key={page.name} value={page.name} className="mt-3">
              {grid(page)}
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        grid(pages[0])
      )}
      <FieldError>{error}</FieldError>
    </div>
  )
}
