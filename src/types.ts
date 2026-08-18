import type { EventEmitter } from "node:events";
import type { Readable } from "node:stream";
import type { SpawnOptions } from "node:child_process";

export type QualityId = "best" | "2160" | "1440" | "1080" | "720" | "480" | "360" | "audio";
export type JobStatus = "queued" | "downloading" | "cancelling" | "completed" | "failed" | "cancelled";

export interface QualityOption {
  id: QualityId;
  label: string;
}

export interface Inspection {
  url: string;
  title: string;
  uploader: string | null;
  thumbnail: string | null;
  isPlaylist: boolean;
  itemCount: number;
  durations: number | null;
  availableHeights: number[];
}

export interface NewJobRequest {
  url: unknown;
  quality?: unknown;
  title?: unknown;
  isPlaylist?: unknown;
}

export interface PublicFile {
  id: string;
  name: string;
}

export interface StoredFile extends PublicFile {
  path: string;
}

export interface DownloadJob {
  id: string;
  url: string;
  quality: QualityId;
  title: string;
  isPlaylist: boolean | null;
  status: JobStatus;
  progress: number;
  speed: string | null;
  eta: string | null;
  destination: string | null;
  files: StoredFile[];
  error: string | null;
  logs: string[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type PublicJob = Omit<DownloadJob, "files"> & { files: PublicFile[] };

export interface ResolvedFile {
  path: string;
  name: string;
  size: number;
}

export interface SpawnedProcess extends EventEmitter {
  stdout: Readable;
  stderr: Readable;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export type SpawnProcess = (command: string, args: readonly string[], options: SpawnOptions) => SpawnedProcess;

export interface QueueLike {
  list(): PublicJob[];
  add(input: NewJobRequest): PublicJob;
  cancel(id: string): PublicJob | null;
  file(jobId: string, fileId: string): Promise<ResolvedFile | null>;
  close(): Promise<void>;
}
