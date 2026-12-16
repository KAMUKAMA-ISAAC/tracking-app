const start = document.getElementById("btn-start");
const stop = document.getElementById("btn-stop");
const info = document.getElementById("info");
const expiryDetails = document.getElementById("expiry-details");
const expiryTime = document.getElementById("expiry-time");
const mapMessage = document.getElementById("map-message");
const token = window.location.hash.slice(1);
function getDeviceId() {
  const storageKey = "location-tracker-device";
  const fallback = window.crypto.randomUUID();
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(saved)) return saved;
    localStorage.setItem(storageKey, fallback);
  } catch {
    return fallback;
  }
  return fallback;
}
const deviceId = getDeviceId();
let watchId = null;
let expires = 0;
let expiryTimer;
let sendTimer;
let pendingPoint;
let sendRequest;
let stopping = false;
let nextSend = 0;
let map;
let marker;

if (window.L) {
  map = L.map("map").setView([12, 0], 2);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
} else {
  mapMessage.textContent = "The map could not load. You can still share your location.";
  mapMessage.hidden = false;
}

async function api(body) {
  const response = await fetch("/api/track" + (body ? "" : "?verify=1"), {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body ? JSON.stringify({ deviceId, ...body }) : undefined,
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Unable to reach the tracking service.");
  return result;
}

function showPosition({ latitude, longitude }) {
  if (!map) return;
  const point = [latitude, longitude];
  if (marker) marker.setLatLng(point);
  else marker = L.marker(point).addTo(map);
  map.setView(point, Math.max(map.getZoom(), 15));
}

function scheduleUpdate() {
  if (!pendingPoint || sendRequest || sendTimer || watchId === null) return;
  sendTimer = setTimeout(async () => {
    sendTimer = undefined;
    const point = pendingPoint;
    pendingPoint = null;
    sendRequest = api({ action: "share", ...point });
    try {
      await sendRequest;
      if (watchId !== null) info.textContent = "Your latest location has been shared.";
    } catch (error) {
      if (watchId !== null) info.textContent = error.message;
    } finally {
      sendRequest = undefined;
      nextSend = Date.now() + 10000;
      scheduleUpdate();
    }
  }, Math.max(0, nextSend - Date.now()));
}

function expireSharing() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  pendingPoint = null;
  clearTimeout(sendTimer);
  sendTimer = undefined;
  start.disabled = true;
  stop.disabled = true;
  stop.hidden = true;
  expiryDetails.hidden = true;
  info.textContent = "This sharing link has expired. Ask the sender for a new link.";
}

function startSharing() {
  if (watchId !== null || stopping || Date.now() >= expires) return;
  if (!navigator.geolocation) {
    info.textContent = "Location sharing is unavailable in this browser.";
    return;
  }

  info.textContent = "Waiting for your browser to confirm location access…";
  start.disabled = true;
  stop.hidden = false;
  stop.disabled = false;
  watchId = navigator.geolocation.watchPosition(({ coords }) => {
    if (watchId === null || Date.now() >= expires) return;
    pendingPoint = { latitude: coords.latitude, longitude: coords.longitude };
    showPosition(pendingPoint);
    scheduleUpdate();
  }, (error) => {
    if (watchId === null) return;
    if (error.code === error.PERMISSION_DENIED) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
      start.disabled = false;
      stop.disabled = true;
      stop.hidden = true;
      info.textContent = "Location permission was declined. You can change it in your browser settings.";
      return;
    }
    info.textContent = "Your browser hasn’t received a location fix yet.";
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
}

async function stopSharing() {
  stopping = true;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  clearTimeout(sendTimer);
  sendTimer = undefined;
  pendingPoint = null;
  stop.disabled = true;
  info.textContent = "Stopping location sharing…";
  try {
    await sendRequest?.catch(() => {});
    if (Date.now() >= expires) return expireSharing();
    await api({ action: "stop" });
    info.textContent = "You stopped sharing. Your location was removed from the dashboard.";
    start.disabled = false;
    stop.hidden = true;
    if (marker) { marker.remove(); marker = null; }
    map?.setView([12, 0], 2);
  } catch {
    stop.disabled = false;
    info.textContent = "New updates are off. Select Stop sharing again to remove the last point.";
  } finally {
    stopping = false;
  }
}

start.addEventListener("click", startSharing);
stop.addEventListener("click", stopSharing);

async function verifyInvite() {
  if (!token) {
    info.textContent = "Open the sharing link from your dashboard owner to continue.";
    return;
  }
  try {
    ({ expires } = await api());
    const expiration = new Date(expires);
    expiryTime.dateTime = expiration.toISOString();
    expiryTime.textContent = expiration.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expiryDetails.hidden = false;
    info.textContent = "Ready to share. Sharing ends when you stop or when the link expires.";
    start.disabled = false;
    expiryTimer = setTimeout(expireSharing, Math.max(0, expires - Date.now()));
  } catch (error) {
    info.textContent = error.message;
  }
}

window.addEventListener("pagehide", () => {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  pendingPoint = null;
  clearTimeout(sendTimer);
  clearTimeout(expiryTimer);
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) { start.disabled = true; stop.disabled = true; stop.hidden = true; expiryDetails.hidden = true; verifyInvite(); }
});

verifyInvite();
