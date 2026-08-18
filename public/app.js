const elements = {
  form: document.querySelector("#inspect-form"),
  input: document.querySelector("#url"),
  inspectButton: document.querySelector("#inspect-button"),
  preview: document.querySelector("#preview"),
  thumbnail: document.querySelector("#thumbnail"),
  mediaType: document.querySelector("#media-type"),
  mediaTitle: document.querySelector("#media-title"),
  mediaMeta: document.querySelector("#media-meta"),
  quality: document.querySelector("#quality"),
  downloadButton: document.querySelector("#download-button"),
  message: document.querySelector("#message"),
  jobs: document.querySelector("#jobs"),
  emptyQueue: document.querySelector("#empty-queue"),
  refreshButton: document.querySelector("#refresh-button"),
};

const params = new URLSearchParams(location.search);
const token = params.get("token") ?? sessionStorage.getItem("lanterndl-token") ?? "";
if (token) sessionStorage.setItem("lanterndl-token", token);

let inspectedItem = null;
let qualityOptions = [];
let pollTimer = null;

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(token ? { "x-lantern-token": token } : {}),
      ...options.headers,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload;
}

function setBusy(button, busy, text) {
  button.disabled = busy;
  const label = button.querySelector("span");
  if (!label.dataset.defaultText) label.dataset.defaultText = label.textContent;
  label.textContent = busy ? text : label.dataset.defaultText;
}

function showMessage(text, isError = false) {
  elements.message.textContent = text;
  elements.message.classList.toggle("error", isError);
  elements.message.hidden = !text;
}

async function loadConfig() {
  const config = await api("/api/config");
  qualityOptions = config.qualities;
}

function showPreview(item) {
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

function formatDuration(seconds) {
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
    const item = await api("/api/inspect", {
      method: "POST",
      body: JSON.stringify({ url: elements.input.value.trim() }),
    });
    showPreview(item);
  } catch (error) {
    elements.preview.hidden = true;
    inspectedItem = null;
    showMessage(error.message, true);
  } finally {
    setBusy(elements.inspectButton, false, "Scanning…");
  }
});

elements.downloadButton.addEventListener("click", async () => {
  if (!inspectedItem) return;
  showMessage("");
  setBusy(elements.downloadButton, true, "Queueing…");
  try {
    await api("/api/jobs", {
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
    document.querySelector("#queue-title").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    setBusy(elements.downloadButton, false, "Queueing…");
  }
});

elements.refreshButton.addEventListener("click", loadJobs);
elements.jobs.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-cancel]");
  if (!button) return;
  button.disabled = true;
  try {
    await api(`/api/jobs/${button.dataset.cancel}`, { method: "DELETE" });
    await loadJobs();
  } catch (error) {
    showMessage(error.message, true);
  }
});

async function loadJobs() {
  try {
    const { jobs } = await api("/api/jobs");
    renderJobs(jobs);
  } catch (error) {
    showMessage(error.message, true);
    clearInterval(pollTimer);
  }
}

function renderJobs(jobs) {
  elements.emptyQueue.hidden = jobs.length > 0;
  elements.jobs.replaceChildren(...jobs.map(createJobCard));
}

function createJobCard(job) {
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
  article.querySelector("h3").textContent = job.title;
  article.querySelector(".job-meta").textContent = `${job.isPlaylist ? "Playlist" : "Video"} · ${qualityLabel(job.quality)}`;
  const status = article.querySelector(".status");
  status.textContent = job.status;
  status.classList.add(job.status);
  article.querySelector(".progress-fill").style.width = `${job.progress ?? 0}%`;
  article.querySelector(".job-progress").textContent = progressLabel(job);

  if (["queued", "downloading", "cancelling"].includes(job.status)) {
    const cancel = document.createElement("button");
    cancel.className = "cancel-button";
    cancel.dataset.cancel = job.id;
    cancel.textContent = job.status === "cancelling" ? "Stopping…" : "Cancel ×";
    cancel.disabled = job.status === "cancelling";
    article.querySelector(".job-action").append(cancel);
  } else if (job.destination) {
    article.querySelector(".job-action").textContent = job.destination;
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

function progressLabel(job) {
  if (job.status === "queued") return "Waiting for signal…";
  if (job.status === "completed") return "100% · Saved";
  if (job.status === "failed") return "Transmission failed";
  if (job.status === "cancelled") return "Cancelled";
  return `${Math.round(job.progress ?? 0)}%${job.speed ? ` · ${job.speed}` : ""}${job.eta ? ` · ETA ${job.eta}` : ""}`;
}

function qualityLabel(id) {
  return qualityOptions.find((option) => option.id === id)?.label ?? id;
}

async function start() {
  try {
    await Promise.all([loadConfig(), loadJobs()]);
    pollTimer = setInterval(loadJobs, 1_250);
  } catch (error) {
    showMessage(token ? error.message : "This console requires the token from the URL printed by LanternDL.", true);
  }
}

start();
