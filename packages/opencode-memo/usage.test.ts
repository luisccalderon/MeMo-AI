import { test, expect } from "bun:test"
import { readFileSync } from "node:fs"
import { totalTokens, longestStreak, peakDay, rangeFor, heatmap, monthLabels, projectLabel, fitRow, cachedShare, topVariant, modelLabel, duration, shareBar, mixColor, heatRamp } from "./usage"

test("totalTokens includes all five categories", () => {
  expect(totalTokens({ input: 1, output: 2, reasoning: 3, cache: { read: 4, write: 5 } })).toBe(15)
  expect(totalTokens({})).toBe(0)
})
test("longestStreak sorts dates and stops at gaps", () => {
  expect(longestStreak([{ date: "2026-01-04" }, { date: "2026-01-02" }, { date: "2026-01-01" }, { date: "2026-01-02" }])).toBe(2)
  expect(longestStreak([])).toBe(0)
})
test("peakDay chooses the highest steps, or no day", () => {
  expect(peakDay([{ date: "2026-01-01", steps: 2 }, { date: "2026-01-02", steps: 8 }])).toEqual({ date: "2026-01-02", steps: 8 })
  expect(peakDay([])).toBeUndefined()
})
test("rangeFor uses a bounded interval and leaves all time unbounded", () => {
  expect(rangeFor("7d", new Date("2026-12-04T12:00:00Z"))).toEqual({ from: Date.parse("2026-11-27T12:00:00Z"), to: Date.parse("2026-12-04T12:00:00Z"), label: "Last 7 days" })
  expect(rangeFor("all", new Date("2026-12-04T12:00:00Z"))).toEqual({ label: "All time" })
})
test("heatmap aligns today in last column, Sunday first, missing at level zero", () => {
  const grid = heatmap([{ date: "2026-12-04", steps: 10 }], "2026-12-04", 2)
  expect(grid.rows[5][1]).toBe(4)
  expect(grid.rows[0][1]).toBe(0)
  expect(grid.rows[5][0]).toBe(0)
})
test("heatmap leaves future cells blank even when activity includes future steps", () => {
  const grid = heatmap([{ date: "2026-12-05", steps: 20 }], "2026-12-04", 2)
  expect(grid.rows[6][1]).toBe(-1)
  expect(grid.rows[0][1]).toBe(0)
})
test("mixColor blends hex colors and clamps interpolation", () => {
  expect(mixColor("#000000", "#ffffff", 0.5)).toBe("#808080")
  expect(mixColor("#000000", "#ffffff", 2)).toBe("#ffffff")
})
test("mixColor accepts OpenTUI RGBA normalized channels and byte channels", () => {
  expect(mixColor({ r: 0, g: 0, b: 0, a: 1 }, { r: 1, g: 0.5, b: 0 }, 1)).toBe("#ff8000")
  expect(mixColor({ r: 0, g: 0, b: 0 }, { r: 255, g: 128, b: 0 }, 1)).toBe("#ff8000")
})
test("mixColor returns the original destination on invalid input", () => {
  const destination = { r: 0.25, g: 0.5, b: 1 }
  expect(mixColor("not a color", destination, 0.5)).toBe(destination)
  expect(mixColor("#123456", "also invalid", 0.5)).toBe("also invalid")
})
test("heatRamp has five levels with empty and accent endpoints", () => {
  const ramp = heatRamp("#000000", "#ffffff")
  expect(ramp).toHaveLength(5)
  expect(ramp[0]).toBe("#000000")
  expect(ramp[1]).toBe("#4d4d4d")
  expect(ramp[4]).toBe("#ffffff")
})
test("month labels use three letters and do not overlap", () => {
  expect(monthLabels([{ column: 0, label: "Jan" }, { column: 1, label: "Feb" }, { column: 3, label: "Mar" }], 5)).toBe("Jan   Mar ")
})
test("project label prefers name then canonical basename before id", () => {
  expect(projectLabel({ id: "hash", name: "Custom", canonical: "/a/project" })).toBe("Custom")
  expect(projectLabel({ id: "hash", canonical: "/a/project/" })).toBe("project")
  expect(projectLabel({ id: "hash" })).toBe("hash")
})
test("fitted table rows preserve suffix and stay within terminal width", () => {
  expect(fitRow("a-very-long-project", "  122 steps  8.7M tokens", 28)).toBe("a-v…  122 steps  8.7M tokens")
  expect(fitRow("shell", "  1 failed  101ms p50", 30).length).toBeLessThanOrEqual(30)
})
test("cachedShare divides cached reads by all input", () => {
  expect(cachedShare({ input: 2, cache: { read: 6, write: 2 } })).toBe(0.6)
  expect(cachedShare({})).toBe(0)
})
test("topVariant weights steps, ignoring absent variants", () => {
  expect(topVariant([{ model: { variant: "high" }, steps: 3 }, { model: { variant: "low" }, steps: 1 }])).toEqual({ variant: "high", share: 0.75 })
  expect(topVariant([])).toBeUndefined()
})
test("modelLabel formats provider/model#variant", () => {
  expect(modelLabel({ providerID: "p", id: "m", variant: "high" })).toBe("p/m#high")
})
test("duration displays milliseconds and seconds", () => {
  expect(duration(192)).toBe("192ms")
  expect(duration(1200)).toBe("1.2s")
  expect(duration(52000)).toBe("52s")
})
test("shareBar clamps and pads to width", () => {
  expect(shareBar(5, 10, 4)).toBe("▇▇  ")
  expect(shareBar(0, 0, 4)).toBe("    ")
})
test("existing About command and home/sidebar registrations remain available", () => {
  const tui = readFileSync(new URL("./tui.tsx", import.meta.url), "utf8")
  expect(tui).toContain('id: "memo-ai.about"')
  expect(tui).toContain('slash: { name: "memo-about" }')
  expect(tui).toContain('prepend: "home.footer"')
  expect(tui).toContain('append: "home.footer.status"')
  expect(tui).toContain('append: "sidebar.content"')
})
