import { afterEach, describe, expect, it } from "vite-plus/test"

import { PRERENDERED_ID, removePrerenderedPage } from "@/lib/prerendered-page"

const page = `<a href="/login">Sign in</a><button type="button">Menu</button>`

describe("handing over from the ready-made page", () => {
  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("removes the ready-made page and keeps focus on the same control", () => {
    document.body.innerHTML = `<div id="${PRERENDERED_ID}">${page}</div><div id="root">${page}</div>`
    document.querySelector<HTMLElement>(`#${PRERENDERED_ID} button`)?.focus()

    removePrerenderedPage()

    expect(document.getElementById(PRERENDERED_ID)).toBeNull()
    expect(document.activeElement).toBe(document.querySelector("#root button"))
  })

  it("leaves focus alone when nothing was focused, and can run twice", () => {
    document.body.innerHTML = `<div id="${PRERENDERED_ID}">${page}</div><div id="root">${page}</div>`

    removePrerenderedPage()
    removePrerenderedPage()

    expect(document.activeElement).toBe(document.body)
    expect(document.querySelectorAll("a")).toHaveLength(1)
  })
})
