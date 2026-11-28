import { config } from '../config.ts';

export class UpstreamError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 15000, headers, signal, ...rest } = init;
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetch(url, {
    ...rest,
    headers: { 'User-Agent': config.userAgent, Accept: 'application/json', ...headers },
    signal: combined,
  });
  if (!res.ok) throw new UpstreamError(`${new URL(url).host} a répondu ${res.status}`, res.status);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new UpstreamError(`${new URL(url).host} a renvoyé une réponse invalide`);
  }
}
