export type ProtectionReason = 'media' | 'capture' | 'kept' | 'pinned' | 'busy' | 'tools' | 'unavailable';
export interface TabUsage {
  id: string;
  title: string;
  site?: string;
  canKeep: boolean;
  kept: boolean;
  state: 'active' | 'background' | 'protected' | 'sleeping' | 'unloaded';
  reason?: ProtectionReason;
  workingSetKiB?: number;
  shared?: boolean;
  // A positive number is a decrease. Never treat a missing measurement as zero.
  reductionKiB?: number;
}
export interface TabPerformance {
  tabs: TabUsage[];
  keptSites: string[];
}
