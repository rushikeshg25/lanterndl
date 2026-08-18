import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { JobQueue } from "./jobs.js";
import { inspectYoutubeUrl, QUALITY_OPTIONS } from "./youtube.js";
import type { Inspection, QueueLike, ResolvedFile } from "./types.js";

const PUBLIC_DIR = fileURLToPath(new URL("../../public/", import.meta.url));
const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".mkv": "video/x-matroska",
  ".opus": "audio/ogg",
  ".ogg": "audio/ogg",
  ".webm": "video/webm",
};

interface ServerOptions {
  host: string;
  port: number;
  token: string | null;
  output: string;
  queue?: QueueLike;
  inspect?: (url: unknown) => Promise<Inspection>;
}

export function createLanternServer({ host, port, token, output, queue: suppliedQueue, inspect = inspectYoutubeUrl }: ServerOptions) {
  const queue = suppliedQueue ?? new JobQueue({ output });
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      if (url.pathname === "/api/health") {
        return sendJson(response, 200, { ok: true, name: "LanternDL" });
      }
      if (url.pathname.startsWith("/api/")) {
        if (!isAuthorized(request, url, token)) return sendJson(response, 401, { error: "Invalid or missing access token" });
        if (request.method === "GET" && url.pathname === "/api/config") {
          return sendJson(response, 200, { qualities: QUALITY_OPTIONS });
        }
        if (request.method === "POST" && url.pathname === "/api/inspect") {
          const body = await readJson(request);
          try {
            return sendJson(response, 200, await inspect(body.url));
          } catch (error) {
            return sendJson(response, 400, { error: errorMessage(error) });
          }
        }
        if (request.method === "GET" && url.pathname === "/api/jobs") {
          return sendJson(response, 200, { jobs: queue.list() });
        }
        if (request.method === "POST" && url.pathname === "/api/jobs") {
          const body = await readJson(request);
          return sendJson(response, 201, { job: queue.add({
            url: body.url,
            quality: body.quality,
            title: body.title,
            isPlaylist: body.isPlaylist,
          }) });
        }
        const fileMatch = (request.method === "GET" || request.method === "HEAD")
          && url.pathname.match(/^\/api\/jobs\/([a-f0-9-]+)\/files\/([a-f0-9-]+)$/i);
        if (fileMatch) {
          const file = await queue.file(fileMatch[1]!, fileMatch[2]!);
          return file ? streamFile(request, response, file) : sendJson(response, 404, { error: "Download file not found" });
        }
        const jobMatch = request.method === "DELETE" && url.pathname.match(/^\/api\/jobs\/([a-f0-9-]+)$/i);
        if (jobMatch) {
          const job = queue.cancel(jobMatch[1]!);
          return job ? sendJson(response, 200, { job }) : sendJson(response, 404, { error: "Job not found" });
        }
        return sendJson(response, 404, { error: "API route not found" });
      }
      return serveStatic(url.pathname, response);
    } catch (error) {
      const message = errorMessage(error);
      const clientError = error instanceof SyntaxError || /YouTube|URL|quality|request body/i.test(message);
      if (!clientError) console.error(error);
      return sendJson(response, clientError ? 400 : 500, { error: clientError ? message : "Internal server error" });
    }
  });

  return {
    get port() {
      const address = server.address();
      return typeof address === "object" && address ? address.port : port;
    },
    output,
    listen: () => new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => resolveListen());
    }),
    close: async () => {
      await queue.close();
      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => error ? reject(error) : resolveClose());
      });
    },
  };
}

function streamFile(request: IncomingMessage, response: ServerResponse, file: ResolvedFile): void {
  const range = parseRange(request.headers.range, file.size);
  if (range === false) {
    response.writeHead(416, { "Content-Range": `bytes */${file.size}` });
    response.end();
    return;
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? Math.max(0, file.size - 1);
  const headers: OutgoingHttpHeaders = {
    "Accept-Ranges": "bytes",
    "Content-Type": MIME_TYPES[extname(file.name).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": file.size === 0 ? 0 : end - start + 1,
    "Content-Disposition": contentDisposition(file.name),
    "Cache-Control": "private, no-store",
  };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${file.size}`;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === "HEAD" || file.size === 0) {
    response.end();
    return;
  }
  createReadStream(file.path, { start, end }).pipe(response);
}

export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | false {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size === 0) return false;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isInteger(suffix) || suffix <= 0) return false;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= size) return false;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

function contentDisposition(name: string): string {
  const fallback = name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  if (!chunks.length) throw new SyntaxError("A JSON request body is required");
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function isAuthorized(request: IncomingMessage, url: URL, token: string | null): boolean {
  if (!token) return true;
  return request.headers["x-lantern-token"] === token || url.searchParams.get("token") === token;
}

async function serveStatic(pathname: string, response: ServerResponse): Promise<void> {
  const requested = pathname === "/" ? "index.html" : pathname.slice(1);
  const normalized = normalize(requested).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = join(PUBLIC_DIR, normalized);
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("Not a file");
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    createReadStream(filePath).pipe(response);
  } catch {
    sendJson(response, 404, { error: "Not found" });
  }
}

export function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
