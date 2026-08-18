import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";

import { commandInfo, lanAddresses, parseArgs } from "../src/cli.js";

test("parses CLI configuration", () => {
  assert.deepEqual(parseArgs(["--port", "6060", "--host", "127.0.0.1", "--output", "media", "--no-auth"]), {
    port: 6060,
    host: "127.0.0.1",
    output: resolve("media"),
    auth: false,
  });
});

test("rejects invalid ports and unknown options", () => {
  assert.throws(() => parseArgs(["--port", "70000"]), /between 1 and 65535/);
  assert.throws(() => parseArgs(["--mystery"]), /Unknown option/);
});

test("includes a token in displayed addresses", () => {
  assert.deepEqual(lanAddresses("127.0.0.1", 4545, "a token"), ["http://127.0.0.1:4545/?token=a%20token"]);
});

test("detects installed and missing commands", async () => {
  const installed = await commandInfo(process.execPath, ["--version"]);
  const missing = await commandInfo("lanterndl-command-that-does-not-exist");
  assert.equal(installed.available, true);
  assert.match(installed.version ?? "", /^v\d+/);
  assert.deepEqual(missing, { available: false, version: null });
});
