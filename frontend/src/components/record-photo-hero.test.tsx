import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Image01Icon } from "@hugeicons/core-free-icons"
import { describe, expect, it, vi } from "vite-plus/test"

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
  it("shows the first photo small, with the name and its detail beside it", () => {
    render(
      <RecordPhotoHero
        photos={photos}
        alt="Galaxy S24 in black"
        title="Galaxy S24"
        subtitle="256 GB Black"
        brand={{ name: "Samsung" }}
        fallbackIcon={Image01Icon}
      />
    )
    expect(
      screen.getByRole("img", { name: "Galaxy S24 in black" })
    ).toHaveAttribute("src", "/photos/front.jpg")
    // The other photos live in the photo manager, not under the picture.
    expect(screen.getAllByRole("img")).toHaveLength(1)
    expect(screen.getByText("Galaxy S24")).toBeInTheDocument()
    expect(screen.getByText("256 GB Black")).toBeInTheDocument()
    expect(screen.queryByText("Samsung")).toBeNull()
  })

  it("puts the brand on the second line when nothing else tells it apart", () => {
    render(
      <RecordPhotoHero
        photos={[]}
        alt="Galaxy S24"
        title="Galaxy S24"
        brand={{ name: "Samsung" }}
        fallbackIcon={Image01Icon}
      />
    )
    expect(screen.getByText("Samsung")).toBeInTheDocument()
  })

  it("adds a photo from the empty picture, with no words beside it", async () => {
    const user = userEvent.setup()
    const manage = vi.fn()
    render(
      <RecordPhotoHero
        photos={[]}
        alt="Galaxy S24 in black"
        title="Galaxy S24"
        brand={{ name: "Samsung" }}
        fallbackIcon={Image01Icon}
        onManagePhotos={manage}
      />
    )
    expect(screen.queryByText("No photo yet")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Add a photo" }))
    expect(manage).toHaveBeenCalledOnce()
  })

  it("opens Change photo and Remove photo from the photo itself", async () => {
    const user = userEvent.setup()
    const manage = vi.fn()
    const remove = vi.fn()
    render(
      <RecordPhotoHero
        photos={photos}
        alt="Galaxy S24 in black"
        title="Galaxy S24"
        fallbackIcon={Image01Icon}
        onManagePhotos={manage}
        onRemovePhoto={remove}
      />
    )
    await user.click(screen.getByRole("button", { name: "Photo options" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Remove photo" })
    )
    expect(remove).toHaveBeenCalledWith(photos[0])
    expect(manage).not.toHaveBeenCalled()
  })

  it("gives people who cannot change photos a plain picture", () => {
    renderHero()
    expect(screen.queryByRole("button", { name: "Photo options" })).toBeNull()
  })
})
