import { EOL } from "node:os"
import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { handlePromptErrors } from "../../../ui/prompt"
import { createClient, loadIntegrations, location, request } from "../auth/shared"

export default Runtime.handler(
  Commands.commands.provider.commands.remove,
  Effect.fn("cli.provider.remove")(function* (input) {
    const client = yield* createClient()
    const integrations = yield* loadIntegrations(client)
    const configured = () =>
      request((signal) => client.config.get({ location }, { signal })).pipe(
        Effect.map((entries) =>
          entries.find((entry) => entry.type === "document" && entry.info.providers?.[input.id] !== undefined),
        ),
      )
    if (!(yield* configured())) return yield* Effect.fail(new Error(`Provider is not configured: ${input.id}`))
    yield* request((signal) => client.experimental.config.update({ providers: { [input.id]: null } }, { signal }))
    // Only the global config is edited, so a project's own entry stays, and so does the key it uses.
    const remaining = yield* configured()
    if (remaining) return yield* Effect.fail(new Error(`${input.id} is still configured in ${remaining.path}`))
    const connections = integrations.find((integration) => integration.id === input.id)?.connections ?? []
    for (const connection of connections)
      if (connection.type === "credential")
        yield* request((signal) => client.credential.remove({ credentialID: connection.id }, { signal }))
    process.stdout.write(`Removed ${input.id}${EOL}`)
  }, handlePromptErrors),
)
