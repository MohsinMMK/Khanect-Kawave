import { useState } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Add01Icon,
  Cancel01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "@/components/ui/combobox"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/**
 * One record action chip: its value, word, + Action picker line and icon.
 * Record sheets name their actions with this type.
 */
export type RecordActionDefinition<A extends string> = {
  value: A
  label: string
  /** One line in the + Action picker. */
  description: string
  icon: IconSvgElement
}

/** What the + Action picker calls its rows. */
export type RecordPickerWords = {
  /** Button text after the + (dropped when the chips run short of room). */
  button: string
  /** The + button's accessible name, for example "Add or remove actions". */
  buttonLabel: string
  /** Plural heading, for example "Actions". */
  title: string
  /** Search placeholder, for example "Find an action". */
  find: string
  /** Name of a row that is already shown. */
  open: (label: string) => string
  /** Name of a row that adds the item. */
  add: (label: string) => string
  /** Name of the row's remove button. */
  remove: (label: string) => string
  /** Remove tooltip, and the one shown when the last item must stay. */
  removeHint: string
  keepOne: string
  noMatch: string
}

/**
 * The + Action picker beside a record's action chips: find an action, add
 * it or remove it. At least one always stays.
 *
 * Built from coss's Combobox with a button trigger and the search inside the
 * popup (its "select with search" pattern), in multiple mode: the ticks mark
 * the actions that are shown. Choosing a row adds it when it was not shown
 * and closes the list; the value stays controlled, so only the caller
 * changes which actions are shown. Sized like the chips beside it (36px on
 * phones), its word dropped only when the row's labels do not fit.
 */
export function RecordActionPicker<A extends string>({
  actions,
  added,
  words,
  onPick,
  onRemove,
}: {
  actions: readonly RecordActionDefinition<A>[]
  added: readonly A[]
  words: RecordPickerWords
  /** A row was chosen; `isAdded` says whether it was already shown. */
  onPick: (value: A, isAdded: boolean) => void
  onRemove: (value: A) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const shown = actions.filter((action) => added.includes(action.value))
  return (
    <Combobox
      multiple
      items={actions}
      value={shown}
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery("")
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      autoHighlight
      itemToStringLabel={(action) => action.label}
      isItemEqualToValue={(action, other) => action.value === other.value}
      // The name and the one-line description both count as a match.
      filter={(action, text) =>
        `${action.label} ${action.description}`
          .toLocaleLowerCase()
          .includes(text.trim().toLocaleLowerCase())
      }
      onValueChange={(next) => {
        // The value is controlled: the row that was chosen is the one the
        // new selection adds, or the one it would have dropped.
        const kept = next.map((action) => action.value)
        const gained = kept.find((value) => !added.includes(value))
        const lost = added.find((value) => !kept.includes(value))
        if (gained !== undefined) onPick(gained, false)
        else if (lost !== undefined) onPick(lost, true)
        setOpen(false)
        setQuery("")
      }}
    >
      <ComboboxTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="view-chip"
            aria-label={words.buttonLabel}
          />
        }
      >
        <HugeiconsIcon
          icon={Add01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        <span
          aria-hidden="true"
          className="in-data-[labels=icons]:hidden in-data-[picker=icon]:hidden"
        >
          {words.button}
        </span>
      </ComboboxTrigger>
      <ComboboxPopup align="start" className="w-80" aria-label={words.title}>
        <div className="border-b p-2">
          <ComboboxInput
            aria-label={words.find}
            placeholder={words.find}
            showTrigger={false}
            startAddon={<HugeiconsIcon icon={Search01Icon} strokeWidth={2} />}
          />
        </div>
        <ComboboxEmpty>{words.noMatch}</ComboboxEmpty>
        <ComboboxList>
          {(action: RecordActionDefinition<A>) => {
            const isAdded = added.includes(action.value)
            const last = isAdded && added.length === 1
            return (
              <ComboboxItem
                key={action.value}
                value={action}
                aria-label={
                  isAdded ? words.open(action.label) : words.add(action.label)
                }
              >
                <HugeiconsIcon icon={action.icon} aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col items-start">
                  <span>{action.label}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {action.description}
                  </span>
                </span>
                {isAdded ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={words.remove(action.label)}
                          disabled={last}
                          // The row itself picks the action; this only removes it.
                          onClick={(event) => {
                            event.stopPropagation()
                            onRemove(action.value)
                          }}
                        />
                      }
                    >
                      <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent>
                      {last ? words.keepOne : words.removeHint}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </ComboboxItem>
            )
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  )
}
