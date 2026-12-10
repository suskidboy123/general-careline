(function () {
  // Already signed in? Go straight to the right page.
  const existing = getUser();
  if (existing && store.get("token")) { goHome(existing); return; }

  let role = "patient";
  let mode = "login";

  const $ = (id) => document.getElementById(id);
  const form = $("form");

  function render() {
    const isDoctor = role === "doctor";
    const isRegister = mode === "register";

    document.querySelectorAll(".tab").forEach((t) =>
      t.setAttribute("aria-selected", String(t.dataset.role === role))
    );

    // Show only the fields that belong to this role and mode.
    // Hidden fields are disabled so the browser does not require them.
    document.querySelectorAll("[data-modes], [data-roles]").forEach((node) => {
      const modes = node.dataset.modes, roles = node.dataset.roles;
      const show = (!modes || modes.split(" ").includes(mode)) && (!roles || roles.split(" ").includes(role));
      node.hidden = !show;
      node.querySelectorAll("input").forEach((i) => (i.disabled = !show));
    });

    $("title").textContent = isRegister
      ? (isDoctor ? "Create your doctor account" : "Create your patient account")
      : (isDoctor ? "Doctor sign in" : "Patient sign in");
    $("subtitle").textContent = isRegister
      ? (isDoctor ? "We check your MDCN number first. After approval you get a code to give your patients." : "Enter the code your doctor gave you to connect to them.")
      : "Sign in with the email you registered with.";
    $("submit").textContent = isRegister ? "Create account" : "Sign in";
    $("switchText").textContent = isRegister ? "Already have an account?" : "New here?";
    $("switchBtn").textContent = isRegister ? "Sign in" : "Create an account";
    $("password").autocomplete = isRegister ? "new-password" : "current-password";
    $("error").hidden = true;
    renderGoogle();
  }

  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => { role = t.dataset.role; render(); })
  );
  $("switchBtn").addEventListener("click", () => { mode = mode === "login" ? "register" : "login"; render(); });

  $("pwToggle").addEventListener("click", () => {
    const pw = $("password");
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    $("pwToggle").textContent = show ? "Hide" : "Show";
    $("pwToggle").setAttribute("aria-label", show ? "Hide password" : "Show password");
  });

  $("doctorCode").addEventListener("input", (e) => (e.target.value = e.target.value.toUpperCase()));

  function showError(msg) {
    $("error").textContent = msg;
    $("error").hidden = false;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    $("error").hidden = true;
    if (!form.reportValidity()) return;
    if (mode === "register" && $("password").value.length < 8) {
      return showError("Use a password with at least 8 characters.");
    }

    const btn = $("submit");
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Please wait...";
    try {
      let data;
      const base = { email: $("email").value, password: $("password").value };
      if (mode === "login") {
        data = await request("/auth/login", { method: "POST", body: { ...base, role } });
      } else if (role === "doctor") {
        data = await request("/auth/doctor/register", {
          method: "POST",
          body: { ...base, name: $("name").value, phone: $("phone").value, hospital: $("hospital").value, mdcnNumber: $("mdcn").value, acceptedTerms: $("terms").checked },
        });
      } else {
        data = await request("/auth/patient/register", {
          method: "POST",
          body: { ...base, name: $("name").value, phone: $("phone").value, doctorCode: $("doctorCode").value, acceptedTerms: $("terms").checked },
        });
      }
      saveSession(data);
      goHome(data.user);
    } catch (err) {
      showError(err.message);
      btn.disabled = false;
      btn.textContent = label;
    }
  });

  /* ---------- Continue with Google ---------- */
  let googleClientId = null;
  let googleReady = false;

  function renderGoogle() {
    const wrap = $("googleWrap");
    if (!googleClientId) { wrap.hidden = true; return; }
    wrap.hidden = false;
    $("googleHint").hidden = mode !== "register";
    $("googleHint").textContent = role === "doctor"
      ? "Fill in your hospital and MDCN number and tick the box above, then continue with Google."
      : "Enter your doctor code and tick the box above, then continue with Google.";
    if (googleReady) {
      $("googleBtn").replaceChildren();
      google.accounts.id.renderButton($("googleBtn"), {
        theme: "outline", size: "large", shape: "pill", logo_alignment: "left",
        width: Math.min(360, wrap.clientWidth || 320),
        text: mode === "register" ? "signup_with" : "signin_with",
      });
    }
  }

  async function onGoogle(resp) {
    $("error").hidden = true;
    const body = { credential: resp.credential, role, loginOnly: mode === "login" };
    if (mode === "register") {
      if (!$("terms").checked) return showError("Please tick the box to accept the Terms and Privacy Policy first.");
      body.acceptedTerms = true;
      body.phone = $("phone").value;
      if (role === "patient") {
        body.doctorCode = $("doctorCode").value.trim();
        if (!body.doctorCode) return showError("Enter your doctor code first, then continue with Google.");
      } else {
        body.hospital = $("hospital").value.trim();
        body.mdcnNumber = $("mdcn").value.trim();
        if (!body.hospital || !body.mdcnNumber) return showError("Enter your hospital and MDCN number first, then continue with Google.");
      }
    }
    try {
      const data = await request("/auth/google", { method: "POST", body });
      saveSession(data);
      goHome(data.user);
    } catch (err) {
      if (err.code === "NO_ACCOUNT") { mode = "register"; render(); } // no account yet: show the sign-up fields
      showError(err.message);
    }
  }

  fetch(API + "/config")
    .then((r) => r.json())
    .then((c) => {
      if (!c.googleClientId) return; // Google sign-in is not switched on, so the button stays hidden
      googleClientId = c.googleClientId;
      renderGoogle();
      const wait = setInterval(() => {
        if (window.google && google.accounts && google.accounts.id) {
          clearInterval(wait);
          google.accounts.id.initialize({ client_id: googleClientId, callback: onGoogle });
          googleReady = true;
          renderGoogle();
        }
      }, 200);
      setTimeout(() => clearInterval(wait), 15000);
    })
    .catch(() => {});

  render();
})();
