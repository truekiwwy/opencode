// Keeps sessions working on their own model after a provider failure, with as few requests as possible.
// A failed request is retried in place up to 4 times, then the session is resumed with one request at a time.
const MAX_ATTEMPTS = 5
const RETRY_DELAY_MS = 5_000
const RATE_LIMIT_DELAY_MS = 15_000
// opencode cuts longer provider-requested waits down to this, which would send a request known to be refused.
const RETRY_AFTER_MAX_MS = 15 * 60_000
// 20 resumes cover about eight hours.
const MAX_RESUMES = 20
const RESUME_DELAY_MS = 60_000
const RESUME_DELAY_MAX_MS = 30 * 60_000
// setTimeout fires at once when the delay overflows, so an absurd retry-after needs a bound.
const RESUME_AFTER_MAX_MS = 24 * 60 * 60_000
// Only failures that the same request can survive later. Quota, auth or invalid requests would just burn requests.
const TRANSIENT = new Set([
  "provider.internal",
  "provider.invalid-output",
  "provider.rate-limit",
  "provider.timeout",
  "provider.transport",
  "provider.unknown",
])
const PROMPT =
  "Your previous response was cut off by a provider error. Continue exactly where you left off and do not redo work that already succeeded."
const QUOTA_PROVIDER = "api-reformboss-com"
// The gateway limits requests, and every model reply that calls tools costs one more.
const BATCHING = `# Request quota

Every reply you send costs one request from a small quota, however many tool calls it contains. Finish the task in as few replies as possible, without skipping any work or checks:
- Before calling a tool, list everything you will need next, then make all of those calls in the same reply: every file to read, every search, every independent edit.
- When commands depend on each other, run them in one shell call that stops at the first failure.
- Run the tests, linter and build together once the edits are done, not after each edit.
- Do not read again what is already in the conversation, and do not send a reply only to announce the next step.
- A subagent spends its own requests: start one only when the user or their instructions ask for it.`

export default {
  id: "local.auto-resume",
  async setup(ctx) {
    // Consecutive resumes without an answer from the model.
    const resumes = new Map<string, number>()
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const events = new AbortController()

    const cancel = (sessionID: string) => {
      clearTimeout(timers.get(sessionID))
      timers.delete(sessionID)
    }

    await ctx.session.hook("context", (event) => {
      if (event.model.providerID === QUOTA_PROVIDER) event.system.push({ type: "text", text: BATCHING })
    })

    await ctx.session.hook("retry", (event) => {
      // No delay means a provider plugin already fixed the cause, for example by renewing the credential.
      if (!event.decision.retry || event.decision.delay === 0) return
      // Without a network path nothing reaches the provider, so opencode's own hour of retries costs no request.
      if (event.error.message.startsWith("Can't reach ")) return
      if (
        event.attempt > MAX_ATTEMPTS ||
        resumes.has(event.sessionID) ||
        (event.error.retryAfterMs ?? 0) > RETRY_AFTER_MAX_MS
      ) {
        event.decision = { retry: false }
        return
      }
      const base = event.error.type === "provider.rate-limit" ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS
      // The first retry is attempt 2.
      event.decision = { retry: true, delay: Math.max(event.decision.delay, base * 2 ** (event.attempt - 2)) }
    })

    const resume = async (sessionID: string) => {
      timers.delete(sessionID)
      await ctx.session.synthetic({ sessionID, text: PROMPT, description: "Auto-resume after a provider error" })
    }

    const onFailure = async (sessionID: string, error: { type: string; retryAfterMs?: number }) => {
      cancel(sessionID)
      const count = resumes.get(sessionID) ?? 0
      if (!TRANSIENT.has(error.type) || count >= MAX_RESUMES) {
        resumes.delete(sessionID)
        return
      }
      const session = await ctx.session.get({ sessionID })
      // Every Location runs its own copy of this plugin, and a failed subagent already reports to its parent.
      if (session.parentID || session.location.directory !== ctx.location.directory) return
      resumes.set(sessionID, count + 1)
      const backoff = Math.min(RESUME_DELAY_MS * 2 ** count, RESUME_DELAY_MAX_MS)
      timers.set(
        sessionID,
        setTimeout(
          () => resume(sessionID).catch((cause) => console.error("auto-resume: could not resume", cause)),
          Math.min(Math.max(backoff, error.retryAfterMs ?? 0), RESUME_AFTER_MAX_MS),
        ),
      )
    }

    const watch = async () => {
      for await (const event of ctx.event.subscribe({
        types: [
          "session.execution.started",
          "session.execution.failed",
          "session.execution.interrupted",
          "session.step.ended",
        ],
        signal: events.signal,
      })) {
        const sessionID = event.data.sessionID
        if (event.type === "session.execution.failed") {
          // One unreadable session must not stop the others from being resumed.
          await onFailure(sessionID, event.data.error).catch((cause) =>
            console.error("auto-resume: could not schedule a resume", cause),
          )
          continue
        }
        // A start while a resume is still pending comes from the user, so the count restarts with their request.
        if (event.type !== "session.execution.started" || timers.has(sessionID)) resumes.delete(sessionID)
        cancel(sessionID)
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
