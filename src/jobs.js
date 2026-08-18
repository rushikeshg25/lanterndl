import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";

import { cleanYtDlpError, downloadArguments, validateQuality, validateYoutubeUrl } from "./youtube.js";

const MAX_LOG_LINES = 80;

export class JobQueue {
  #jobs = [];
  #activeProcess = null;
  #spawnProcess;
  #output;
  #closed = false;

  constructor({ output, spawnProcess = spawn }) {
    this.#output = resolve(output);
    this.#spawnProcess = spawnProcess;
  }

  list() {
    return this.#jobs.map(publicJob);
  }

  add({ url, quality = "best", title = null, isPlaylist = null }) {
    if (this.#closed) throw new Error("Download queue is shutting down");
    const job = {
      id: randomUUID(),
      url: validateYoutubeUrl(url),
      quality: validateQuality(quality),
      title: typeof title === "string" && title.trim() ? title.trim().slice(0, 300) : "Queued YouTube download",
      isPlaylist: typeof isPlaylist === "boolean" ? isPlaylist : null,
      status: "queued",
      progress: 0,
      speed: null,
      eta: null,
      destination: null,
      files: [],
      error: null,
      logs: [],
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    };
    this.#jobs.unshift(job);
    queueMicrotask(() => this.#runNext());
    return publicJob(job);
  }

  cancel(id) {
    const job = this.#jobs.find((candidate) => candidate.id === id);
    if (!job) return null;
    if (job.status === "queued") {
      finishJob(job, "cancelled");
    } else if (job.status === "downloading") {
      job.status = "cancelling";
      job.logs.push("Cancellation requested…");
      this.#activeProcess?.kill("SIGINT");
    }
    return publicJob(job);
  }

  async file(jobId, fileId) {
    const job = this.#jobs.find(({ id }) => id === jobId);
    const file = job?.files.find(({ id }) => id === fileId);
    if (!job || job.status !== "completed" || !file) return null;

    try {
      const [outputPath, filePath] = await Promise.all([realpath(this.#output), realpath(file.path)]);
      const withinOutput = relative(outputPath, filePath);
      if (withinOutput.startsWith("..") || isAbsolute(withinOutput)) return null;
      const info = await stat(filePath);
      if (!info.isFile()) return null;
      return { path: filePath, name: file.name, size: info.size };
    } catch {
      return null;
    }
  }

  async close() {
    this.#closed = true;
    for (const job of this.#jobs.filter(({ status }) => status === "queued")) finishJob(job, "cancelled");
    if (!this.#activeProcess) return;
    await new Promise((resolve) => {
      const process = this.#activeProcess;
      const force = setTimeout(() => process.kill("SIGKILL"), 2_000);
      process.once("close", () => {
        clearTimeout(force);
        resolve();
      });
      process.kill("SIGINT");
    });
  }

  #runNext() {
    if (this.#closed || this.#activeProcess) return;
    const job = [...this.#jobs].reverse().find(({ status }) => status === "queued");
    if (!job) return;

    job.status = "downloading";
    job.startedAt = new Date().toISOString();
    job.logs.push("Starting yt-dlp…");
    const args = downloadArguments({ url: job.url, quality: job.quality, output: this.#output });
    const child = this.#spawnProcess("yt-dlp", args, { stdio: ["ignore", "pipe", "pipe"] });
    this.#activeProcess = child;

    let stdoutRemainder = "";
    let stderrRemainder = "";
    child.stdout.on("data", (chunk) => {
      stdoutRemainder = consumeLines(stdoutRemainder + chunk, (line) => this.#consumeOutput(job, line));
    });
    child.stderr.on("data", (chunk) => {
      stderrRemainder = consumeLines(stderrRemainder + chunk, (line) => addLog(job, line));
    });
    child.once("error", (error) => {
      job.error = error.message;
    });
    child.once("close", (code, signal) => {
      if (stdoutRemainder.trim()) this.#consumeOutput(job, stdoutRemainder.trim());
      if (stderrRemainder.trim()) addLog(job, stderrRemainder.trim());
      const wasCancelled = job.status === "cancelling";
      if (wasCancelled) finishJob(job, "cancelled");
      else if (code === 0) {
        job.progress = 100;
        finishJob(job, "completed");
      } else {
        job.error ||= cleanYtDlpError(job.logs.at(-1)) || `yt-dlp stopped (${signal ?? `exit ${code}`})`;
        finishJob(job, "failed");
      }
      this.#activeProcess = null;
      queueMicrotask(() => this.#runNext());
    });
  }

  #consumeOutput(job, line) {
    if (line.startsWith("download:")) {
      const [percent, speed, eta] = line.slice("download:".length).split("|").map((value) => value.trim());
      const parsed = Number.parseFloat(percent.replace("%", ""));
      if (Number.isFinite(parsed)) job.progress = Math.max(0, Math.min(100, parsed));
      job.speed = speed && speed !== "NA" ? speed : null;
      job.eta = eta && eta !== "NA" ? eta : null;
      return;
    }
    if (line.startsWith("destination:")) {
      const path = resolve(line.slice("destination:".length).trim());
      const withinOutput = relative(this.#output, path);
      if (withinOutput.startsWith("..") || isAbsolute(withinOutput)) {
        addLog(job, "Ignored a destination outside the configured download folder");
        return;
      }
      const name = basename(path);
      if (!job.files.some((file) => file.path === path)) job.files.push({ id: randomUUID(), path, name });
      job.destination = name;
      addLog(job, `Saved ${name}`);
      return;
    }
    addLog(job, line);
  }
}

function consumeLines(value, callback) {
  const lines = value.split(/\r?\n/);
  const remainder = lines.pop() ?? "";
  for (const line of lines) if (line.trim()) callback(line.trim());
  return remainder;
}

function addLog(job, line) {
  const clean = String(line).trim();
  if (!clean) return;
  job.logs.push(clean.slice(0, 1_000));
  if (job.logs.length > MAX_LOG_LINES) job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
}

function finishJob(job, status) {
  job.status = status;
  job.finishedAt = new Date().toISOString();
}

function publicJob(job) {
  return {
    ...structuredClone(job),
    files: job.files.map(({ id, name }) => ({ id, name })),
  };
}
