import type { LocationRef, OpenCodeClient } from "@opencode/client"

// Servers OpenCode discovers by itself on their default port. Adding one points it at another URL.
export const PROVIDER_KINDS = [
  { id: "custom", name: "Custom URL", hint: "Any OpenAI-compatible API", baseURL: undefined },
  { id: "ollama", name: "Ollama", hint: "Local or remote server", baseURL: "http://127.0.0.1:11434/v1" },
  { id: "lmstudio", name: "LM Studio", hint: "Local or remote server", baseURL: "http://127.0.0.1:1234/v1" },
  { id: "llamacpp", name: "llama.cpp", hint: "Local or remote llama-server", baseURL: "http://127.0.0.1:8080/v1" },
  { id: "vllm", name: "vLLM", hint: "Local or remote server", baseURL: "http://127.0.0.1:8000/v1" },
] as const

export type ProviderKind = (typeof PROVIDER_KINDS)[number]

export type ProviderInput = {
  kind: ProviderKind
  baseURL: string
  /** Names a custom provider, and its ID is made from it. The other kinds have their own. */
  name: string
  key?: string
  /** For servers without a model list. */
  model?: string
  context?: number
}

/** Adds the usual `/v1` to a bare host. Undefined when the input isn't an http(s) URL. */
export function normalizeBaseURL(input: string) {
  const url = URL.parse(input.trim())
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return undefined
  if (url.username || url.password || url.search || url.hash) return undefined
  return `${url.origin}${url.pathname.replace(/\/+$/, "") || "/v1"}`
}

export function providerID(input: Pick<ProviderInput, "kind" | "name">) {
  if (input.kind.id !== "custom") return input.kind.id
  return input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** Saves the provider to the global config and its key to the credential store, and returns its ID. */
export async function addProvider(client: OpenCodeClient, location: LocationRef, input: ProviderInput) {
  const id = providerID(input)
  if (!id) throw new Error("The name needs at least one letter or digit")
  const query = { location: { directory: location.directory, workspace: location.workspaceID } }
  if (input.kind.id === "custom") {
    // Saving over a known provider would send its requests, and its stored key, to this URL.
    const [providers, integrations] = await Promise.all([client.provider.list(query), client.integration.list(query)])
    const taken = [...PROVIDER_KINDS, ...providers.data, ...integrations.data].some((item) => item.id === id)
    if (taken) throw new Error(`"${id}" already exists. Choose another name.`)
  }
  await client.experimental.config.update({
    providers: {
      [id]: {
        settings: { baseURL: input.baseURL },
        ...(input.kind.id === "custom"
          ? {
              name: input.name.trim(),
              package: "@opencode/ai/providers/openai-compatible",
              discovery: { format: "openai" },
            }
          : {}),
        ...(input.model
          ? { models: { [input.model]: input.context ? { limit: { context: input.context } } : {} } }
          : {}),
      },
    },
  })
  if (!input.key) return id
  // The key's integration appears once the server has applied the new config.
  for (let attempt = 0; attempt < 50; attempt++) {
    const integration = (await client.integration.list(query)).data.find((item) => item.id === id)
    if (integration?.methods.some((method) => method.type === "key")) {
      await client.integration.connect.key({ integrationID: id, key: input.key, ...query })
      return id
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Saved ${id}, but not its API key. Connect ${id} again to add it.`)
}
