/* oxlint-disable react-refresh/only-export-components */
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { ASIDE_DOCK_MIN_WIDTH } from "@/components/app-frame"
import { DOCKED_CARD } from "@/components/docked-card"
import type { ComposerValue } from "@/lib/composer-editor"
import { cn } from "@/lib/utils"

import type { AgentDrafts } from "./agent-drafts"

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
   * Says whether the chat opened.
   */
  open: (
    target: AgentChatTarget,
    since?: number,
    takeWords?: TakeWords
  ) => boolean
  /** The page's message box this visit goes on from, if any. */
  takeWords: TakeWords | null
  /** The person picked another chat of the open agent, or a new one (null). */
  showChat: (chatId: string | null) => void
  /**
   * This agent's new chat is saved. While it is the one shown, it gets its id
   * and stays as it is; says whether it was.
   */
  chatSaved: (agentId: string, chatId: string) => boolean
  close: () => void
  /**
   * The unsent words and messages of every chat, for this person in this shop;
   * null outside the shop app. `agent-drafts.ts` reads and writes them.
   */
  drafts: AgentDrafts | null
}

const NO_PANEL: AgentChatControl = {
  target: null,
  opener: null,
  visit: 0,
  takeWords: null,
  open: () => false,
  showChat: () => undefined,
  chatSaved: () => false,
  close: () => undefined,
  drafts: null,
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
 * in as someone else (`scope`) closes it and forgets every unsent word;
 * `disabled` closes it.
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
    drafts: AgentDrafts
  }>(() => ({
    scope,
    target: null,
    opener: null,
    visit: 0,
    takeWords: null,
    drafts: new Map(),
  }))
  if (state.scope !== scope) {
    setState({
      scope,
      target: null,
      opener: null,
      visit: state.visit + 1,
      takeWords: null,
      drafts: new Map(),
    })
  }
  const target = disabled || state.scope !== scope ? null : state.target
  // What is shown now, for a message that finishes saving much later.
  const shown = useRef({ target, visit: state.visit })
  useLayoutEffect(() => {
    shown.current = { target, visit: state.visit }
  })
  const open = useCallback(
    (next: AgentChatTarget, since?: number, takeWords?: TakeWords) => {
      if (since !== undefined && shown.current.visit !== since) return false
      const focused = document.activeElement
      setState((current) => ({
        ...current,
        scope,
        target: next,
        // Another chat in the open agent keeps the first way back.
        opener:
          current.scope === scope && current.target ? current.opener : focused,
        visit: current.visit + 1,
        takeWords: takeWords ?? null,
      }))
      return true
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
  const chatSaved = useCallback((agentId: string, chatId: string) => {
    const now = shown.current.target
    if (now?.agentId !== agentId || now.chatId || now.example) return false
    setState((current) => ({ ...current, target: { agentId, chatId } }))
    return true
  }, [])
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
      drafts: state.drafts,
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
      state.drafts,
    ]
  )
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
