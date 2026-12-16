import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"

import { useAddFormReplaced } from "@/hooks/use-add-form-replaced"

type Props = { recordId: string | undefined; addMode: boolean; saving: boolean }

function openForm(saving = false) {
  const reset = vi.fn()
  const { rerender } = renderHook(
    (props: Props) => useAddFormReplaced({ ...props, reset }),
    { initialProps: { recordId: undefined, addMode: true, saving } as Props }
  )
  return { reset, rerender }
}

describe("useAddFormReplaced", () => {
  it("clears the form once when a record takes its place", () => {
    const { reset, rerender } = openForm()
    rerender({ recordId: "r1", addMode: false, saving: false })
    rerender({ recordId: "r2", addMode: false, saving: false })
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it("leaves a form that is still saving, or still open, alone", () => {
    const saving = openForm(true)
    saving.rerender({ recordId: "r1", addMode: false, saving: true })
    expect(saving.reset).not.toHaveBeenCalled()

    const open = openForm()
    open.rerender({ recordId: undefined, addMode: true, saving: false })
    expect(open.reset).not.toHaveBeenCalled()
  })
})
