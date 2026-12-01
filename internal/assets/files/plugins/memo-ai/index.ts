import { Plugin } from "@opencode/plugin"

/** Marker the agent sees at the top of a compacted summary. */
const HANDOFF_MARKER = "FIRST ACTION REQUIRED"

/**
 * Instruction appended to the compaction request. The summary model has no
 * tools, so it cannot save to Engram itself; it is told to put a handoff order
 * at the top of the summary so the agent persists it on its next turn.
 */
const COMPACTION_HANDOFF = [
  "MEMO-AI HANDOFF INSTRUCTION FOR THIS SUMMARY:",
  "The agent that continues this session has Engram persistent memory through MCP tools.",
  "Start the summary with this exact paragraph:",
  "",
  `"${HANDOFF_MARKER}: Call mem_session_summary with the content of this summary ` +
    "(goal, instructions, discoveries, accomplished work, next steps, relevant files). " +
    "Resolve the project with mem_current_project first. Then call mem_context and continue. " +
    'Do this before any other work."',
  "",
  "Then keep in the summary every decision, constraint and pending step that is not yet saved to memory.",
].join("\n")

type SystemPart = { type: string; text: string }

/** Appends the handoff instruction unless another plugin already asked for one. */
function appendHandoff(system: SystemPart[]): boolean {
  if (system.some((part) => typeof part.text === "string" && part.text.includes(HANDOFF_MARKER))) {
    return false
  }
  system.push({ type: "text", text: COMPACTION_HANDOFF })
  return true
}

/**
 * Server-side part of MeMo-AI.
 *
 * The orchestration rules live in agents, skills and commands. This plugin
 * exposes a small status tool and, at compaction, asks the summary to carry an
 * Engram handoff order so session knowledge survives the context reset.
 */
export default Plugin.define({
  id: "memo-ai",
  async setup(ctx) {
    // The Engram adapter plugin (id "engram") injects its own handoff order.
    // Skip ours only while it is active: a failed plugin is still listed, and
    // then neither hook would run.
    const engramAdapterLoaded = async (): Promise<boolean> => {
      try {
        const listed = (await ctx.plugin.list()) as unknown
        const records = Array.isArray(listed)
          ? listed
          : Array.isArray((listed as { data?: unknown[] })?.data)
            ? (listed as { data: unknown[] }).data
            : []
        return records.some((record) => {
          const info = record as { id?: string; state?: { status?: string } }
          return info?.id === "engram" && info.state?.status === "active"
        })
      } catch {
        return false
      }
    }

    const compaction = await ctx.session.hook("compaction", async (request) => {
      if (await engramAdapterLoaded()) return
      appendHandoff(request.system as SystemPart[])
    })

    const registration = await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "memo",
        description: "MeMo-AI orchestration and memory helpers",
      })

      editor.add({
        name: "status",
        description:
          "Return MeMo-AI status: OpenCode version, active location, primary agent, " +
          "enabled subagents and whether Engram memory is configured.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        options: { namespace: "memo", codemode: true },
        execute: async () => {
          const agents = await ctx.agent.list()
          const servers = await ctx.mcp.list()

          const agentList = Array.isArray(agents)
            ? agents
            : Array.isArray((agents as { data?: unknown[] })?.data)
              ? ((agents as { data: unknown[] }).data)
              : []
          const serverList = Array.isArray(servers)
            ? servers
            : Array.isArray((servers as { data?: unknown[] })?.data)
              ? ((servers as { data: unknown[] }).data)
              : []

          const names = agentList
            .map((agent) => {
              const record = agent as { id?: string; name?: string; mode?: string }
              const id = record.id ?? record.name ?? "unknown"
              return record.mode ? `${id} (${record.mode})` : id
            })
            .sort()

          const memoNames = names.filter((name) => name.startsWith("memo"))
          const engram = serverList.some((server) => {
            const record = server as { name?: string; id?: string }
            return (record.name ?? record.id ?? "").toLowerCase().includes("engram")
          })

          return {
            content: [
              {
                type: "text" as const,
                text: [
                  "MeMo-AI is active.",
                  `OpenCode: ${ctx.app.version} (${ctx.app.channel})`,
                  `Location: ${ctx.location?.directory ?? "unknown"}`,
                  `MeMo agents: ${memoNames.length ? memoNames.join(", ") : "not installed"}`,
                  `Engram MCP: ${engram ? "configured" : "not configured"}`,
                  "Commands: /memo, /memo-recall, /memo-remember, /memo-handoff, /memo-review, /memo-agents",
                ].join("\n"),
              },
            ],
          }
        },
      })
    })

    return () => {
      void registration.dispose()
      void compaction.dispose()
    }
  },
})
