import { spawn } from "node:child_process";

export const QUALITY_OPTIONS = [
  { id: "best", label: "Best available" },
  { id: "2160", label: "Up to 4K" },
  { id: "1440", label: "Up to 1440p" },
  { id: "1080", label: "Up to 1080p" },
  { id: "720", label: "Up to 720p" },
  { id: "480", label: "Up to 480p" },
  { id: "360", label: "Up to 360p" },
  { id: "audio", label: "Audio only (MP3)" },
];

const QUALITY_IDS = new Set(QUALITY_OPTIONS.map(({ id }) => id));
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

export function validateYoutubeUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a valid YouTube URL");
  }

  if ((url.protocol !== "https:" && url.protocol !== "http:") || !YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("Only youtube.com and youtu.be links are supported");
  }
  if (url.username || url.password) throw new Error("YouTube URLs cannot contain credentials");
  return url.toString();
}

export function validateQuality(value = "best") {
  if (!QUALITY_IDS.has(String(value))) throw new Error("Unsupported quality selection");
  return String(value);
}

export function formatArguments(quality) {
  const selected = validateQuality(quality);
  if (selected === "audio") {
    return ["--format", "bestaudio/best", "--extract-audio", "--audio-format", "mp3", "--audio-quality", "0"];
  }
  if (selected === "best") return ["--format", "bestvideo*+bestaudio/best"];

  const height = Number(selected);
  return [
    "--format",
    `bestvideo*[height<=${height}]+bestaudio/best[height<=${height}]/bestvideo*+bestaudio/best`,
  ];
}

export function downloadArguments({ url, quality, output }) {
  return [
    "--newline",
    "--no-color",
    "--progress",
    "--progress-template",
    "download:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
    "--print",
    "after_move:destination:%(filepath)s",
    "--windows-filenames",
    "--output",
    `${output}/%(playlist_title&{}/|)s%(playlist_index&{} - |)s%(title)s [%(id)s].%(ext)s`,
    ...formatArguments(quality),
    "--",
    validateYoutubeUrl(url),
  ];
}

export async function inspectYoutubeUrl(rawUrl, { timeoutMs = 45_000, spawnProcess = spawn } = {}) {
  const url = validateYoutubeUrl(rawUrl);
  const data = await captureJson("yt-dlp", [
    "--dump-single-json",
    "--no-warnings",
    "--no-color",
    "--playlist-items",
    "1",
    "--",
    url,
  ], { timeoutMs, spawnProcess });

  const isPlaylist = data._type === "playlist" || Array.isArray(data.entries);
  const sample = isPlaylist ? data.entries?.find(Boolean) ?? {} : data;
  const formats = Array.isArray(sample.formats) ? sample.formats : [];
  const heights = [...new Set(formats.map(({ height }) => height).filter(Number.isFinite))].sort((a, b) => b - a);

  return {
    url,
    title: data.title ?? sample.title ?? "Untitled YouTube item",
    uploader: data.uploader ?? data.channel ?? sample.uploader ?? sample.channel ?? null,
    thumbnail: data.thumbnail ?? sample.thumbnail ?? sample.thumbnails?.at(-1)?.url ?? null,
    isPlaylist,
    itemCount: Number.isInteger(data.playlist_count) ? data.playlist_count : (Array.isArray(data.entries) ? data.entries.length : 1),
    durations: sample.duration ?? null,
    availableHeights: heights,
  };
}

function captureJson(command, args, { timeoutMs, spawnProcess }) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("YouTube inspection timed out"));
    }, timeoutMs);

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      error ? reject(error) : resolve(value);
    };

    child.once("error", (error) => finish(error));
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("close", (code) => {
      if (code !== 0) return finish(new Error(cleanYtDlpError(stderr) || `yt-dlp exited with code ${code}`));
      try {
        finish(null, JSON.parse(stdout));
      } catch {
        finish(new Error("yt-dlp returned unreadable metadata"));
      }
    });
  });
}

export function cleanYtDlpError(value) {
  return String(value)
    .split(/\r?\n/)
    .map((line) => line.replace(/^ERROR:\s*/i, "").trim())
    .filter(Boolean)
    .at(-1) ?? "";
}
