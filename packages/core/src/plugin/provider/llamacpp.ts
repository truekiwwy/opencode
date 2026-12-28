import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const owner = "llamacpp"

const RemoteModel = Schema.Struct({
  id: Schema.String,
  owned_by: Schema.String,
  // The usable context of one request. Older servers leave it out.
  context_length: Schema.NullOr(Schema.Int).pipe(Schema.optional),
  architecture: Schema.NullOr(
    Schema.Struct({
      input_modalities: Schema.Array(Schema.String).pipe(Schema.optional),
      output_modalities: Schema.Array(Schema.String).pipe(Schema.optional),
    }),
  ).pipe(Schema.optional),
})

const Response = Schema.Struct({ data: Schema.Array(RemoteModel) })

const Props = Schema.Struct({
  default_generation_settings: Schema.Struct({ n_ctx: Schema.Int }),
})

export const make = createLocalProviderPlugin({
  id: "opencode.provider.llamacpp",
  providerID: "llamacpp",
  name: "llama.cpp",
  origin: "http://127.0.0.1:8080",
  discover: (client) =>
    Effect.gen(function* () {
      const response = yield* client.getJson("/v1/models", Response)
      const models = response.data
        // Port 8080 is a common default, so anything that isn't llama-server is ignored.
        .filter((model) => model.owned_by === owner && model.id.length > 0)
        .toSorted((a, b) => a.id.localeCompare(b.id))
      if (models.every((model) => model.context_length)) return models
      // A router needs a model name here and answers with an error, which leaves the context unknown.
      const props = yield* client.getJson("/props", Props).pipe(Effect.orElseSucceed(() => undefined))
      return models.map((model) => ({
        ...model,
        context_length: model.context_length ?? props?.default_generation_settings.n_ctx,
      }))
    }),
  model: (item) => ({
    id: item.id,
    // The ID defaults to the path of the model file.
    name: item.id
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\.gguf$/i, ""),
    type: item.architecture?.output_modalities?.includes("decisions") ? "decision" : "chat",
    // Tool calling is on by default and the model list does not report it.
    tools: true,
    vision: item.architecture?.input_modalities?.includes("image"),
    context: item.context_length,
  }),
})

export const LlamaCppPlugin = make()
