import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { JobQueue } from "./jobs.js";
import { inspectYoutubeUrl, QUALITY_OPTIONS } from "./youtube.js";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

export function createLanternServer({ host, port, token, output, queue: suppliedQueue, inspect = inspectYoutubeUrl }) {
  const queue = suppliedQueue ?? new JobQueue({ output });
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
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
            return sendJson(response, 400, { error: error.message });
          }
        }
        if (request.method === "GET" && url.pathname === "/api/jobs") {
          return sendJson(response, 200, { jobs: queue.list() });
        }
        if (request.method === "POST" && url.pathname === "/api/jobs") {
          const body = await readJson(request);
          return sendJson(response, 201, { job: queue.add(body) });
        }
        const jobMatch = request.method === "DELETE" && url.pathname.match(/^\/api\/jobs\/([a-f0-9-]+)$/i);
        if (jobMatch) {
          const job = queue.cancel(jobMatch[1]);
          return job ? sendJson(response, 200, { job }) : sendJson(response, 404, { error: "Job not found" });
        }
        return sendJson(response, 404, { error: "API route not found" });
      }
      return serveStatic(url.pathname, response);
    } catch (error) {
      const clientError = error instanceof SyntaxError || /YouTube|URL|quality|request body/i.test(error.message);
      if (!clientError) console.error(error);
      return sendJson(response, clientError ? 400 : 500, { error: clientError ? error.message : "Internal server error" });
    }
  });

  return {
    get port() {
      const address = server.address();
      return typeof address === "object" && address ? address.port : port;
    },
    output,
    listen: () => new Promise((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(port, host, resolveListen);
    }),
    close: async () => {
      await queue.close();
      await new Promise((resolveClose, reject) => {
        server.close((error) => error ? reject(error) : resolveClose());
      });
    },
  };
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  if (!chunks.length) throw new SyntaxError("A JSON request body is required");
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function isAuthorized(request, url, token) {
  if (!token) return true;
  return request.headers["x-lantern-token"] === token || url.searchParams.get("token") === token;
}

async function serveStatic(pathname, response) {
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

export function sendJson(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}
