import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";

import { JobQueue } from "../src/jobs.js";

function fakeProcess({ hold = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    queueMicrotask(() => child.emit("close", null, "SIGINT"));
    return true;
  };
  if (!hold) {
    queueMicrotask(() => {
      child.stdout.write("download:42.5%|1.2MiB/s|00:03\n");
      child.stdout.write("destination:/tmp/Finished video.mp4\n");
      child.stdout.end();
      child.stderr.end();
      child.emit("close", 0, null);
    });
  }
  return child;
}

async function waitFor(assertion, timeoutMs = 1_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = assertion();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out waiting for queue state");
}

test("runs a job and captures progress and destination", async () => {
  const queue = new JobQueue({ output: "/tmp", spawnProcess: () => fakeProcess() });
  const added = queue.add({ url: "https://youtu.be/abc", quality: "720", title: "A video" });
  const completed = await waitFor(() => queue.list().find(({ id }) => id === added.id && queue.list()[0].status === "completed"));

  assert.equal(completed.progress, 100);
  assert.equal(completed.destination, "Finished video.mp4");
  assert.match(completed.logs.at(-1), /Saved Finished video/);
  await queue.close();
});

test("cancels an active job", async () => {
  const queue = new JobQueue({ output: "/tmp", spawnProcess: () => fakeProcess({ hold: true }) });
  const added = queue.add({ url: "https://youtu.be/abc", quality: "best" });
  await waitFor(() => queue.list()[0]?.status === "downloading");
  queue.cancel(added.id);
  await waitFor(() => queue.list()[0]?.status === "cancelled");
  assert.equal(queue.list()[0].status, "cancelled");
  await queue.close();
});
