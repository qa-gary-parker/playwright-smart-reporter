// A server that never answers must not hold up the end of the run
export const requestTimeout = (): AbortSignal => AbortSignal.timeout(10_000);
