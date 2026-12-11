// Entry point, loaded by app.js only when someone taps „Вози“. It is tiny on purpose: the game and the
// PlayCanvas engine live in a separate, content-hashed chunk that is fetched by the import below.
import type { StartOptions } from './types';

let running: { stop(): void } | null = null;

export async function start(opts: StartOptions): Promise<void> {
  if (running) return;
  const { startGame } = await import('./game');
  running = await startGame({ ...opts, onExit: () => { running = null; opts.onExit?.(); } });
}

export function stop(): void {
  running?.stop();
}
