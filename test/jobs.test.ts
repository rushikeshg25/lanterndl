import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JobQueue } from "../src/jobs.js";
import type { SpawnedProcess } from "../src/types.js";

function fakeProcess({ hold = false, destination = "/tmp/Finished video.mp4" }: { hold?: boolean; destination?: string } = {}): SpawnedProcess {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    stdout,
    stderr,
    kill: (): boolean => {
      queueMicrotask(() => child.emit("close", null, "SIGINT"));
      return true;
    },
  }) as unknown as SpawnedProcess;
  if (!hold) {
    queueMicrotask(() => {
      stdout.write("download:42.5%|1.2MiB/s|00:03\n");
      stdout.write(`destination:${destination}\n`);
      stdout.end();
      stderr.end();
      child.emit("close", 0, null);
    });
  }
  return child;
}

async function waitFor<T>(assertion: () => T | undefined | null | false, timeoutMs = 1_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = assertion();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out waiting for queue state");
}

test("runs a job and exposes a verified output file without leaking its host path", async (context) => {
  const output = await mkdtemp(join(tmpdir(), "lanterndl-job-"));
  const destination = join(output, "Finished video.mp4");
  await writeFile(destination, "test media");
  context.after(() => rm(output, { recursive: true, force: true }));
  const queue = new JobQueue({ output, spawnProcess: () => fakeProcess({ destination }) });
  const added = queue.add({ url: "https://youtu.be/abc", quality: "720", title: "A video" });
  const completed = await waitFor(() => queue.list().find(({ id, status }) => id === added.id && status === "completed"));

  assert.equal(completed.progress, 100);
  assert.equal(completed.destination, "Finished video.mp4");
  assert.equal(completed.files.length, 1);
  assert.equal(completed.files[0]!.name, "Finished video.mp4");
  assert.equal("path" in completed.files[0]!, false);
  const file = await queue.file(added.id, completed.files[0]!.id);
  assert.ok(file);
  assert.equal(file.path, await realpath(destination));
  assert.equal(file.size, 10);
  assert.match(completed.logs.at(-1) ?? "", /Saved Finished video/);
  await queue.close();
});

test("cancels an active job", async () => {
  const queue = new JobQueue({ output: "/tmp", spawnProcess: () => fakeProcess({ hold: true }) });
  const added = queue.add({ url: "https://youtu.be/abc", quality: "best" });
  await waitFor(() => queue.list()[0]?.status === "downloading");
  queue.cancel(added.id);
  await waitFor(() => queue.list()[0]?.status === "cancelled");
  assert.equal(queue.list()[0]!.status, "cancelled");
  await queue.close();
});
