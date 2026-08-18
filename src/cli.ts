import { access, mkdir, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

import { createLanternServer } from "./server.js";

export interface CliOptions {
  host: string;
  port: number;
  output: string;
  auth: boolean;
  help?: boolean;
  version?: boolean;
}

export interface CommandInfo { available: boolean; version: string | null }

const HELP = `
LanternDL — a yt-dlp console for your local network

Usage:
  lanterndl [options]

Options:
  -p, --port <number>      Port to listen on (default: 4545)
  -o, --output <path>      Download directory (default: ./downloads)
      --host <address>     Bind address (default: 0.0.0.0)
      --no-auth            Disable access-token protection
  -h, --help               Show this help
  -v, --version            Show the installed version
`;

export function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = {
    host: "0.0.0.0",
    port: 4545,
    output: resolve("downloads"),
    auth: true,
  };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "-h" || argument === "--help") options.help = true;
    else if (argument === "-v" || argument === "--version") options.version = true;
    else if (argument === "--no-auth") options.auth = false;
    else if (argument === "-p" || argument === "--port") options.port = Number(requireValue(args, ++index, argument));
    else if (argument === "-o" || argument === "--output") options.output = resolve(requireValue(args, ++index, argument));
    else if (argument === "--host") options.host = requireValue(args, ++index, argument);
    else throw new Error(`Unknown option: ${argument}`);
  }

  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("Port must be an integer between 1 and 65535");
  }

  return options;
}

function requireValue(args: string[], index: number, option: string): string {
  const value = args[index];
  if (!value || value.startsWith("-")) throw new Error(`${option} requires a value`);
  return value;
}

export async function commandInfo(command: string, versionArgs: string[] = ["--version"]): Promise<CommandInfo> {
  return new Promise<CommandInfo>((resolveCommand) => {
    const child = spawn(command, versionArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.once("error", () => resolveCommand({ available: false, version: null }));
    child.once("exit", (code) => resolveCommand({
      available: code === 0,
      version: code === 0 ? output.trim().split(/\r?\n/)[0] || null : null,
    }));
  });
}

export async function commandExists(command: string, versionArgs: string[] = ["--version"]): Promise<boolean> {
  return (await commandInfo(command, versionArgs)).available;
}

export function lanAddresses(host: string, port: number, token: string | null): string[] {
  const query = token ? `?token=${encodeURIComponent(token)}` : "";
  const addresses = new Set<string>();
  const displayedHost = host === "0.0.0.0" || host === "::" ? "localhost" : host;
  addresses.add(`http://${formatHost(displayedHost)}:${port}/${query}`);

  if (host === "0.0.0.0" || host === "::") {
    for (const interfaces of Object.values(networkInterfaces())) {
      for (const address of interfaces ?? []) {
        if (!address.internal && address.family === "IPv4") {
          addresses.add(`http://${address.address}:${port}/${query}`);
        }
      }
    }
  }

  return [...addresses];
}

function formatHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

export async function runCli(args: string[]): Promise<void> {
  const options = parseArgs(args);
  if (options.help) {
    console.log(HELP.trim());
    return;
  }
  if (options.version) {
    const packageUrl = new URL("../../package.json", import.meta.url);
    const packageJson = JSON.parse(await readFile(packageUrl, "utf8")) as { version: string };
    console.log(packageJson.version);
    return;
  }

  const ytDlp = await commandInfo("yt-dlp");
  if (!ytDlp.available) {
    throw new Error("yt-dlp was not found in PATH. Install it with `brew install yt-dlp`, `pipx install yt-dlp`, or see https://github.com/yt-dlp/yt-dlp#installation");
  }
  const ffmpeg = await commandInfo("ffmpeg", ["-version"]);

  await mkdir(options.output, { recursive: true });
  await access(options.output, constants.W_OK);

  const token = options.auth ? randomBytes(18).toString("base64url") : null;
  const app = createLanternServer({ ...options, token });
  await app.listen();

  console.log("\n  LanternDL is glowing ✦\n");
  console.log(`  ✓ yt-dlp ${ytDlp.version ?? "installed"}`);
  if (ffmpeg.available) console.log(`  ✓ ${ffmpeg.version ?? "ffmpeg installed"}`);
  else console.warn("  ⚠ ffmpeg was not found. Install it for quality merging and MP3 conversion.");
  console.log("");
  for (const address of lanAddresses(options.host, app.port, token)) console.log(`  ${address}`);
  console.log(`\n  Downloads: ${options.output}`);
  if (!options.auth && (options.host === "0.0.0.0" || options.host === "::")) {
    console.warn("  Warning: token protection is disabled for every device on this network.");
  }
  console.log("  Press Ctrl+C to stop.\n");

  const shutdown = async () => {
    console.log("\nShutting down LanternDL…");
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
