// Each operation owns a bounded buffer. No shared invocation state or raw data.
export function withRouterTelemetry(createReading, sink = message => globalThis.tsuzuki?.log?.info(message)) {
  return Object.freeze(Object.fromEntries(["lookup", "chapters", "pages"].map(method => [method, async input => {
    const events = [];
    const reading = createReading(event => {
      if (events.length < 64) events.push(event);
    });
    try {
      return await reading[method](input);
    } finally {
      // One host call per event, compact and below the 1024-char log bound.
      // A logging failure cannot turn healthy content into a source failure.
      for (const event of events) {
        try { await sink("mangaall_router_v1:" + JSON.stringify(event)); } catch {}
      }
    }
  }])));
}
