import { useState } from "react"
import { createPortal } from "react-dom"

import { useT } from "@/lib/i18n/i18n"
import { formatShop } from "@/lib/shop-time"

import { paperLabel, type PrintPaper } from "./settings-test-print-model"
import "./settings-test-print.css"

/** The @page rule for each paper, with the same margins as Print / PDF. */
const PAGE_RULES: Readonly<Record<PrintPaper, string>> = {
  thermal: "@page { size: 80mm 120mm; margin: 4mm; }",
  a4: "@page { size: A4; margin: 14mm; }",
  a5: "@page { size: A5; margin: 11mm; }",
}

/** Fixed samples so staff can see that Arabic and Latin print; not interface text. */
const ARABIC_SAMPLE = "اختبار الطباعة ٠١٢٣٤٥٦٧٨٩"
const LATIN_SAMPLE = "0123456789 ABCDEFGHIJ abcdefghij"

/**
 * A small page printed through the browser print dialog, so the printer set
 * up on this phone or computer (AirPrint, an Android print service or a
 * computer driver) can be checked without a real sale. Mount it only while
 * `useTestPrint` reports `printing`.
 */
export function TestPrintPage({ paper }: { paper: PrintPaper }) {
  const t = useT()
  const [printedAt] = useState(() => new Date().toISOString())
  return createPortal(
    <>
      {/* oxlint-disable-next-line shadcn/no-inline-styles -- The chosen paper needs a runtime @page size while the test page prints. */}
      <style>{PAGE_RULES[paper]}</style>
      <div
        className={`device-test-print-root device-test-print-${paper}`}
        aria-hidden="true"
        inert
      >
        <p className="device-test-print-title">
          {t("settings.devices.testPage.title")}
        </p>
        <p>
          {t("settings.devices.testPage.paper", {
            paper: paperLabel(paper, t),
          })}
        </p>
        <p>{formatShop(printedAt)}</p>
        <div className="device-test-print-edges" dir="ltr">
          <span>|◀</span>
          <span>▶|</span>
        </div>
        <p>{t("settings.devices.testPage.edges")}</p>
        <p dir="rtl" lang="ar">
          {ARABIC_SAMPLE}
        </p>
        <p dir="ltr">{LATIN_SAMPLE}</p>
        <p>{t("settings.devices.testPage.ready")}</p>
      </div>
    </>,
    document.body
  )
}
