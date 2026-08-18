import assert from "node:assert/strict";
import test from "node:test";

import { createLanternServer } from "../src/server.js";

function fakeQueue() {
  const jobs = [];
  return {
    list: () => jobs,
    add: (input) => {
      const job = { id: "12345678-abcd", status: "queued", ...input };
      jobs.push(job);
      return job;
    },
    cancel: (id) => jobs.find((job) => job.id === id) ?? null,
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
    inspect: async (url) => ({ url, title: "A test video" }),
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
  assert.equal((await inspected.json()).title, "A test video");

  const created = await fetch(`${base}/api/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lantern-token": "secret" },
    body: JSON.stringify({ url: "https://youtu.be/abc", quality: "720" }),
  });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).job.status, "queued");
});
