/* Shared helpers, loaded first on every page */
const API = "/api";

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  remove(k) { try { localStorage.removeItem(k); } catch {} },
};

function getUser() {
  try { return JSON.parse(store.get("user")); } catch { return null; }
}
function saveSession(data) {
  store.set("token", data.token);
  store.set("user", JSON.stringify(data.user));
}
// Moves to another page, but stops page-to-page bouncing (the "shaking") if it ever happens
function redirect(url) {
  try {
    const now = Date.now();
    const log = JSON.parse(sessionStorage.getItem("redirects") || "[]").filter((t) => now - t < 5000);
    log.push(now);
    sessionStorage.setItem("redirects", JSON.stringify(log));
    if (log.length > 4) {
      // Too many redirects in a few seconds: sign out and start fresh on the login page
      sessionStorage.removeItem("redirects");
      store.remove("token");
      store.remove("user");
      location.replace("index.html");
      return;
    }
  } catch {}
  location.href = url;
}
function goHome(user) {
  redirect(user.role === "patient" ? "patient.html" : user.role === "admin" ? "admin.html" : "doctor.html");
}
async function logout() {
  // Stop notifications on this phone, so the next person to use it does not get this person's alerts
  try { await Promise.race([unsubscribePush(), new Promise((r) => setTimeout(r, 1500))]); } catch {}
  store.remove("token");
  store.remove("user");
  location.href = "index.html";
}
// Returns the user if signed in with the right role. Otherwise sends them to the login page,
// or to their own page if they are signed in as a different kind of user.
function requireRole(role) {
  const u = getUser();
  if (!u || !store.get("token")) { redirect("index.html"); return null; }
  if (u.role !== role) { goHome(u); return null; }
  return u;
}

// Talks to the backend and sends the saved token
async function request(path, { method = "GET", body } = {}) {
  const token = store.get("token");
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Cannot reach the server. Check your internet and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || "Something went wrong. Try again.");
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

function fmtDate(d) {
  return new Date(d).toLocaleString("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
function fmtTime(d) {
  return new Date(d).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });
}

// Builds an element with plain text (safe: never inserts user text as HTML)
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const old = button.textContent;
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = old), 2000);
  } catch {}
}

// 5000 -> "₦5,000"
function naira(n) {
  return "\u20A6" + Number(n || 0).toLocaleString("en-NG");
}

/* ---------- Installable app (PWA) ---------- */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

// Chrome tells us when the app can be installed, then we show an "Install app" button
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  if (!document.body) return;
  const btn = el("button", "btn", "Install app");
  btn.type = "button";
  Object.assign(btn.style, { position: "fixed", right: "16px", bottom: "16px", zIndex: "50", boxShadow: "0 4px 12px rgba(0,0,0,0.25)" });
  btn.addEventListener("click", async () => {
    btn.remove();
    e.prompt();
    await e.userChoice;
  });
  document.body.append(btn);
});

/* ---------- Phone notifications (push) ---------- */
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function urlBase64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// Registers this phone with the server so it can receive notifications
async function subscribePush() {
  const { key } = await request("/push/key");
  if (!key) throw new Error("Notifications are not switched on at the server yet.");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
  await request("/push/subscribe", { method: "POST", body: { subscription: sub.toJSON() } });
}

async function unsubscribePush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  if (!sub) return;
  await request("/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

// Shows a "Turn on notifications" bar. If they already said yes before, it quietly registers this phone again.
async function showPushPrompt() {
  if (!pushSupported()) return;
  try {
    if (Notification.permission === "granted") { await subscribePush(); return; }
    if (Notification.permission !== "default") return; // they said no, so we do not nag
    if (!(await request("/push/key")).key) return;      // the server has no notification keys yet
  } catch { return; }
  if (document.getElementById("pushBar")) return;

  const bar = el("div", "push-bar");
  bar.id = "pushBar";
  bar.append(el("span", "", "Get a phone notification when something new happens, even when the app is closed."));
  const on = el("button", "btn btn-sm", "Turn on");
  on.type = "button";
  const later = el("button", "link-btn", "Not now");
  later.type = "button";
  on.addEventListener("click", async () => {
    on.disabled = true;
    try {
      if ((await Notification.requestPermission()) === "granted") {
        await subscribePush();
        bar.textContent = "Notifications are on.";
        setTimeout(() => bar.remove(), 2500);
      } else bar.remove();
    } catch (e) {
      bar.textContent = e.message;
      setTimeout(() => bar.remove(), 4000);
    }
  });
  later.addEventListener("click", () => bar.remove());
  bar.append(on, later);
  (document.querySelector("main") || document.body).prepend(bar);
}

/* ---------- Report a problem (patient and doctor chat pages) ---------- */
function setupReport(openBtn, getPatientId) {
  const dlg = document.getElementById("reportDialog");
  if (!dlg || !openBtn) return;
  const $ = (id) => document.getElementById(id);
  openBtn.addEventListener("click", () => {
    $("reportForm").reset();
    $("reportError").hidden = true;
    $("reportDone").hidden = true;
    $("reportSend").disabled = false;
    dlg.showModal();
  });
  $("reportCancel").addEventListener("click", () => dlg.close());
  $("reportForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("reportError").hidden = true;
    $("reportSend").disabled = true;
    try {
      await request("/reports", {
        method: "POST",
        body: {
          reason: $("reportReason").value,
          details: $("reportDetails").value,
          includeChat: $("reportChat").checked,
          patientId: getPatientId ? getPatientId() : undefined,
        },
      });
      $("reportDone").textContent = "Thank you. Your report was sent to the General CareLine team.";
      $("reportDone").hidden = false;
      setTimeout(() => dlg.close(), 2200);
    } catch (err) {
      $("reportError").textContent = err.message;
      $("reportError").hidden = false;
      $("reportSend").disabled = false;
    }
  });
}
