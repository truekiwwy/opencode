import { intro, log, outro, password, select, spinner, text } from "@clack/prompts"
import { addProvider, normalizeBaseURL, PROVIDER_KINDS } from "@opencode/tui/util/custom-provider"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { handlePromptErrors, prompt, requireInteractive } from "../../../ui/prompt"
import { waitForPlugins } from "../../../services/plugin-startup"
import { createClient, location, request } from "../auth/shared"

const invalidURL = "Enter an http:// or https:// URL without credentials or a query"

export default Runtime.handler(
  Commands.commands.provider.commands.add,
  Effect.fn("cli.provider.add")(function* (input) {
    const interactive = process.stdin.isTTY && process.stdout.isTTY
    const target = Option.getOrUndefined(input.url)
    const model = Option.getOrUndefined(input.model)
    const context = Option.getOrUndefined(input.context)
    if (context !== undefined && (!model || context <= 0))
      return yield* Effect.fail(new Error("--context needs --model and a positive number"))
    intro("Add a provider")

    const type =
      Option.getOrUndefined(input.type) ??
      (target
        ? "custom"
        : yield* requireInteractive("Pass a URL or --type when running without an interactive terminal").pipe(
            Effect.andThen(
              prompt<string>(() =>
                select({
                  message: "Select a server",
                  options: PROVIDER_KINDS.map((kind) => ({ value: kind.id, label: kind.name, hint: kind.hint })),
                }),
              ),
            ),
          ))
    const kind = PROVIDER_KINDS.find((kind) => kind.id === type) ?? PROVIDER_KINDS[0]
    if (!target && !kind.baseURL) yield* requireInteractive("Pass a URL when running without an interactive terminal")
    const baseURL = normalizeBaseURL(
      target ??
        (interactive
          ? yield* prompt<string>(() =>
              text({
                message: "Base URL",
                placeholder: "https://example.com/v1",
                initialValue: kind.baseURL,
                validate: (value) => (normalizeBaseURL(value ?? "") ? undefined : invalidURL),
              }),
            )
          : (kind.baseURL ?? "")),
    )
    if (!baseURL) return yield* Effect.fail(new Error(invalidURL))

    const host = new URL(baseURL).host
    const name =
      kind.id !== "custom"
        ? kind.name
        : (Option.getOrUndefined(input.name) ??
          (interactive
            ? yield* prompt<string>(() =>
                text({
                  message: "Provider name",
                  initialValue: host,
                  validate: (value) => (value?.trim() ? undefined : "Required"),
                }),
              )
            : host))
    const key = interactive
      ? yield* prompt<string>(() => password({ message: "API key (leave empty if the server needs none)" }))
      : undefined

    const client = yield* createClient()
    // A name is only known to be free once the existing providers have loaded.
    yield* waitForPlugins(client, location.directory)
    const progress = spinner()
    progress.start("Adding provider...")
    const id = yield* request(() =>
      addProvider(client, location, { kind, baseURL, name, key: key?.trim() || undefined, model, context }),
    ).pipe(Effect.tapCause(() => Effect.sync(() => progress.stop("Could not add the provider", 1))))
    progress.stop(`Added ${id} (${baseURL})`)

    const looking = spinner()
    looking.start("Looking for models...")
    const models = yield* findModels(client, id)
    looking.stop(
      models.length > 0 ? `Found ${models.length} model${models.length === 1 ? "" : "s"}` : "No models found",
    )
    if (models.length > 0) log.message(models.map((model) => `${id}/${model}`).join("\n"))
    if (models.length === 0)
      log.warn(
        "Check that the server is running and serves /models. They appear once it answers, or name one with --model.",
      )
    outro("Done")
  }, handlePromptErrors),
)

const findModels = Effect.fn("cli.provider.add.models")(function* (
  client: Effect.Success<ReturnType<typeof createClient>>,
  providerID: string,
) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = yield* request((signal) => client.model.list({ location }, { signal }))
    const models = response.data.filter((model) => model.providerID === providerID).map((model) => model.id)
    if (models.length > 0) return models
    yield* Effect.sleep(500)
  }
  return []
})
