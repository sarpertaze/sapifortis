import type { AiArtifactModelId } from './ai';

export type ModelOrigin = 'official' | 'legacy' | 'community' | 'local';
export type ModelIntegrity = 'publisher-sha256' | 'local-fingerprint';
export type AssetTransferRoute = 'chromium-single-stream' | 'system-single-stream';

export interface ModelArtifactInfo {
  artifactId: string;
  origin: ModelOrigin;
  title: string;
  upstream?: string;
  upstreamRevision?: string;
  repository?: string;
  revision?: string;
  file: string;
  sizeBytes: number;
  sha256: string;
  integrity: ModelIntegrity;
  license: string;
  termsUrl?: string;
  quantization?: string;
  architecture?: string;
  parameterCount?: number;
  defaultContext: number;
}

export interface CommunityModelPreview {
  id: AiArtifactModelId;
  artifact: ModelArtifactInfo;
}

export const consentModelOperations = ['install', 'repair', 'update', 'remove'] as const;
export type ConsentModelOperation = typeof consentModelOperations[number];

export interface ModelConsent {
  token: string;
  id: AiArtifactModelId;
  operation: ConsentModelOperation;
  artifact: ModelArtifactInfo;
}

export interface ModelUpdateResult {
  available: boolean;
  candidate?: CommunityModelPreview;
}

export interface ModelCatalogEntry {
  repository: string;
  url: string;
  license?: string;
  architecture?: string;
  updatedAt?: string;
  downloads?: number;
  likes?: number;
}

export interface ModelCatalogPage {
  models: ModelCatalogEntry[];
  nextCursor?: string;
}

export interface ModelHardware {
  totalMemoryBytes: number;
  freeMemoryBytes: number;
  modelDiskFreeBytes: number | null;
  cpuModel: string;
  logicalProcessors: number;
  architecture: string;
  cpuInstructions: 'unknown';
  gpuBackend: 'unverified';
  gpuVramBytes: null;
  modelFit?: Record<string, ModelFitEstimate>;
}

export type ModelFit = 'recommended' | 'compatible' | 'limited' | 'insufficient-memory' | 'unknown';

export interface ModelFitEstimate {
  fit: ModelFit;
  estimatedRamBytes: number;
  availableForModelsBytes: number;
  requiredFreeDiskBytes: number;
}
