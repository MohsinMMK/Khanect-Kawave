import { useState, type Ref } from "react"
import { ArrowUp02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { useT } from "@/lib/i18n/i18n"

/**
 * The message box: Enter sends, Shift+Enter adds a line. With `shortcut`
 * it declares `/`, so the page's search shortcut moves the cursor here
 * (`command-palette.tsx`). The text stays when a send fails.
 */
export function AgentComposer({
  agentName,
  onSend,
  pending = false,
  shortcut = false,
  autoFocus = false,
  inputRef,
  text: controlledText,
  onTextChange,
}: {
  agentName: string
  /** The box's text when the page fills it (an example); else it keeps its own. */
  text?: string
  onTextChange?: (text: string) => void
  /** Resolves once the message is saved; a rejection keeps the text. */
  onSend: (text: string) => Promise<unknown>
  pending?: boolean
  shortcut?: boolean
  autoFocus?: boolean
  inputRef?: Ref<HTMLTextAreaElement>
}) {
  const t = useT()
  const [ownText, setOwnText] = useState("")
  const text = controlledText ?? ownText
  const setText = (next: string | ((current: string) => string)) => {
    const value = typeof next === "function" ? next(text) : next
    if (onTextChange) onTextChange(value)
    else setOwnText(value)
  }
  const ready = text.trim().length > 0 && !pending

  function send() {
    if (!ready) return
    const message = text.trim()
    onSend(message).then(
      () => setText((current) => (current.trim() === message ? "" : current)),
      () => undefined
    )
  }

  return (
    <form
      className="w-full"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <InputGroup>
        <InputGroupTextarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              send()
            }
          }}
          aria-label={t("agents.composer.label", { name: agentName })}
          aria-keyshortcuts={shortcut ? "/" : undefined}
          placeholder={t("agents.composer.placeholder")}
          dir="auto"
          rows={2}
          maxLength={4000}
          autoFocus={autoFocus}
        />
        <InputGroupAddon align="block-end" className="justify-between">
          <span className="text-xs text-muted-foreground max-sm:hidden">
            {t("agents.composer.hint")}
          </span>
          <InputGroupButton
            type="submit"
            variant="default"
            size="icon-sm"
            className="ms-auto"
            disabled={!ready}
            aria-label={
              pending ? t("agents.composer.sending") : t("agents.composer.send")
            }
          >
            {pending ? (
              <Spinner />
            ) : (
              <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}
