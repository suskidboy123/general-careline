(function () {
    const $ = (id) => document.getElementById(id);
    const fmtDay = (d) => new Date(d).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
    let doctors = [];
    let filter = "pending";
  
    /* ---------- Sign in ---------- */
    function showLogin() {
      $("loginView").hidden = false;
      $("dash").hidden = true;
      $("topbar").hidden = true;
    }
    function showDashboard() {
      $("loginView").hidden = true;
      $("dash").hidden = false;
      $("topbar").hidden = false;
      loadStats();
      loadDoctors();
    }
    function fail(e) {
      if (e.status === 401 || e.status === 403) logout();
      else {
        $("pageError").textContent = e.message;
        $("pageError").hidden = false;
      }
    }
  
    $("logout").addEventListener("click", logout);
    $("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("loginError").hidden = true;
      const btn = $("loginBtn");
      btn.disabled = true;
      try {
        const data = await request("/auth/login", {
          method: "POST",
          body: { email: $("email").value, password: $("password").value, role: "admin" },
        });
        saveSession(data);
        showDashboard();
      } catch (err) {
        $("loginError").textContent = err.message;
        $("loginError").hidden = false;
      } finally {
        btn.disabled = false;
      }
    });
  
    /* ---------- Tabs ---------- */
    const TABS = ["overview", "doctors", "patients", "appointments"];
    document.querySelectorAll(".tab").forEach((t) =>
      t.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", String(x === t)));
        TABS.forEach((n) => ($("panel-" + n).hidden = n !== t.dataset.tab));
        $("pageError").hidden = true;
        if (t.dataset.tab === "overview") loadStats();
        if (t.dataset.tab === "doctors") loadDoctors();
        if (t.dataset.tab === "patients") loadPatients();
        if (t.dataset.tab === "appointments") loadAppointments();
      })
    );
  
    /* ---------- Overview ---------- */
    function stat(value, label, note) {
      const d = el("div", "stat");
      d.append(el("strong", "", String(value)), el("span", "", label));
      if (note) d.append(el("small", "", note));
      return d;
    }
  
    async function loadStats() {
      try {
        const s = await request("/admin/stats");
        const a = s.appointments || {};
        const total = a.total || 0;
        $("stats").replaceChildren(
          stat(s.doctors, "Doctors"),
          stat(s.pendingDoctors, "Doctors waiting for approval"),
          stat(s.patients, "Patients"),
          stat(total, "Bookings", (a.pending || 0) + " waiting, " + (a.confirmed || 0) + " confirmed, " + (a.completed || 0) + " completed"),
          stat(naira(s.revenue.total), "Money received", s.revenue.count + " paid bookings, before Paystack fees"),
          stat(s.messages, "Chat messages sent"),
          stat(s.newToday, "Signups today"),
          stat(s.apptsToday, "Bookings today")
        );
        $("waitingCount").textContent = s.pendingDoctors;
        $("waitingCount").hidden = s.pendingDoctors === 0;
  
        $("recentUsers").replaceChildren();
        if (!s.recentUsers.length) $("recentUsers").append(el("li", "", "No signups yet."));
        s.recentUsers.forEach((u) => {
          const li = el("li");
          li.append(el("span", "", u.name + " (" + u.role + ")"), el("time", "", fmtDate(u.createdAt)));
          $("recentUsers").append(li);
        });
  
        $("recentPaid").replaceChildren();
        if (!s.recentPayments.length) $("recentPaid").append(el("li", "", "No payments yet."));
        s.recentPayments.forEach((p) => {
          const li = el("li");
          li.append(el("span", "", naira(p.fee) + " from " + (p.patient ? p.patient.name : "patient") + " to " + (p.doctor ? p.doctor.name : "doctor")), el("time", "", fmtDate(p.paidAt)));
          $("recentPaid").append(li);
        });
      } catch (e) {
        fail(e);
      }
    }
  
    /* ---------- Doctors ---------- */
    const DOC_BADGE = {
      pending: ["pending", "Waiting for approval"],
      approved: ["confirmed", "Approved"],
      rejected: ["declined", "Not approved"],
    };
  
    async function setStatus(id, status, name) {
      if (status === "rejected" && !confirm("Do not approve " + name + "? They will not be able to use the app, and patients cannot sign up with their code.")) return;
      try {
        await request("/admin/doctors/" + id, { method: "PATCH", body: { status } });
        await loadDoctors();
        loadStats();
      } catch (e) {
        fail(e);
      }
    }
  
    function renderDoctors() {
      const waiting = doctors.filter((d) => d.approvalStatus === "pending").length;
      $("waitingCount").textContent = waiting;
      $("waitingCount").hidden = waiting === 0;
  
      const shown = doctors.filter((d) => filter === "all" || d.approvalStatus === filter);
      $("doctorsList").replaceChildren();
      $("doctorsEmpty").textContent = filter === "pending" ? "No doctors waiting for approval." : "No doctors here yet.";
      $("doctorsEmpty").hidden = shown.length > 0;
  
      shown.forEach((d) => {
        const li = el("li", "appt");
        const left = el("div");
        left.append(el("strong", "", d.name));
        left.append(el("p", "who-appt", (d.hospital || "No hospital") + " - MDCN " + (d.mdcnNumber || "not given")));
        left.append(el("p", "reason", d.email + (d.phone ? " - " + d.phone : "")));
        left.append(el("p", "reason", "Code " + d.doctorCode + " - " + d.patients + " patients - Fee " + naira(d.consultationFee) + " - Joined " + fmtDay(d.createdAt)));
  
        const actions = el("div", "appt-actions");
        const button = (label, status, ghost) => {
          const b = el("button", "btn btn-sm" + (ghost ? " ghost" : ""), label);
          b.type = "button";
          b.addEventListener("click", () => setStatus(d.id, status, d.name));
          actions.append(b);
        };
        if (d.approvalStatus === "pending") { button("Approve", "approved"); button("Reject", "rejected", true); }
        else if (d.approvalStatus === "approved") button("Suspend", "rejected", true);
        else button("Approve again", "approved");
        left.append(actions);
  
        const [cls, label] = DOC_BADGE[d.approvalStatus] || DOC_BADGE.approved;
        li.append(left, el("span", "badge " + cls, label));
        $("doctorsList").append(li);
      });
    }
  
    async function loadDoctors() {
      try {
        doctors = await request("/admin/doctors");
        renderDoctors();
      } catch (e) {
        fail(e);
      }
    }
  
    document.querySelectorAll(".chip").forEach((c) =>
      c.addEventListener("click", () => {
        filter = c.dataset.filter;
        document.querySelectorAll(".chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
        renderDoctors();
      })
    );
  
    /* ---------- Patients ---------- */
    async function loadPatients() {
      try {
        const list = await request("/admin/patients");
        $("patientsList").replaceChildren();
        $("patientsEmpty").hidden = list.length > 0;
        list.forEach((p) => {
          const li = el("li", "appt");
          const left = el("div");
          left.append(el("strong", "", p.name));
          left.append(el("p", "who-appt", p.email + (p.phone ? " - " + p.phone : "")));
          left.append(el("p", "reason", "Doctor: " + (p.doctor ? p.doctor.name : "none") + " - Joined " + fmtDay(p.createdAt)));
          li.append(left);
          $("patientsList").append(li);
        });
      } catch (e) {
        fail(e);
      }
    }
  
    /* ---------- Bookings ---------- */
    const STATUS = { pending: "Waiting", confirmed: "Confirmed", declined: "Declined", completed: "Completed" };
  
    async function loadAppointments() {
      try {
        const list = await request("/admin/appointments");
        $("apptList").replaceChildren();
        $("apptEmpty").hidden = list.length > 0;
        list.forEach((a) => {
          const li = el("li", "appt");
          const left = el("div");
          left.append(el("strong", "", fmtDate(a.date)));
          left.append(el("p", "who-appt", (a.patient ? a.patient.name : "Patient") + " with " + (a.doctor ? a.doctor.name : "doctor")));
          const pay = a.paymentStatus === "paid" ? "Paid " + naira(a.fee) : a.paymentStatus === "unpaid" ? "Not paid (" + naira(a.fee) + ")" : "Free";
          left.append(el("p", "reason", pay));
          const status = a.status in STATUS ? a.status : "pending";
          li.append(left, el("span", "badge " + status, STATUS[status]));
          $("apptList").append(li);
        });
      } catch (e) {
        fail(e);
      }
    }
  
    /* ---------- Start ---------- */
    const user = getUser();
    if (user && user.role === "admin" && store.get("token")) showDashboard();
    else showLogin();
  })();
  