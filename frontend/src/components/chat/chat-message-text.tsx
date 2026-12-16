import type { ComponentProps, ReactElement } from "react"

import { cn } from "@/lib/utils"

export type ChatMessageTextProps = Omit<ComponentProps<"p">, "children"> & {
  text: string
  /** The exact names that were mentioned, without the "@". */
  mentions?: readonly string[]
  /** Still being written: the text ends in a block caret. */
  streaming?: boolean
}

/** Splits the text at each known "@Name", longest name first. */
function splitMentions(text: string, mentions: readonly string[]) {
  const names = [...new Set(mentions.filter(Boolean))].sort(
    (first, second) => second.length - first.length
  )
  if (names.length === 0) return [{ text, mention: false, at: 0 }]
  const pattern = new RegExp(
    `(@(?:${names
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")}))(?![\\p{L}\\p{N}])`,
    "gu"
  )
  let at = 0
  return text
    .split(pattern)
    .map((part, index) => {
      const piece = { text: part, mention: index % 2 === 1, at }
      at += part.length
      return piece
    })
    .filter((piece) => piece.text.length > 0)
}

/**
 * From coss UI's chat (`@coss/chat`). Text is always text, never HTML.
 * Changed: a mention may be more than one word, so it is matched against the
 * names the caller knows, and it takes the composer token's chip look. A
 * message still being written ends in a block caret.
 */
export function ChatMessageText({
  text,
  mentions = [],
  streaming = false,
  className,
  ...props
}: ChatMessageTextProps): ReactElement {
  return (
    <p
      dir="auto"
      data-slot="chat-message-text"
      className={cn("text-sm wrap-anywhere whitespace-pre-wrap", className)}
      {...props}
    >
      {splitMentions(text, mentions).map((piece) =>
        piece.mention ? (
          <span
            key={piece.at}
            data-slot="chat-message-mention"
            className="rounded-sm bg-info/10 box-decoration-clone px-1 font-medium text-info-foreground"
          >
            {piece.text}
          </span>
        ) : (
          piece.text
        )
      )}
      {streaming && (
        <span
          aria-hidden="true"
          data-slot="chat-message-caret"
          className="ms-0.5 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-foreground align-text-bottom motion-reduce:animate-none"
        />
      )}
    </p>
  )
}
