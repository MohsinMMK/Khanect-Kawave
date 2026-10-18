import { useEffect, useId, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  Cancel01Icon,
  Sorting05Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { TabsList, TabsTrigger, TabsTriggerRemove } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { RegisterSort, RegisterSortKey, SalesSummary } from "@/lib/types"
import {
  INVOICE_PAYMENT_FILTERS,
  INVOICE_SORT_KEYS,
  type InvoicePaymentFilter,
  type InvoiceView,
} from "./invoice-search"
import {
  DIRECTION_LABELS,
  INVOICE_VIEWS,
  OPTIONAL_INVOICE_COLUMNS,
  SORT_LABELS,
  invoiceViewDefinition,
  paymentFilterLabel,
  sortLabel,
  type OptionalInvoiceColumn,
} from "./invoice-views"

/**
 * The register's view tabs and the + View picker. Each tab shows its icon and
 * name (phones keep only the open view's name); hovering a tab shows a small
 * remove mark, and Delete removes the focused tab. The picker adds a view (and
 * opens it) or removes one; at least one tab always stays.
 */
export function InvoiceViewTabs({
  tabs,
  active,
  onOpen,
  onAdd,
  onRemove,
}: {
  tabs: readonly InvoiceView[]
  active: InvoiceView
  onOpen: (view: InvoiceView) => void
  onAdd: (view: InvoiceView) => void
  onRemove: (view: InvoiceView) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const focusAfterRemove = useRef<InvoiceView | null>(null)
  useEffect(() => {
    const target = focusAfterRemove.current
    if (!target) return
    const tab = listRef.current?.querySelector<HTMLElement>(
      `[data-view="${target}"]`
    )
    if (tab) {
      focusAfterRemove.current = null
      tab.focus()
    }
  })
  // The open view always has a tab, even after it was removed from the set.
  const shown = tabs.includes(active)
    ? tabs
    : INVOICE_VIEWS.map((item) => item.value).filter(
        (value) => tabs.includes(value) || value === active
      )

  function removeTab(value: InvoiceView, refocus: boolean) {
    // Removing the open view opens its neighbour, so no stray tab stays.
    const rest = tabs.filter((item) => item !== value)
    const stays =
      value === active
        ? rest[Math.min(tabs.indexOf(value), rest.length - 1)]
        : active
    if (value === active && stays) onOpen(stays)
    onRemove(value)
    // Keyboard removal hands focus to the tab that stays open.
    if (refocus) focusAfterRemove.current = stays ?? null
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <TabsList ref={listRef} variant="views" aria-label="Invoice views">
        {shown.map((value) => {
          const view = invoiceViewDefinition(value)
          const removable = tabs.includes(value) && tabs.length > 1
          return (
            <TabsTrigger
              key={value}
              value={value}
              data-view={value}
              aria-label={view.label}
              aria-keyshortcuts={removable ? "Delete" : undefined}
              onKeyDown={(event) => {
                if (
                  removable &&
                  (event.key === "Delete" || event.key === "Backspace")
                ) {
                  event.preventDefault()
                  removeTab(value, true)
                }
              }}
            >
              <HugeiconsIcon icon={view.icon} aria-hidden="true" />
              <span
                aria-hidden="true"
                className={value === active ? undefined : "max-sm:sr-only"}
              >
                {view.label}
              </span>
              {removable ? (
                <TabsTriggerRemove onRemove={() => removeTab(value, false)} />
              ) : null}
            </TabsTrigger>
          )
        })}
      </TabsList>
      <ViewPicker
        tabs={tabs}
        onOpen={onOpen}
        onAdd={onAdd}
        onRemove={(value) => removeTab(value, false)}
      />
    </div>
  )
}

function ViewPicker({
  tabs,
  onOpen,
  onAdd,
  onRemove,
}: {
  tabs: readonly InvoiceView[]
  onOpen: (view: InvoiceView) => void
  onAdd: (view: InvoiceView) => void
  onRemove: (view: InvoiceView) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const searchId = useId()
  const needle = query.trim().toLocaleLowerCase()
  const matches = INVOICE_VIEWS.filter(
    (view) =>
      !needle ||
      `${view.label} ${view.description}`.toLocaleLowerCase().includes(needle)
  )
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery("")
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="quiet"
            size="sm"
            aria-label="Add or remove views"
          />
        }
      >
        <HugeiconsIcon
          icon={Add01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        <span aria-hidden="true" className="max-lg:sr-only">
          View
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" variant="compact-menu" className="w-80">
        <PopoverHeader className="sr-only">
          <PopoverTitle>Views</PopoverTitle>
        </PopoverHeader>
        <label htmlFor={searchId} className="sr-only">
          Find a view
        </label>
        <Input
          id={searchId}
          type="search"
          value={query}
          placeholder="Find a view"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="mt-2 flex flex-col gap-1" aria-label="Views">
          {matches.map((view) => {
            const added = tabs.includes(view.value)
            const last = added && tabs.length === 1
            return (
              <li key={view.value} className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="menu-row"
                  size="menu-row"
                  className="min-w-0 flex-1"
                  aria-label={
                    added ? `Open ${view.label}` : `Add ${view.label} view`
                  }
                  onClick={() => {
                    if (!added) onAdd(view.value)
                    onOpen(view.value)
                    setOpen(false)
                    setQuery("")
                  }}
                >
                  <HugeiconsIcon icon={view.icon} aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col items-start">
                    <span>{view.label}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {view.description}
                    </span>
                  </span>
                  {added ? (
                    <HugeiconsIcon
                      icon={Tick02Icon}
                      aria-hidden="true"
                      className="text-primary"
                    />
                  ) : null}
                </Button>
                {added ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${view.label} tab`}
                          disabled={last}
                          onClick={() => onRemove(view.value)}
                        />
                      }
                    >
                      <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent>
                      {last ? "Keep at least one tab" : "Remove tab"}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <span aria-hidden="true" className="size-8 shrink-0" />
                )}
              </li>
            )
          })}
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              No view matches.
            </li>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The View menu: sort order for every record view and, in the List view,
 * which columns show. Due date and amount order apply to invoices only.
 */
export function InvoiceViewMenu({
  sort,
  onSortChange,
  invoices,
  columns,
  hiddenColumns,
  onToggleColumn,
}: {
  sort: RegisterSort
  onSortChange: (sort: RegisterSort) => void
  /** False for returns: due date and amount order are not offered. */
  invoices: boolean
  /** Show the column choices (List view). */
  columns: boolean
  hiddenColumns: readonly OptionalInvoiceColumn[]
  onToggleColumn: (column: OptionalInvoiceColumn, shown: boolean) => void
}) {
  const [key, direction] = sort.split("_") as [RegisterSortKey, "asc" | "desc"]
  const keys = INVOICE_SORT_KEYS.filter(
    (item) => invoices || (item !== "due" && item !== "total")
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="quiet"
            size="label-from-md"
            aria-label={`Display options. Sorted by ${sortLabel(sort)}`}
          />
        }
      >
        <HugeiconsIcon icon={Sorting05Icon} aria-hidden="true" />
        <span aria-hidden="true" className="max-md:hidden">
          Display
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Sort by</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={key}
            onValueChange={(next: RegisterSortKey) =>
              // Dates read newest first; every other key starts ascending.
              onSortChange(`${next}_${next === "date" ? "desc" : "asc"}`)
            }
          >
            {keys.map((item) => (
              <DropdownMenuRadioItem key={item} value={item}>
                {SORT_LABELS[item]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Order</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={direction}
            onValueChange={(next: "asc" | "desc") =>
              onSortChange(`${key}_${next}`)
            }
          >
            <DropdownMenuRadioItem value="asc">
              {DIRECTION_LABELS[key][0]}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="desc">
              {DIRECTION_LABELS[key][1]}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {columns ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Columns</DropdownMenuLabel>
              {OPTIONAL_INVOICE_COLUMNS.filter(
                (column) =>
                  invoices ||
                  (column.id !== "due" &&
                    column.id !== "payment" &&
                    column.id !== "outstanding")
              ).map((column) => (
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

/**
 * Payment status checkboxes for the Filter popover. Counts and amounts come
 * from the server summary for the same date scope; none show while it loads
 * or if it fails.
 */
export function PaymentStatusFilter({
  value,
  onChange,
  summary,
}: {
  value: readonly InvoicePaymentFilter[]
  onChange: (value: InvoicePaymentFilter[]) => void
  summary: SalesSummary | undefined
}) {
  const id = useId()
  return (
    <FieldSet>
      <FieldLegend variant="label">Payment status</FieldLegend>
      {INVOICE_PAYMENT_FILTERS.map((state) => {
        const checked = value.includes(state)
        const bucket = summary?.[state]
        return (
          <Field key={state} orientation="horizontal">
            <Checkbox
              id={`${id}-${state}`}
              checked={checked}
              onCheckedChange={(next) =>
                onChange(
                  next === true
                    ? [...value, state]
                    : value.filter((item) => item !== state)
                )
              }
            />
            <FieldLabel htmlFor={`${id}-${state}`} className="flex-1">
              <span className="flex flex-1 items-center justify-between gap-2">
                <span>{paymentFilterLabel(state)}</span>
                {bucket ? (
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {bucket.count} · <MoneyText value={bucket.amount} />
                  </span>
                ) : null}
              </span>
            </FieldLabel>
          </Field>
        )
      })}
    </FieldSet>
  )
}
