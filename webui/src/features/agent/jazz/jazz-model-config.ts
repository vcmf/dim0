import type { ByokConfig, ByokProvider } from "../engine/byok-client"
import { resolveAgentLlm } from "../engine/services/local-llm"
import type { JazzChatScope } from "./jazz-chat-history"


export type JazzModelPreferences = {
  provider: ByokProvider
  models: Partial<Record<ByokProvider, string>>
  rememberKey: boolean
}

export type JazzModelSettings = JazzModelPreferences & {
  keys: Partial<Record<ByokProvider, string>>
}


/** Return clean defaults for a Jazz account's model settings. */
export const emptyJazzModelSettings = (): JazzModelSettings => ({ provider: "openai", models: {}, keys: {}, rememberKey: false })


/** Build the account-only storage key, independent of board identity. */
export const jazzModelStorageKey = (scope: Pick<JazzChatScope, "subjectId" | "accountId">): string =>
  `sashai:jazz-model:v1:${[scope.subjectId, scope.accountId].map(encodeURIComponent).join(":")}`


/** Load validated model settings, falling back safely when storage is invalid. */
export function loadJazzModelSettings(scope: Pick<JazzChatScope, "subjectId" | "accountId">, storage: Pick<Storage, "getItem"> = localStorage): JazzModelSettings {
  try {
    const raw = storage.getItem(jazzModelStorageKey(scope))
    if (!raw) return emptyJazzModelSettings()
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== "object") return emptyJazzModelSettings()
    const source = value as Record<string, unknown>
    const provider: ByokProvider = source.provider === "openrouter" ? "openrouter" : "openai"
    const models: JazzModelSettings["models"] = {}
    if (source.models && typeof source.models === "object") {
      const entries = source.models as Record<string, unknown>
      for (const candidate of ["openai", "openrouter"] as const) {
        if (typeof entries[candidate] === "string" && entries[candidate].length <= 256) models[candidate] = entries[candidate]
      }
    }
    const rememberKey = source.rememberKey === true
    const keys: JazzModelSettings["keys"] = {}
    if (rememberKey && source.keys && typeof source.keys === "object") {
      const entries = source.keys as Record<string, unknown>
      for (const candidate of ["openai", "openrouter"] as const) {
        if (typeof entries[candidate] === "string" && entries[candidate].length <= 4096) keys[candidate] = entries[candidate]
      }
    }
    return { provider, models, keys, rememberKey }
  } catch {
    return emptyJazzModelSettings()
  }
}


/** Persist preferences and include provider keys only after explicit opt-in. */
export function saveJazzModelSettings(scope: Pick<JazzChatScope, "subjectId" | "accountId">, settings: JazzModelSettings, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(jazzModelStorageKey(scope), JSON.stringify({
      provider: settings.provider,
      models: settings.models,
      rememberKey: settings.rememberKey,
      ...(settings.rememberKey ? { keys: settings.keys } : {}),
    }))
  } catch {
    // Storage is optional; the current component state remains usable.
  }
}


/** Create a BYOK credential only when the selected model and key are present. */
export const jazzModelCredential = (settings: JazzModelSettings): ByokConfig | null => {
  const model = settings.models[settings.provider]?.trim()
  const apiKey = settings.keys[settings.provider]?.trim()
  return model && apiKey ? { provider: settings.provider, model, apiKey } : null
}


/** Resolve the configured Jazz BYOK model through the existing direct resolver. */
export const resolveJazzModel = (settings: JazzModelSettings) => {
  const credential = jazzModelCredential(settings)
  return credential ? resolveAgentLlm(credential, { signedIn: false }) : null
}
