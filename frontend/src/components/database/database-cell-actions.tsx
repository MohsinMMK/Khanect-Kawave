import { useRef, useState, type PointerEvent, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import {
  DatabaseCellActionBar,
  DatabaseCellActionButton,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import type { CellAction, CellActions } from "./database-cell-actions-model"

function ActionItem({ action }: { action: CellAction }) {
  const icon = <HugeiconsIcon icon={action.icon} aria-hidden="true" />
  return "href" in action ? (
    <DropdownMenuItem
      render={
        <a
          href={action.href}
          target={action.newTab ? "_blank" : undefined}
          rel={action.newTab ? "noreferrer" : undefined}
        />
      }
    >
      {icon}
      {action.label}
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem onClick={action.run}>
      {icon}
      {action.label}
    </DropdownMenuItem>
  )
}

/** How long a finger rests on a cell before its menu opens. */
const LONG_PRESS_MS = 500
/** How far a finger may drift (px) and still count as resting. */
const LONG_PRESS_SLOP = 8

/**
 * A cell with the cell-action pill at its end (`DatabaseCellActionBar`):
 * Copy, then ⋯ for the rest. On touch screens a long-press anywhere on the
 * cell opens a menu with Copy and the rest. An empty value adds nothing.
 */
export function DatabaseCellActions({
  actions,
  name,
  children,
}: {
  actions: CellActions | null
  /** The value as shown, for the buttons' names ("Copy number 5555 1234"). */
  name: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const press = useRef<{
    timer: ReturnType<typeof setTimeout>
    x: number
    y: number
  } | null>(null)
  /** A long-press just opened the menu, so the finger's release is not a tap. */
  const pressed = useRef(false)

  if (!actions) return children

  function cancelPress() {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "touch") return
    cancelPress()
    pressed.current = false
    press.current = {
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        press.current = null
        pressed.current = true
        setOpen(true)
      }, LONG_PRESS_MS),
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = press.current
    if (
      start &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) >
        LONG_PRESS_SLOP
    )
      cancelPress()
  }

  return (
    <div
      className="group/cell relative flex min-w-0 flex-1 self-stretch pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
      data-cell-actions=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(event) => {
        // The long-press opened the menu; the browser's own stays shut.
        if (pressed.current || press.current) event.preventDefault()
      }}
      onClickCapture={(event) => {
        // The release after a long-press does not also focus the field.
        if (!pressed.current) return
        pressed.current = false
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {children}
      <DatabaseCellActionBar>
        <DatabaseCellActionButton
          aria-label={`${actions.copy.label} ${name}`}
          title={actions.copy.label}
          onClick={"run" in actions.copy ? actions.copy.run : undefined}
        >
          <HugeiconsIcon icon={actions.copy.icon} aria-hidden="true" />
        </DatabaseCellActionButton>
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger
            render={
              <DatabaseCellActionButton
                aria-label={`More for ${name}`}
                title="More"
                // With nothing beyond Copy, the mouse needs no ⋯; touch
                // keeps it as the long-press menu's anchor.
                className={
                  actions.menu.length ? undefined : "hidden pointer-coarse:flex"
                }
              />
            }
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" width="content">
            <DropdownMenuGroup>
              {actions.menu.map((action) => (
                <ActionItem key={action.label} action={action} />
              ))}
              <ActionItem action={actions.copy} />
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </DatabaseCellActionBar>
    </div>
  )
}
