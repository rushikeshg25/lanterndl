import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

export function createLanternServer({ host, port, token, output }) {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
      if (url.pathname === "/api/health") {
        return sendJson(response, 200, { ok: true, name: "LanternDL" });
      }
      if (url.pathname.startsWith("/api/")) {
        if (!isAuthorized(request, url, token)) return sendJson(response, 401, { error: "Invalid or missing access token" });
        return sendJson(response, 404, { error: "API route not found" });
      }
      return serveStatic(url.pathname, response);
    } catch (error) {
      console.error(error);
      return sendJson(response, 500, { error: "Internal server error" });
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
    close: () => new Promise((resolveClose, reject) => {
      server.close((error) => error ? reject(error) : resolveClose());
    }),
  };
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
