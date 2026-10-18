import { useEffect, useId, useRef, useState } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Add01Icon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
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

/** One register view: its URL value, tab name, picker line and icon. */
export type RegisterViewDefinition<V extends string> = {
  value: V
  label: string
  /** One line in the + View picker. */
  description: string
  icon: IconSvgElement
}

/**
 * A register's view tabs and the + View picker, for registers other than
 * Invoices (which keeps its own copy in invoice-register-controls.tsx). Each
 * tab shows its icon and name (phones keep only the open view's name);
 * hovering a tab shows a small remove mark, and Delete removes the focused
 * tab. The picker adds a view (and opens it) or removes one; at least one
 * tab always stays. Render inside the page's `Tabs` root.
 */
export function RegisterViewTabs<V extends string>({
  label,
  views,
  tabs,
  active,
  onOpen,
  onAdd,
  onRemove,
}: {
  /** Accessible name of the tab list, for example "Customer views". */
  label: string
  views: readonly RegisterViewDefinition<V>[]
  tabs: readonly V[]
  active: V
  onOpen: (view: V) => void
  onAdd: (view: V) => void
  onRemove: (view: V) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const focusAfterRemove = useRef<V | null>(null)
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
    : views
        .map((item) => item.value)
        .filter((value) => tabs.includes(value) || value === active)
  const definition = (value: V) =>
    views.find((item) => item.value === value) ?? views[0]

  function removeTab(value: V, refocus: boolean) {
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
      <TabsList ref={listRef} variant="views" aria-label={label}>
        {shown.map((value) => {
          const view = definition(value)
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
      <RegisterViewPicker
        views={views}
        tabs={tabs}
        onOpen={onOpen}
        onAdd={onAdd}
        onRemove={(value) => removeTab(value, false)}
      />
    </div>
  )
}

function RegisterViewPicker<V extends string>({
  views,
  tabs,
  onOpen,
  onAdd,
  onRemove,
}: {
  views: readonly RegisterViewDefinition<V>[]
  tabs: readonly V[]
  onOpen: (view: V) => void
  onAdd: (view: V) => void
  onRemove: (view: V) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const searchId = useId()
  const needle = query.trim().toLocaleLowerCase()
  const matches = views.filter(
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
