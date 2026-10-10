import { useState } from "react"

import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { moneyEqual } from "@/lib/money"
import type { SalesWorkItem } from "@/lib/types"
import {
  canRefreshPrices,
  type QuoteTransitionState,
} from "./use-quote-transition"

/**
 * Records acceptance with one explicit price choice: keep the captured
 * prices, or refresh to current prices when they changed. Each choice shows
 * the promotion-adjusted amount acceptance freezes.
 */
export function QuoteAcceptanceDialog({
  open,
  onOpenChange,
  work,
  transition,
  title,
  onAccepted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  work: SalesWorkItem
  transition: QuoteTransitionState
  title: string
  /** Runs after a successful acceptance, e.g. to show the next actions. */
  onAccepted?: () => void
}) {
  const [priceAction, setPriceAction] = useState<"keep" | "refresh">("keep")
  const refreshable = canRefreshPrices(work)
  const keepNet = work.keep_preview?.net ?? work.total
  const showPriceChoice =
    refreshable &&
    (!work.refresh_preview || !moneyEqual(keepNet, work.refresh_preview.net))
  const choice = showPriceChoice ? priceAction : "keep"
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && transition.isLocked()) return
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Acceptance freezes the chosen prices. It does not reserve stock,
            record payment or post a sale; availability is checked again when
            the order is invoiced.
          </DialogDescription>
        </DialogHeader>
        {transition.error ? <ErrorAlert error={transition.error} /> : null}
        {showPriceChoice ? (
          <fieldset disabled={transition.pending} className="min-w-0">
            <RadioGroup
              aria-label="Prices to accept"
              value={choice}
              onValueChange={(value) => {
                if (value === "keep" || value === "refresh")
                  setPriceAction(value)
              }}
            >
              <AcceptanceChoice
                value="keep"
                label="Accept captured prices"
                preview={work.keep_preview}
                fallbackNet={keepNet}
              />
              {refreshable ? (
                <AcceptanceChoice
                  value="refresh"
                  label="Refresh prices and accept"
                  preview={work.refresh_preview}
                  fallbackNet={null}
                />
              ) : null}
            </RadioGroup>
          </fieldset>
        ) : (
          <p className="text-sm">
            Total to accept · <MoneyText value={keepNet} />
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={transition.pending}
            onClick={() => onOpenChange(false)}
          >
            Back
          </Button>
          <Button
            disabled={transition.pending || work.has_availability_changes}
            onClick={() =>
              transition.run(
                work,
                { action: "accept", priceAction: choice },
                () => {
                  onOpenChange(false)
                  onAccepted?.()
                }
              )
            }
          >
            {transition.pending ? "Working…" : "Confirm acceptance"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AcceptanceChoice({
  value,
  label,
  preview,
  fallbackNet,
}: {
  value: "keep" | "refresh"
  label: string
  preview: SalesWorkItem["keep_preview"]
  fallbackNet: string | null
}) {
  const id = `quote-accept-${value}`
  const net = preview?.net ?? fallbackNet
  return (
    <div className="flex items-start gap-3">
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <Label htmlFor={id}>
        <span className="flex flex-col items-start gap-1">
          <span>
            {label}
            {net ? (
              <>
                {" "}
                · <MoneyText value={net} />
              </>
            ) : null}
          </span>
          {preview ? (
            <span className="text-xs text-muted-foreground">
              Gross <MoneyText value={preview.gross} /> · discount{" "}
              <MoneyText value={preview.discount} /> · net{" "}
              <MoneyText value={preview.net} />
            </span>
          ) : null}
        </span>
      </Label>
    </div>
  )
}

/** Confirmation for a legacy issue or a cancellation. */
export function QuoteConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = false,
  transition,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  transition: QuoteTransitionState
  onConfirm: () => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && transition.isLocked()) return
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {transition.error ? <ErrorAlert error={transition.error} /> : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={transition.pending}
            onClick={() => onOpenChange(false)}
          >
            Back
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={transition.pending}
            onClick={onConfirm}
          >
            {transition.pending ? "Working…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
