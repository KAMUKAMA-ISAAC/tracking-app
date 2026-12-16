const deviceList = document.getElementById("device-list");
const loadButton = document.getElementById("btn-start-view");
const followButton = document.getElementById("btn-follow");
const stopButton = document.getElementById("btn-stop-follow");
const status = document.getElementById("status");
const locationDisplay = document.getElementById("location-display");
const unlockForm = document.getElementById("unlock");
const accessKey = document.getElementById("access-key");
const accessMessage = document.getElementById("access-message");
const controls = document.getElementById("controls");
const signOut = document.getElementById("sign-out");
const createInvite = document.getElementById("create-invite");
const inviteResult = document.getElementById("invite-result");
const inviteUrl = document.getElementById("invite-url");
const copyInvite = document.getElementById("copy-invite");
const worldView = [12, 0];

let key = "";
let devices = [];
let map;
let marker;
let refreshTimer;
let followTimer;
let locationRequest;

if (window.L) {
  map = L.map("map").setView(worldView, 2);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
} else {
  document.getElementById("map").textContent = "The map could not load.";
}

async function api(query, options = {}) {
  const { token = key, method = "GET", signal } = options;
  const response = await fetch("/api/track?" + new URLSearchParams(query), {
    method,
    signal,
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "The tracking service is unavailable.");
  return result;
}

function renderDevices(nextDevices) {
  const current = deviceList.value;
  devices = nextDevices;
  const placeholder = new Option(devices.length ? "Select a device" : "No devices sharing yet", "");
  deviceList.replaceChildren(placeholder);
  for (const device of devices) {
    const time = new Date(device.last_seen).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    deviceList.add(new Option("Device " + device.id.slice(0, 8) + " · " + time, device.id));
  }
  if (devices.some(device => device.id === current)) deviceList.value = current;
  if (current && !deviceList.value) {
    resetTracking("Location sharing ended");
  }
  deviceList.disabled = !devices.length;
  loadButton.disabled = !deviceList.value;
  followButton.disabled = !deviceList.value;
}

async function refreshDevices() {
  const activeKey = key;
  if (!activeKey) return;
  try {
    const result = await api({ recent: 1 });
    if (key === activeKey) renderDevices(result);
  } catch (error) {
    if (key === activeKey) status.textContent = error.message;
  } finally {
    if (key === activeKey) refreshTimer = setTimeout(refreshDevices, 15000);
  }
}

function stopPendingLocation() {
  clearTimeout(followTimer);
  locationRequest?.abort();
  locationRequest = null;
}

function resetTracking(message = "Tracking is off") {
  stopPendingLocation();
  stopButton.disabled = true;
  status.textContent = message;
  locationDisplay.textContent = "Select a device to view its latest location.";
  if (marker) { marker.remove(); marker = null; }
  map?.setView(worldView, 2);
}

async function viewLocation(follow) {
  const id = deviceList.value;
  if (!id) return;
  stopPendingLocation();
  const request = new AbortController();
  locationRequest = request;
  stopButton.disabled = false;
  status.textContent = follow ? "Auto-follow is on" : "Loading location…";
  try {
    const point = await api({ id, latest: 1 }, { signal: request.signal });
    if (request.signal.aborted) return;
    const coordinates = [point.latitude, point.longitude];
    if (map) {
      if (marker) marker.setLatLng(coordinates);
      else marker = L.marker(coordinates).addTo(map);
      map.setView(coordinates, Math.max(map.getZoom(), 15));
    }
    status.textContent = follow ? "Auto-follow is on" : "Last reported location";
    locationDisplay.textContent = coordinates.map(value => value.toFixed(5)).join(", ") +
      " · " + new Date(point.timestamp).toLocaleString();
  } catch (error) {
    if (request.signal.aborted) return;
    if (marker) { marker.remove(); marker = null; }
    status.textContent = error.message;
    locationDisplay.textContent = follow ? "Checking again in five seconds." : "";
  } finally {
    if (follow && !request.signal.aborted) followTimer = setTimeout(() => viewLocation(true), 5000);
  }
}

unlockForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = unlockForm.querySelector("button");
  button.disabled = true;
  accessMessage.textContent = "Checking access…";
  try {
    const token = accessKey.value.trim();
    renderDevices(await api({ recent: 1 }, { token }));
    key = token;
    accessKey.value = "";
    unlockForm.hidden = true;
    controls.hidden = false;
    signOut.hidden = false;
    accessMessage.textContent = "";
    refreshTimer = setTimeout(refreshDevices, 5000);
  } catch (error) {
    accessMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

signOut.addEventListener("click", () => {
  key = "";
  clearTimeout(refreshTimer);
  resetTracking();
  renderDevices([]);
  inviteResult.hidden = true;
  inviteUrl.value = "";
  controls.hidden = true;
  signOut.hidden = true;
  unlockForm.hidden = false;
  accessKey.focus();
});
deviceList.addEventListener("change", () => {
  resetTracking();
  loadButton.disabled = !deviceList.value;
  followButton.disabled = !deviceList.value;
});
loadButton.addEventListener("click", () => viewLocation(false));
followButton.addEventListener("click", () => viewLocation(true));
stopButton.addEventListener("click", () => resetTracking());

createInvite.addEventListener("click", async () => {
  const activeKey = key;
  createInvite.disabled = true;
  inviteResult.hidden = true;
  try {
    const { token } = await api({ invite: 1 }, { method: "POST" });
    if (key !== activeKey) return;
    const url = new URL("invite.html", window.location.href);
    url.hash = token;
    inviteUrl.value = url.href;
    copyInvite.textContent = "Copy link";
    inviteResult.hidden = false;
  } catch (error) {
    if (key === activeKey) status.textContent = error.message;
  } finally {
    createInvite.disabled = false;
  }
});

copyInvite.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(inviteUrl.value);
    copyInvite.textContent = "Copied";
  } catch {
    inviteUrl.select();
  }
});
