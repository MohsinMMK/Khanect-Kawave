import { useNavigate } from "@tanstack/react-router"

import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"

import { CONSOLE_LAYOUT_STORAGE_KEY } from "./console-register"
import { ConsoleShopSheet } from "./console-shop-sheet"

/**
 * `/console/$businessId`: one shop as its own page, for links and
 * bookmarks. It is the Full page layout of the shop's sheet (the same
 * `RecordPage` as the customer's): the shop, its one-tap actions and
 * details on the left, Users, Plan and Notes on the right. Back returns to
 * where the page was opened from, or to the shops register when it was
 * opened directly; choosing Drawer goes back to the register with the sheet
 * open. The shop is reread every 30 seconds and on window focus; approving
 * refreshes the list and the sidebar's waiting count.
 */
export function ConsoleShopDetailPage({ businessId }: { businessId: string }) {
  const navigate = useNavigate()
  const layout = useSheetLayout(CONSOLE_LAYOUT_STORAGE_KEY, { onPhones: true })
  const goBack = useRecordPageBack(() => void navigate({ to: "/console" }))

  return (
    <ConsoleShopSheet
      businessId={businessId}
      row={undefined}
      onClose={goBack}
      presentation="page"
      onBack={goBack}
      sheetLayout={{
        ...layout,
        setLayout: (choice) => {
          layout.setLayout(choice)
          if (choice === "drawer")
            void navigate({
              to: "/console",
              search: { shop: businessId },
              replace: true,
            })
        },
      }}
    />
  )
}
