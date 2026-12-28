import { Config } from "@opencode/core/config"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { make } from "@opencode/core/plugin/provider/llamacpp"
import { Provider } from "@opencode/core/provider"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { eventually } from "../lib/eventually"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))
const providerID = Provider.ID.make("llamacpp")

const serve = (replies: Record<string, unknown>) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        fetch: (request) => {
          const reply = replies[new URL(request.url).pathname]
          return reply ? Response.json(reply) : new Response(null, { status: 400 })
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )

const discover = Effect.fn(function* (replies: Record<string, unknown>, id: string) {
  const server = yield* serve(replies)
  const models = yield* Model.Service
  yield* make(server.url.origin, "1 hour").effect(yield* PluginHost.make(yield* Plugin.Service, "test"))
  return yield* eventually(models.get(providerID, Model.ID.make(id)), (model) => model !== undefined)
})

describe("LlamaCppPlugin", () => {
  it.live("reads context, vision and decision models, and ignores other servers' models", () =>
    Effect.gen(function* () {
      const models = yield* Model.Service
      expect(ProviderPlugins.map((plugin) => plugin.id)).toContain("opencode.provider.llamacpp")
      const model = yield* discover(
        {
          "/v1/models": {
            data: [
              {
                id: "../models/Qwen3-8B-Q4_K_M.gguf",
                owned_by: "llamacpp",
                context_length: 16_384,
                architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
              },
              {
                id: "judge",
                owned_by: "llamacpp",
                context_length: 4096,
                architecture: { input_modalities: ["text"], output_modalities: ["decisions"] },
              },
              { id: "foreign", owned_by: "other" },
            ],
          },
        },
        "../models/Qwen3-8B-Q4_K_M.gguf",
      )
      expect(model).toMatchObject({
        name: "Qwen3-8B-Q4_K_M",
        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
        limit: { context: 16_384 },
      })
      expect((yield* models.available(["decision"])).map((model): string => model.id)).toEqual(["judge"])
      expect(yield* models.get(providerID, Model.ID.make("foreign"))).toBeUndefined()
    }),
  )

  it.live("falls back to /props for the context of an older server", () =>
    Effect.gen(function* () {
      const model = yield* discover(
        {
          "/v1/models": { data: [{ id: "old", owned_by: "llamacpp" }] },
          "/props": { default_generation_settings: { n_ctx: 8192 } },
        },
        "old",
      )
      expect(model?.limit.context).toBe(8192)
    }),
  )

  it.live("keeps the models of a server that refuses /props", () =>
    Effect.gen(function* () {
      const model = yield* discover({ "/v1/models": { data: [{ id: "routed", owned_by: "llamacpp" }] } }, "routed")
      expect(model?.name).toBe("routed")
    }),
  )
})
