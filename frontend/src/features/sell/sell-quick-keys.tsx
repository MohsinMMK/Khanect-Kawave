import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { quickKeyId } from "@/lib/pos-quick-keys"
import type { PosQuickKey, PosQuickKeyPage } from "@/lib/types"

/**
 * The shop's quick keys in Sell: one tap adds the item or service. Pages
 * with keys only; more than one page shows a page tab row above the grid.
 */
export function SellQuickKeys({
  pages,
  isAvailable,
  busy,
  error,
  onTap,
}: {
  pages: PosQuickKeyPage[]
  isAvailable: (key: PosQuickKey) => boolean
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
        return (
          <Button
            key={quickKeyId(key)}
            type="button"
            variant="outline"
            size="quick-key"
            disabled={!available}
            onClick={() => onTap(key)}
          >
            <span className="line-clamp-2 break-words">{key.name}</span>
            {available ? null : (
              <span className="text-xs font-normal text-muted-foreground">
                Not selling
              </span>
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
