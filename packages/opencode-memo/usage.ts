export type Tokens = { input?: number; output?: number; reasoning?: number; cache?: { read?: number; write?: number } }
export type Activity = { date: string; steps?: number }
export type Model = { model?: { id?: string; providerID?: string; variant?: string }; steps?: number; tokens?: Tokens; cost?: number }

export function totalTokens(t: Tokens = {}) {
  return (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0)
}

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const dateAt = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const DAY = 86_400_000

export function longestStreak(activity: Activity[]) {
  const days = [...new Set(activity.filter((a) => (a.steps ?? 1) > 0).map((a) => a.date))].sort()
  let best = 0, current = 0, previous = NaN
  for (const date of days) {
    const value = day(date)
    current = value - previous === DAY ? current + 1 : 1
    best = Math.max(best, current)
    previous = value
  }
  return best
}

export function peakDay(activity: Activity[]) {
  return activity.reduce<Activity | undefined>((best, item) => !best || (item.steps ?? 0) > (best.steps ?? 0) ? item : best, undefined)
}

export type RangeKey = "7d" | "30d" | "12m" | "all"
export function rangeFor(key: RangeKey, now: Date = new Date()): { from?: number; to?: number; label: string } {
  if (key === "all") return { label: "All time" }
  const to = now.getTime()
  if (key === "12m") {
    const start = new Date(to)
    start.setUTCFullYear(start.getUTCFullYear() - 1)
    return { from: start.getTime(), to, label: "Last 12 months" }
  }
  return { from: to - (key === "7d" ? 7 : 30) * DAY, to, label: key === "7d" ? "Last 7 days" : "Last 30 days" }
}

export function heatmap(activity: Activity[], today: string, weeks: number) {
  const count = Math.max(1, Math.min(53, Math.floor(weeks)))
  const rows = Array.from({ length: 7 }, () => Array<number>(count).fill(0))
  const months: { column: number; label: string }[] = []
  const end = day(today)
  const weekday = new Date(end).getUTCDay()
  const start = end - (weekday + (count - 1) * 7) * DAY
  const values = new Map(activity.map((entry) => [entry.date, entry.steps ?? 0]))
  const max = Math.max(0, ...values.values())
  for (let col = 0; col < count; col++) {
    const first = new Date(start + col * 7 * DAY)
    if (col === 0 || first.getUTCDate() <= 7) months.push({ column: col, label: first.toLocaleString("en-US", { month: "short", timeZone: "UTC" }) })
    for (let row = 0; row < 7; row++) {
      const date = start + (col * 7 + row) * DAY
      if (date > end) { rows[row][col] = -1; continue }
      const steps = values.get(dateAt(date)) ?? 0
      rows[row][col] = steps > 0 && max > 0 ? Math.max(1, Math.ceil(steps / max * 4)) : 0
    }
  }
  return { rows, months }
}

/** Convert a theme token to byte RGB, preserving OpenTUI's normalized channel scale. */
function rgb(color: unknown): [number, number, number] | undefined {
  if (typeof color === "string") {
    if (!/^#[\da-f]{6}$/i.test(color)) return undefined
    return [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)) as [number, number, number]
  }
  if (!color || typeof color !== "object") return undefined
  const { r, g, b } = color as Record<string, unknown>
  if (![r, g, b].every((value) => typeof value === "number" && Number.isFinite(value))) return undefined
  const values = [r, g, b] as number[]
  const scale = values.some((value) => value > 1) ? 1 : 255
  return values.map((value) => Math.max(0, Math.min(255, value * scale))) as [number, number, number]
}

export function mixColor<T>(from: unknown, to: T, t: number): string | T {
  const start = rgb(from)
  const end = rgb(to)
  if (!start || !end) return to
  const fraction = Math.max(0, Math.min(1, t))
  return "#" + start.map((channel, index) =>
    Math.round(channel + (end[index] - channel) * fraction).toString(16).padStart(2, "0"),
  ).join("")
}

export function heatRamp<T>(empty: T, accent: unknown): (string | T)[] {
  return [empty, ...[0.3, 0.55, 0.8, 1].map((fraction) => mixColor(empty, accent, fraction))]
}

/** Two terminal columns per week; do not start a month inside the preceding label. */
export function monthLabels(months: { column: number; label: string }[], weeks: number) {
  const chars = Array(Math.max(0, weeks * 2)).fill(" ")
  let occupied = 0
  for (const { column, label } of months) {
    const start = column * 2
    if (start < occupied || start + 3 > chars.length) continue
    chars.splice(start, 3, ...label.slice(0, 3))
    occupied = start + 3
  }
  return chars.join("")
}

export function projectLabel(project: { id: string; name?: string; canonical?: string }) {
  return project.name || project.canonical?.split("/").filter(Boolean).pop() || project.id
}

/** Reserve the exact suffix width before clipping the variable name column. */
export function fitRow(name: string, suffix: string, width: number) {
  if (suffix.length >= width) return suffix.slice(-width)
  const available = Math.max(0, width - suffix.length)
  const label = name.length <= available ? name : available <= 1 ? "…".slice(0, available) : name.slice(0, available - 1) + "…"
  return label.padEnd(available) + suffix
}

export function cachedShare(t: Tokens = {}) {
  const denominator = (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0)
  return denominator ? (t.cache?.read ?? 0) / denominator : 0
}

export function topVariant(models: Model[]) {
  const variants = new Map<string, number>()
  for (const entry of models) if (entry.model?.variant) variants.set(entry.model.variant, (variants.get(entry.model.variant) ?? 0) + (entry.steps ?? 0))
  const top = [...variants].sort((a, b) => b[1] - a[1])[0]
  const total = [...variants.values()].reduce((sum, n) => sum + n, 0)
  return top ? { variant: top[0], share: total ? top[1] / total : 0 } : undefined
}

export function modelLabel(model: { providerID?: string; id?: string; variant?: string } = {}) {
  return `${model.providerID ?? "unknown"}/${model.id ?? "unknown"}${model.variant ? `#${model.variant}` : ""}`
}

export function duration(ms: number) {
  if (!Number.isFinite(ms)) return "—"
  return ms < 1000 ? `${Math.round(ms)}ms` : ms < 10000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`
}

export function shareBar(value: number, max: number, width: number) {
  const count = Math.max(0, Math.floor(width))
  const filled = max > 0 ? Math.min(count, Math.max(0, Math.round(value / max * count))) : 0
  return "▇".repeat(filled) + " ".repeat(count - filled)
}
