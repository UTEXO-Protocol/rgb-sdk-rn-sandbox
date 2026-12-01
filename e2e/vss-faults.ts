/**
 * Faults between the app and the real VSS server. The SDK sends VSS requests
 * with `globalThis.XMLHttpRequest`, looked up per request, so a subclass can
 * change what the SDK sees while the server still handles the request.
 *
 * Only VSS calls to `endpoint` are affected, and only while `work` runs.
 */
type Endpoint = 'putObjects' | 'getObject';

async function withVssFault<T>(
  endpoint: Endpoint,
  /** Runs when the server has answered with success, in place of the SDK's `onload`. */
  answered: (xhr: XMLHttpRequest, deliver: () => void) => void,
  work: () => Promise<T>
): Promise<{ result: T; hits: number }> {
  const Original = globalThis.XMLHttpRequest;
  let hits = 0;
  class FaultyXMLHttpRequest extends Original {
    private faulty = false;
    open(method: string, url: string) {
      this.faulty = url.endsWith(`/${endpoint}`);
      super.open(method, url);
    }
    send(body?: Parameters<XMLHttpRequest['send']>[0]) {
      if (this.faulty) {
        const onload = this.onload as ((event: unknown) => void) | null;
        this.onload = (event: unknown) => {
          const deliver = () => onload?.call(this, event);
          if (this.status !== 200) return deliver();
          hits++;
          answered(this, deliver);
        };
      }
      super.send(body);
    }
  }
  globalThis.XMLHttpRequest = FaultyXMLHttpRequest as typeof XMLHttpRequest;
  try {
    return { result: await work(), hits };
  } finally {
    globalThis.XMLHttpRequest = Original;
  }
}

/** The server stores the upload, but the SDK sees a network error. */
export function withLostUploadResponse<T>(work: () => Promise<T>) {
  return withVssFault('putObjects', (xhr) => {
    (xhr.onerror as ((event: unknown) => void) | null)?.call(xhr, undefined);
  }, work);
}

/** One byte in the middle of each downloaded backup is flipped. */
export function withDamagedDownload<T>(work: () => Promise<T>) {
  return withVssFault('getObject', (xhr, deliver) => {
    const damaged = new Uint8Array(xhr.response as ArrayBuffer).slice();
    damaged[Math.floor(damaged.length / 2)] ^= 0xff;
    Object.defineProperty(xhr, 'response', { configurable: true, value: damaged.buffer });
    deliver();
  }, work);
}
