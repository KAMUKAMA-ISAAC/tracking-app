# Location Tracker

A map dashboard and an invite page for voluntary device location sharing. The dashboard lists the three devices with the most recently reported locations. Auto-follow checks the selected device about every five seconds.

## Deploy on Vercel

1. Import this repository as an Other project on Vercel. The frontend uses HTML, CSS and Leaflet. The API runs as a Node.js Vercel Function.
2. Connect a **private Vercel Blob store** to the project. Vercel supplies `BLOB_READ_WRITE_TOKEN`; keep it in server-side project settings.
3. Add a randomly generated `TRACKER_ADMIN_KEY` with no spaces in the Vercel environment settings. Use at least 12 characters. If you use a key shorter than 24 characters, set a separate randomly generated `TRACKER_INVITE_SECRET` of at least 24 characters to sign sharing links. Redeploy after changing environment variables.
4. Open the dashboard, enter the key, then generate a short link or a QR code. On the invited device, open the link or scan the code, then click **Start sharing my location** and accept the browser permission when prompted. Geolocation requires HTTPS and works while the sharing page is open.

## Data and consent

Short links and QR codes point to the same type of invite and expire after one hour. Previously issued invite links remain usable until they expire. The recipient chooses 30 minutes, 1 hour, 2 hours, or until they stop. This time starts after the first approved location reaches the server. Your dashboard can be closed during sharing. Location updates require an active browser page on the recipient’s device. The link gives a device permission to send its own location; dashboard access needs the separate dashboard key. Share the invite with the intended device user. The dashboard identifies each device by its browser and sharing link. The device's **Stop sharing** button stops new updates and removes its latest location. When the page closes, new updates stop and the app attempts to remove the latest location. If the connection is interrupted, the dashboard hides a session’s last point after 15 minutes without a report. A session without an update for 24 hours ends and is removed during a subsequent write. **Stop tracking** on the dashboard only stops viewing.

The dashboard lists the three most recently updated devices. Private storage keeps each active session’s latest point. Once a sharing session expires, its location is hidden and cleared from storage during a subsequent write. The app does not use the original PHP/MySQL history table.

Map tiles are supplied by OpenStreetMap through Leaflet.
