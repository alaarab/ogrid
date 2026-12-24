// Long work cut into steps. The same steps either run straight through or,
// so that a page stays responsive, with pauses for it to draw and to react.

export type Steps<T = void> = Generator<undefined, T, undefined>;

export function runThrough<T>(steps: Steps<T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** How long to work between pauses, in milliseconds. Leaves a few of a frame's 16 to the page. */
const TURN = 12;

/** Timers would wait at least 4 ms, and a second in a tab that isn't showing. */
const pause = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});

export class Turns {
  private since = performance.now();
  constructor(private readonly signal?: AbortSignal) {}

  /** Pause if this has gone on long enough. Throws once the signal says to stop. */
  async next(): Promise<void> {
    this.signal?.throwIfAborted();
    if (performance.now() - this.since < TURN) return;
    await pause();
    this.signal?.throwIfAborted();
    this.since = performance.now();
  }
}

export async function runInTurns<T>(steps: Steps<T>, signal?: AbortSignal): Promise<T> {
  const turns = new Turns(signal);
  for (;;) {
    await turns.next();
    const step = steps.next();
    if (step.done) return step.value;
  }
}
