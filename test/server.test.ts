import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLanternServer } from "../src/server.js";
import type { NewJobRequest, PublicJob, QueueLike, ResolvedFile } from "../src/types.js";

function fakeQueue(file: ResolvedFile | null = null): QueueLike {
  const jobs: PublicJob[] = [];
  return {
    list: () => jobs,
    add: (input: NewJobRequest) => {
      const job: PublicJob = {
        id: "12345678-abcd",
        url: String(input.url),
        quality: input.quality === "720" ? "720" : "best",
        title: "Queued YouTube download",
        isPlaylist: null,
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
      jobs.push(job);
      return job;
    },
    cancel: (id) => jobs.find((job) => job.id === id) ?? null,
    file: async () => file,
    close: async () => {},
  };
}

test("protects APIs and supports inspecting and creating jobs", async (context) => {
  const queue = fakeQueue();
  const server = createLanternServer({
    host: "127.0.0.1",
    port: 0,
    token: "secret",
    output: "/tmp",
    queue,
    inspect: async (url) => ({
      url: String(url),
      title: "A test video",
      uploader: null,
      thumbnail: null,
      isPlaylist: false,
      itemCount: 1,
      durations: null,
      availableHeights: [720],
    }),
  });
  await server.listen();
  context.after(() => server.close());
  const base = `http://127.0.0.1:${server.port}`;

  assert.equal((await fetch(`${base}/api/jobs`)).status, 401);

  const inspected = await fetch(`${base}/api/inspect`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lantern-token": "secret" },
    body: JSON.stringify({ url: "https://youtu.be/abc" }),
  });
  assert.equal(inspected.status, 200);
  assert.equal(((await inspected.json()) as { title: string }).title, "A test video");

  const created = await fetch(`${base}/api/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lantern-token": "secret" },
    body: JSON.stringify({ url: "https://youtu.be/abc", quality: "720" }),
  });
  assert.equal(created.status, 201);
  assert.equal(((await created.json()) as { job: PublicJob }).job.status, "queued");
});

test("streams authenticated file ranges to a client device", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "lanterndl-server-"));
  const path = join(directory, "signal.mp4");
  await writeFile(path, "abcdefghij");
  context.after(() => rm(directory, { recursive: true, force: true }));
  const server = createLanternServer({
    host: "127.0.0.1",
    port: 0,
    token: "secret",
    output: directory,
    queue: fakeQueue({ path, name: "signal.mp4", size: 10 }),
  });
  await server.listen();
  context.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.port}/api/jobs/12345678-abcd/files/abcdef12-3456`, {
    headers: { "x-lantern-token": "secret", range: "bytes=2-5" },
  });

  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 2-5/10");
  assert.match(response.headers.get("content-disposition") ?? "", /signal\.mp4/);
  assert.equal(await response.text(), "cdef");
});
