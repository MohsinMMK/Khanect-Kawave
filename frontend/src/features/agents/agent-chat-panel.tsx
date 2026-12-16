import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react"
import {
  ArrowDown01Icon,
  ArrowRightDoubleIcon,
  Cancel01Icon,
  ArrowExpand01Icon,
  Message01Icon,
  PencilEdit02Icon,
  Settings01Icon,
  WorkHistoryIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { DOCKED_CARD } from "@/components/docked-card"
import { HEADER_BAND_TITLE, HeaderBand } from "@/components/header-band"
import { focusTopSheet, keepKeyInAgent } from "@/components/sheet-stack"
import { Button } from "@/components/ui/button"
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useMinWidth } from "@/hooks/use-min-width"
import type { ComposerValue } from "@/lib/composer-editor"
import { useT } from "@/lib/i18n/i18n"

import { AgentConversation, FavouriteButton } from "./agent-chat"
import {
  AGENT_PANEL_MIN_WIDTH,
  type AgentChatControl,
  type AgentChatTarget,
} from "./agent-chat-provider"
import { focusBoxEnd } from "./agent-composer-text"
import { AgentMark } from "./agent-mark"
import { agentChatKey, agentsQueryOptions, fetchAgentChat } from "./agents-api"
import { listedAgents, usableAgents } from "./agents-model"
import { useAgentLink } from "./use-agent-move"
import { useAgentOutbox } from "./use-agent-message"
import { useAgentsMessages } from "./use-agents-messages"

const TITLE_ID = "agent-chat-panel-title"

/** The words not sent yet, and the visit they were typed in. */
type Draft = { visit: number; value: ComposerValue }
const NO_WORDS: ComposerValue = []

/**
 * A finished conversation to look at while no AI is connected. Development
 * only: production builds drop this import and the menu row that opens it.
 */
const AgentExampleChat = import.meta.env.DEV
  ? lazy(() => import("./agent-example-chat"))
  : null

/**
 * The agent beside the page (owner approval, 16 Dec 2026): its own card after
 * the page's from 1024px, about 30% of the window, so the page reflows and
 * stays usable; a full-screen drawer below that. It stays open while staff
 * move between pages and while a side sheet is open; Close ends it, and so
 * does Open full width once that page is open.
 */
export function AgentChatPanel({
  control,
  target,
}: {
  control: AgentChatControl
  target: AgentChatTarget
}) {
  const wide = useMinWidth(AGENT_PANEL_MIN_WIDTH)
  const ready = useAgentsMessages()
  const { close, opener, visit } = control
  // Kept here, where the card and the drawer share it: a window that crosses
  // 1024px moves the chat from one to the other.
  const [draft, setDraft] = useState<Draft>({ visit, value: [] })
  const changeDraft = useCallback(
    (next: SetStateAction<ComposerValue>) =>
      setDraft((current) => {
        // A send that ends after the person moved on leaves the new words alone.
        if (current.visit > visit) return current
        const value = current.visit === visit ? current.value : []
        return {
          visit,
          value: typeof next === "function" ? next(value) : next,
        }
      }),
    [visit]
  )
  // Beside the words, so a crossing during a save cannot send them twice.
  const outbox = useAgentOutbox(visit)
  const focusedVisit = useRef<number | null>(null)
  const closeByHand = useCallback(() => {
    close()
    requestAnimationFrame(() => returnFocus(opener))
  }, [close, opener])
  const body = ready ? (
    <PanelBody
      control={control}
      target={target}
      wide={wide}
      onClose={closeByHand}
      draft={{
        value: draft.visit === visit ? draft.value : NO_WORDS,
        onChange: changeDraft,
        outbox,
      }}
      focusedVisit={focusedVisit}
    />
  ) : (
    <PanelSkeleton />
  )
  if (wide) {
    return (
      <aside
        data-slot="agent-chat-panel"
        data-docked-agent=""
        tabIndex={-1}
        aria-labelledby={TITLE_ID}
        className={cn(
          DOCKED_CARD,
          "transition-opacity duration-(--duration-quick) ease-(--ease-standard) outline-none starting:opacity-0"
        )}
        // Also hears its own menus, which are drawn elsewhere in the page.
        onKeyDownCapture={(event) => keepKeyInAgent(event.nativeEvent)}
      >
        {body}
      </aside>
    )
  }
  return (
    <Drawer open onOpenChange={(open) => (open ? null : closeByHand())}>
      <DrawerContent size="full" fill printHidden finalFocus={false}>
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </DrawerContent>
    </Drawer>
  )
}

/**
 * Focus after Close: the sheet still open beside the agent, else what opened
 * the agent, else the page's Ask button, else the page.
 */
function returnFocus(opener: Element | null) {
  if (focusTopSheet()) return
  const target =
    opener instanceof HTMLElement &&
    opener.isConnected &&
    opener !== document.body
      ? opener
      : (document.querySelector<HTMLElement>(
          '[data-slot="ask-agent-button"]'
        ) ?? document.getElementById("main"))
  target?.focus({ preventScroll: true })
}

function PanelSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-4" aria-busy="true">
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}

/**
 * Whether the person is typing in a field of the page or of an open sheet. A
 * page's message box counts only while it holds words of its own: an empty
 * one, or one this chat goes on from (`handsOver`), gives the cursor up.
 */
function typingElsewhere(handsOver: boolean): boolean {
  const active = document.activeElement
  if (
    !(active instanceof HTMLElement) ||
    !active.matches('input, textarea, select, [contenteditable="true"]')
  )
    return false
  return !(
    active.matches('[data-slot="composer-input"]') &&
    (handsOver || active.hasAttribute("data-empty"))
  )
}

function PanelBody({
  control,
  target,
  wide,
  onClose,
  draft,
  focusedVisit,
}: {
  control: AgentChatControl
  target: AgentChatTarget
  wide: boolean
  onClose: () => void
  draft: NonNullable<ComponentProps<typeof AgentConversation>["draft"]>
  /** The visit whose message box already had the cursor. */
  focusedVisit: RefObject<number | null>
}) {
  const t = useT()
  const agents = useQuery(agentsQueryOptions())
  const agent = listedAgents(agents.data).find(
    (entry) => entry.id === target.agentId
  )
  // The same read as the conversation's, for the favourite.
  const chat = useQuery({
    queryKey: agentChatKey(target.chatId ?? ""),
    queryFn: ({ signal }) => fetchAgentChat(target.chatId!, signal),
    enabled: Boolean(target.chatId),
  })
  // The message box takes the cursor once per visit: when the person opens
  // the agent or picks a chat, never because something finished saving. New
  // chat on a chat that is already new only moves the cursor there.
  const [box, setBox] = useState<HTMLElement | null>(null)
  // Words still typed in the page's box come first, so this runs again with
  // them in the box: all before the next key, which then follows them.
  const { visit, takeWords } = control
  const { value: words, onChange: changeWords } = draft
  useLayoutEffect(() => {
    // The last visit's box is already gone from the page.
    if (!box?.isConnected || focusedVisit.current === visit) return
    if (!typingElsewhere(takeWords !== null)) {
      const typed = takeWords?.() ?? []
      if (typed.length > 0) {
        changeWords(typed)
        return
      }
      focusBoxEnd(box)
    }
    focusedVisit.current = visit
  }, [box, visit, focusedVisit, takeWords, words, changeWords])
  // An agent that went to Trash or was switched off closes its chat.
  const agentGone = agents.isSuccess && (!agent || !agent.enabled)
  useEffect(() => {
    if (agentGone) control.close()
  }, [agentGone, control])

  function startNew(agentId: string) {
    const alreadyNew =
      agentId === target.agentId &&
      !target.chatId &&
      !target.example &&
      !draft.outbox.outgoing
    if (alreadyNew) focusBoxEnd(box)
    else control.open({ agentId, chatId: null })
  }

  const canManage = agents.data?.can_manage ?? false
  // On phones the drawer covers the page a link leads to, so it closes.
  const followLink = useAgentLink(wide ? undefined : control.close)
  // The words typed here go along to the page's own message box.
  const openFull = useAgentLink(() => {
    if (words.length > 0) control.leaveWords({ chatId: target.chatId, words })
    control.close()
  })
  const TitleTag = wide ? "h2" : DrawerTitle

  return (
    <>
      <HeaderBand className="gap-1 px-2">
        <TitleTag
          id={TITLE_ID}
          className={cn(HEADER_BAND_TITLE, "flex min-w-0 flex-1")}
        >
          {agent ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="header-action"
                    className="max-w-full min-w-0 shrink"
                  />
                }
              >
                <AgentMark colour={agent.colour} size="xs" />
                <span className="truncate" dir="auto">
                  {agent.name}
                </span>
                <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" width="content">
                <DropdownMenuRadioGroup
                  value={agent.id}
                  onValueChange={(id: string) => startNew(id)}
                >
                  {usableAgents(agents.data).map((entry) => (
                    <DropdownMenuRadioItem
                      key={entry.id}
                      value={entry.id}
                      closeOnClick
                    >
                      <AgentMark colour={entry.colour} size="xs" />
                      <span className="truncate" dir="auto">
                        {entry.name}
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  {canManage ? (
                    <DropdownMenuItem
                      render={
                        <Link
                          to="/settings/$section"
                          params={{ section: "agents" }}
                          onClick={followLink}
                        />
                      }
                    >
                      <HugeiconsIcon icon={Settings01Icon} aria-hidden="true" />
                      {t("agents.allAgentSettings")}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    render={
                      <Link
                        to="/agents"
                        search={{
                          agent: agent.id,
                          chat: target.chatId ?? undefined,
                        }}
                        onClick={openFull}
                      />
                    }
                  >
                    <HugeiconsIcon
                      icon={ArrowExpand01Icon}
                      aria-hidden="true"
                    />
                    {t("agents.chat.openFull")}
                  </DropdownMenuItem>
                  {import.meta.env.DEV ? (
                    <DropdownMenuItem
                      onClick={() =>
                        control.open({
                          agentId: agent.id,
                          chatId: null,
                          example: true,
                        })
                      }
                    >
                      <HugeiconsIcon icon={Message01Icon} aria-hidden="true" />
                      {t("shell.exampleChat")}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="truncate px-2">{t("agents.title")}</span>
          )}
        </TitleTag>
        <HeaderAction
          label={t("agents.newChat")}
          onClick={() => startNew(target.agentId)}
        >
          <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
        </HeaderAction>
        <HeaderAction
          label={t("agents.chatHistory")}
          nativeButton={false}
          render={<Link to="/agents/history" onClick={followLink} />}
        >
          <HugeiconsIcon icon={WorkHistoryIcon} aria-hidden="true" />
        </HeaderAction>
        {target.chatId && chat.data ? (
          <FavouriteButton
            chatId={target.chatId}
            favourite={chat.data.chat.favourite}
            iconOnly
          />
        ) : null}
        <HeaderAction label={t("agents.chat.close")} onClick={onClose}>
          <HugeiconsIcon
            icon={wide ? ArrowRightDoubleIcon : Cancel01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </HeaderAction>
      </HeaderBand>
      {!agent ? (
        agents.isPending ? (
          <PanelSkeleton />
        ) : null
      ) : target.example && AgentExampleChat ? (
        <Suspense fallback={<PanelSkeleton />}>
          <AgentExampleChat agent={agent} inputRef={setBox} />
        </Suspense>
      ) : (
        <AgentConversation
          // A new chat keeps its place, its words and the cursor when its
          // first message is saved; anything the person opens starts afresh.
          key={visit}
          agent={agent}
          chatId={target.chatId}
          onChatChange={control.showChat}
          onChatSaved={(chatId) => control.chatSaved(visit, chatId)}
          layout="panel"
          inputRef={setBox}
          draft={draft}
        />
      )}
    </>
  )
}

/** One of the header's icon buttons, with its name on hover and focus. */
function HeaderAction({
  label,
  children,
  ...props
}: ComponentProps<typeof Button> & { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
