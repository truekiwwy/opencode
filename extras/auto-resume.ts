// Keeps sessions working without the user typing "continue", and routes away from reformboss models that fail.
const PROVIDER = "api-reformboss-com"
// Smartest first; edit this list to change the routing order. The iishko-* entries are the gateway's own routers.
const CHAIN = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "claude-opus-5-5",
  "grok-4.7",
  "gemini-4-neon",
  "gemini-4-hydrogen",
  "glm-5.4",
  "iishko-pro",
  "iishko-auto",
]
const STATUS_URL = "https://reformboss.com/webapp/status.json"
const SWITCH_EVERY = 3
const COOLDOWN_MS = 10 * 60_000
const RESUME_DELAY_MS = 10_000
const RESUME_DELAY_MAX_MS = 5 * 60_000
// About eight hours at the longest delay, so a dead key or a broken session cannot loop forever.
const MAX_RESUMES = 100
// Another attempt cannot fix these.
const FATAL = new Set([
  "provider.auth",
  "provider.quota",
  "provider.free-limit",
  "provider.go-access",
  "provider.go-active",
  "provider.content-filter",
  "permission.rejected",
])
const PROMPT =
  "Your previous response was cut off by a provider error. Continue exactly where you left off and do not redo work that already succeeded."

export default {
  id: "local.auto-resume",
  async setup(ctx) {
    const down = new Map<string, number>()
    const resumes = new Map<string, number>()
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const events = new AbortController()

    const isDown = (id: string) => (down.get(id) ?? 0) > Date.now()

    const catalog = async () =>
      new Set((await ctx.model.list()).data.filter((m) => m.providerID === PROVIDER).map((m) => m.id))

    // The gateway's own health page. It lags behind real failures, so it only narrows the choice.
    const reportedDown = async () => {
      try {
        const status = await (await fetch(STATUS_URL, { signal: AbortSignal.timeout(3_000) })).json()
        return new Set<string>(status.models.filter((m) => m.uptime_24h < 90).map((m) => m.id))
      } catch (error) {
        console.warn("auto-resume: gateway status unavailable", error)
        return new Set<string>()
      }
    }

    const fallback = async () => {
      const [available, reported] = await Promise.all([catalog(), reportedDown()])
      return CHAIN.find((id) => available.has(id) && !isDown(id) && !reported.has(id))
    }

    const cancel = (sessionID: string) => {
      clearTimeout(timers.get(sessionID))
      timers.delete(sessionID)
    }

    await ctx.session.hook("experimental.model.resolve", async (event) => {
      if (event.model.providerID !== PROVIDER || !isDown(event.model.id)) return
      const id = await fallback()
      // Variants differ between models, so the substitute runs with its default one.
      if (id) event.model = { providerID: PROVIDER, id }
    })

    await ctx.session.hook("retry", async (event) => {
      if (event.model.providerID !== PROVIDER || FATAL.has(event.error.type)) return
      const unusable = !event.decision.retry && /model/i.test(event.error.message)
      if (!unusable && (!event.decision.retry || event.attempt % SWITCH_EVERY !== 0)) return
      down.set(event.model.id, Date.now() + COOLDOWN_MS)
      const next = await fallback()
      if (!next) return
      console.warn(`auto-resume: ${event.model.id} failed (${event.error.message}), switching to ${next}`)
      event.decision = { retry: true, delay: 1_000 }
    })

    const resume = async (sessionID: string) => {
      timers.delete(sessionID)
      const session = await ctx.session.get({ sessionID })
      // A model that left the catalog fails before any hook runs, so the Session itself has to move.
      if (session.model?.providerID === PROVIDER && !(await catalog()).has(session.model.id)) {
        const id = await fallback()
        if (id) await ctx.session.switchModel({ sessionID, model: { providerID: PROVIDER, id } })
      }
      await ctx.session.synthetic({ sessionID, text: PROMPT, description: "Auto-resume after a provider error" })
    }

    const onFailure = async (sessionID: string, type: string) => {
      if (FATAL.has(type)) return
      const session = await ctx.session.get({ sessionID })
      // Every Location runs its own copy of this plugin, and a failed subagent already reports to its parent.
      if (session.parentID || session.location.directory !== ctx.location.directory) return
      const count = resumes.get(sessionID) ?? 0
      if (count >= MAX_RESUMES) return
      resumes.set(sessionID, count + 1)
      cancel(sessionID)
      timers.set(
        sessionID,
        setTimeout(
          () => resume(sessionID).catch((error) => console.error("auto-resume: could not resume", error)),
          Math.min(RESUME_DELAY_MS * 2 ** count, RESUME_DELAY_MAX_MS),
        ),
      )
    }

    const watch = async () => {
      for await (const event of ctx.event.subscribe({
        types: [
          "session.execution.started",
          "session.execution.succeeded",
          "session.execution.failed",
          "session.execution.interrupted",
        ],
        signal: events.signal,
      })) {
        const sessionID = event.data.sessionID
        if (event.type === "session.execution.failed") {
          await onFailure(sessionID, event.data.error.type)
          continue
        }
        // The user acted or the work finished, so a pending resume is stale.
        cancel(sessionID)
        if (event.type !== "session.execution.started") resumes.delete(sessionID)
      }
    }
    watch().catch((error) => {
      if (!events.signal.aborted) console.error("auto-resume: event stream failed", error)
    })

    return () => {
      events.abort()
      timers.forEach(clearTimeout)
    }
  },
}
