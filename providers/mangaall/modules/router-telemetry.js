// Each operation owns its bounded counter, with no shared state or raw data.
// Await the sink before the source request: a hung source must leave a START
// record even if the invocation is killed and no final envelope is returned.
export function withRouterTelemetry(createReading, sink = message => globalThis.tsuzuki?.log?.info(message)) {
  return Object.freeze(Object.fromEntries(["lookup", "chapters", "pages"].map(method => [method, async input => {
    let emitted = 0;
    const reading = createReading(async event => {
      if (emitted >= 64) return;
      emitted++;
      try { await sink("mangaall_router_v1:" + JSON.stringify(event)); } catch {}
    });
    return reading[method](input);
  }])));
}
