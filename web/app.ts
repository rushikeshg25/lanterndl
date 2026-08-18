interface QualityOption { id: string; label: string }
interface Inspection {
  url: string;
  title: string;
  uploader: string | null;
  thumbnail: string | null;
  isPlaylist: boolean;
  itemCount: number;
  durations: number | null;
  availableHeights: number[];
}
interface ClientFile { id: string; name: string }
interface ClientJob {
  id: string;
  title: string;
  quality: string;
  isPlaylist: boolean | null;
  status: string;
  progress: number;
  speed: string | null;
  eta: string | null;
  destination: string | null;
  files: ClientFile[];
  error: string | null;
  logs: string[];
}

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing required element: ${selector}`);
  return found;
}

const elements = {
  form: element<HTMLFormElement>("#inspect-form"),
  input: element<HTMLInputElement>("#url"),
  inspectButton: element<HTMLButtonElement>("#inspect-button"),
  preview: element<HTMLElement>("#preview"),
  thumbnail: element<HTMLImageElement>("#thumbnail"),
  mediaType: element<HTMLElement>("#media-type"),
  mediaTitle: element<HTMLElement>("#media-title"),
  mediaMeta: element<HTMLElement>("#media-meta"),
  quality: element<HTMLSelectElement>("#quality"),
  downloadButton: element<HTMLButtonElement>("#download-button"),
  message: element<HTMLElement>("#message"),
  jobs: element<HTMLElement>("#jobs"),
  emptyQueue: element<HTMLElement>("#empty-queue"),
  refreshButton: element<HTMLButtonElement>("#refresh-button"),
};

const params = new URLSearchParams(location.search);
const token = params.get("token") ?? sessionStorage.getItem("lanterndl-token") ?? "";
if (token) sessionStorage.setItem("lanterndl-token", token);

let inspectedItem: Inspection | null = null;
let qualityOptions: QualityOption[] = [];
let pollTimer: ReturnType<typeof setInterval> | null = null;

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("content-type", "application/json");
  if (token) headers.set("x-lantern-token", token);
  const response = await fetch(path, {
    ...options,
    headers,
  });
  const payload = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload as T;
}

function setBusy(button: HTMLButtonElement, busy: boolean, text: string): void {
  button.disabled = busy;
  const label = elementWithin<HTMLSpanElement>(button, "span");
  if (!label.dataset.defaultText) label.dataset.defaultText = label.textContent;
  label.textContent = busy ? text : label.dataset.defaultText;
}

function elementWithin<T extends Element>(parent: Element, selector: string): T {
  const found = parent.querySelector<T>(selector);
  if (!found) throw new Error(`Missing required child element: ${selector}`);
  return found;
}

function showMessage(text: string, isError = false): void {
  elements.message.textContent = text;
  elements.message.classList.toggle("error", isError);
  elements.message.hidden = !text;
}

async function loadConfig() {
  const config = await api<{ qualities: QualityOption[] }>("/api/config");
  qualityOptions = config.qualities;
}

function showPreview(item: Inspection): void {
  inspectedItem = item;
  elements.preview.hidden = false;
  elements.mediaType.textContent = item.isPlaylist ? "PLAYLIST" : "VIDEO";
  elements.mediaTitle.textContent = item.title;
  const parts = [item.uploader];
  if (item.isPlaylist) parts.push(item.itemCount ? `${item.itemCount} item${item.itemCount === 1 ? "" : "s"}` : "Playlist");
  else if (item.durations) parts.push(formatDuration(item.durations));
  elements.mediaMeta.textContent = parts.filter(Boolean).join(" · ") || "YouTube";

  if (item.thumbnail) {
    elements.thumbnail.src = item.thumbnail;
    elements.thumbnail.alt = `Thumbnail for ${item.title}`;
  } else {
    elements.thumbnail.removeAttribute("src");
    elements.thumbnail.alt = "No thumbnail available";
  }

  const maximum = Math.max(...(item.availableHeights ?? []), 0);
  const applicable = qualityOptions.filter(({ id }) => {
    if (id === "best" || id === "audio") return true;
    return Number(id) <= maximum;
  });
  elements.quality.replaceChildren(...applicable.map(({ id, label }) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    return option;
  }));
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");
  setBusy(elements.inspectButton, true, "Scanning…");
  try {
    if (!qualityOptions.length) await loadConfig();
    const item = await api<Inspection>("/api/inspect", {
      method: "POST",
      body: JSON.stringify({ url: elements.input.value.trim() }),
    });
    showPreview(item);
  } catch (error: unknown) {
    elements.preview.hidden = true;
    inspectedItem = null;
    showMessage(errorMessage(error), true);
  } finally {
    setBusy(elements.inspectButton, false, "Scanning…");
  }
});

elements.downloadButton.addEventListener("click", async () => {
  if (!inspectedItem) return;
  showMessage("");
  setBusy(elements.downloadButton, true, "Queueing…");
  try {
    await api<{ job: ClientJob }>("/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        url: inspectedItem.url,
        quality: elements.quality.value,
        title: inspectedItem.title,
        isPlaylist: inspectedItem.isPlaylist,
      }),
    });
    showMessage("Download added to the transmission queue.");
    await loadJobs();
    element<HTMLElement>("#queue-title").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error: unknown) {
    showMessage(errorMessage(error), true);
  } finally {
    setBusy(elements.downloadButton, false, "Queueing…");
  }
});

elements.refreshButton.addEventListener("click", loadJobs);
elements.jobs.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLButtonElement>("[data-cancel]");
  if (!button) return;
  button.disabled = true;
  try {
    await api<{ job: ClientJob }>(`/api/jobs/${button.dataset.cancel}`, { method: "DELETE" });
    await loadJobs();
  } catch (error: unknown) {
    showMessage(errorMessage(error), true);
  }
});

async function loadJobs() {
  try {
    const { jobs } = await api<{ jobs: ClientJob[] }>("/api/jobs");
    renderJobs(jobs);
  } catch (error: unknown) {
    showMessage(errorMessage(error), true);
    if (pollTimer) clearInterval(pollTimer);
  }
}

function renderJobs(jobs: ClientJob[]): void {
  elements.emptyQueue.hidden = jobs.length > 0;
  elements.jobs.replaceChildren(...jobs.map(createJobCard));
}

function createJobCard(job: ClientJob): HTMLElement {
  const article = document.createElement("article");
  article.className = "job";
  article.innerHTML = `
    <div class="job-top">
      <div><h3></h3><div class="job-meta"></div></div>
      <span class="status"></span>
    </div>
    <div class="progress-track"><div class="progress-fill"></div></div>
    <div class="job-bottom"><span class="job-progress"></span><span class="job-action"></span></div>
  `;
  elementWithin<HTMLElement>(article, "h3").textContent = job.title;
  elementWithin<HTMLElement>(article, ".job-meta").textContent = `${job.isPlaylist ? "Playlist" : "Video"} · ${qualityLabel(job.quality)}`;
  const status = elementWithin<HTMLElement>(article, ".status");
  status.textContent = job.status;
  status.classList.add(job.status);
  elementWithin<HTMLElement>(article, ".progress-fill").style.width = `${job.progress ?? 0}%`;
  elementWithin<HTMLElement>(article, ".job-progress").textContent = progressLabel(job);

  if (["queued", "downloading", "cancelling"].includes(job.status)) {
    const cancel = document.createElement("button");
    cancel.className = "cancel-button";
    cancel.dataset.cancel = job.id;
    cancel.textContent = job.status === "cancelling" ? "Stopping…" : "Cancel ×";
    cancel.disabled = job.status === "cancelling";
    elementWithin<HTMLElement>(article, ".job-action").append(cancel);
  } else if (job.destination) {
    elementWithin<HTMLElement>(article, ".job-action").textContent = job.destination;
  }

  if (job.status === "completed" && job.files?.length) {
    const transfers = document.createElement("div");
    transfers.className = "file-transfers";
    const heading = document.createElement("span");
    heading.textContent = job.files.length === 1 ? "Ready for this device" : `${job.files.length} files ready for this device`;
    transfers.append(heading);
    for (const file of job.files) {
      const link = document.createElement("a");
      const query = token ? `?token=${encodeURIComponent(token)}` : "";
      link.href = `/api/jobs/${job.id}/files/${file.id}${query}`;
      link.download = file.name;
      link.textContent = job.files.length === 1 ? "Transfer to this device ↓" : `${file.name} ↓`;
      transfers.append(link);
    }
    article.append(transfers);
  }

  if (job.error) {
    const error = document.createElement("p");
    error.className = "job-error";
    error.textContent = job.error;
    article.append(error);
  }
  if (job.logs?.length) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const pre = document.createElement("pre");
    summary.textContent = "Technical log";
    pre.textContent = job.logs.join("\n");
    details.append(summary, pre);
    article.append(details);
  }
  return article;
}

function progressLabel(job: ClientJob): string {
  if (job.status === "queued") return "Waiting for signal…";
  if (job.status === "completed") return "100% · Saved";
  if (job.status === "failed") return "Transmission failed";
  if (job.status === "cancelled") return "Cancelled";
  return `${Math.round(job.progress ?? 0)}%${job.speed ? ` · ${job.speed}` : ""}${job.eta ? ` · ETA ${job.eta}` : ""}`;
}

function qualityLabel(id: string): string {
  return qualityOptions.find((option) => option.id === id)?.label ?? id;
}

async function start() {
  try {
    await Promise.all([loadConfig(), loadJobs()]);
    pollTimer = setInterval(loadJobs, 1_250);
  } catch (error: unknown) {
    showMessage(token ? errorMessage(error) : "This console requires the token from the URL printed by LanternDL.", true);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

start();
