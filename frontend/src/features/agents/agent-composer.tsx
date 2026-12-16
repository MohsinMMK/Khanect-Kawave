import {
  Fragment,
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type Ref,
  type SetStateAction,
} from "react"
import {
  ArrowUp02Icon,
  AtIcon,
  Attachment01Icon,
  Cancel01Icon,
  Clock01Icon,
  File01Icon,
  Image01Icon,
  PencilEdit02Icon,
  SlashIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { ChatStopButton } from "@/components/chat/chat-stop-button"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment"
import { Button } from "@/components/ui/button"
import {
  Composer,
  ComposerActionGroup,
  ComposerActions,
  ComposerInput,
  ComposerItem,
  ComposerList,
  ComposerPopup,
  ComposerQueued,
  ComposerSeat,
  ComposerStatus,
  ComposerSubmit,
  useComposerContext,
} from "@/components/ui/composer"
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import {
  getComposerText,
  useComposerSuggestionsContext,
  type ComposerItemValue,
  type ComposerQuery,
  type ComposerTrigger,
  type ComposerValue,
} from "@/lib/composer-editor"
import { useT, type MessageKey } from "@/lib/i18n/i18n"

import {
  limitValue,
  MAX_MESSAGE_LENGTH,
  messageLength,
  messageText,
  withoutSent,
} from "./agent-composer-text"
import type { AgentFile } from "./agent-message-parts"

/** The headings inside the "@" and "/" lists, by the items' `kind`. */
const GROUP_LABELS: Readonly<Record<string, MessageKey>> = {
  customer: "agents.composer.groupCustomers",
  do: "agents.composer.groupDo",
  ask: "agents.composer.groupAsk",
  open: "agents.composer.groupOpen",
}

const TRIGGER_BUTTONS: readonly {
  character: string
  label: MessageKey
  icon: IconSvgElement
}[] = [
  { character: "@", label: "agents.composer.mention", icon: AtIcon },
  { character: "/", label: "agents.composer.actions", icon: SlashIcon },
]

/**
 * The message box, on coss's Composer: Enter sends and Shift+Enter adds a
 * line; on a touch screen Enter adds a line and the send button sends.
 * With `shortcut` it declares `/`, so the page's search shortcut moves the
 * cursor here (`command-palette.tsx`). The text stays when a send fails, and
 * it never grows past the longest message the server saves.
 *
 * Each optional control shows only when its handler is passed: the list
 * buttons with `triggers`, Attach with `onAttach`, what the agent looks at
 * with `context`, the waiting message with `queued` and Stop with `onStop`.
 */
export function AgentComposer({
  agentName,
  onSend,
  pending = false,
  answering = false,
  shortcut = false,
  autoFocus = false,
  inputRef,
  value: controlledValue,
  onValueChange,
  placeholder,
  triggers = [],
  onQueryChange,
  onAction,
  context,
  files = [],
  onAttach,
  onRemoveFile,
  queued,
  onStop,
}: {
  agentName: string
  /** The box's contents when the page fills it (an example); else it keeps its own. */
  value?: ComposerValue
  onValueChange?: Dispatch<SetStateAction<ComposerValue>>
  /**
   * Resolves once the message is saved, as `"cleared"` when its words have
   * left the box already; a rejection keeps the text.
   */
  onSend: (text: string, value: ComposerValue) => Promise<unknown>
  pending?: boolean
  /**
   * An answer is being written and the next question has to wait for it: the
   * box takes words, Enter keeps them, and Stop stays in Send's place.
   */
  answering?: boolean
  shortcut?: boolean
  autoFocus?: boolean
  inputRef?: Ref<HTMLElement>
  placeholder?: string
  triggers?: readonly ComposerTrigger[]
  onQueryChange?: (query: ComposerQuery | null) => void
  onAction?: (item: ComposerItemValue, query: ComposerQuery) => void
  /** What the agent looks at, and how to take it away. */
  context?: { label: string; icon?: IconSvgElement; onRemove: () => void }
  files?: readonly AgentFile[]
  onAttach?: (files: readonly File[]) => void
  onRemoveFile?: (id: string) => void
  /** A message that waits for the answer to finish. */
  queued?: { text: string; onEdit: () => void; onRemove: () => void }
  onStop?: () => void
}) {
  const t = useT()
  const [ownValue, setOwnValue] = useState<ComposerValue>([])
  const value = controlledValue ?? ownValue
  const setValue = onValueChange ?? setOwnValue

  function send(next: ComposerValue) {
    const text = messageText(next)
    if (!text || pending || answering) return
    onSend(text, next).then(
      // From what is in the box by now: the person may have typed on, even in
      // another place of the same chat.
      (result) => {
        if (result !== "cleared")
          setValue((current) => withoutSent(current, text))
      },
      () => undefined
    )
  }

  const loading = triggers.some((trigger) => trigger.status === "loading")
  const typed = getComposerText(value)
  const full = messageLength(typed) >= MAX_MESSAGE_LENGTH
  const setInput = useCallback(
    (element: HTMLElement | null) => {
      if (typeof inputRef === "function") inputRef(element)
      else if (inputRef) inputRef.current = element
      if (autoFocus) element?.focus()
    },
    [inputRef, autoFocus]
  )

  return (
    <div className="flex w-full flex-col text-start">
      {queued ? (
        <ComposerQueued>
          <HugeiconsIcon
            icon={Clock01Icon}
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span dir="auto" className="min-w-0 flex-1 truncate">
            {t("agents.composer.queued", { text: queued.text })}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("agents.composer.queuedEdit")}
            onClick={queued.onEdit}
          >
            <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("agents.composer.queuedRemove")}
            onClick={queued.onRemove}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </Button>
        </ComposerQueued>
      ) : null}
      <ComposerSeat>
        <Composer
          value={value}
          onValueChange={(next) => setValue(limitValue(value, next))}
          onSubmit={send}
          triggers={triggers}
          onQueryChange={onQueryChange}
          onAction={onAction}
          submitDisabled={pending || answering}
          submitOnEnter="desktop"
          // A name still being looked up is never sent by a quick Enter.
          submitOnEmptySuggestions={!loading}
          getSuggestionsAnnouncement={(count) =>
            t("agents.composer.suggestionsCount", { count })
          }
        >
          {context ? (
            <div className="flex px-2 pt-2">
              <Button
                type="button"
                variant="filter-chip"
                size="xs"
                aria-label={t("agents.composer.removeContext", {
                  name: context.label,
                })}
                onClick={context.onRemove}
              >
                {context.icon ? (
                  <HugeiconsIcon icon={context.icon} aria-hidden="true" />
                ) : null}
                {context.label}
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
              </Button>
            </div>
          ) : null}
          {files.length > 0 ? (
            <div className="px-2 pt-2">
              <AttachmentGroup>
                {files.map((file) => (
                  <TrayFile key={file.id} file={file} onRemove={onRemoveFile} />
                ))}
              </AttachmentGroup>
            </div>
          ) : null}
          <ComposerInput
            ref={setInput}
            aria-label={t("agents.composer.label", { name: agentName })}
            aria-keyshortcuts={shortcut ? "/" : undefined}
            placeholder={placeholder ?? t("agents.composer.placeholder")}
            // An empty box has no words to tell its direction by, so its hint
            // follows the page.
            dir={typed ? "auto" : undefined}
          />
          {full ? (
            <ComposerStatus>{t("agents.composer.limit")}</ComposerStatus>
          ) : null}
          <ComposerActions>
            <ComposerActionGroup>
              {onAttach ? <AttachButton onAttach={onAttach} /> : null}
              <TriggerButtons triggers={triggers} />
            </ComposerActionGroup>
            <ComposerActionGroup align="end">
              <SendButton
                pending={pending}
                answering={answering}
                onStop={onStop}
              />
            </ComposerActionGroup>
          </ComposerActions>
          {triggers.length > 0 ? (
            <ComposerPopup>
              <SuggestionStatus />
              <ComposerList label={t("agents.composer.suggestions")}>
                <SuggestionGroups />
              </ComposerList>
            </ComposerPopup>
          ) : null}
        </Composer>
      </ComposerSeat>
    </div>
  )
}

/**
 * Stop while an answer is written and nothing can be sent: the box is empty,
 * or the next question waits. Otherwise Send.
 */
function SendButton({
  pending,
  answering,
  onStop,
}: {
  pending: boolean
  answering: boolean
  onStop?: () => void
}) {
  const t = useT()
  const { isEmpty } = useComposerContext()
  if (onStop && (isEmpty || answering))
    return <ChatStopButton label={t("agents.composer.stop")} onClick={onStop} />
  return (
    <ComposerSubmit
      render={<Button size="icon-sm" />}
      aria-label={
        pending ? t("agents.composer.sending") : t("agents.composer.send")
      }
    >
      {pending ? (
        <Spinner />
      ) : (
        <HugeiconsIcon
          icon={ArrowUp02Icon}
          strokeWidth={2}
          aria-hidden="true"
        />
      )}
    </ComposerSubmit>
  )
}

function TriggerButtons({
  triggers,
}: {
  triggers: readonly ComposerTrigger[]
}) {
  const t = useT()
  const { insertTrigger } = useComposerContext()
  return TRIGGER_BUTTONS.filter(({ character }) =>
    triggers.some((trigger) => trigger.character === character)
  ).map(({ character, label, icon }) => (
    <Button
      key={character}
      type="button"
      variant="ghost"
      size="icon-sm"
      data-trigger={character}
      aria-label={t(label)}
      onClick={() => insertTrigger(character)}
    >
      <HugeiconsIcon icon={icon} aria-hidden="true" />
    </Button>
  ))
}

function AttachButton({
  onAttach,
}: {
  onAttach: (files: readonly File[]) => void
}) {
  const t = useT()
  const picker = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept="image/*,application/pdf"
        aria-label={t("agents.composer.attach")}
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          // The same file may be picked again after it was removed.
          event.target.value = ""
          if (picked.length > 0) onAttach(picked)
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t("agents.composer.attach")}
        onClick={() => picker.current?.click()}
      >
        <HugeiconsIcon icon={Attachment01Icon} aria-hidden="true" />
      </Button>
    </>
  )
}

function TrayFile({
  file,
  onRemove,
}: {
  file: AgentFile
  onRemove?: (id: string) => void
}) {
  const t = useT()
  const adding = file.progress !== undefined && file.progress < 100
  return (
    <Attachment size="sm" state={adding ? "uploading" : "done"}>
      <AttachmentMedia>
        {adding ? (
          <Spinner aria-hidden="true" />
        ) : (
          <HugeiconsIcon
            icon={file.kind === "photo" ? Image01Icon : File01Icon}
            aria-hidden="true"
          />
        )}
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{file.name}</AttachmentTitle>
        <AttachmentDescription>{file.detail}</AttachmentDescription>
      </AttachmentContent>
      {onRemove ? (
        <AttachmentActions>
          <AttachmentAction
            type="button"
            aria-label={t("agents.composer.removeFile", { name: file.name })}
            onClick={() => onRemove(file.id)}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </AttachmentAction>
        </AttachmentActions>
      ) : null}
      {adding ? (
        // Grey: a bar in the theme colour would read as a coloured edge.
        <Progress
          value={file.progress ?? null}
          aria-label={t("agents.composer.addingFile", { name: file.name })}
          className="absolute inset-x-2 bottom-0.5 w-auto"
        >
          <ProgressTrack className="h-0.5">
            <ProgressIndicator tone="neutral" />
          </ProgressTrack>
        </Progress>
      ) : null}
    </Attachment>
  )
}

function SuggestionStatus() {
  const t = useT()
  const { status } = useComposerContext()
  if (status === "ready") return null
  return (
    <ComposerStatus>
      {status === "loading"
        ? t("agents.composer.searching")
        : t("agents.composer.searchFailed")}
    </ComposerStatus>
  )
}

/** The open list's matches, under a heading for each kind in turn. */
function SuggestionGroups() {
  const t = useT()
  const items = useComposerSuggestionsContext()?.items ?? []
  const groups: { kind: string; items: ComposerItemValue[] }[] = []
  for (const item of items) {
    const kind = item.kind ?? ""
    const last = groups.at(-1)
    if (last?.kind === kind) last.items.push(item)
    else groups.push({ kind, items: [item] })
  }
  return groups.map((group, index) => {
    const label = GROUP_LABELS[group.kind]
    return (
      <Fragment key={group.kind}>
        {index > 0 ? <Separator variant="menu" aria-hidden="true" /> : null}
        <div role="group" aria-label={label ? t(label) : undefined}>
          {label ? (
            <div
              aria-hidden="true"
              className="px-2 py-1 text-xs text-muted-foreground"
            >
              {t(label)}
            </div>
          ) : null}
          {group.items.map((item) => (
            <ComposerItem key={item.id} value={item}>
              {item.icon ? (
                <span
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground"
                >
                  {item.icon}
                </span>
              ) : null}
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {item.label}
              </span>
              {item.description ? (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {item.description}
                </span>
              ) : null}
            </ComposerItem>
          ))}
        </div>
      </Fragment>
    )
  })
}
