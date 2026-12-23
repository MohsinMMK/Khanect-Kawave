import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it } from "vite-plus/test"

import { VariationValuesInput } from "./variation-values-input"

function Sizes() {
  const [values, setValues] = useState<string[]>([])
  return (
    <>
      <VariationValuesInput
        id="size"
        label="Size"
        values={values}
        suggestions={["64 GB", "128 GB", "256 GB"]}
        onChange={setValues}
      />
      <output>{values.join("|")}</output>
    </>
  )
}

it("adds only the typed sizes when a space follows the comma", async () => {
  const user = userEvent.setup()
  const { container } = render(<Sizes />)
  await user.type(
    screen.getByRole("combobox", { name: "Size" }),
    "128 GB, 256 GB,"
  )
  expect(container.querySelector("output")).toHaveTextContent(
    /^128 GB\|256 GB$/
  )
})
