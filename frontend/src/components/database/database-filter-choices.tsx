import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu"

import { OptionChip } from "./database-cells"
import type { DatabaseFilter } from "./database-model"
import type { DatabaseViews } from "./use-database-views"

/**
 * One filter's choices, the same in the Filter menu, a rule chip and a
 * column's header menu: one choice ("Status is") or any of several
 * ("Balance is any of").
 */
export function FilterChoices({
  views,
  filter,
  label = true,
}: {
  views: DatabaseViews
  filter: DatabaseFilter
  label?: boolean
}) {
  const chosen = views.active.filters[filter.id] ?? []

  if (!filter.multiple) {
    return (
      <DropdownMenuGroup>
        {label ? (
          <DropdownMenuLabel>{filter.label} is</DropdownMenuLabel>
        ) : null}
        <DropdownMenuRadioGroup
          value={chosen[0] ?? ""}
          onValueChange={(value: string) =>
            views.setFilter(filter.id, value ? [value] : [])
          }
        >
          <DropdownMenuRadioItem value="" closeOnClick={false}>
            {filter.anyLabel ?? "Any"}
          </DropdownMenuRadioItem>
          {filter.options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              closeOnClick={false}
            >
              <OptionChip option={option} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    )
  }

  return (
    <DropdownMenuGroup>
      {label ? (
        <DropdownMenuLabel>{filter.label} is any of</DropdownMenuLabel>
      ) : null}
      {filter.options.map((option) => (
        <DropdownMenuCheckboxItem
          key={option.value}
          checked={chosen.includes(option.value)}
          closeOnClick={false}
          onCheckedChange={() =>
            views.setFilter(
              filter.id,
              chosen.includes(option.value)
                ? chosen.filter((value) => value !== option.value)
                : [...chosen, option.value]
            )
          }
        >
          <OptionChip option={option} />
        </DropdownMenuCheckboxItem>
      ))}
    </DropdownMenuGroup>
  )
}
