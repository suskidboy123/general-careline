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
        ? (isDoctor ? "You get a personal code to give to your patients." : "Enter the code your doctor gave you to connect to them.")
        : "Sign in with the email you registered with.";
      $("submit").textContent = isRegister ? "Create account" : "Sign in";
      $("switchText").textContent = isRegister ? "Already have an account?" : "New here?";
      $("switchBtn").textContent = isRegister ? "Sign in" : "Create an account";
      $("password").autocomplete = isRegister ? "new-password" : "current-password";
      $("error").hidden = true;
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
            body: { ...base, name: $("name").value, phone: $("phone").value, hospital: $("hospital").value, mdcnNumber: $("mdcn").value },
          });
        } else {
          data = await request("/auth/patient/register", {
            method: "POST",
            body: { ...base, name: $("name").value, phone: $("phone").value, doctorCode: $("doctorCode").value },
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
  
    render();
  })();
  