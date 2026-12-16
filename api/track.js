import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";

const preview = process.env.VERCEL_ENV === "preview" || Boolean(process.env.TRACKER_PREVIEW_ADMIN_KEY);
const statePath = preview ? "preview/current-locations.json" : "current-locations.json";
const hour = 60 * 60 * 1000;
const invitePayloadBytes = 10;
const inviteSignatureBytes = 12;
const maxDevices = 3;
const maxHistory = 25;
const deviceIdPattern = /^[a-f0-9]{64}$/;
const maxIdle = 24 * hour;
const locationFreshness = 15 * 60000;
const durations = new Map([[30, 30 * 60000], [60, hour], [120, 2 * hour], ["until-stop", null]]);
const sessionPattern = /^s\.[a-f0-9]{64}$/;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function json(value, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function matches(first, second) {
  const hash = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(first), hash(second));
}

function sign(value, key) {
  return createHmac("sha256", key).update("location-invite:" + value).digest("base64url");
}

function compactSignature(payload, key) {
  return createHmac("sha256", key).update("location-invite-v2:").update(payload)
    .digest().subarray(0, inviteSignatureBytes);
}

function createInvite(key) {
  const expiresAt = Math.floor((Date.now() + hour) / 1000);
  const payload = randomBytes(invitePayloadBytes);
  payload.writeUInt32BE(expiresAt);
  const token = Buffer.concat([payload, compactSignature(payload, key)]).toString("base64url");
  return { token, expires: expiresAt * 1000 };
}

function validateInvite(token, key) {
  if (/^[\w-]{30}$/.test(token)) {
    const decoded = Buffer.from(token, "base64url");
    if (decoded.length !== invitePayloadBytes + inviteSignatureBytes ||
        decoded.toString("base64url") !== token) return null;
    const payload = decoded.subarray(0, invitePayloadBytes);
    const signature = decoded.subarray(invitePayloadBytes);
    const expires = payload.readUInt32BE() * 1000;
    if (expires <= Date.now() || !timingSafeEqual(compactSignature(payload, key), signature)) return null;
    return { expires, nonce: payload.toString("base64url") };
  }
  if (!/^\d{13}\.[\w-]{24}\.[\w-]{43}$/.test(token)) return null;
  const [expires, nonce, signature] = token.split(".");
  if (Number(expires) <= Date.now() || !matches(sign(expires + "." + nonce, key), signature)) return null;
  return { expires: Number(expires), nonce };
}

async function readState() {
  const result = await get(statePath, { access: "private", useCache: false });
  if (!result) return { points: [], etag: null };
  if (result.statusCode !== 200 || !result.stream) throw new Error("Location storage read failed");
  const points = await new Response(result.stream).json();
  return { points, etag: result.blob.etag };
}

function activePoints(points) {
  const now = Date.now();
  return points.filter((point) => (point.expires === null || point.expires > now) &&
    (!point.session || Date.parse(point.timestamp) > now - maxIdle));
}

function retainedState(points) {
  let legacyCount = 0;
  let historyCount = 0;
  const now = Date.now();
  const active = activePoints(points).filter((point) => point.session || ++legacyCount <= maxDevices);
  const deletions = points.filter((row) => row.blockedUntil).flatMap((row) => {
    if (row.deleted_at && ++historyCount <= maxHistory) return [row];
    if (row.blockedUntil > now) return [{ id: row.id, blockedUntil: row.blockedUntil }];
    return [];
  });
  return [...active, ...deletions];
}

async function mutateState(change) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { points, etag } = await readState();
    const { next, result } = change(points);
    if (!next) return result;
    try {
      await put(statePath, JSON.stringify(retainedState(next)), {
        access: "private",
        contentType: "application/json",
        allowOverwrite: Boolean(etag),
        ...(etag ? { ifMatch: etag } : {}),
      });
      return result;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) continue;
      if (!etag && (await readState()).etag) continue;
      throw error;
    }
  }
  throw new Error("Too many concurrent location updates");
}

function updateState(id, update, requiresExisting = false) {
  return mutateState((points) => {
    if (points.some((row) => row.id === id && row.blockedUntil > Date.now())) return {};
    const previous = activePoints(points).find((point) => point.id === id);
    if (requiresExisting && !previous?.session) return {};
    const replacement = update(previous);
    if (!previous && !replacement) return { result: null };
    const next = points.filter((point) => point.id !== id || point.blockedUntil);
    if (replacement) next.unshift(replacement);
    return { next, result: replacement };
  });
}

function removeDevice(id) {
  return mutateState((points) => {
    const device = activePoints(points).find((point) => point.id === id);
    if (!device) return { result: false };
    const removed = {
      id,
      name: device.name,
      deleted_at: new Date().toISOString(),
      blockedUntil: Date.now() + hour,
    };
    return { next: [removed, ...points.filter((point) => point.id !== id)], result: true };
  });
}

async function dashboardRequest(request, url, inviteKey) {
  if (request.method === "POST" && url.searchParams.has("invite")) {
    const invite = createInvite(inviteKey);
    const link = new URL("/i", url.origin);
    link.hash = invite.token;
    const qr = await QRCode.toDataURL(link.href, { margin: 4, scale: 10, errorCorrectionLevel: "M" });
    return json({ ...invite, link: link.href, qr });
  }
  if (request.method === "DELETE" && url.searchParams.has("history")) {
    await mutateState((points) => ({
      next: points.some((row) => row.deleted_at)
        ? points.map((row) => row.deleted_at ? { id: row.id, blockedUntil: row.blockedUntil } : row)
        : undefined,
    }));
    return json({ cleared: true });
  }
  const idToRemove = url.searchParams.get("device");
  if (request.method === "DELETE" && idToRemove) {
    if (!deviceIdPattern.test(idToRemove)) return json({ message: "Invalid device identifier." }, 400);
    return json({ removed: await removeDevice(idToRemove) });
  }
  if (request.method !== "GET") return json({ message: "Unsupported dashboard action." }, 405);
  if (url.searchParams.has("history")) {
    const { points } = await readState();
    return json(points.filter((row) => row.deleted_at).slice(0, maxHistory)
      .map(({ id, name, deleted_at }) => ({ id, name, deleted_at })));
  }
  const now = Date.now();
  const points = activePoints((await readState()).points)
    .filter((point) => !point.session || Date.parse(point.timestamp) > now - locationFreshness);
  if (url.searchParams.has("devices") || url.searchParams.has("recent")) {
    const visible = url.searchParams.has("devices") ? points : points.slice(0, maxDevices);
    return json(visible.map(({ id, name, timestamp }) => ({ id, name, last_seen: timestamp })));
  }
  const point = points.find(({ id }) => id === url.searchParams.get("id"));
  if (!point) return json({ message: "This device has no active location." }, 404);
  const { id, latitude, longitude, timestamp } = point;
  return json({ id, latitude, longitude, timestamp });
}

function locationFrom(body) {
  const { latitude, longitude } = body;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude, timestamp: new Date().toISOString() };
}

function normalizeDeviceName(value) {
  if (typeof value !== "string") return undefined;
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").trim();
  return Array.from(name).slice(0, 64).join("") || undefined;
}

function sessionId(token) {
  return createHash("sha256").update(token).digest("hex");
}

async function sessionRequest(request, token) {
  if (request.method !== "POST") return json({ message: "Unsupported sharing action." }, 405);
  const body = await request.json().catch(() => null);
  const id = sessionId(token);
  if (body?.action === "stop") {
    await updateState(id, () => null, true);
    return json({ stopped: true });
  }
  const point = body?.action === "share" ? locationFrom(body) : null;
  if (!point) return json({ message: "Invalid location update." }, 400);
  const result = await updateState(id, (previous) => ({ ...previous, ...point }), true);
  if (!result) return json({ message: "This sharing session has ended." }, 410);
  return json({ shared: true });
}

async function sharingRequest(request, url, invite) {
  if (request.method === "GET" && url.searchParams.has("verify")) {
    return json({ expires: invite.expires });
  }
  if (request.method !== "POST") return json({ message: "Unsupported sharing action." }, 405);
  const body = await request.json().catch(() => null);
  if (typeof body?.deviceId !== "string" || !uuidPattern.test(body.deviceId)) {
    return json({ message: "Invalid device identifier." }, 400);
  }
  if (body.action === "start") {
    const point = locationFrom(body);
    if (!point || typeof body.sessionToken !== "string" || !sessionPattern.test(body.sessionToken) ||
        !durations.has(body.duration)) return json({ message: "Invalid sharing session." }, 400);
    const id = sessionId(body.sessionToken);
    const duration = durations.get(body.duration);
    const result = await updateState(id, (previous) => ({
      id, ...point, session: true,
      name: normalizeDeviceName(body.deviceName) ?? previous?.name,
      expires: previous ? previous.expires : (duration === null ? null : Date.now() + duration),
    }));
    if (!result) return json({ message: "This sharing session has ended." }, 410);
    return json({ shared: true, expires: result.expires });
  }
  const id = createHash("sha256").update(invite.nonce + ":" + body.deviceId.toLowerCase()).digest("hex");
  if (body.action === "stop") {
    await updateState(id, () => null);
    return json({ stopped: true });
  }
  const point = body.action === "share" ? locationFrom(body) : null;
  if (!point) return json({ message: "Invalid location update." }, 400);
  const result = await updateState(id, () => ({ id, ...point, expires: invite.expires }));
  if (!result) return json({ message: "This sharing session has ended." }, 410);
  return json({ shared: true });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
    const key = preview ? process.env.TRACKER_PREVIEW_ADMIN_KEY : process.env.TRACKER_ADMIN_KEY;
    // Use a distinct signing key for preview invitations.
    const inviteKey = preview
      ? blobToken && createHmac("sha256", blobToken).update("location-tracker:preview-invites:v1").digest("hex")
      : process.env.TRACKER_INVITE_SECRET || (key?.length >= 24 ? key : null);
    const configured = /^[^\s]{12,512}$/.test(key ?? "") && Boolean(inviteKey && inviteKey.length >= 24 && blobToken);
    if (request.method === "GET" && url.searchParams.has("health")) {
      return json({ configured }, configured ? 200 : 503);
    }
    if (!configured) {
      return json({ message: "Tracking setup is incomplete. The dashboard owner needs to configure access and storage." }, 503);
    }
    const token = request.headers.get("Authorization")?.match(/^Bearer ([^\s]{1,512})$/i)?.[1];
    if (!token) return json({ message: "Dashboard access or a valid invite is required." }, 401);

    try {
      if (matches(token, key)) return await dashboardRequest(request, url, inviteKey);
      if (sessionPattern.test(token)) return await sessionRequest(request, token);
      const invite = validateInvite(token, inviteKey);
      if (!invite) return json({ message: "The access key or invite is invalid or has expired." }, 401);
      return await sharingRequest(request, url, invite);
    } catch {
      return json({ message: "Location storage is temporarily unavailable. Try again shortly." }, 503);
    }
  },
};
