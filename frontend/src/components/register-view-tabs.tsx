import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react"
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
import { useT, type Translate } from "@/lib/i18n/i18n"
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
 * A register's view tabs and the + View picker, shared by every register.
 * Each tab shows its icon and name (phones, and rows short of room, keep only the open view's name);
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
  badges,
  tabActions,
  locked = false,
}: {
  /** Accessible name of the tab list, for example "Customer views". */
  label: string
  views: readonly RegisterViewDefinition<V>[]
  tabs: readonly V[]
  active: V
  onOpen: (view: V) => void
  onAdd: (view: V) => void
  onRemove: (view: V) => void
  /**
   * A count shown inside a tab after its name (for example due notes); its
   * label joins the tab's accessible name.
   */
  badges?: Partial<Record<V, { node: ReactNode; label: string }>>
  /** A small button right after a tab (for example + beside Notes). */
  tabActions?: Partial<Record<V, ReactNode>>
  /**
   * While the open view is saving (a journal being posted), every other
   * tab and the picker are disabled so nothing half-saved is left behind.
   */
  locked?: boolean
}) {
  const t = useT()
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
          const removable = !locked && tabs.includes(value) && tabs.length > 1
          const badge = badges?.[value]
          return (
            <Fragment key={value}>
              <TabsTrigger
                value={value}
                data-view={value}
                disabled={locked && value !== active}
                aria-label={
                  badge ? `${view.label}, ${badge.label}` : view.label
                }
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
                  className={
                    value === active
                      ? undefined
                      : "in-data-[labels=icons]:sr-only max-sm:sr-only"
                  }
                >
                  {view.label}
                </span>
                {badge?.node}
                {removable ? (
                  <TabsTriggerRemove onRemove={() => removeTab(value, false)} />
                ) : null}
              </TabsTrigger>
              {tabActions?.[value]}
            </Fragment>
          )
        })}
      </TabsList>
      <RegisterItemPicker
        items={views}
        added={tabs}
        words={viewPickerWords(t)}
        disabled={locked}
        onPick={(value, added) => {
          if (!added) onAdd(value)
          onOpen(value)
        }}
        onRemove={(value) => removeTab(value, false)}
      />
    </div>
  )
}

/** What a + picker calls its items: views here, actions on a record. */
export type RegisterPickerWords = {
  /** Button text after the + (from the laptop breakpoint). */
  button: string
  /** The + button's accessible name, for example "Add or remove views". */
  buttonLabel: string
  /** Plural heading, for example "Views". */
  title: string
  /** Search placeholder, for example "Find a view". */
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

/** The + View picker's words in the interface language. */
function viewPickerWords(t: Translate): RegisterPickerWords {
  return {
    button: t("toolbar.views.button"),
    buttonLabel: t("toolbar.views.buttonLabel"),
    title: t("toolbar.views.title"),
    find: t("toolbar.views.find"),
    open: (label) => t("toolbar.views.open", { label }),
    add: (label) => t("toolbar.views.add", { label }),
    remove: (label) => t("toolbar.views.remove", { label }),
    removeHint: t("toolbar.views.removeHint"),
    keepOne: t("toolbar.views.keepOne"),
    noMatch: t("toolbar.views.noMatch"),
  }
}

/**
 * The + picker beside a row of register chips: find an item, add it or
 * remove it. At least one item always stays. Register view tabs use it as
 * + View; a record header uses it for its one-tap actions.
 */
export function RegisterItemPicker<V extends string>({
  items: views,
  added: tabs,
  words,
  onPick,
  onRemove,
  chip = false,
  disabled = false,
}: {
  items: readonly RegisterViewDefinition<V>[]
  added: readonly V[]
  words: RegisterPickerWords
  /** A row was chosen; `added` says whether it was already shown. */
  onPick: (value: V, added: boolean) => void
  onRemove: (value: V) => void
  /**
   * Sized like the record action chips beside it (44px on phones), its
   * label dropped only when the row's labels do not fit (or, on a full
   * record page, when that alone keeps the chips to fewer lines).
   */
  chip?: boolean
  disabled?: boolean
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
            variant="outline"
            size={chip ? "view-chip" : "sm"}
            disabled={disabled}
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
          className={
            chip
              ? "in-data-[labels=icons]:hidden in-data-[picker=icon]:hidden"
              : "max-lg:sr-only"
          }
        >
          {words.button}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" variant="compact-menu" className="w-80">
        <PopoverHeader className="sr-only">
          <PopoverTitle>{words.title}</PopoverTitle>
        </PopoverHeader>
        <label htmlFor={searchId} className="sr-only">
          {words.find}
        </label>
        <Input
          id={searchId}
          type="search"
          value={query}
          placeholder={words.find}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="mt-2 flex flex-col gap-1" aria-label={words.title}>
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
                    added ? words.open(view.label) : words.add(view.label)
                  }
                  onClick={() => {
                    onPick(view.value, added)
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
                          aria-label={words.remove(view.label)}
                          disabled={last}
                          onClick={() => onRemove(view.value)}
                        />
                      }
                    >
                      <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent>
                      {last ? words.keepOne : words.removeHint}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <span
                    aria-hidden="true"
                    className="size-8 shrink-0 max-md:size-11"
                  />
                )}
              </li>
            )
          })}
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {words.noMatch}
            </li>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
