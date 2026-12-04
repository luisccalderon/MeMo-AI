import { test, expect } from "bun:test"
import { autostartPlan } from "./engram"

test("autostartPlan honors all opt-out values", () => {
  for (const value of ["0", "false", "off"]) {
    expect(autostartPlan("http://127.0.0.1:7437", { MEMO_ENGRAM_AUTOSTART: value })).toBeUndefined()
  }
})

test("autostartPlan rejects non-loopback and invalid URLs", () => {
  expect(autostartPlan("http://192.168.1.2:7437", {})).toBeUndefined()
  expect(autostartPlan("http://engram.example.com", {})).toBeUndefined()
  expect(autostartPlan("not a url", {})).toBeUndefined()
})

test("autostartPlan chooses an Engram binary from the MCP command", () => {
  expect(autostartPlan("http://localhost:7437", {}, ["/home/luis/.local/bin/engram", "mcp", "--tools=agent"]))
    .toEqual({ binary: "/home/luis/.local/bin/engram", args: ["run", "-d"] })
})

test("autostartPlan falls back to PATH and supports IPv6 loopback", () => {
  expect(autostartPlan("http://[::1]:7437", {}, ["/bin/unrelated", "mcp"]))
    .toEqual({ binary: "engram", args: ["run", "-d"] })
})

test("autostartPlan passes custom explicit port but not default", () => {
  expect(autostartPlan("http://127.0.0.1:8755", {}))
    .toEqual({ binary: "engram", args: ["run", "-d", "-p", "8755"] })
  expect(autostartPlan("http://127.0.0.1:7437", {}))
    .toEqual({ binary: "engram", args: ["run", "-d"] })
})
