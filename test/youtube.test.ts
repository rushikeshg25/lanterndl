import assert from "node:assert/strict";
import test from "node:test";

import { downloadArguments, formatArguments, validateQuality, validateYoutubeUrl } from "../src/youtube.js";

test("accepts standard YouTube video and playlist links", () => {
  assert.equal(validateYoutubeUrl("https://youtu.be/dQw4w9WgXcQ"), "https://youtu.be/dQw4w9WgXcQ");
  assert.match(validateYoutubeUrl("https://www.youtube.com/playlist?list=abc"), /playlist/);
});

test("rejects non-YouTube and credential-bearing URLs", () => {
  assert.throws(() => validateYoutubeUrl("https://example.com/watch?v=abc"), /Only youtube/);
  assert.throws(() => validateYoutubeUrl("https://user:pass@youtube.com/watch?v=abc"), /credentials/);
  assert.throws(() => validateYoutubeUrl("not a url"), /valid YouTube URL/);
});

test("builds capped and audio-only format arguments", () => {
  assert.deepEqual(formatArguments("audio"), [
    "--format", "bestaudio/best", "--extract-audio", "--audio-format", "mp3", "--audio-quality", "0",
  ]);
  assert.match(formatArguments("720")[1]!, /height<=720/);
  assert.throws(() => validateQuality("8k"), /Unsupported/);
});

test("places the validated URL after an option terminator", () => {
  const args = downloadArguments({
    url: "https://youtube.com/watch?v=abc",
    quality: "best",
    output: "/tmp/lantern",
  });
  assert.equal(args.at(-2), "--");
  assert.equal(args.at(-1), "https://youtube.com/watch?v=abc");
});
