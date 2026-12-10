import { Badge } from "@/components/ui/badge"
import { useT } from "@/lib/i18n/i18n"

/**
 * Where the quiet attention dot (9 Dec 2026) sits. These are the shell's
 * named placements, so no caller restyles the `dot` Badge itself:
 * - `rail`: the corner of a rail icon;
 * - `row`: the corner of a panel row's icon, following it into the closed
 *   icon strip;
 * - `dock`: the corner of a phone dock tab's icon (inside its `relative`
 *   icon wrapper);
 * - `menu`: the end of a menu row's line, as in the dock's More menu.
 */
export type NavAttentionDotPlacement = "rail" | "row" | "dock" | "menu"

/**
 * The quiet attention dot (9 Dec 2026): one red dot, never a count, for a
 * page with something waiting. It is decoration: the page's name carries
 * "needs attention" for screen readers (`AttentionText`).
 */
export function NavAttentionDot({
  placement,
}: {
  placement: NavAttentionDotPlacement
}) {
  switch (placement) {
    case "rail":
      return (
        <Badge
          variant="dot"
          aria-hidden="true"
          className="pointer-events-none absolute start-9.5 top-1.5"
        />
      )
    case "row":
      return (
        <Badge
          variant="dot"
          aria-hidden="true"
          className="pointer-events-none absolute start-6.5 top-2.5 group-data-[collapsible=icon]:start-7"
        />
      )
    case "dock":
      return (
        <Badge
          variant="dot"
          aria-hidden="true"
          className="pointer-events-none absolute -end-1 -top-1"
        />
      )
    case "menu":
      return <Badge variant="dot" aria-hidden="true" className="ms-auto" />
  }
}

/** Screen-reader words that follow a name with something waiting. */
export function AttentionText() {
  const t = useT()
  return <span className="sr-only">{`, ${t("shell.needsAttention")}`}</span>
}
