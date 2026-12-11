export interface ShotAudioStream {
  index: number;
  codec: string;
  channels: number;
  channelLayout: string;
  sampleRate: number;
}

export interface ShotSource {
  id: string;
  name: string;
  fingerprint: string;
  durationUs: number;
  width: number;
  height: number;
  frameRate?: string;
  timeBase?: string;
  audioStreams: ShotAudioStream[];
  previewUrl: string;
  videoCodec?: string;
  warnings?: string[];
}

export interface Shot {
  id: string;
  index: number;
  startUs: number;
  endUs: number;
  origin: "detected" | "manual";
  manualStart?: boolean;
}

export interface ShotSelection {
  id: string;
  shotId: string;
  inUs: number;
  outUs: number;
}

export type ShotOrder = "source" | "custom";

export interface ShotDetectionSettings {
  detector: "adaptive" | "content";
  threshold: number;
  minContent: number;
  minShotUs: number;
  downscale: "auto" | number;
}

export interface ShotExport {
  id: string;
  assetId: string;
  fileName: string;
  relativePath: string;
  previewUrl: string;
  durationUs: number;
  bytes: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec?: string;
  createdAt: number;
  projectRevision: number;
}

export interface ShotWorkshopJob {
  id: string;
  kind: "import" | "detect" | "export" | "proxy";
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
  stage: string;
  progress?: { completed: number; total: number };
  startedAt: number;
  finishedAt?: number;
  error?: string;
  code?: string;
  projectRevision?: number;
  selectedCount?: number;
}

export interface ShotWorkshopState {
  version: 1;
  revision: number;
  source?: ShotSource;
  detectionRevision?: string;
  settings: ShotDetectionSettings;
  shots: Shot[];
  selection: ShotSelection[];
  orderMode: ShotOrder;
  job?: ShotWorkshopJob;
  exports: ShotExport[];
  sourceWarning?: string;
  dependencyWarning?: string;
}

export type ShotWorkshopEdit = Partial<Pick<ShotWorkshopState, "shots" | "selection" | "orderMode">>;

interface ShotWorkshopEvent {
  projectId: string;
  state?: ShotWorkshopState;
  job?: ShotWorkshopJob;
}

interface ShotJobReceipt { jobId: string }

export interface ShotWorkshopBridge {
  load(projectId: string): Promise<ShotWorkshopState>;
  chooseSource(projectId: string, relink?: boolean): Promise<ShotJobReceipt | null>;
  detect(projectId: string, settings: ShotDetectionSettings): Promise<ShotJobReceipt>;
  update(projectId: string, revision: number, edit: ShotWorkshopEdit): Promise<ShotWorkshopState>;
  thumbnail(projectId: string, detectionRevision: string, shotId: string): Promise<string | null>;
  proxy(projectId: string): Promise<ShotJobReceipt>;
  export(projectId: string, options: { revision: number; audioIndex?: number | null; quality?: "high" | "standard" }): Promise<ShotJobReceipt>;
  cancel(projectId: string, jobId: string): Promise<boolean>;
  openExport(projectId: string, exportId: string, mode: "file" | "folder"): Promise<boolean>;
  saveExport(projectId: string, exportId: string): Promise<boolean>;
  clearCache(projectId: string): Promise<ShotWorkshopState>;
  subscribe(listener: (event: ShotWorkshopEvent) => void): () => void;
}
