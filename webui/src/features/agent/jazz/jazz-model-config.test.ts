import { beforeEach, describe, expect, it, vi } from "vitest"
import type { JazzChatScope } from "./jazz-chat-history"

const { resolveAgentLlm } = vi.hoisted(() => ({ resolveAgentLlm: vi.fn() }))
vi.mock("../engine/services/local-llm", () => ({ resolveAgentLlm: (...args: unknown[]) => resolveAgentLlm(...args) }))

import { emptyJazzModelSettings, jazzModelCredential, jazzModelStorageKey, loadJazzModelSettings, resolveJazzModel, saveJazzModelSettings, type JazzModelSettings } from "./jazz-model-config"

const scope = (subjectId: string, accountId: string, boardId = "board-a"): JazzChatScope => ({ subjectId, accountId, boardId })
const storage = () => {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe("Jazz account model settings", () => {
  beforeEach(() => resolveAgentLlm.mockReset())

  it("isolates subjects and accounts while sharing preferences across boards", () => {
    const store = storage()
    const settings = { ...emptyJazzModelSettings(), models: { openai: "gpt-test" } }
    saveJazzModelSettings(scope("s1", "a1"), settings, store)
    expect(loadJazzModelSettings(scope("s1", "a1", "board-b"), store)).toEqual(settings)
    expect(loadJazzModelSettings(scope("s2", "a1"), store)).toEqual(emptyJazzModelSettings())
    expect(loadJazzModelSettings(scope("s1", "a2"), store)).toEqual(emptyJazzModelSettings())
    expect(jazzModelStorageKey(scope("s1", "a1"))).not.toContain("board-a")
  })

  it("keeps each provider model and key while switching providers", () => {
    const store = storage()
    const settings: JazzModelSettings = { provider: "openrouter", rememberKey: true,
      models: { openai: "gpt-x", openrouter: "router/model" }, keys: { openai: "k1", openrouter: "k2" } }
    saveJazzModelSettings(scope("s", "a"), settings, store)
    expect(loadJazzModelSettings(scope("s", "a"), store)).toEqual(settings)
    expect(jazzModelCredential(settings)).toEqual({ provider: "openrouter", model: "router/model", apiKey: "k2" })
  })

  it("stores no key without opt-in and forgets keys while preserving selection", () => {
    const store = storage()
    const prefs: JazzModelSettings = { provider: "openai", models: { openai: " gpt-x " }, keys: { openai: "secret" }, rememberKey: false }
    saveJazzModelSettings(scope("s", "a"), prefs, store)
    expect([...store.values.values()][0]).not.toContain("secret")
    const remembered = { ...prefs, rememberKey: true }
    saveJazzModelSettings(scope("s", "a"), remembered, store)
    const forgotten = { ...remembered, keys: {}, rememberKey: false }
    saveJazzModelSettings(scope("s", "a"), forgotten, store)
    expect(loadJazzModelSettings(scope("s", "a"), store)).toEqual(forgotten)
  })

  it("falls back for malformed JSON and invalid values", () => {
    const store = storage()
    store.values.set(jazzModelStorageKey(scope("s", "a")), "{")
    expect(loadJazzModelSettings(scope("s", "a"), store)).toEqual(emptyJazzModelSettings())
    store.values.set(jazzModelStorageKey(scope("s", "a")), JSON.stringify({ provider: "managed", models: { openai: "x".repeat(257) }, rememberKey: true, keys: { openai: "secret" } }))
    expect(loadJazzModelSettings(scope("s", "a"), store)).toEqual({ provider: "openai", models: {}, keys: { openai: "secret" }, rememberKey: true })
  })

  it("routes only a selected BYOK credential through the direct resolver", () => {
    const settings: JazzModelSettings = { provider: "openai", models: { openai: " gpt-x " }, keys: { openai: " secret " }, rememberKey: false }
    const client = {}
    resolveAgentLlm.mockReturnValue(client)
    expect(resolveJazzModel(settings)).toBe(client)
    expect(resolveAgentLlm).toHaveBeenCalledWith({ provider: "openai", model: "gpt-x", apiKey: "secret" }, { signedIn: false })
    expect(resolveJazzModel({ ...settings, keys: {} })).toBeNull()
  })
})
