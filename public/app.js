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
function logout() {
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
// 5000 -> "₦5,000"
function naira(n) {
  return "\u20A6" + Number(n || 0).toLocaleString("en-NG");
} 
