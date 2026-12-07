// Controls average consumption of the existing native stream. Bytes already
// buffered by Chromium can be committed after the native pause takes effect.
export class DownloadRateBudget {
  private balance: number;
  private readonly reportingCredit: number;
  private readonly bytesPerMs: number;
  private largestUpdate = 0;
  private reserve?: number;
  private released = false;

  constructor(limitKiB: number, private sampledAt: number, private received: number) {
    this.bytesPerMs = limitKiB * 1024 / 1000;
    // Native byte counts normally tick every 500 ms. Allow modest callback jitter.
    this.reportingCredit = this.bytesPerMs * 650;
    this.balance = this.reportingCredit;
  }

  sample(now: number, received: number): void {
    const delta = Math.max(0, received - this.received);
    this.balance = Math.min(Math.max(this.reportingCredit, this.reserve ?? 0),
      this.balance + (now - this.sampledAt) * this.bytesPerMs - delta);
    this.largestUpdate = Math.max(this.largestUpdate, delta);
    if (this.released && delta > 0 && this.balance <= this.reportingCredit) {
      this.reserve = undefined;
      this.released = false;
      this.balance = Math.min(this.reportingCredit, this.balance);
    }
    this.sampledAt = now;
    this.received = received;
  }

  get hold(): boolean { return this.balance < 0; }

  holdForNextRead(remaining?: number): void {
    // A resumed native stream can drain buffered bytes before the next progress
    // update. Reserve credit for that next read before handing control back.
    const nextRead = Math.max(this.reportingCredit, this.largestUpdate * 3 + 512 * 1024);
    this.reserve = Math.min(nextRead, remaining ?? Infinity, 4 * 1024 * 1024);
    this.released = false;
  }

  release(): void { this.released = true; }

  get waitMs(): number {
    return Math.max(0, Math.ceil(((this.reserve ?? 0) - this.balance) / this.bytesPerMs));
  }
}
