import { useId, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useIsMobile } from "@/hooks/use-mobile"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { DeviceView } from "@/lib/types"
import { fetchAvailableUnits, type DeviceModel } from "./use-item-lookup"

/** Above this many units the picker offers an identifier filter. */
const FILTER_THRESHOLD = 6

function unitIdentifiers(device: DeviceView): string {
  return device.identifiers.map((item) => item.value).join(" / ") || device.id
}

function unitDetails(device: DeviceView): string {
  return [
    staffLabel(device.condition_at_acquisition),
    device.location_name ?? device.location_code,
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * Chooses one available unit of a serialized model (scanned box barcode,
 * SKU or a model suggestion). Units already on the document are left out;
 * the server still checks availability when the document is posted.
 */
export function UnitPickerDialog({
  model,
  existingDeviceIds,
  onPick,
  onOpenChange,
}: {
  model: DeviceModel
  existingDeviceIds: readonly string[]
  onPick: (device: DeviceView) => void
  onOpenChange: (open: boolean) => void
}) {
  const isMobile = useIsMobile()
  const filterId = useId()
  const [filter, setFilter] = useState("")
  const available = useQuery({
    queryKey: keys.devices(`available-units:${model.variantId}`),
    queryFn: () => fetchAvailableUnits(model.variantId),
  })
  const units = available.data?.units ?? []
  const choices = units.filter((unit) => !existingDeviceIds.includes(unit.id))
  const needle = filter.trim().toLocaleLowerCase()
  const shown = needle
    ? choices.filter((unit) =>
        unit.identifiers.some((item) =>
          item.value.toLocaleLowerCase().includes(needle)
        )
      )
    : choices

  const title = "Choose a unit"
  const description = `${model.title} is sold by IMEI or serial. Choose the unit for this document.`

  let body
  if (available.isPending) {
    body = (
      <p role="status" className="flex items-center gap-2 text-sm">
        <Spinner aria-hidden="true" />
        Loading available units…
      </p>
    )
  } else if (available.isError) {
    body = (
      <Alert variant="destructive">
        <AlertTitle>Could not load available units</AlertTitle>
        <AlertDescription>
          {available.error instanceof ApiRequestError
            ? available.error.message
            : "Check the connection and try again."}
        </AlertDescription>
      </Alert>
    )
  } else if (!choices.length) {
    body = (
      <Empty variant="compact">
        <EmptyHeader>
          <EmptyTitle>
            {units.length
              ? `No other ${model.title} units in stock`
              : `No ${model.title} units in stock`}
          </EmptyTitle>
          <EmptyDescription>
            {units.length
              ? "Every available unit is already on this document."
              : "Receive stock first, or scan another item."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-3">
        {choices.length > FILTER_THRESHOLD ? (
          <Field>
            <FieldLabel htmlFor={filterId}>Filter by IMEI or serial</FieldLabel>
            <Input
              id={filterId}
              value={filter}
              autoComplete="off"
              inputMode="search"
              onChange={(event) => setFilter(event.target.value)}
            />
          </Field>
        ) : null}
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {shown.length === choices.length
            ? `${choices.length} available`
            : `${shown.length} of ${choices.length} available`}
        </p>
        <ul aria-label={`Available ${model.title} units`}>
          {shown.map((unit) => (
            <li key={unit.id}>
              <Button
                type="button"
                variant="menu-row"
                size="menu-row"
                onClick={() => onPick(unit)}
              >
                <span className="flex min-w-0 flex-col items-start py-1 text-start whitespace-normal">
                  <bdi dir="ltr" className="font-mono break-all">
                    {unitIdentifiers(unit)}
                  </bdi>
                  <span className="text-xs font-normal text-muted-foreground">
                    {unitDetails(unit)}
                  </span>
                </span>
              </Button>
            </li>
          ))}
        </ul>
        {available.data?.truncated ? (
          <p className="text-xs text-muted-foreground">
            Only the first available devices are listed. Scan or type the IMEI
            or serial to add another unit.
          </p>
        ) : null}
      </div>
    )
  }

  const actions = (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => onOpenChange(false)}
      >
        Cancel
      </Button>
      {available.isError ? (
        <Button type="button" onClick={() => void available.refetch()}>
          Try again
        </Button>
      ) : null}
    </>
  )

  if (isMobile) {
    return (
      <Drawer open onOpenChange={onOpenChange} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4">
            {body}
          </div>
          <DrawerFooter>{actions}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
