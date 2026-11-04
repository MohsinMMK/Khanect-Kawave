import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Image01Icon } from "@hugeicons/core-free-icons"
import { describe, expect, it } from "vite-plus/test"

import { RecordPhotoHero } from "./record-photo-hero"

const photos = [
  { id: "front", url: "/photos/front.jpg" },
  { id: "back", url: "/photos/back.jpg" },
]

function renderHero() {
  return render(
    <RecordPhotoHero
      photos={photos}
      alt="Galaxy S24 in black"
      title="Galaxy S24"
      fallbackIcon={Image01Icon}
    />
  )
}

describe("RecordPhotoHero", () => {
  it("switches the main photo with its thumbnails and always keeps one showing", async () => {
    const user = userEvent.setup()
    renderHero()
    const main = () => screen.getByRole("img", { name: "Galaxy S24 in black" })
    expect(main()).toHaveAttribute("src", "/photos/front.jpg")
    const first = screen.getByRole("button", { name: "Show photo 1" })
    const second = screen.getByRole("button", { name: "Show photo 2" })
    expect(first).toHaveAttribute("aria-pressed", "true")
    expect(second).toHaveAttribute("aria-pressed", "false")

    await user.click(second)
    expect(main()).toHaveAttribute("src", "/photos/back.jpg")
    expect(second).toHaveAttribute("aria-pressed", "true")

    // Pressing the shown photo again does not leave the page without one.
    await user.click(second)
    expect(main()).toHaveAttribute("src", "/photos/back.jpg")
    expect(second).toHaveAttribute("aria-pressed", "true")
  })

  it("shows no thumbnails for a single photo", () => {
    render(
      <RecordPhotoHero
        photos={photos.slice(0, 1)}
        alt="Galaxy S24 in black"
        title="Galaxy S24"
        fallbackIcon={Image01Icon}
      />
    )
    expect(screen.queryByRole("button", { name: /Show photo/ })).toBeNull()
  })
})
