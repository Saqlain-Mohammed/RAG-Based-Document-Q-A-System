/**
 * Server-Sent Events over `fetch`.
 *
 * The browser's native `EventSource` cannot be used here: it only issues GET
 * requests and cannot send a JSON body, while `/ask/stream` is a POST carrying
 * the question and document selection. So the stream is read manually off the
 * response body and framed on blank lines, per the SSE wire format.
 */

export interface SseEvent {
  event: string;
  data: unknown;
}

export interface StreamOptions {
  signal?: AbortSignal;
  onOpen?: (headers: Headers) => void;
}

function parseFrame(frame: string): SseEvent | null {
  let event: string | null = null;
  const dataLines: string[] = [];

  for (const rawLine of frame.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith(':')) continue; // comment / keep-alive
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
  }

  if (!event || dataLines.length === 0) return null;

  const raw = dataLines.join('\n');
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: raw };
  }
}

/**
 * POST to `path` and yield SSE events as they arrive.
 *
 * `onOpen` receives the response headers before the first event, which is how
 * the caller learns the generation id needed to cancel the stream.
 */
export async function* streamSse(
  path: string,
  body: unknown,
  { signal, onOpen }: StreamOptions = {},
): AsyncGenerator<SseEvent, void, undefined> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    let message = `Stream failed (${response.status}).`;
    let code = 'REQUEST_FAILED';
    try {
      const parsed = (await response.json()) as { error?: { code?: string; message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
      if (parsed.error?.code) code = parsed.error.code;
    } catch {
      /* non-JSON error body */
    }
    const error = new Error(message) as Error & { code: string; status: number };
    error.code = code;
    error.status = response.status;
    throw error;
  }

  onOpen?.(response.headers);

  if (!response.body) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Frames are separated by a blank line; the trailing fragment stays in
      // the buffer until its terminator arrives.
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        const parsed = parseFrame(frame);
        if (parsed) yield parsed;
      }
    }

    // Flush a final frame that arrived without a trailing blank line.
    const tail = parseFrame(buffer);
    if (tail) yield tail;
  } finally {
    // Releasing the lock lets an aborted stream tear down its connection
    // instead of leaking it for the lifetime of the page.
    reader.releaseLock();
  }
}
