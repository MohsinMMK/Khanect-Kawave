/* oxlint-disable react-refresh/only-export-components */
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useState,
} from "react"

/** From this width the chat sits beside the page; below it, a full-screen drawer. */
export const AGENT_PANEL_MIN_WIDTH = 1024

/** The chat open beside the page: an agent, and its chat once one is started. */
export type AgentChatTarget = { agentId: string; chatId: string | null }

export type AgentChatControl = {
  target: AgentChatTarget | null
  open: (target: AgentChatTarget) => void
  /** The open panel moves to this chat (a new chat once its first message is saved). */
  showChat: (chatId: string | null) => void
  close: () => void
}

const NO_PANEL: AgentChatControl = {
  target: null,
  open: () => undefined,
  showChat: () => undefined,
  close: () => undefined,
}

/**
 * Hands the shell's chat control to the pages, which read it with
 * `use(AgentChatProvider)`; outside the shop app the default does nothing.
 */
export const AgentChatProvider = createContext<AgentChatControl>(NO_PANEL)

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
  }>({ scope, target: null })
  if (state.scope !== scope) setState({ scope, target: null })
  const target = disabled || state.scope !== scope ? null : state.target
  const open = useCallback(
    (next: AgentChatTarget) => setState({ scope, target: next }),
    [scope]
  )
  const showChat = useCallback(
    (chatId: string | null) =>
      setState((current) => ({
        ...current,
        target: current.target && { ...current.target, chatId },
      })),
    []
  )
  const close = useCallback(
    () => setState((current) => ({ ...current, target: null })),
    []
  )
  return useMemo(
    () => ({ target, open, showChat, close }),
    [target, open, showChat, close]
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
    <Suspense fallback={null}>
      <AgentChatPanel control={control} target={control.target} />
    </Suspense>
  )
}
