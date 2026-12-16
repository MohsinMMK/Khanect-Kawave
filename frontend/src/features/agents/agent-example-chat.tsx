import { use, useEffect, useRef, useState, type Ref } from "react"
import {
  Alert02Icon,
  ArrowDown01Icon,
  Copy01Icon,
  RefreshIcon,
  ThumbsUpIcon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ChatDatePill } from "@/components/chat/chat-date-pill"
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SectionTitle } from "@/components/workspace-heading"
import { useMinWidth } from "@/hooks/use-min-width"
import type { ComposerTrigger, ComposerValue } from "@/lib/composer-editor"
import { useLanguage, useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

import { AGENT_PANEL_MIN_WIDTH, AgentChatProvider } from "./agent-chat-provider"
import {
  AgentAnswer,
  AgentChatBody,
  AgentChatFrame,
  AgentChatLog,
  PersonMessage,
} from "./agent-chat-view"
import { AgentComposer } from "./agent-composer"
import { composerValue } from "./agent-composer-text"
import {
  BILL_PART,
  chaseFrames,
  draftFrames,
  EMAIL_ERROR_PART,
  emailFrames,
  EMPTY_EXAMPLE,
  EXAMPLE_MOMENTS,
  exampleMoment,
  plainFrames,
  REMINDERS_PART,
  SEND_PART,
  sendFrames,
  stoppedParts,
  type ExampleChat,
  type ExampleFrame,
  type ExampleMoment,
  type ExampleTurn,
} from "./agent-example-story"
import { exampleWords, type ExampleWords } from "./agent-example-words"
import { AgentMark } from "./agent-mark"
import type {
  AgentFile,
  AgentPart,
  AgentPartHandlers,
  AgentPartIcon,
} from "./agent-message-parts"
import { PART_ICONS } from "./agent-part-icons"
import { AgentSuggestionList } from "./agent-message-parts-view"
import type { Agent } from "./agents-api"
import { useAgentGreeting } from "./use-agent-greeting"

/**
 * The example chat: every part an agent's answer can have, told as one made-up
 * story, so the approved pictures can be used in the app before an AI is
 * connected. Development only: the panel loads it behind
 * `import.meta.env.DEV`, so a production build has none of it. Nothing here
 * calls the server, and a picked file never leaves the browser.
 */
export default function AgentExampleChat({
  agent,
  inputRef,
}: {
  agent: Agent
  inputRef?: Ref<HTMLElement>
}) {
  const t = useT()
  const words = exampleWords(useLanguage())
  const greeting = useAgentGreeting()
  const example = useExample(words)
  const { chat } = example
  const [value, setValue] = useState<ComposerValue>([])
  const frame = useRef<HTMLDivElement>(null)
  const scroll = useChatScroll({
    active: chat.turns.length > 0,
    itemCount: chat.turns.length,
  })
  // What the person says always comes into view, however far up they read.
  const following =
    <Args extends unknown[]>(act: (...args: Args) => void) =>
    (...args: Args) => {
      scroll.resetScroll()
      act(...args)
    }
  const acting: Example = {
    ...example,
    send: following(example.send),
    retryFailed: following(example.retryFailed),
    answer: following(example.answer),
    confirm: following(example.confirm),
    handleErrorAction: following(example.handleErrorAction),
  }
  const beside = useMinWidth(AGENT_PANEL_MIN_WIDTH)
  const { close } = use(AgentChatProvider)
  const lastTurn = chat.turns.at(-1)
  const asks = lastTurn?.parts.some((part) => part.type === "question")

  // The "/" list opens once the menu has given the cursor back.
  const opening = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(opening.current), [])
  function show(moment: ExampleMoment) {
    example.show(moment)
    setValue(composerValue(moment === "files" ? words.fileNext : ""))
    clearTimeout(opening.current)
    if (moment === "mentions")
      opening.current = setTimeout(() => {
        frame.current?.querySelector<HTMLElement>('[data-trigger="/"]')?.click()
      }, 400)
  }

  return (
    <div ref={frame} className="flex min-h-0 flex-1 flex-col">
      <ExampleBar
        words={words}
        onStart={() => {
          setValue(composerValue(""))
          example.start()
        }}
        onShow={show}
      />
      <AgentChatFrame
        layout="panel"
        composer={
          <div className="flex flex-col gap-2">
            {chat.offline ? (
              <Alert variant="warning">
                <HugeiconsIcon icon={Alert02Icon} aria-hidden="true" />
                <AlertDescription>{words.offline}</AlertDescription>
              </Alert>
            ) : null}
            <AgentComposer
              agentName={agent.name}
              inputRef={inputRef}
              value={value}
              onValueChange={setValue}
              onSend={async (text) => acting.send(text)}
              placeholder={
                asks
                  ? words.typeAnswer
                  : chat.answering
                    ? words.another
                    : t("agents.composer.panelPlaceholder")
              }
              triggers={exampleTriggers(words)}
              context={
                chat.context
                  ? {
                      label: chat.context,
                      icon: UserGroupIcon,
                      onRemove: example.removeContext,
                    }
                  : undefined
              }
              files={chat.files}
              onAttach={example.attach}
              onRemoveFile={example.removeFile}
              queued={
                chat.queued === null
                  ? undefined
                  : {
                      text: chat.queued,
                      onEdit: () => {
                        setValue(composerValue(chat.queued ?? ""))
                        example.removeQueued()
                      },
                      onRemove: example.removeQueued,
                    }
              }
              onStop={chat.answering ? example.stop : undefined}
            />
          </div>
        }
      >
        {chat.turns.length === 0 ? (
          <AgentChatBody layout="panel">
            <div className="my-auto flex flex-col items-center gap-6 text-center">
              <div className="flex flex-col items-center gap-3">
                <AgentMark colour={agent.colour} size="lg" />
                <SectionTitle level={3}>{greeting}</SectionTitle>
              </div>
              <AgentSuggestionList
                tone="secondary"
                label={t("agents.welcome.suggestions")}
                suggestions={[{ id: "ask", text: words.ask, icon: "payments" }]}
                onSuggestion={() => example.chase()}
              />
            </div>
          </AgentChatBody>
        ) : (
          <AgentChatLog layout="panel" scroll={scroll}>
            {/* A normal line of the chat: a pinned one covers the words. */}
            <ChatDatePill className="static">
              {t("agents.history.today")}
            </ChatDatePill>
            {chat.turns.map((turn) => (
              <Turn
                key={`${example.round}-${turn.id}`}
                turn={turn}
                agent={agent}
                example={acting}
                onOpenPage={beside ? undefined : close}
                last={turn === lastTurn}
                mentions={[words.adil, words.arjun, words.amber, words.yousef]}
              />
            ))}
          </AgentChatLog>
        )}
      </AgentChatFrame>
    </div>
  )
}

/** Says in plain sight that this is an example, and jumps between its moments. */
function ExampleBar({
  words,
  onStart,
  onShow,
}: {
  words: ExampleWords
  onStart: () => void
  onShow: (moment: ExampleMoment) => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
      <Badge variant="secondary" size="lg">
        {words.badge}
      </Badge>
      <p className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">
        {words.note}
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button type="button" variant="outline" size="sm" />}
        >
          {words.jump}
          <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onStart}>{words.start}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{words.states}</DropdownMenuLabel>
            {EXAMPLE_MOMENTS.map(({ id, label }) => (
              <DropdownMenuItem key={id} onClick={() => onShow(id)}>
                {words[label]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function Turn({
  turn,
  agent,
  example,
  onOpenPage,
  last,
  mentions,
}: {
  turn: ExampleTurn
  agent: Agent
  example: Example
  /** On a phone the chat covers the page a source opens. */
  onOpenPage?: () => void
  last: boolean
  mentions: readonly string[]
}) {
  if (turn.from === "person")
    return (
      <PersonMessage
        parts={turn.parts}
        sentAt={turn.sentAt}
        state={turn.failed ? "failed" : undefined}
        onRetry={turn.failed ? example.retryFailed : undefined}
        mentions={mentions}
      />
    )
  // Only the newest answer can be acted on, and only once it is written.
  const open = last && !example.chat.answering
  const handlers: AgentPartHandlers = open
    ? {
        onAnswer: example.answer,
        onConfirm: example.confirm,
        onSuggestion: (suggestion) => example.send(suggestion.text),
        onDraftChange: example.changeDraft,
      }
    : {}
  return (
    <AgentAnswer
      agent={agent}
      parts={turn.parts}
      sentAt={turn.sentAt}
      busy={last && example.chat.answering}
      mentions={mentions}
      actions={
        turn.finished && open ? (
          <FinishedActions turn={turn} onAgain={example.askAgain} />
        ) : null
      }
      onErrorAction={
        example.chat.answering ? undefined : example.handleErrorAction
      }
      onOpenPage={onOpenPage}
      {...handlers}
    />
  )
}

function FinishedActions({
  turn,
  onAgain,
}: {
  turn: ExampleTurn
  onAgain: () => void
}) {
  const t = useT()
  const [good, setGood] = useState(false)
  const answer = turn.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("agents.part.copy")}
        onClick={() => {
          navigator.clipboard.writeText(answer).then(
            () => toast.success(t("agents.part.copied")),
            () => toast.error(t("agents.part.copyFailed"))
          )
        }}
      >
        <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("agents.part.askAgain")}
        onClick={onAgain}
      >
        <HugeiconsIcon icon={RefreshIcon} aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("agents.part.goodAnswer")}
        aria-pressed={good}
        onClick={() => setGood((current) => !current)}
      >
        <HugeiconsIcon
          icon={ThumbsUpIcon}
          aria-hidden="true"
          className={good ? "fill-current" : undefined}
        />
      </Button>
    </>
  )
}

function exampleTriggers(w: ExampleWords): ComposerTrigger[] {
  const fills = (
    id: string,
    label: string,
    kind: string,
    icon: AgentPartIcon,
    area?: string
  ) => ({
    id,
    label,
    kind,
    icon: <HugeiconsIcon icon={PART_ICONS[icon]} size={16} />,
    type: "text" as const,
    text: label,
    description: area,
  })
  return [
    {
      character: "@",
      items: [w.adil, w.arjun, w.amber, w.yousef].map((name) => ({
        id: name,
        label: name,
        kind: "customer",
        icon: <HugeiconsIcon icon={UserIcon} size={16} />,
      })),
    },
    {
      character: "/",
      items: [
        fills("reminder", w.doReminder, "do", "email", w.customers),
        fills("quote", w.doQuote, "do", "file", w.areaSales),
        fills("report", w.doReport, "do", "reports", w.areaDashboard),
        fills("owes", w.askOwes, "ask", "payments"),
        fills("reorder", w.askReorder, "ask", "stock"),
        fills("sold", w.askSold, "ask", "reports"),
      ],
    },
  ]
}

function wantsCalm(): boolean {
  return (
    document.documentElement.dataset.motion === "reduce" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
}

/** "340 KB" or "1.2 MB". */
function fileSize(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`
}

function exampleFile(file: File, id: string, w: ExampleWords): AgentFile {
  const photo = file.type.startsWith("image/")
  const label = photo
    ? w.filePhoto
    : file.type === "application/pdf"
      ? w.filePdf
      : w.fileOther
  return {
    id,
    name: file.name,
    detail: label.replace("{size}", fileSize(file.size)),
    kind: photo ? "photo" : "file",
  }
}

type Example = ReturnType<typeof useExample>

/** Plays the story with timers, which stop when the chat closes. */
function useExample(words: ExampleWords) {
  const [chat, setChat] = useState<ExampleChat>(EMPTY_EXAMPLE)
  // A new story starts its lists and questions afresh.
  const [round, setRound] = useState(0)
  const nextId = useRef(0)
  const storyTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const fileTimers = useRef(new Set<ReturnType<typeof setInterval>>())
  useEffect(() => {
    const timers = fileTimers.current
    return () => {
      clearTimeout(storyTimer.current)
      for (const timer of timers) clearInterval(timer)
      timers.clear()
    }
  }, [])

  const newId = () => `turn-${(nextId.current += 1)}`

  function setLastParts(
    change: (parts: readonly AgentPart[]) => readonly AgentPart[],
    more: Partial<ExampleTurn> = {}
  ) {
    setChat((current) => ({
      ...current,
      turns: current.turns.map((turn, index) =>
        index === current.turns.length - 1
          ? { ...turn, parts: change(turn.parts), ...more }
          : turn
      ),
    }))
  }

  /** Adds an answer and writes it frame by frame; a waiting message then goes. */
  function play(frames: readonly ExampleFrame[]) {
    clearTimeout(storyTimer.current)
    const turn: ExampleTurn = { id: newId(), from: "agent", parts: [] }
    setChat((current) => ({
      ...current,
      answering: true,
      turns: [...current.turns, turn],
    }))
    const step = (index: number) => {
      const frame = frames[index]
      if (!frame) {
        finish()
        return
      }
      storyTimer.current = setTimeout(() => {
        setLastParts(
          () => frame.parts,
          frame.finished
            ? { finished: true, sentAt: new Date().toISOString() }
            : {}
        )
        step(index + 1)
      }, frame.wait)
    }
    step(0)
  }

  function finish() {
    setChat((current) => ({ ...current, answering: false }))
  }

  // A message that waited goes as soon as the answer ends.
  const waiting = !chat.answering && chat.queued !== null
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => {
      const text = chat.queued
      if (text === null) return
      setChat((current) => ({ ...current, queued: null }))
      say([{ type: "text", text }])
      play(plainFrames(words, words.unscripted))
    }, 300)
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs once per waiting message; the helpers read the latest state themselves.
  }, [waiting])

  function say(parts: readonly AgentPart[]) {
    const turn: ExampleTurn = {
      id: newId(),
      from: "person",
      parts,
      sentAt: new Date().toISOString(),
    }
    setChat((current) => ({ ...current, turns: [...current.turns, turn] }))
  }

  function reset(next: ExampleChat) {
    clearTimeout(storyTimer.current)
    for (const timer of fileTimers.current) clearInterval(timer)
    fileTimers.current.clear()
    setRound((current) => current + 1)
    setChat(next)
  }

  function chase() {
    reset({ ...EMPTY_EXAMPLE, context: words.customers })
    say([{ type: "text", text: words.ask }])
    play(chaseFrames(words, wantsCalm()))
  }

  function answer(_partId: string, answers: Readonly<Record<string, string>>) {
    const said = Object.values(answers).join(". ")
    say([{ type: "text", text: said ? `${said}.` : words.skipped }])
    play(draftFrames(words))
  }

  return {
    chat,
    round,
    chase,
    start: () => reset(EMPTY_EXAMPLE),
    show: (moment: ExampleMoment) =>
      reset(exampleMoment(moment, words, new Date().toISOString())),
    answer,
    send: (text: string) => {
      if (chat.answering) {
        setChat((current) => ({ ...current, queued: text }))
        return
      }
      const last = chat.turns.at(-1)
      if (last?.parts.some((part) => part.type === "question")) {
        say([{ type: "text", text }])
        play(draftFrames(words))
        return
      }
      const files = chat.files.filter((file) => file.progress === undefined)
      setChat((current) => ({ ...current, files: [], offline: false }))
      say([
        ...(files.length > 0 ? [{ type: "attachments" as const, files }] : []),
        { type: "text", text },
      ])
      play(
        text === words.ask
          ? chaseFrames(words, wantsCalm())
          : plainFrames(
              words,
              files.length > 0 ? words.fileSeen : words.unscripted
            )
      )
    },
    confirm: (partId: string, confirmed: boolean) => {
      if (partId === BILL_PART) {
        say([
          {
            type: "text",
            text: confirmed ? words.billSaidYes : words.billSaidNo,
          },
        ])
        play(plainFrames(words, confirmed ? words.billAdded : words.billChange))
        return
      }
      if (partId !== SEND_PART) return
      say([{ type: "text", text: confirmed ? words.saidYes : words.saidNo }])
      play(confirmed ? sendFrames(words) : plainFrames(words, words.kept))
    },
    handleErrorAction: (partId: string, actionId: string) => {
      if (partId !== EMAIL_ERROR_PART) return
      play(
        actionId === "again"
          ? emailFrames(words)
          : plainFrames(words, words.failWhich)
      )
    },
    retryFailed: () => {
      setChat((current) => ({
        ...current,
        offline: false,
        turns: current.turns.map((turn) =>
          turn.failed
            ? { ...turn, failed: false, sentAt: new Date().toISOString() }
            : turn
        ),
      }))
      play(plainFrames(words, words.unscripted))
    },
    askAgain: () => {
      setChat((current) => ({ ...current, turns: current.turns.slice(0, -1) }))
      play(sendFrames(words))
    },
    changeDraft: (partId: string, recordId: string, draft: string) => {
      if (partId !== REMINDERS_PART) return
      setLastParts((parts) =>
        parts.map((part) =>
          part.type === "records" && part.id === partId
            ? {
                ...part,
                records: part.records.map((record) =>
                  record.id === recordId ? { ...record, draft } : record
                ),
              }
            : part
        )
      )
    },
    stop: () => {
      clearTimeout(storyTimer.current)
      setLastParts((parts) => stoppedParts(words, parts))
      finish()
    },
    removeContext: () => setChat((current) => ({ ...current, context: null })),
    removeQueued: () => setChat((current) => ({ ...current, queued: null })),
    removeFile: (id: string) =>
      setChat((current) => ({
        ...current,
        files: current.files.filter((file) => file.id !== id),
      })),
    /** Shows the files as they would be added; nothing leaves the browser. */
    attach: (picked: readonly File[]) => {
      for (const entry of picked) {
        const file = exampleFile(entry, newId(), words)
        const adding = (percent: number): AgentFile => ({
          ...file,
          detail: words.fileAdding.replace("{percent}", String(percent)),
          progress: percent,
        })
        setChat((current) => ({
          ...current,
          files: [...current.files, adding(0)],
        }))
        let percent = 0
        const timer = setInterval(() => {
          percent += 20
          if (percent >= 100) {
            clearInterval(timer)
            fileTimers.current.delete(timer)
          }
          setChat((current) => ({
            ...current,
            files: current.files.map((item) =>
              item.id === file.id
                ? percent >= 100
                  ? file
                  : adding(percent)
                : item
            ),
          }))
        }, 250)
        fileTimers.current.add(timer)
      }
    },
  }
}
