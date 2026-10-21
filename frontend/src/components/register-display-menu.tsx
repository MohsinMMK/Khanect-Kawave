import { HugeiconsIcon } from "@hugeicons/react"
import { Sorting05Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useT } from "@/lib/i18n/i18n"

export type SortDirection = "asc" | "desc"

/** One server sort key as the Display menu offers it. */
export type RegisterSortOption<K extends string> = {
  key: K
  label: string
  /** Order names, ascending then descending, for example A to Z, Z to A. */
  directions: readonly [string, string]
  /** The order a newly chosen key starts in. */
  initial: SortDirection
}

/** A column the viewer may hide from the List view. */
export type RegisterColumnOption<C extends string> = { id: C; label: string }

/**
 * The register Display menu every register uses: the server sort key and
 * order (left out for a register the server cannot sort, such as Devices or
 * Stock history) and, when `columns` is given, which optional List columns
 * show.
 */
export function RegisterDisplayMenu<K extends string, C extends string>({
  sortKey,
  direction,
  options,
  onSortChange,
  columns,
  hiddenColumns = [],
  onToggleColumn,
}: {
  /** Leave the four sort props out for a columns-only menu. */
  sortKey?: K
  direction?: SortDirection
  options?: readonly RegisterSortOption<K>[]
  onSortChange?: (key: K, direction: SortDirection) => void
  /** Optional List columns; leave out in views without columns. */
  columns?: readonly RegisterColumnOption<C>[]
  hiddenColumns?: readonly C[]
  onToggleColumn?: (column: C, shown: boolean) => void
}) {
  const t = useT()
  const current = options?.length
    ? (options.find((option) => option.key === sortKey) ?? options[0])
    : undefined
  const sortable = Boolean(current && direction && onSortChange)
  const triggerLabel =
    current && direction
      ? t("toolbar.display.optionsSorted", {
          label: current.label,
          direction: current.directions[direction === "asc" ? 0 : 1],
        })
      : t("toolbar.display.options")
  const showColumns = Boolean(columns?.length && onToggleColumn)
  // Nothing to sort and no column to hide: no Display button at all.
  if (!sortable && !showColumns) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="fit-label"
            aria-label={triggerLabel}
          />
        }
      >
        <HugeiconsIcon icon={Sorting05Icon} aria-hidden="true" />
        <span aria-hidden="true" className="in-data-[labels=icons]:hidden">
          {t("toolbar.display")}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {sortable && current && direction && options && onSortChange ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {t("toolbar.display.sortBy")}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={current.key}
                onValueChange={(next: K) => {
                  const option = options.find((item) => item.key === next)
                  if (option) onSortChange(option.key, option.initial)
                }}
              >
                {options.map((option) => (
                  <DropdownMenuRadioItem key={option.key} value={option.key}>
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {t("toolbar.display.order")}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={direction}
                onValueChange={(next: SortDirection) =>
                  onSortChange(current.key, next)
                }
              >
                <DropdownMenuRadioItem value="asc">
                  {current.directions[0]}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="desc">
                  {current.directions[1]}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </>
        ) : null}
        {showColumns && columns && onToggleColumn ? (
          <>
            {sortable ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {t("toolbar.display.columns")}
              </DropdownMenuLabel>
              {columns.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  checked={!hiddenColumns.includes(column.id)}
                  onCheckedChange={(checked) =>
                    onToggleColumn(column.id, checked)
                  }
                >
                  {column.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
