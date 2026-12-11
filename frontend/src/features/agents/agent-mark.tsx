import type { CSSProperties } from "react"
import { SparklesIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { IconTile } from "@/components/icon-tile"

import { agentInk } from "./agents-model"

const MARK_SIZES = {
  /** A chat row or a Previous chats card. */
  xs: { tile: "xs", icon: "size-3.5" },
  /** A tab, a sheet title, a settings row. */
  drawer: { tile: "drawer", icon: "size-4" },
  /** The Ask page's greeting. */
  lg: { tile: "lg", icon: "size-6" },
  /** Create agent's preview; the tile sizes its own icon. */
  hero: { tile: "hero", icon: undefined },
} as const

/**
 * An agent's mark: its colour as a tile with the sparkle in a colour that
 * stays readable on it. The colour is the person's own choice, so it is
 * drawn from the value rather than a theme token.
 */
export function AgentMark({
  colour,
  size = "drawer",
  className,
}: {
  colour: string
  size?: keyof typeof MARK_SIZES
  className?: string
}) {
  const preset = MARK_SIZES[size]
  return (
    <IconTile
      size={preset.tile}
      aria-hidden="true"
      tone="colour"
      className={className}
      style={
        { "--tile": colour, "--tile-ink": agentInk(colour) } as CSSProperties
      }
    >
      <HugeiconsIcon
        icon={SparklesIcon}
        strokeWidth={1.8}
        className={preset.icon}
      />
    </IconTile>
  )
}
