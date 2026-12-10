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
    showPushPrompt();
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
  const TABS = ["overview", "doctors", "patients", "appointments", "reports"];
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", String(x === t)));
      TABS.forEach((n) => ($("panel-" + n).hidden = n !== t.dataset.tab));
      $("pageError").hidden = true;
      if (t.dataset.tab === "overview") loadStats();
      if (t.dataset.tab === "reports") loadReports();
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
      $("reportCount").textContent = s.reportsNew;
      $("reportCount").hidden = !s.reportsNew;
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

  document.querySelectorAll("#panel-doctors .chip").forEach((c) =>
    c.addEventListener("click", () => {
      filter = c.dataset.filter;
      document.querySelectorAll("#panel-doctors .chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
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

  /* ---------- Reports ---------- */
  let reports = [];
  let reportFilter = "new";
  const REASONS = {
    money_outside_app: "Asked for money outside the app",
    inappropriate_behaviour: "Inappropriate or abusive behaviour",
    fake_identity: "Not who they say they are",
    harmful_advice: "Dangerous medical advice",
    other: "Something else",
  };
  const R_BADGE = { new: ["pending", "New"], reviewing: ["confirmed", "Reviewing"], resolved: ["completed", "Resolved"] };

  async function updateReport(id, body) {
    try {
      await request("/admin/reports/" + id, { method: "PATCH", body });
      await loadReports();
      loadStats();
    } catch (e) { fail(e); }
  }

  async function suspendDoctor(r) {
    const name = r.reported ? r.reported.name : "this doctor";
    if (!confirm("Suspend " + name + "? They will not be able to use the app, and patients cannot sign up with their code.")) return;
    try {
      await request("/admin/doctors/" + r.reported._id, { method: "PATCH", body: { status: "rejected" } });
      await updateReport(r.id, { status: "reviewing", adminNote: (r.adminNote ? r.adminNote + " | " : "") + "Doctor suspended" });
    } catch (e) { fail(e); }
  }

  function renderReports() {
    const fresh = reports.filter((r) => r.status === "new").length;
    $("reportCount").textContent = fresh;
    $("reportCount").hidden = fresh === 0;
    const shown = reports.filter((r) => reportFilter === "all" || r.status === reportFilter);
    $("reportsList").replaceChildren();
    $("reportsEmpty").hidden = shown.length > 0;

    shown.forEach((r) => {
      const li = el("li", "appt");
      const left = el("div");
      const who = r.reporter ? r.reporter.name + " (" + r.reporter.role + ")" : "Someone";
      const target = r.reported ? r.reported.name + " (" + r.reportedRole + ")" : "a user";
      left.append(el("strong", "", REASONS[r.reason] || r.reason));
      left.append(el("p", "who-appt", who + " reported " + target));
      left.append(el("p", "reason", r.details));
      left.append(el("p", "reason", "Reported " + fmtDate(r.createdAt) + (r.reported && r.reported.phone ? " - their phone: " + r.reported.phone : "")));
      if (r.adminNote) left.append(el("p", "reason", "Your note: " + r.adminNote));

      if (r.includeChat && r.chat && r.chat.length) {
        const box = el("div", "report-chat");
        box.hidden = true;
        r.chat.forEach((m) => {
          const p = el("p");
          p.append(el("b", "", m.from + ": "), document.createTextNode(m.text));
          box.append(p);
        });
        const view = el("button", "link-btn", "Show the chat the reporter included");
        view.type = "button";
        view.addEventListener("click", () => { box.hidden = !box.hidden; });
        left.append(view, box);
      } else {
        left.append(el("p", "reason", "The reporter did not include the chat."));
      }

      const actions = el("div", "appt-actions");
      const add = (label, fn, ghost) => {
        const b = el("button", "btn btn-sm" + (ghost ? " ghost" : ""), label);
        b.type = "button";
        b.addEventListener("click", fn);
        actions.append(b);
      };
      if (r.status === "new") add("Start review", () => updateReport(r.id, { status: "reviewing" }));
      if (r.status === "reviewing") add("Mark resolved", () => updateReport(r.id, { status: "resolved" }));
      if (r.status === "resolved") add("Reopen", () => updateReport(r.id, { status: "new" }));
      add("Add note", () => {
        const note = prompt("Note for your records:", r.adminNote || "");
        if (note !== null) updateReport(r.id, { adminNote: note });
      });
      if (r.reportedRole === "doctor" && r.reported) add("Suspend doctor", () => suspendDoctor(r), true);
      left.append(actions);

      const [cls, label] = R_BADGE[r.status] || R_BADGE.new;
      li.append(left, el("span", "badge " + cls, label));
      $("reportsList").append(li);
    });
  }

  async function loadReports() {
    try {
      reports = await request("/admin/reports");
      renderReports();
    } catch (e) { fail(e); }
  }

  document.querySelectorAll("#panel-reports .chip").forEach((c) =>
    c.addEventListener("click", () => {
      reportFilter = c.dataset.rfilter;
      document.querySelectorAll("#panel-reports .chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
      renderReports();
    })
  );

  /* ---------- Start ---------- */
  const user = getUser();
  if (user && user.role === "admin" && store.get("token")) showDashboard();
  else showLogin();
})();
