import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";

const preview = process.env.VERCEL_ENV === "preview" || Boolean(process.env.TRACKER_PREVIEW_ADMIN_KEY);
const statePath = preview ? "preview/current-locations.json" : "current-locations.json";
const hour = 60 * 60 * 1000;
const maxDevices = 3;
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

function createInvite(key) {
  const payload = (Date.now() + hour) + "." + randomBytes(18).toString("base64url");
  return payload + "." + sign(payload, key);
}

function validateInvite(token, key) {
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
  return points.filter((point) => point.expires > Date.now());
}

async function updateState(id, replacement) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { points, etag } = await readState();
    const remaining = activePoints(points).filter((point) => point.id !== id);
    if (replacement) remaining.unshift(replacement);
    if (!replacement && remaining.length === points.length) return;
    try {
      await put(statePath, JSON.stringify(remaining.slice(0, maxDevices)), {
        access: "private",
        contentType: "application/json",
        allowOverwrite: Boolean(etag),
        ...(etag ? { ifMatch: etag } : {}),
      });
      return;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) continue;
      if (!etag && (await readState()).etag) continue;
      throw error;
    }
  }
  throw new Error("Too many concurrent location updates");
}

async function dashboardRequest(request, url, inviteKey) {
  if (request.method === "POST" && url.searchParams.has("invite")) {
    return json({ token: createInvite(inviteKey) });
  }
  if (request.method !== "GET") return json({ message: "Unsupported dashboard action." }, 405);
  const points = activePoints((await readState()).points);
  if (url.searchParams.has("recent")) {
    return json(points.map(({ id, timestamp }) => ({ id, last_seen: timestamp })));
  }
  const point = points.find(({ id }) => id === url.searchParams.get("id"));
  if (!point) return json({ message: "This device has no active location." }, 404);
  const { id, latitude, longitude, timestamp } = point;
  return json({ id, latitude, longitude, timestamp });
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
  const id = createHash("sha256").update(invite.nonce + ":" + body.deviceId.toLowerCase()).digest("hex");
  if (body.action === "stop") {
    await updateState(id, null);
    return json({ stopped: true });
  }
  const { latitude, longitude } = body;
  if (body.action !== "share" || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return json({ message: "Invalid location update." }, 400);
  }
  await updateState(id, { id, latitude, longitude, timestamp: new Date().toISOString(), expires: invite.expires });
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
      const invite = validateInvite(token, inviteKey);
      if (!invite) return json({ message: "The access key or invite is invalid or has expired." }, 401);
      return await sharingRequest(request, url, invite);
    } catch {
      return json({ message: "Location storage is temporarily unavailable. Try again shortly." }, 503);
    }
  },
};
