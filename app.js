const deviceList = document.getElementById("device-list");
const removeDeviceButton = document.getElementById("remove-device");
const history = document.getElementById("deletion-history");
const historyList = document.getElementById("history-list");
const historyMessage = document.getElementById("history-message");
const clearHistory = document.getElementById("clear-history");
const loadButton = document.getElementById("btn-start-view");
const followButton = document.getElementById("btn-follow");
const stopButton = document.getElementById("btn-stop-follow");
const status = document.getElementById("status");
const unlockForm = document.getElementById("unlock");
const accessKey = document.getElementById("access-key");
const keyVisibility = document.getElementById("key-visibility");
const keyVisibilitySlash = document.getElementById("key-visibility-slash");
const accessMessage = document.getElementById("access-message");
const controls = document.getElementById("controls");
const signOut = document.getElementById("sign-out");
const createInvite = document.getElementById("create-invite");
const createQr = document.getElementById("create-qr");
const inviteExpiry = document.getElementById("invite-expiry");
const shareInvite = document.getElementById("share-invite");
const showQr = document.getElementById("show-qr");
const qrPanel = document.getElementById("invite-qr");
const qrImage = document.getElementById("qr-image");
const downloadQr = document.getElementById("download-qr");
const shareQr = document.getElementById("share-qr");
const inviteResult = document.getElementById("invite-result");
const inviteUrl = document.getElementById("invite-url");
const copyInvite = document.getElementById("copy-invite");
const unlockPanel = document.getElementById("unlock-panel");
const refreshButton = document.getElementById("refresh-devices");
const devicesMessage = document.getElementById("devices-message");
const inviteMessage = document.getElementById("invite-message");
const copyMessage = document.getElementById("copy-message");
const details = document.getElementById("location-details");
const locationTime = document.getElementById("location-time");
const locationCoordinates = document.getElementById("location-coordinates");
const centerMap = document.getElementById("center-map");
const myLocationButton = document.getElementById("my-location");
const myLocationMessage = document.getElementById("my-location-message");
const mapModes = document.getElementById("map-modes");
const mapZoom = document.getElementById("map-zoom");
const zoomIn = document.getElementById("zoom-in");
const zoomOut = document.getElementById("zoom-out");
const mapMessage = document.getElementById("map-message");
const sharingNotice = document.getElementById("sharing-notice");
const viewNewShare = document.getElementById("view-new-share");
const deviceRefreshInterval = 5000;
const worldView = [12, 0];

let key = "";
let devices = [];
const newShares = new Set();
let selectedDeviceId = "";
let removingDevice = false;
let historyVersion = 0;
let map;
let marker;
let deviceMarkerIcon;
let myLocationDot;
let myLocationAccuracy;
let myLocationRequest = 0;
let focusOnMyLocation = false;
let refreshTimer;
let followTimer;
let locationRequest;
let refreshRequest;
let session = 0;
let inviteTimer;
let qrFile;

if (window.L) {
  map = L.map("map", { maxZoom: 19, scrollWheelZoom: false, zoomControl: false }).setView(worldView, 2);
  const myLocationPane = map.createPane("my-location-dot");
  myLocationPane.style.zIndex = "625";
  myLocationPane.style.pointerEvents = "none";
  deviceMarkerIcon = L.divIcon({
    className: "device-map-pin",
    iconSize: [36, 44],
    iconAnchor: [18, 42],
    html: '<svg viewBox="0 0 36 44" width="36" height="44" aria-hidden="true"><path d="M18 42Q3 27 3 17a15 15 0 0 1 30 0q0 10-15 25Z" fill="#174b3f" stroke="white" stroke-width="2.5" stroke-linejoin="round"/><circle cx="18" cy="17" r="5.5" fill="#f3d2a0"/></svg>',
  });
  const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  });
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const imagery = L.tileLayer(esri + "World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19,
    attribution: "Imagery &copy; Esri, Vantor, Earthstar Geographics, and the GIS User Community",
  });
  const roads = L.tileLayer(esri + "Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, opacity: 0.85, zIndex: 2, attribution: "Roads and labels &copy; Esri",
  });
  const labels = L.tileLayer(esri + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, zIndex: 3, attribution: "Roads and labels &copy; Esri",
  });
  const layers = { map: [streets], satellite: [imagery], hybrid: [imagery, roads, labels] };
  let mode = "map";
  streets.addTo(map);
  for (const layer of [streets, imagery]) {
    layer.on("tileerror", () => {
      if (!map.hasLayer(layer)) return;
      mapMessage.textContent = "Some map tiles could not load. Try another view or zoom level.";
      mapMessage.hidden = false;
    });
  }
  const buttons = mapModes.querySelectorAll("button");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const next = button.dataset.layer;
      if (next === mode) return;
      for (const layer of layers[mode]) if (!layers[next].includes(layer)) map.removeLayer(layer);
      for (const layer of layers[next]) if (!map.hasLayer(layer)) layer.addTo(map);
      mode = next;
      mapMessage.hidden = true;
      for (const control of buttons) control.setAttribute("aria-pressed", String(control === button));
    });
  }
  const updateZoomControls = () => {
    zoomIn.disabled = map.getZoom() >= map.getMaxZoom();
    zoomOut.disabled = map.getZoom() <= map.getMinZoom();
  };
  zoomIn.addEventListener("click", () => map.zoomIn());
  zoomOut.addEventListener("click", () => map.zoomOut());
  map.on("zoomend zoomlevelschange", updateZoomControls);
  updateZoomControls();
  mapModes.hidden = false;
  mapZoom.hidden = false;
  myLocationButton.hidden = false;
  if (window.ResizeObserver) {
    const mapResize = new ResizeObserver(() => {
      map.invalidateSize({ animate: false, debounceMoveend: true });
    });
    mapResize.observe(map.getContainer());
  }
} else {
  mapMessage.textContent = "The map could not load. Reported coordinates are still available after unlocking.";
  mapMessage.hidden = false;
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

function deviceLabel({ id, name }) {
  return name || "Device " + id.slice(0, 8);
}

function updateDeviceSelection() {
  for (const button of deviceList.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.id === selectedDeviceId));
  }
  loadButton.disabled = followButton.disabled = !selectedDeviceId;
  removeDeviceButton.disabled = !selectedDeviceId || removingDevice;
}

function renderDevices(nextDevices) {
  const changed = nextDevices.length !== devices.length || nextDevices.some((device, index) =>
    device.id !== devices[index].id || device.name !== devices[index].name
  );
  devices = nextDevices;
  if (selectedDeviceId && !devices.some(({ id }) => id === selectedDeviceId)) {
    selectedDeviceId = "";
    resetTracking("No location available for this device");
  }
  if (changed) {
    const previousFocus = document.activeElement?.dataset.id;
    const counts = new Map();
    for (const { name } of devices) {
      if (name) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
    }
    const rows = devices.map(({ id, name }) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.id = id;
      button.textContent = name && counts.get(name.toLowerCase()) > 1
        ? name + " · " + id.slice(0, 8)
        : deviceLabel({ id, name });
      item.append(button);
      return item;
    });
    if (!rows.length) {
      const empty = document.createElement("li");
      empty.className = "muted";
      empty.textContent = "No devices sharing yet.";
      rows.push(empty);
    }
    deviceList.replaceChildren(...rows);
    const buttons = Array.from(deviceList.querySelectorAll("button"));
    if (previousFocus) (buttons.find((button) => button.dataset.id === previousFocus) || refreshButton).focus();
  }
  updateDeviceSelection();
  updateSharingNotice();
}

function updateSharingNotice() {
  for (const id of newShares) {
    if (id === selectedDeviceId || !devices.some(device => device.id === id)) newShares.delete(id);
  }
  const nextId = newShares.values().next().value;
  const next = devices.find(device => device.id === nextId);
  const label = next ? deviceLabel(next) + " is sharing live. View on map" : "";
  if (viewNewShare.textContent !== label) viewNewShare.textContent = label;
  viewNewShare.dataset.id = next?.id ?? "";
  sharingNotice.hidden = !next;
}

function followDevice(id) {
  selectedDeviceId = id;
  updateDeviceSelection();
  updateSharingNotice();
  return viewLocation(true);
}

function applyDeviceUpdate(nextDevices) {
  const previousIds = new Set(devices.map(device => device.id));
  const arrivals = nextDevices.filter(device => !previousIds.has(device.id));
  for (const { id } of arrivals) newShares.add(id);
  if (!selectedDeviceId && !focusOnMyLocation && !myLocationButton.disabled && arrivals.length) {
    selectedDeviceId = arrivals[0].id;
    renderDevices(nextDevices);
    viewLocation(true);
  } else {
    renderDevices(nextDevices);
  }
}

viewNewShare.addEventListener("click", async () => {
  const id = viewNewShare.dataset.id;
  if (!id) return;
  await followDevice(id);
  if (!sharingNotice.hidden || selectedDeviceId !== id || !key) return;
  if (!centerMap.hidden) centerMap.focus();
  else followButton.focus();
});

async function loadDeletionHistory() {
  if (!key || clearHistory.disabled) return;
  const version = ++historyVersion;
  historyMessage.textContent = "Loading history…";
  try {
    const entries = await api({ history: 1 });
    if (version !== historyVersion) return;
    const rows = entries.map((entry) => {
      const item = document.createElement("li");
      item.textContent = deviceLabel(entry);
      const time = document.createElement("time");
      time.className = "muted";
      time.dateTime = entry.deleted_at;
      time.textContent = new Date(entry.deleted_at).toLocaleString();
      item.append(time);
      return item;
    });
    historyList.replaceChildren(...rows);
    clearHistory.hidden = !rows.length;
    historyMessage.textContent = rows.length ? "" : "No removals yet.";
  } catch (error) {
    if (version === historyVersion) historyMessage.textContent = error.message;
  }
}

async function removeSelectedDevice() {
  const device = devices.find(({ id }) => id === selectedDeviceId);
  if (!device || removingDevice) return;
  if (!window.confirm("Remove " + deviceLabel(device) + " from the map and end its current sharing session?")) return;
  const currentSession = session;
  removingDevice = true;
  updateDeviceSelection();
  try {
    const { removed } = await api({ device: device.id }, { method: "DELETE" });
    if (currentSession !== session) return;
    refreshRequest?.abort();
    refreshRequest = null;
    refreshButton.disabled = false;
    renderDevices(devices.filter(({ id }) => id !== device.id));
    devicesMessage.textContent = removed ? "Device removed and sharing ended." : "This device is already off the map.";
    if (history.open) loadDeletionHistory();
    if (document.activeElement === removeDeviceButton || document.activeElement === document.body) refreshButton.focus();
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refreshDevices, deviceRefreshInterval);
  } catch (error) {
    if (currentSession === session) devicesMessage.textContent = error.message;
  } finally {
    if (currentSession === session) {
      removingDevice = false;
      updateDeviceSelection();
    }
  }
}

async function refreshDevices(manual = false) {
  if (!key || refreshRequest) return;
  clearTimeout(refreshTimer);
  const request = new AbortController();
  refreshRequest = request;
  refreshButton.disabled = true;
  if (manual) devicesMessage.textContent = "Refreshing…";
  try {
    const result = await api({ devices: 1 }, { signal: request.signal });
    if (request.signal.aborted) return;
    applyDeviceUpdate(result);
    devicesMessage.textContent = manual ? (result.length ? "Device list updated." : "No devices have shared a location yet.") : "";
  } catch (error) {
    if (!request.signal.aborted) devicesMessage.textContent = error.message;
  } finally {
    if (refreshRequest === request) {
      refreshRequest = null;
      refreshButton.disabled = false;
      refreshTimer = setTimeout(refreshDevices, deviceRefreshInterval);
    }
  }
}

function stopPendingLocation() {
  clearTimeout(followTimer);
  locationRequest?.abort();
  locationRequest = null;
}

function resetTracking(message = selectedDeviceId ? "Ready to view location" : "No device selected") {
  stopPendingLocation();
  stopButton.hidden = true;
  details.hidden = true;
  centerMap.hidden = true;
  status.textContent = message;
  if (marker) { marker.remove(); marker = null; }
  if (!focusOnMyLocation) map?.setView(worldView, 2);
}

function cancelMyLocationRequest() {
  myLocationRequest++;
  myLocationButton.disabled = false;
  myLocationMessage.textContent = "";
}

function viewMyLocation() {
  if (!map || myLocationButton.disabled) return;
  if (!navigator.geolocation) {
    myLocationMessage.textContent = "Location access is unavailable in this browser.";
    return;
  }
  const request = ++myLocationRequest;
  myLocationButton.disabled = true;
  myLocationMessage.textContent = "Finding your location…";

  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== myLocationRequest) return;
    cancelMyLocationRequest();
    const coordinate = [coords.latitude, coords.longitude];
    if (myLocationDot) {
      myLocationDot.setLatLng(coordinate);
      myLocationAccuracy.setLatLng(coordinate).setRadius(coords.accuracy);
    } else {
      myLocationAccuracy = L.circle(coordinate, {
        radius: coords.accuracy, color: "#2563eb", weight: 1.5, opacity: .65,
        fillColor: "#60a5fa", fillOpacity: .15, interactive: false,
      }).addTo(map);
      myLocationDot = L.circleMarker(coordinate, {
        pane: "my-location-dot", radius: 9, color: "#fff", weight: 3,
        fillColor: "#2563eb", fillOpacity: 1, interactive: false,
      }).addTo(map);
    }
    focusOnMyLocation = true;
    const zoom = coords.accuracy <= 100 ? 18 : Math.min(18, map.getBoundsZoom(
      myLocationAccuracy.getBounds(), false, L.point(32, 32)
    ));
    map.setView(coordinate, zoom);
  }, (error) => {
    if (request !== myLocationRequest) return;
    cancelMyLocationRequest();
    myLocationMessage.textContent = error.code === 1
      ? "Allow location access for this site, then try again."
      : "Could not find your location. Check your device’s location settings and try again.";
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
}

async function viewLocation(follow, recenter = true) {
  const id = selectedDeviceId;
  if (!id) return;
  stopPendingLocation();
  const request = new AbortController();
  locationRequest = request;
  stopButton.hidden = false;
  if (recenter) {
    cancelMyLocationRequest();
    focusOnMyLocation = false;
    status.textContent = "Loading location…";
  }
  try {
    const point = await api({ id, latest: 1 }, { signal: request.signal });
    if (request.signal.aborted) return;
    const coordinates = [point.latitude, point.longitude];
    if (map) {
      if (marker) marker.setLatLng(coordinates);
      else marker = L.marker(coordinates, { icon: deviceMarkerIcon, interactive: false, keyboard: false }).addTo(map);
      if (!focusOnMyLocation && (recenter || !map.getBounds().contains(coordinates))) {
        map.setView(coordinates, Math.max(map.getZoom(), 15));
      }
    }
    status.textContent = follow ? "Auto-follow is on" : "Last reported location";
    const updated = new Date(point.timestamp);
    locationTime.dateTime = updated.toISOString();
    locationTime.textContent = updated.toLocaleString();
    locationCoordinates.textContent = coordinates.map(value => value.toFixed(5)).join(", ");
    details.hidden = false;
    centerMap.hidden = !marker;
  } catch (error) {
    if (request.signal.aborted) return;
    if (marker) { marker.remove(); marker = null; }
    details.hidden = true;
    centerMap.hidden = true;
    status.textContent = error.message;
  } finally {
    if (follow && !request.signal.aborted) followTimer = setTimeout(() => viewLocation(true, false), 5000);
  }
}

function setKeyVisible(visible) {
  accessKey.type = visible ? "text" : "password";
  keyVisibility.setAttribute("aria-pressed", String(visible));
  keyVisibilitySlash.toggleAttribute("hidden", !visible);
}

keyVisibility.addEventListener("click", () => setKeyVisible(accessKey.type === "password"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) setKeyVisible(false);
  else refreshDevices();
});

unlockForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = unlockForm.querySelector('button[type="submit"]');
  setKeyVisible(false);
  button.disabled = true;
  accessMessage.textContent = "Checking access…";
  try {
    const token = accessKey.value.trim();
    const initialDevices = await api({ devices: 1 }, { token });
    key = token;
    accessKey.value = "";
    session++;
    unlockPanel.hidden = true;
    controls.hidden = false;
    signOut.hidden = false;
    accessMessage.textContent = "";
    applyDeviceUpdate(initialDevices);
    refreshTimer = setTimeout(refreshDevices, deviceRefreshInterval);
  } catch (error) {
    accessMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

signOut.addEventListener("click", () => {
  session++;
  key = "";
  refreshRequest?.abort();
  refreshRequest = null;
  refreshButton.disabled = false;
  createInvite.disabled = false;
  createQr.disabled = false;
  clearTimeout(refreshTimer);
  cancelMyLocationRequest();
  focusOnMyLocation = false;
  myLocationDot?.remove();
  myLocationAccuracy?.remove();
  myLocationDot = myLocationAccuracy = undefined;
  selectedDeviceId = "";
  removingDevice = false;
  historyVersion++;
  history.open = false;
  historyList.replaceChildren();
  historyMessage.textContent = "";
  clearHistory.hidden = true;
  clearHistory.disabled = false;
  resetTracking();
  renderDevices([]);
  clearInvite();
  controls.hidden = true;
  signOut.hidden = true;
  inviteMessage.textContent = "";
  devicesMessage.textContent = "";
  unlockPanel.hidden = false;
  accessKey.focus();
});
deviceList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-id]");
  if (!button || selectedDeviceId === button.dataset.id) return;
  selectedDeviceId = button.dataset.id;
  resetTracking();
  updateDeviceSelection();
  updateSharingNotice();
});
removeDeviceButton.addEventListener("click", removeSelectedDevice);
history.addEventListener("toggle", () => {
  if (history.open) loadDeletionHistory();
});
clearHistory.addEventListener("click", async () => {
  if (clearHistory.disabled || !key) return;
  if (!window.confirm("Clear the deletion history? Removed devices will stay off the map.")) return;
  const version = ++historyVersion;
  clearHistory.disabled = true;
  try {
    await api({ history: 1 }, { method: "DELETE" });
    if (version !== historyVersion) return;
    historyList.replaceChildren();
    historyMessage.textContent = "History cleared.";
    clearHistory.hidden = true;
    if (history.open) history.querySelector("summary").focus();
  } catch (error) {
    if (version === historyVersion) historyMessage.textContent = error.message;
  } finally {
    if (version === historyVersion) clearHistory.disabled = false;
  }
});
loadButton.addEventListener("click", () => viewLocation(false));
followButton.addEventListener("click", () => viewLocation(true));
stopButton.addEventListener("click", () => resetTracking());
refreshButton.addEventListener("click", () => refreshDevices(true));
myLocationButton.addEventListener("click", viewMyLocation);
centerMap.addEventListener("click", () => {
  if (!marker) return;
  cancelMyLocationRequest();
  focusOnMyLocation = false;
  map.setView(marker.getLatLng(), Math.max(map.getZoom(), 15));
});

function setQrVisible(visible) {
  qrPanel.hidden = !visible;
  showQr.setAttribute("aria-expanded", String(visible));
  showQr.textContent = visible ? "Hide QR code" : "Show QR code";
}

function clearInvite() {
  clearTimeout(inviteTimer);
  inviteResult.hidden = true;
  inviteUrl.value = "";
  qrFile = undefined;
  qrImage.removeAttribute("src");
  downloadQr.removeAttribute("href");
  copyMessage.textContent = "";
  setQrVisible(false);
}

async function generateInvite(withQr) {
  const inviteSession = session;
  createInvite.disabled = createQr.disabled = true;
  clearInvite();
  inviteMessage.textContent = "Preparing invite…";
  try {
    const { link, qr, expires } = await api({ invite: 1 }, { method: "POST" });
    if (session !== inviteSession) return;
    const url = new URL(link);
    if (url.origin !== window.location.origin || url.pathname !== "/i" ||
        !/^#[\w-]{30}$/.test(url.hash) || !/^data:image\/png;base64,[\w+/=]+$/.test(qr) ||
        !Number.isFinite(expires) || expires <= Date.now()) {
      throw new Error("Could not prepare this invite. Please try again.");
    }
    inviteUrl.value = url.href;
    qrImage.src = qr;
    downloadQr.href = qr;
    shareInvite.hidden = typeof navigator.share !== "function";
    shareQr.hidden = true;
    if (typeof navigator.share === "function" && typeof navigator.canShare === "function" && typeof File === "function") {
      const png = Uint8Array.from(atob(qr.split(",")[1]), character => character.charCodeAt(0));
      const file = new File([png], "location-invite.png", { type: "image/png" });
      if (navigator.canShare({ files: [file] })) {
        qrFile = file;
        shareQr.hidden = false;
      }
    }
    const expiry = new Date(expires);
    inviteExpiry.dateTime = expiry.toISOString();
    inviteExpiry.textContent = expiry.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    inviteTimer = setTimeout(() => {
      clearInvite();
      inviteMessage.textContent = "This invite expired. Generate a new one to share.";
    }, expires - Date.now());
    setQrVisible(withQr);
    inviteMessage.textContent = "Invite ready.";
    inviteResult.hidden = false;
  } catch (error) {
    if (session === inviteSession) {
      clearInvite();
      inviteMessage.textContent = error.message;
    }
  } finally {
    if (session === inviteSession) createInvite.disabled = createQr.disabled = false;
  }
}

createInvite.addEventListener("click", () => generateInvite(false));
createQr.addEventListener("click", () => generateInvite(true));
showQr.addEventListener("click", () => setQrVisible(qrPanel.hidden));

async function shareInvitation(data, fallbackMessage) {
  const link = inviteUrl.value;
  if (!link) return;
  try {
    await navigator.share(data);
  } catch (error) {
    if (error.name !== "AbortError" && inviteUrl.value === link) copyMessage.textContent = fallbackMessage;
  }
}

shareInvite.addEventListener("click", () => shareInvitation(
  { title: "Location sharing invite", url: inviteUrl.value },
  "Could not share the link directly. Use Copy link to send it."
));
shareQr.addEventListener("click", () => {
  if (qrFile) shareInvitation(
    { title: "Location sharing invite", files: [qrFile] },
    "Could not share the QR code directly. Download it to send it as an image."
  );
});

copyInvite.addEventListener("click", async () => {
  const link = inviteUrl.value;
  try {
    await navigator.clipboard.writeText(link);
    if (inviteUrl.value === link) copyMessage.textContent = "Link copied.";
  } catch {
    if (inviteUrl.value !== link) return;
    inviteUrl.focus();
    inviteUrl.select();
    copyMessage.textContent = "Link selected. Use your device’s Copy command.";
  }
});
