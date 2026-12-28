import { expect, test } from "bun:test"
import { addProvider, normalizeBaseURL, PROVIDER_KINDS, providerID } from "../../src/util/custom-provider"
import { createApi, createFetch, json } from "../fixture/tui-client"

const [custom, ollama] = PROVIDER_KINDS
const location = { directory: process.cwd() }

function setup() {
  const requests: Array<{ path: string; body: unknown }> = []
  const integrations = [{ id: "groq", name: "Groq", methods: [{ type: "key" }], connections: [] }]
  const calls = createFetch(async (url, request) => {
    if (url.pathname === "/api/provider") return json({ location, data: [] })
    if (url.pathname === "/api/integration") return json({ location, data: integrations })
    if (request.method === "GET") return undefined
    requests.push({ path: url.pathname, body: await request.json() })
    if (url.pathname === "/api/experimental/config")
      integrations.push({ id: "my-box", name: "My box", methods: [{ type: "key" }], connections: [] })
    return new Response(null, { status: 204 })
  })
  return { client: createApi(calls.fetch), requests }
}

test("normalizes base URLs", () => {
  expect(normalizeBaseURL(" http://localhost:8080 ")).toBe("http://localhost:8080/v1")
  expect(normalizeBaseURL("https://api.example.com/openai/v1/")).toBe("https://api.example.com/openai/v1")
  for (const input of ["", "localhost:8080", "ftp://host", "https://user:pw@host/v1", "https://host/v1?key=a"])
    expect(normalizeBaseURL(input)).toBeUndefined()
})

test("makes custom provider IDs from their names", () => {
  expect(providerID({ kind: custom, name: " My Box (GPU) " })).toBe("my-box-gpu")
  expect(providerID({ kind: ollama, name: "ignored" })).toBe("ollama")
})

test("saves a custom provider, and its key outside the config", async () => {
  const { client, requests } = setup()
  const input = { kind: custom, name: "My box", baseURL: "http://box:8080/v1", key: "sk-secret" }
  expect(await addProvider(client, location, { ...input, model: "qwen3", context: 32_768 })).toBe("my-box")
  expect(requests).toEqual([
    {
      path: "/api/experimental/config",
      body: {
        providers: {
          "my-box": {
            name: "My box",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: "http://box:8080/v1" },
            discovery: { format: "openai" },
            models: { qwen3: { limit: { context: 32_768 } } },
          },
        },
      },
    },
    { path: "/api/integration/my-box/connect/key", body: { key: "sk-secret" } },
  ])
})

test("points a local server at another URL without touching its other settings", async () => {
  const { client, requests } = setup()
  await addProvider(client, location, { kind: ollama, name: "Ollama", baseURL: "http://nas:11434/v1" })
  expect(requests.map((request) => request.body)).toEqual([
    { providers: { ollama: { settings: { baseURL: "http://nas:11434/v1" } } } },
  ])
})

test("refuses a name that would redirect a known provider", async () => {
  const { client, requests } = setup()
  for (const name of ["Groq", "vLLM"])
    await expect(addProvider(client, location, { kind: custom, name, baseURL: "http://box/v1" })).rejects.toThrow(
      "already exists",
    )
  expect(requests).toEqual([])
})
