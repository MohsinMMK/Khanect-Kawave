/* oxlint-disable react-refresh/only-export-components */
import {
  createContext,
  lazy,
  Suspense,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react"

import { ASIDE_DOCK_MIN_WIDTH } from "@/components/app-frame"
import { DOCKED_CARD } from "@/components/docked-card"
import type { ComposerValue } from "@/lib/composer-editor"
import { cn } from "@/lib/utils"

/** From this width the chat sits beside the page; below it, a full-screen drawer. */
export const AGENT_PANEL_MIN_WIDTH = ASIDE_DOCK_MIN_WIDTH

/** The chat open beside the page: an agent, and its chat once one is started. */
export type AgentChatTarget = {
  agentId: string
  chatId: string | null
  /** The example chat, in development only. */
  example?: boolean
}

/** Gives up the words typed in a page's message box, and empties it. */
export type TakeWords = () => ComposerValue

export type LeftWords = { chatId: string | null; words: ComposerValue }

export type AgentChatControl = {
  target: AgentChatTarget | null
  /** What had focus when the agent opened (a button, a message box). */
  opener: Element | null
  /**
   * Counts every time the person opens, picks or closes a chat. A message that
   * finishes saving later compares it, so it never moves the panel away from
   * what the person went on to.
   */
  visit: number
  /**
   * With `since`, only when nothing was opened, picked or closed since that
   * visit. With `takeWords`, the chat goes on from a page's message box: what
   * is typed there moves along the moment this chat's box takes the cursor.
   */
  open: (target: AgentChatTarget, since?: number, takeWords?: TakeWords) => void
  /** The page's message box this visit goes on from, if any. */
  takeWords: TakeWords | null
  /** The person picked another chat of the open agent, or a new one (null). */
  showChat: (chatId: string | null) => void
  /** The new chat of this visit is saved: it gets its id and stays as it is. */
  chatSaved: (visit: number, chatId: string) => void
  close: () => void
  /** Unsent words on their way to the Agents page, for the chat they are for. */
  leftWords: LeftWords | null
  leaveWords: (left: LeftWords | null) => void
}

const NO_PANEL: AgentChatControl = {
  target: null,
  opener: null,
  visit: 0,
  takeWords: null,
  open: () => undefined,
  showChat: () => undefined,
  chatSaved: () => undefined,
  close: () => undefined,
  leftWords: null,
  leaveWords: () => undefined,
}

/**
 * Hands the shell's chat control to the pages, which read it with
 * `use(AgentChatProvider)`; outside the shop app the default does nothing.
 */
export const AgentChatProvider = createContext<AgentChatControl>(NO_PANEL)

/**
 * The agent the Ask button in a page's header opens, or null while the button
 * stays hidden. The shell decides; outside the shop app there is none.
 */
export const AskAgentProvider = createContext<string | null>(null)

/**
 * The state of the chat beside the page. It lives in the app shell, so the
 * chat stays open while staff move between pages; switching shop or signing
 * in as someone else (`scope`) closes it, as does `disabled`.
 */
export function useAgentChatController(
  scope: string,
  disabled: boolean
): AgentChatControl {
  const [state, setState] = useState<{
    scope: string
    target: AgentChatTarget | null
    opener: Element | null
    visit: number
    takeWords: TakeWords | null
  }>({ scope, target: null, opener: null, visit: 0, takeWords: null })
  const [leftWords, leaveWords] = useState<LeftWords | null>(null)
  if (state.scope !== scope) {
    leaveWords(null)
    setState({
      scope,
      target: null,
      opener: null,
      visit: state.visit + 1,
      takeWords: null,
    })
  }
  const target = disabled || state.scope !== scope ? null : state.target
  const open = useCallback(
    (next: AgentChatTarget, since?: number, takeWords?: TakeWords) => {
      const focused = document.activeElement
      setState((current) =>
        since !== undefined && current.visit !== since
          ? current
          : {
              scope,
              target: next,
              // Another chat in the open agent keeps the first way back.
              opener:
                current.scope === scope && current.target
                  ? current.opener
                  : focused,
              visit: current.visit + 1,
              takeWords: takeWords ?? null,
            }
      )
    },
    [scope]
  )
  const showChat = useCallback(
    (chatId: string | null) =>
      setState((current) => ({
        ...current,
        target: current.target && { agentId: current.target.agentId, chatId },
        visit: current.visit + 1,
        takeWords: null,
      })),
    []
  )
  const chatSaved = useCallback(
    (visit: number, chatId: string) =>
      setState((current) =>
        current.visit === visit && current.target?.chatId === null
          ? { ...current, target: { ...current.target, chatId } }
          : current
      ),
    []
  )
  const close = useCallback(
    () =>
      setState((current) => ({
        ...current,
        target: null,
        visit: current.visit + 1,
        takeWords: null,
      })),
    []
  )
  return useMemo(
    () => ({
      target,
      opener: state.opener,
      visit: state.visit,
      takeWords: state.takeWords,
      open,
      showChat,
      chatSaved,
      close,
      leftWords,
      leaveWords,
    }),
    [
      target,
      state.opener,
      state.visit,
      state.takeWords,
      open,
      showChat,
      chatSaved,
      close,
      leftWords,
    ]
  )
}

/**
 * Puts the words left by Open full width in this page's message box, after
 * any already there. Only the chat they were typed for takes them.
 */
export function useLeftWords(
  chatId: string | null,
  add: (words: ComposerValue) => void,
  active = true
) {
  const { leftWords, leaveWords } = use(AgentChatProvider)
  const mine = active && leftWords?.chatId === chatId ? leftWords : null
  const addWords = useEffectEvent(add)
  useEffect(() => {
    if (!mine) return
    addWords(mine.words)
    leaveWords(null)
  }, [mine, leaveWords])
}

const AgentChatPanel = lazy(() =>
  import("./agent-chat-panel").then((module) => ({
    default: module.AgentChatPanel,
  }))
)

/**
 * Where the shell draws the open chat: beside the page from
 * `AGENT_PANEL_MIN_WIDTH`, else as a full-screen drawer. Its code loads only
 * once a chat is opened.
 */
export function AgentChatAside({ control }: { control: AgentChatControl }) {
  if (!control.target) return null
  return (
    <Suspense fallback={<div className={cn(DOCKED_CARD, "max-lg:hidden")} />}>
      <AgentChatPanel control={control} target={control.target} />
    </Suspense>
  )
}
