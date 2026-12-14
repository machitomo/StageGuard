import { Snapshot, Finding } from './model';

/**
 * Per-repository memory of which findings the user has already seen.
 *
 * A finding is "acknowledged" once its warning has been shown (whatever the user
 * chose), or when it was already staged at startup and `inspectOnStartup` is off.
 * Acknowledgements are keyed by `Finding.key` and live only while the matching
 * finding remains in the index: once it disappears (unstaged, edited, committed)
 * staging it again produces a fresh warning.
 */
export class FindingTracker {
  /** The latest snapshot accepted by `update`, or undefined before the first scan. */
  snapshot: Snapshot | undefined;
  private acknowledged = new Set<string>();

  /**
   * Accept a new snapshot. Acknowledgements for findings that are no longer
   * staged are dropped. With `baseline`, every current finding is acknowledged
   * silently (the startup baseline when `inspectOnStartup` is off).
   */
  update(snapshot: Snapshot, baseline = false): void {
    const current = new Set(snapshot.findings.map(f => f.key));
    this.acknowledged = new Set([...this.acknowledged].filter(key => current.has(key)));
    if (baseline) for (const key of current) this.acknowledged.add(key);
    this.snapshot = snapshot;
  }
  /** Findings in the current snapshot that still need a warning. */
  pending(): Finding[] { return this.snapshot?.findings.filter(f => !this.acknowledged.has(f.key)) ?? []; }
  /** Mark findings as seen; called right before the warning is shown. */
  acknowledge(findings: Finding[]): void { for (const finding of findings) this.acknowledged.add(finding.key); }
  /** Make findings warn again, e.g. after they were unstaged. */
  forget(findings: Finding[]): void { for (const finding of findings) this.acknowledged.delete(finding.key); }
  /** Drop everything; used by the manual Inspect command to re-show ignored findings. */
  reset(): void { this.acknowledged.clear(); this.snapshot = undefined; }
}

/**
 * Runs `consume` for one item at a time, so that only one modal dialog is open.
 *
 * Coalesce repeated events while allowing scans to proceed behind an open modal.
 * Items are kept in a Set: adding a repository that is already waiting does not
 * queue a second dialog for it. Errors are reported and do not stop the queue.
 */
export class SerialQueue<T> {
  private pending = new Set<T>();
  private running = false;
  constructor(private readonly consume: (item: T) => Promise<void>, private readonly onError: (error: unknown) => void) {}
  /** Queue an item and start draining if no dialog is currently open. */
  add(item: T): void { this.pending.add(item); void this.drain(); }
  /** Drop a waiting item, e.g. when its repository closes. A running item is not interrupted. */
  remove(item: T): void { this.pending.delete(item); }
  private async drain(): Promise<void> {
    // Only one drain loop at a time; later `add` calls just extend its work list.
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.size) {
        // Sets iterate in insertion order, so repositories are served first come, first served.
        const item = this.pending.values().next().value!;
        this.pending.delete(item);
        try { await this.consume(item); } catch (error) { this.onError(error); }
      }
    } finally { this.running = false; }
  }
}
