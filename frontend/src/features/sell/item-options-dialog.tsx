import { useId, useState } from "react"

import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { addMoney, moneyEqual, zeroMoney } from "@/lib/money"
import type { OptionGroup } from "@/lib/types"

import {
  chosenOptions,
  groupNeeds,
  groupRule,
  optionsTotal,
  type CartLineOption,
} from "./item-options"

const NONE = "__none__"

/** "+3.00" for a priced choice; nothing for a free one. */
function choicePrice(price: string) {
  return moneyEqual(price, zeroMoney()) ? null : (
    <span className="text-sm text-muted-foreground tabular-nums">+{price}</span>
  )
}

/**
 * Sell's choice of options for one made-to-order item: one exclusive choice
 * per single-choice group (with None when it is optional), checkboxes for the
 * rest. Add stays until every required group is chosen; the total includes
 * the choices. Mount it with a fresh `key` for each item so it starts empty.
 */
export function ItemOptionsDialog({
  open,
  title,
  basePrice,
  groups,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  /** The item's own price for one unit, or null while it has none. */
  basePrice: string | null
  groups: readonly OptionGroup[]
  onCancel: () => void
  onConfirm: (options: CartLineOption[]) => void
}) {
  const baseId = useId()
  const [selected, setSelected] = useState<Record<string, string[]>>({})
  const [tried, setTried] = useState(false)
  const chosen = chosenOptions(groups, selected)
  const needs = groups.map((group) => groupNeeds(group, selected[group.id]))
  const complete = needs.every((need) => need === null)
  const total = basePrice ? addMoney(basePrice, optionsTotal(chosen)) : null

  function toggle(group: OptionGroup, choiceId: string, on: boolean) {
    setSelected((current) => {
      const list = current[group.id] ?? []
      const next = on
        ? [...list.filter((id) => id !== choiceId), choiceId]
        : list.filter((id) => id !== choiceId)
      return { ...current, [group.id]: next }
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <DialogContent>
        <form
          noValidate
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            setTried(true)
            if (complete) onConfirm(chosen)
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              Choose the options for this item.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-6">
              {groups.map((group, index) => {
                const need = tried ? needs[index] : null
                const list = selected[group.id] ?? []
                if (group.max_choices === 1) {
                  const optional = group.min_choices === 0
                  return (
                    <FieldSet key={group.id}>
                      <FieldLegend variant="label">
                        {group.name}
                        <span className="ms-2 font-normal text-muted-foreground">
                          {groupRule(group)}
                        </span>
                      </FieldLegend>
                      <RadioGroup
                        value={list[0] ?? (optional ? NONE : "")}
                        onValueChange={(value) =>
                          setSelected((current) => ({
                            ...current,
                            [group.id]:
                              value && value !== NONE ? [String(value)] : [],
                          }))
                        }
                        aria-invalid={need ? true : undefined}
                      >
                        {optional ? (
                          <FieldLabel htmlFor={`${baseId}-${group.id}-none`}>
                            <Field orientation="horizontal">
                              <RadioGroupItem
                                id={`${baseId}-${group.id}-none`}
                                value={NONE}
                              />
                              <FieldContent>
                                <FieldTitle>None</FieldTitle>
                              </FieldContent>
                            </Field>
                          </FieldLabel>
                        ) : null}
                        {group.choices.map((choice) => {
                          const id = `${baseId}-${choice.id}`
                          return (
                            <FieldLabel key={choice.id} htmlFor={id}>
                              <Field orientation="horizontal">
                                <RadioGroupItem id={id} value={choice.id} />
                                <FieldContent>
                                  <FieldTitle>{choice.name}</FieldTitle>
                                </FieldContent>
                                {choicePrice(choice.price)}
                              </Field>
                            </FieldLabel>
                          )
                        })}
                      </RadioGroup>
                      {need ? <FieldError>{need}</FieldError> : null}
                    </FieldSet>
                  )
                }
                const full = list.length >= group.max_choices
                return (
                  <FieldSet key={group.id}>
                    <FieldLegend variant="label">
                      {group.name}
                      <span className="ms-2 font-normal text-muted-foreground">
                        {groupRule(group)}
                      </span>
                    </FieldLegend>
                    <div className="flex flex-col gap-3">
                      {group.choices.map((choice) => {
                        const id = `${baseId}-${choice.id}`
                        const checked = list.includes(choice.id)
                        return (
                          <FieldLabel key={choice.id} htmlFor={id}>
                            <Field
                              orientation="horizontal"
                              data-disabled={
                                !checked && full ? true : undefined
                              }
                            >
                              <Checkbox
                                id={id}
                                checked={checked}
                                disabled={!checked && full}
                                onCheckedChange={(next) =>
                                  toggle(group, choice.id, Boolean(next))
                                }
                              />
                              <FieldContent>
                                <FieldTitle>{choice.name}</FieldTitle>
                              </FieldContent>
                              {choicePrice(choice.price)}
                            </Field>
                          </FieldLabel>
                        )
                      })}
                    </div>
                    {need ? <FieldError>{need}</FieldError> : null}
                  </FieldSet>
                )
              })}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit">
              Add
              {total ? (
                <span className="tabular-nums">
                  · <MoneyText value={total} />
                </span>
              ) : null}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
