import { useState } from "react"

import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { displayQuantity } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"

import { lineAmount, type CartLine } from "./sale-lines"
import {
  itemsShare,
  nextEvenShare,
  parseSplitWays,
  SPLIT_MAX_WAYS,
} from "./sale-split"

type SplitMode = "even" | "items"

/**
 * Sell › Payment › Split the bill: evenly or by the items each guest had.
 * It fills the next payment's amount; staff still add each payment. Give it
 * a `key` that changes with the cart so a new bill starts a new split.
 */
export function SaleSplitBill({
  amountDue,
  remaining,
  lines,
  guests,
  onUse,
  disabled,
}: {
  amountDue: string
  remaining: string
  lines: readonly CartLine[]
  /** Dine-in guests, the first guess at how many ways. */
  guests: number | null
  onUse: (amount: string) => void
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<SplitMode>("even")
  const [waysText, setWaysText] = useState(
    String(guests && guests >= 2 && guests <= SPLIT_MAX_WAYS ? guests : 2)
  )
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set())
  const ways = parseSplitWays(waysText)
  const evenShare = ways ? nextEvenShare({ amountDue, ways, remaining }) : null
  const guestShare = itemsShare({
    amountDue,
    lines,
    chosen,
    settled,
    remaining,
  })

  function toggle(key: string, on: boolean) {
    setChosen((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }

  function useGuestShare() {
    if (!guestShare) return
    onUse(guestShare)
    setSettled((current) => new Set([...current, ...chosen]))
    setChosen(new Set())
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        render={<Button type="button" variant="ghost" size="sm" />}
      >
        Split the bill
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-3">
        <Tabs
          value={mode}
          onValueChange={(value) => setMode(value as SplitMode)}
        >
          <TabsList aria-label="Split the bill">
            <TabsTrigger value="even">Evenly</TabsTrigger>
            <TabsTrigger value="items">By item</TabsTrigger>
          </TabsList>
          <TabsContent value="even">
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="sell-split-ways">Ways</Label>
                <Input
                  id="sell-split-ways"
                  className="w-20 text-end"
                  value={waysText}
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={disabled}
                  aria-invalid={ways ? undefined : true}
                  aria-describedby={ways ? undefined : "sell-split-ways-error"}
                  onChange={(event) => setWaysText(event.target.value)}
                />
              </div>
              {!ways ? (
                <FieldError id="sell-split-ways-error" className="text-end">
                  Use 2 to {SPLIT_MAX_WAYS}.
                </FieldError>
              ) : evenShare ? (
                <SplitShareRow
                  label={`Share ${evenShare.number} of ${ways}`}
                  amount={evenShare.amount}
                  onUse={() => onUse(evenShare.amount)}
                  disabled={disabled}
                />
              ) : (
                <p className="text-muted-foreground">Every share is paid.</p>
              )}
            </div>
          </TabsContent>
          <TabsContent value="items">
            <div className="flex flex-col gap-3 text-sm">
              <ul
                className="flex flex-col gap-2"
                aria-label="Items this guest had"
              >
                {lines.map((line) => {
                  const paid = settled.has(line.key)
                  const amount = lineAmount(line)
                  return (
                    <li
                      key={line.key}
                      className="flex items-center justify-between gap-4"
                    >
                      <Label htmlFor={`sell-split-${line.key}`}>
                        <Checkbox
                          id={`sell-split-${line.key}`}
                          checked={paid || chosen.has(line.key)}
                          disabled={disabled || paid}
                          onCheckedChange={(checked) =>
                            toggle(line.key, checked)
                          }
                        />
                        {line.kind === "accessory" && line.quantity !== "1"
                          ? `${displayQuantity(line.quantity)} × ${line.label}`
                          : line.label}
                      </Label>
                      {paid ? (
                        <span className="text-muted-foreground">Paid</span>
                      ) : amount ? (
                        <MoneyText value={amount} />
                      ) : null}
                    </li>
                  )
                })}
              </ul>
              {guestShare ? (
                <SplitShareRow
                  label="This guest"
                  amount={guestShare}
                  onUse={useGuestShare}
                  disabled={disabled}
                />
              ) : (
                <p className="text-muted-foreground">
                  Tick what this guest had.
                </p>
              )}
              {settled.size > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="self-start"
                  disabled={disabled}
                  onClick={() => {
                    setSettled(new Set())
                    setChosen(new Set())
                  }}
                >
                  Start over
                </Button>
              ) : null}
            </div>
          </TabsContent>
        </Tabs>
      </CollapsibleContent>
    </Collapsible>
  )
}

function SplitShareRow({
  label,
  amount,
  onUse,
  disabled,
}: {
  label: string
  amount: string
  onUse: () => void
  disabled: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span>{label}</span>
      <div className="flex items-center gap-3">
        <MoneyText value={amount} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={`Use ${shopCurrency()} ${amount} for the next payment`}
          onClick={onUse}
        >
          Use
        </Button>
      </div>
    </div>
  )
}
