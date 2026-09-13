import type { UsageTracker } from '../../core/ports';

export class MemoryUsageTracker implements UsageTracker {
  private readonly usageByDate = new Map<string, number>();

  async recordUsage(tokens: number): Promise<void> {
    const key = todayKey();
    this.usageByDate.set(key, (this.usageByDate.get(key) ?? 0) + tokens);
  }

  async todayUsage(): Promise<number> {
    return this.usageByDate.get(todayKey()) ?? 0;
  }
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}
