/**
 * Regular downloads shared by every page that shows the same data. AppShell mounts each page twice,
 * so without this everything would be downloaded twice.
 */
export function createRefresher(everyMs: number) {
  let running: Promise<void> | null = null
  let finishedAt = 0

  function now(pull: () => Promise<void>): Promise<void> {
    running ??= pull().finally(() => {
      running = null
      finishedAt = Date.now()
    })
    return running
  }

  /** Returns the timer, for clearInterval. */
  function start(pull: () => Promise<void>) {
    return setInterval(() => {
      if (Date.now() - finishedAt >= everyMs / 2) void now(pull)
    }, everyMs)
  }

  return { now, start }
}
