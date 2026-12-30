const CSV_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vQXYV1pkNzT3WsejmBpYsbanQOqk2LnmyGAu9dNObnf-2aO2xxl9XgDcBQqiLKzNvt63-UCR_RCpN7q/pub?gid=0&single=true&output=csv";

const STORAGE_KEY = "dorm_laundry_cycles_v1";
const POLL_MS = 30000;

let latestSheetMachines = [];

function loadAnchors() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveAnchors(anchors) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(anchors));
}

function parseCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function formatRemaining(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s left`;
}

function computeLiveMachines() {
  const now = Date.now();
  const anchors = loadAnchors();
  let changed = false;

  const live = latestSheetMachines.map((m) => {
    const sheetStatus = m.status;
    const sheetMins = Number.parseFloat(m.minsLeft);
    const hasSheetMins = Number.isFinite(sheetMins) && sheetMins > 0;

    if (sheetStatus === "AVAILABLE") {
      if (anchors[m.id]) {
        delete anchors[m.id];
        changed = true;
      }
      return { id: m.id, status: "AVAILABLE", label: "Ready" };
    }

    if (sheetStatus === "RUNNING") {
      // Lock in endTime once per active cycle; never overwrite with random jumps
      if (!anchors[m.id] || anchors[m.id].endTime <= now - 60000) {
        const durationMs = (hasSheetMins ? sheetMins : 35) * 60 * 1000;
        anchors[m.id] = { endTime: now + durationMs };
        changed = true;
      }

      const remainingMs = anchors[m.id].endTime - now;
      if (remainingMs <= 0) {
        return { id: m.id, status: "DONE_WAITING", label: "Cycle finished" };
      }
      return {
        id: m.id,
        status: "RUNNING",
        label: formatRemaining(remainingMs),
      };
    }

    // DONE_WAITING from sheet (or cycle ended locally)
    if (anchors[m.id] && anchors[m.id].endTime > now) {
      return {
        id: m.id,
        status: "RUNNING",
        label: formatRemaining(anchors[m.id].endTime - now),
      };
    }
    return { id: m.id, status: "DONE_WAITING", label: "Cycle finished" };
  });

  if (changed) saveAnchors(anchors);
  return live;
}

function renderMachines(machines, containerId) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  for (const m of machines) {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="id">${m.id}</div>
      <div class="status ${m.status}">${m.status}</div>
      <div class="meta">${m.label}</div>
    `;
    container.appendChild(card);
  }
}

function renderTick() {
  const live = computeLiveMachines();
  renderMachines(
    live.filter((m) => m.id.startsWith("W")),
    "washers-grid"
  );
  renderMachines(
    live.filter((m) => m.id.startsWith("D")),
    "dryers-grid"
  );
}

async function loadLaundryStatus() {
  const statusEl = document.getElementById("last-updated");
  try {
    const sep = CSV_URL.includes("?") ? "&" : "?";
    const freshUrl = `${CSV_URL}${sep}t=${Date.now()}`;
    const res = await fetch(freshUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const csv = await res.text();
    const rows = csv
      .split(/\r?\n/)
      .map((r) => r.trim())
      .filter(Boolean)
      .map(parseCsvLine);

    if (rows.length < 2) throw new Error("Sheet CSV has no data rows");

    const headers = rows[0].map((h) => h.toLowerCase());
    const idIdx = headers.findIndex((h) => h.includes("machine") || h === "id");
    const statusIdx = headers.findIndex((h) => h.includes("status") || h.includes("state"));
    const minsIdx = headers.findIndex((h) => h.includes("min") || h.includes("left"));

    latestSheetMachines = rows.slice(1).map((cols) => ({
      id: cols[idIdx] || "",
      status: (cols[statusIdx] || "AVAILABLE").toUpperCase().replace(/\s+/g, "_"),
      minsLeft: minsIdx >= 0 ? cols[minsIdx] : "",
    }));

    renderTick();
    statusEl.textContent = `Synced: ${new Date().toLocaleTimeString()} (live local countdown)`;
  } catch (err) {
    statusEl.textContent = `Could not load sheet (${err.message}). Check CSV_URL.`;
  }
}

document.getElementById("refresh-btn").addEventListener("click", loadLaundryStatus);
loadLaundryStatus();
setInterval(renderTick, 1000);
setInterval(loadLaundryStatus, POLL_MS);