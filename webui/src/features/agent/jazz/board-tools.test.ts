import { describe, expect, it } from "vitest"
import { jazzBoardTools } from "./board-tools"


describe("native assistant role-scoped discovery", () => {
  const reads = ["get_applet_state", "get_canvas_entity", "list_canvas_entities", "search_notes"]

  it("only offers committed board reads to a viewer", () => {
    const tools = jazzBoardTools("board", null, false, () => {})
    expect(tools.map(tool => tool.name).sort()).toEqual(reads)
  })

  it("offers state version zero to a writer and rejects attempts to change board scope", () => {
    const tool = jazzBoardTools("board", null, true, () => {}).find(t => t.name === "update_applet_state")
    const input = { note_id: "00000000-0000-4000-8000-000000000001", expected_version: 0, value: { count: 1 } }
    expect(tool?.parameters.safeParse(input).success).toBe(true)
    expect(tool?.parameters.safeParse({ ...input, board_id: "another" }).success).toBe(false)
    expect(tool?.parameters.safeParse({ ...input, expected_version: -1 }).success).toBe(false)
  })
})
