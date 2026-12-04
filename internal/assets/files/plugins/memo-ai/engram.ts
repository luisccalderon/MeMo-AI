/** Only launch the local daemon; never spawn a process for remote Engram URLs. */
export function autostartPlan(
  url: string,
  env: Record<string, string | undefined>,
  mcpCommand?: string[],
): { args: string[]; binary: string } | undefined {
  if (["0", "false", "off"].includes(env.MEMO_ENGRAM_AUTOSTART?.toLowerCase() ?? "")) return undefined
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)) return undefined
  const candidate = mcpCommand?.[0]
  const basename = candidate?.split(/[/\\]/).pop() ?? ""
  const binary = /^engram/i.test(basename) ? candidate! : "engram"
  const args = ["run", "-d"]
  if (parsed.port && parsed.port !== "7437") args.push("-p", parsed.port)
  return { binary, args }
}
