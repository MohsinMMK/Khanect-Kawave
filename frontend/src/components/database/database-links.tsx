import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DatabaseCellButton } from "@/components/ui/database"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

import { DatabaseReadCell } from "./database-cells"
import { useOpenRecordLink, type RecordLink } from "./database-links-model"

/*
 * Linked records (DESIGN.md "Database views"): a record that names another
 * record shows it as a chip, and pressing the chip opens that record over
 * the one in use. One chip, one way to open and one picker for every
 * register, record page and property the shop adds itself.
 */

const CHIP = "max-w-full min-w-0 shrink justify-start"

/** A linked record's chip, which opens it; plain words with no record. */
export function RecordLinkChip({
  link,
  onOpen,
}: {
  link: RecordLink
  /** Leave out for a chip that only shows the name. */
  onOpen?: (link: RecordLink) => void
}) {
  const name = <bdi className="truncate">{link.label}</bdi>
  if (!link.kind) return <span className="flex min-w-0">{name}</span>
  if (!onOpen) {
    return (
      <Badge variant="outline" size="lg" className={CHIP}>
        {name}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      size="lg"
      className={CHIP}
      render={
        <button
          type="button"
          aria-label={`Open ${link.label}`}
          onClick={(event) => {
            // The chip opens its own record, not the row it sits in.
            event.stopPropagation()
            onOpen(link)
          }}
        />
      }
    >
      {name}
    </Badge>
  )
}

function Chips({
  links,
  wrapped,
  onOpen,
}: {
  links: readonly RecordLink[]
  wrapped: boolean
  onOpen?: (link: RecordLink) => void
}) {
  return (
    <span className={cn("flex min-w-0 gap-1", wrapped && "flex-wrap")}>
      {links.map((link) => (
        <RecordLinkChip
          key={link.id || link.label}
          link={link}
          onOpen={onOpen}
        />
      ))}
    </span>
  )
}

/** A read-only linked records cell: each record a chip that opens it. */
export function DatabaseLinksReadCell({
  links,
  wrapped = false,
}: {
  links: readonly RecordLink[]
  wrapped?: boolean
}) {
  const open = useOpenRecordLink()
  return (
    <DatabaseReadCell wrapped={wrapped}>
      {links.length ? (
        <Chips links={links} wrapped={wrapped} onOpen={open} />
      ) : null}
    </DatabaseReadCell>
  )
}

function failed(error: unknown) {
  toast.error(error instanceof Error ? error.message : "Could not save.")
}

/**
 * A linked records cell that can change: the chips, and a list that opens
 * a linked record, unlinks it, or finds another by name to link. Each
 * change saves the whole set.
 */
export function DatabaseLinksCell({
  id,
  links,
  label,
  search,
  onSave,
  wrapped = false,
  find,
}: {
  /** The property's id: keeps its search results apart from others'. */
  id: string
  links: readonly RecordLink[]
  label: string
  /** Records to link whose name holds the text. */
  search: (text: string) => Promise<readonly RecordLink[]>
  onSave: (next: RecordLink[]) => Promise<unknown> | void
  wrapped?: boolean
  /** The search field's name, such as "Find a person"; else a record. */
  find?: string
}) {
  const [pending, setPending] = useState<readonly RecordLink[] | null>(null)
  const current = pending ?? links

  function save(next: RecordLink[]) {
    setPending(next)
    Promise.resolve()
      .then(() => onSave(next))
      .catch(failed)
      .finally(() => setPending(null))
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <DatabaseCellButton
            wrapped={wrapped}
            aria-label={`${label}: ${
              current.map((link) => link.label).join(", ") || "Empty"
            }`}
          />
        }
      >
        {current.length ? (
          <Chips links={current} wrapped={wrapped} />
        ) : (
          <span className="text-muted-foreground">Empty</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-72">
        <LinksPicker
          id={id}
          links={current}
          label={label}
          find={find}
          search={search}
          onSave={save}
        />
      </PopoverContent>
    </Popover>
  )
}

function LinksPicker({
  id,
  links,
  label,
  find,
  search,
  onSave,
}: {
  id: string
  links: readonly RecordLink[]
  label: string
  find?: string
  search: (text: string) => Promise<readonly RecordLink[]>
  onSave: (next: RecordLink[]) => void
}) {
  const open = useOpenRecordLink()
  const [text, setText] = useState("")
  const needle = text.trim()
  const { data: found, isPending } = useQuery({
    queryKey: keys.recordLinkSearch(id, needle),
    queryFn: () => search(needle),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
  const offered = (found ?? []).filter(
    (record) => !links.some((link) => link.id === record.id)
  )
  return (
    <div className="flex flex-col gap-2">
      {links.length ? (
        <ul className="flex flex-col gap-1">
          {links.map((link) => (
            <li key={link.id} className="flex min-w-0 items-center gap-1">
              <span className="flex min-w-0 flex-1">
                <RecordLinkChip link={link} onOpen={open} />
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${link.label}`}
                onClick={() =>
                  onSave(links.filter((other) => other.id !== link.id))
                }
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        type="search"
        size="sm"
        aria-label={find ?? `Find a record to link to ${label}`}
        placeholder="Search by name"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <ul className="flex max-h-56 flex-col overflow-y-auto">
        {offered.map((record) => (
          <li key={record.id}>
            <button
              type="button"
              className="flex min-h-9 w-full min-w-0 items-center rounded-sm px-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:min-h-8"
              onClick={() => onSave([...links, record])}
            >
              <bdi className="truncate">{record.label}</bdi>
            </button>
          </li>
        ))}
        {!offered.length && !isPending ? (
          <li className="px-2 py-1.5 text-sm text-muted-foreground">
            Nothing matches
          </li>
        ) : null}
      </ul>
    </div>
  )
}
