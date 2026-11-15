import { useState, type ComponentProps } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { DatabaseNewRecordFooter } from "@/components/database/database-new-record"
import { FormSheet } from "@/components/form-sheet"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"

type FrameProps =
  | "headerLayout"
  | "titleLeading"
  | "size"
  | "contentSizing"
  | "mobileDrawerSize"
  | "mobileClosePlacement"
  | "footerDensity"

/**
 * The shared add sheet for a task beside a record or a flow: a payment, a
 * return, a quick add in the middle of a sale (the icon and title in the
 * record header band, one page of rows, and the footer band with what
 * saving will do beside the single save button). Pass `dirty` so closing
 * with typed values asks before discarding them.
 *
 * A register's own New does not use it: the new record opens as a
 * property page in the register's peek (`DatabaseNewRecordForm` in
 * `components/database/database-new-record.tsx`), and this sheet's footer
 * is that page's footer.
 *
 * `wide` is for a task whose page is a worksheet of lines (a stock
 * correction, a stock count): the same frame at the full sheet width.
 *
 * `counter` is the sale counter's variant: the same frame, floating and
 * growing from `lg` to `xl` as the sale fills, and on phones as tall as
 * its contents when `phoneSizing` is "content".
 */
export function RecordAddSheet({
  icon,
  wide = false,
  counter,
  children,
  ...props
}: Omit<
  ComponentProps<typeof FormSheet>,
  FrameProps | "presentation" | "desktopContentSizing"
> & {
  icon: IconSvgElement
  wide?: boolean
  counter?: { size: "lg" | "xl"; phoneSizing?: "fill" | "content" }
}) {
  return (
    <FormSheet
      // The title names the task; its hint gives way on a tight header.
      descriptionFit="yield"
      {...props}
      headerLayout="record"
      titleLeading={<RecordAddIcon icon={icon} />}
      presentation={counter ? "sale" : "default"}
      size={counter ? counter.size : wide ? "full" : "profile"}
      contentSizing={counter?.phoneSizing ?? "fill"}
      desktopContentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
    >
      {children}
    </FormSheet>
  )
}

/**
 * The header icon, where a record sheet shows its picture. An icon that
 * changes while the sheet is open (the tick when a sale completes) scales
 * in gently (DESIGN.md Motion); the one the sheet opens with arrives with
 * the sheet.
 */
function RecordAddIcon({ icon }: { icon: IconSvgElement }) {
  const [shownIcon, setShownIcon] = useState(icon)
  const [arrivals, setArrivals] = useState(0)
  if (icon !== shownIcon) {
    setShownIcon(icon)
    setArrivals((count) => count + 1)
  }
  return (
    <Avatar>
      <AvatarFallback>
        <HugeiconsIcon
          // A fresh element restarts the arrival for each new icon.
          key={arrivals}
          icon={icon}
          aria-hidden="true"
          data-arriving={arrivals > 0 || undefined}
          className="data-arriving:animate-in data-arriving:duration-(--duration-moderate) data-arriving:ease-(--ease-enter) data-arriving:fade-in-0 data-arriving:zoom-in-75"
        />
      </AvatarFallback>
    </Avatar>
  )
}

/**
 * The footer band: the consequence or total, then the task's one action.
 * The same band a register's new-record page uses in the peek.
 */
export const RecordAddFooter = DatabaseNewRecordFooter
