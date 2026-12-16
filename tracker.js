const start = document.getElementById("btn-start");
const stop = document.getElementById("btn-stop");
const deviceName = document.getElementById("device-name");
const nameStorageKey = "location-tracker-device-name";
const durationSelect = document.getElementById("sharing-duration");
const expiryLabel = document.getElementById("expiry-label");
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
let inviteExpires = 0;
let sessionToken;
let sessionStarted = false;
let sessionAttempted = false;
let heartbeat;
let sessionDuration;
let sharingName;
let inviteTimer;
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

async function api(body, authorization = token, keepalive = false) {
  const response = await fetch("/api/track" + (body ? "" : "?verify=1"), {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + authorization, "Content-Type": "application/json" },
    body: body ? JSON.stringify({ deviceId, ...body }) : undefined,
    cache: "no-store",
    keepalive,
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.message || "Unable to reach the tracking service.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function showPosition({ latitude, longitude }) {
  if (!map) return;
  const point = [latitude, longitude];
  if (marker) marker.setLatLng(point);
  else marker = L.marker(point).addTo(map);
  map.setView(point, Math.max(map.getZoom(), 15));
}

function defaultDeviceName() {
  const ua = navigator.userAgent;
  const platform = navigator.userAgentData?.platform || navigator.platform;
  if (/iPad/i.test(ua) || (/^Mac/i.test(platform) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/Android/i.test(platform) || /Android/i.test(ua)) return "Android device";
  if (/^Mac/i.test(platform)) return "Mac";
  if (/^Win/i.test(platform)) return "Windows device";
  if (/CrOS/i.test(ua)) return "Chromebook";
  if (/Linux/i.test(platform)) return "Linux device";
  return "My device";
}

async function suggestDeviceName() {
  try {
    const saved = localStorage.getItem(nameStorageKey);
    if (saved) {
      deviceName.value = saved;
      return;
    }
  } catch {
    // The name can still be entered when local storage is unavailable.
  }
  const suggestion = defaultDeviceName();
  deviceName.value = suggestion;
  let edited = false;
  deviceName.addEventListener("input", () => { edited = true; }, { once: true });
  try {
    const details = await navigator.userAgentData?.getHighEntropyValues?.(["model"]);
    const model = details?.model?.trim();
    if (!edited && !sessionToken && deviceName.value === suggestion && model && model !== "K") {
      deviceName.value = model.slice(0, deviceName.maxLength);
    }
  } catch {
    // Some browsers only expose the device category.
  }
}

function showExpiry(label, timestamp) {
  expiryDetails.hidden = timestamp === null;
  if (timestamp === null) return;
  const time = new Date(timestamp);
  expiryLabel.textContent = label;
  expiryTime.dateTime = time.toISOString();
  expiryTime.textContent = time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function allowStart() {
  const canStart = Date.now() < inviteExpires;
  start.disabled = !canStart;
  durationSelect.disabled = !canStart;
  deviceName.disabled = !canStart;
  showExpiry("Start before", canStart ? inviteExpires : null);
  return canStart;
}

function clearPositionWatch() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  clearTimeout(sendTimer);
  clearInterval(heartbeat);
  sendTimer = heartbeat = undefined;
  pendingPoint = null;
}

function clearSession() {
  clearPositionWatch();
  clearTimeout(expiryTimer);
  sessionToken = undefined;
  sessionStarted = false;
  sessionAttempted = false;
  stop.disabled = true;
  stop.hidden = true;
  if (marker) {
    marker.remove();
    marker = null;
  }
  map?.setView([12, 0], 2);
}

function endExpiredSession() {
  clearSession();
  allowStart();
  info.textContent = "Your sharing time ended.";
}

function scheduleUpdate() {
  if (!pendingPoint || sendRequest || sendTimer || watchId === null) return;
  sendTimer = setTimeout(async () => {
    sendTimer = undefined;
    const point = pendingPoint;
    pendingPoint = null;
    const activeSession = sessionToken;
    const firstUpdate = !sessionStarted;
    sessionAttempted = true;
    sendRequest = firstUpdate
      ? api({ action: "start", sessionToken: activeSession, duration: sessionDuration, deviceName: sharingName, ...point })
      : api({ action: "share", ...point }, activeSession);
    try {
      const result = await sendRequest;
      if (watchId === null || sessionToken !== activeSession) return;
      if (firstUpdate) {
        sessionStarted = true;
        try {
          localStorage.setItem(nameStorageKey, sharingName);
        } catch {
          // Sharing works without local storage.
        }
        showExpiry("Sharing until", result.expires);
        if (result.expires !== null) expiryTimer = setTimeout(endExpiredSession, Math.max(0, result.expires - Date.now()));
      }
      info.textContent = sessionDuration === "until-stop"
        ? "Sharing while this page is active. You can stop at any time."
        : "Your latest location has been shared.";
    } catch (error) {
      if (watchId === null || sessionToken !== activeSession) return;
      if (error.status === 401 || error.status === 410) {
        endExpiredSession();
        info.textContent = firstUpdate ? "This invite expired. Ask the sender for a new link." : error.message;
      } else {
        pendingPoint ??= point;
        info.textContent = error.message;
      }
    } finally {
      sendRequest = undefined;
      nextSend = Date.now() + 10000;
      scheduleUpdate();
    }
  }, Math.max(0, nextSend - Date.now()));
}

function startSharing() {
  if (watchId !== null || stopping || sessionToken || !allowStart()) return;
  if (!navigator.geolocation) {
    info.textContent = "Location sharing is unavailable in this browser.";
    return;
  }

  const bytes = window.crypto.getRandomValues(new Uint8Array(32));
  sessionToken = "s." + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  sessionDuration = durationSelect.value === "until-stop" ? "until-stop" : Number(durationSelect.value);
  sharingName = deviceName.value.trim() || defaultDeviceName();
  deviceName.value = sharingName;
  nextSend = 0;
  info.textContent = "Waiting for your browser to confirm location access…";
  start.disabled = true;
  durationSelect.disabled = true;
  deviceName.disabled = true;
  stop.hidden = false;
  stop.disabled = false;
  const activeSession = sessionToken;
  const receive = ({ coords }) => {
    if (watchId === null || sessionToken !== activeSession) return;
    pendingPoint = { latitude: coords.latitude, longitude: coords.longitude };
    showPosition(pendingPoint);
    scheduleUpdate();
  };
  watchId = navigator.geolocation.watchPosition(receive, (error) => {
    if (watchId === null) return;
    if (error.code === error.PERMISSION_DENIED) {
      stopSharing("Location permission is off. You can change it in your browser settings.");
      return;
    }
    info.textContent = "Your browser hasn’t received a location fix yet.";
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  heartbeat = setInterval(() => {
    if (!document.hidden && sessionStarted) {
      navigator.geolocation.getCurrentPosition(receive, () => {}, { maximumAge: 0, timeout: 15000 });
    }
  }, 5 * 60000);
}

async function stopSharing(message = "You stopped sharing. Your location was removed from the dashboard.") {
  if (stopping || !sessionToken) return;
  stopping = true;
  const activeSession = sessionToken;
  const mayHaveShared = sessionAttempted;
  clearPositionWatch();
  clearTimeout(expiryTimer);
  stop.disabled = true;
  info.textContent = "Stopping location sharing…";
  try {
    await sendRequest?.catch(() => {});
    if (mayHaveShared) await api({ action: "stop" }, activeSession);
    clearSession();
    allowStart();
    info.textContent = message;
  } catch {
    stop.disabled = false;
    info.textContent = "New updates are off. Select Stop sharing again to remove the last point.";
  } finally {
    stopping = false;
  }
}

start.addEventListener("click", startSharing);
stop.addEventListener("click", () => stopSharing());

async function verifyInvite() {
  if (!token) {
    info.textContent = "Open the sharing link from your dashboard owner to continue.";
    return;
  }
  try {
    ({ expires: inviteExpires } = await api());
    allowStart();
    info.textContent = "Choose how long to share your location.";
    inviteTimer = setTimeout(() => {
      if (sessionToken) return;
      allowStart();
      info.textContent = "This invite expired. Ask the sender for a new link.";
    }, Math.max(0, inviteExpires - Date.now()));
  } catch (error) {
    info.textContent = error.message;
  }
}

window.addEventListener("pagehide", () => {
  const tokenToStop = sessionToken;
  const upload = sendRequest;
  const mayHaveShared = sessionAttempted;
  clearTimeout(inviteTimer);
  clearSession();
  if (!mayHaveShared) return;
  // An in-flight start must finish before removing its stored location.
  const stopOnExit = () => api({ action: "stop" }, tokenToStop, true).catch(() => {});
  if (upload) upload.then(stopOnExit, stopOnExit);
  else stopOnExit();
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  start.disabled = durationSelect.disabled = deviceName.disabled = true;
  expiryDetails.hidden = true;
  verifyInvite();
});

suggestDeviceName();
verifyInvite();
