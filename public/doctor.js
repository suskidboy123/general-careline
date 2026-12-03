(function () {
    const user = requireRole("doctor");
    if (!user) return;
  
    const $ = (id) => document.getElementById(id);
    let patients = [];
    let current = null;       // patient whose chat is open
    let seen = new Set();     // message ids already on screen
    const unread = {};        // patientId -> number of new messages
    let appointments = [];
    let filter = "pending";
    let socket = null;
  
    $("who").textContent = user.name;
    $("logout").addEventListener("click", logout);
    $("code").textContent = user.doctorCode || "";
    $("copy").addEventListener("click", (e) => copyText(user.doctorCode, e.target));
  
    function showPageError(msg) {
      $("pageError").textContent = msg;
      $("pageError").hidden = false;
    }
    function fail(e) {
      if (e.status === 401) logout();
      else showPageError(e.message);
    }
  
    /* ---------- Tabs ---------- */
    document.querySelectorAll(".tab").forEach((t) =>
      t.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", String(x === t)));
        ["patients", "appointments", "code"].forEach((name) => ($("panel-" + name).hidden = name !== t.dataset.tab));
        if (t.dataset.tab === "patients") loadPatients().catch(fail);
        if (t.dataset.tab === "appointments") loadAppointments().catch(fail);
      })
    );
  
    /* ---------- Patients ---------- */
    function updateUnreadTotal() {
      const total = Object.values(unread).reduce((a, b) => a + b, 0);
      $("unreadTotal").textContent = total;
      $("unreadTotal").hidden = total === 0;
    }
  
    function renderPatients() {
      $("plist").replaceChildren();
      $("pEmpty").hidden = patients.length > 0;
      patients.forEach((p) => {
        const li = el("li");
        const btn = el("button", "pitem" + (current && current._id === p._id ? " active" : ""));
        btn.type = "button";
        const info = el("span", "pinfo");
        info.append(el("strong", "", p.name), el("small", "", p.phone || p.email));
        btn.append(info);
        if (unread[p._id]) btn.append(el("span", "count", String(unread[p._id])));
        btn.addEventListener("click", () => openChat(p));
        li.append(btn);
        $("plist").append(li);
      });
      updateUnreadTotal();
    }
  
    async function loadPatients() {
      patients = await request("/patients");
      renderPatients();
    }
  
    /* ---------- Chat ---------- */
    function addMessage(m) {
      if (seen.has(m._id)) return;
      seen.add(m._id);
      $("empty").hidden = true;
      const mine = m.sender === user.id;
      const bubble = el("div", "bubble " + (mine ? "mine" : "theirs"));
      bubble.append(document.createTextNode(m.text));
      bubble.append(el("time", "", fmtTime(m.createdAt)));
      $("msgs").append(bubble);
      $("msgs").scrollTop = $("msgs").scrollHeight;
    }
  
    async function openChat(p) {
      current = p;
      unread[p._id] = 0;
      seen = new Set();
      $("msgs").querySelectorAll(".bubble").forEach((n) => n.remove());
      $("empty").hidden = false;
      $("chatName").textContent = p.name;
      $("chatPhone").textContent = p.phone || p.email;
      $("chatEmpty").hidden = true;
      $("chatBox").hidden = false;
      $("split").classList.add("chat-open");
      renderPatients();
      try {
        const list = await request("/messages?patientId=" + encodeURIComponent(p._id));
        if (current === p) list.forEach(addMessage); // ignore if doctor already switched patient
      } catch (e) {
        fail(e);
      }
      $("msgInput").focus();
    }
  
    $("backBtn").addEventListener("click", () => {
      $("split").classList.remove("chat-open");
      current = null;
      $("chatBox").hidden = true;
      $("chatEmpty").hidden = false;
      renderPatients();
    });
  
    function startSocket() {
      socket = io({ auth: { token: store.get("token") } });
      socket.on("connect", () => {
        $("status").textContent = "Connected";
        $("status").classList.add("on");
        $("sendBtn").disabled = false;
      });
      socket.on("disconnect", () => {
        $("status").textContent = "Connecting...";
        $("status").classList.remove("on");
        $("sendBtn").disabled = true;
      });
      socket.on("connect_error", (err) => {
        if (err.message === "Unauthorized") logout();
      });
      socket.on("message", (m) => {
        if (current && m.patient === current._id) {
          addMessage(m);
        } else if (m.sender !== user.id) {
          unread[m.patient] = (unread[m.patient] || 0) + 1;
          if (!patients.some((p) => p._id === m.patient)) loadPatients().catch(fail);
          else renderPatients();
        }
      });
    }
  
    $("msgForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const text = $("msgInput").value.trim();
      if (!text || !current || !socket) return;
      socket.emit("message", { patientId: current._id, text });
      $("msgInput").value = "";
    });
  
    /* ---------- Appointments ---------- */
    const STATUS = {
      pending: "Waiting for you",
      confirmed: "Confirmed",
      declined: "Declined",
      completed: "Completed",
    };
    const EMPTY_TEXT = {
      pending: "No appointment requests waiting for you.",
      confirmed: "No confirmed appointments.",
      all: "No appointments yet.",
    };
  
    async function setStatus(id, status) {
      try {
        await request("/appointments/" + id, { method: "PATCH", body: { status } });
        await loadAppointments();
      } catch (e) {
        fail(e);
      }
    }
  
    function actionButton(label, appt, status, ghost) {
      const b = el("button", "btn btn-sm" + (ghost ? " ghost" : ""), label);
      b.type = "button";
      b.addEventListener("click", () => setStatus(appt._id, status));
      return b;
    }
  
    function renderAppointments() {
      const pending = appointments.filter((a) => a.status === "pending").length;
      $("pendingCount").textContent = pending;
      $("pendingCount").hidden = pending === 0;
  
      const shown = appointments.filter((a) => filter === "all" || a.status === filter);
      $("apptList").replaceChildren();
      $("apptEmpty").textContent = EMPTY_TEXT[filter];
      $("apptEmpty").hidden = shown.length > 0;
  
      shown.forEach((a) => {
        const li = el("li", "appt");
        const left = el("div");
        left.append(el("strong", "", fmtDate(a.date)));
        const p = a.patient || {};
        left.append(el("p", "who-appt", (p.name || "Patient") + (p.phone ? " - " + p.phone : "")));
        if (a.reason) left.append(el("p", "reason", a.reason));
  
        const payText = a.paymentStatus === "paid" ? "Paid " + naira(a.fee)
          : a.paymentStatus === "unpaid" ? "Not paid yet (" + naira(a.fee) + ")"
          : "Free consultation";
        left.append(el("p", "reason", payText));
  
        const actions = el("div", "appt-actions");
        if (a.status === "pending") {
          if (a.paymentStatus !== "unpaid") actions.append(actionButton("Confirm", a, "confirmed")); // wait for payment first
          actions.append(actionButton("Decline", a, "declined", true));
        } else if (a.status === "confirmed") {
          actions.append(actionButton("Mark completed", a, "completed"), actionButton("Cancel", a, "declined", true));
        }
        if (actions.children.length) left.append(actions);
  
        const status = a.status in STATUS ? a.status : "pending";
        li.append(left, el("span", "badge " + status, STATUS[status]));
        $("apptList").append(li);
      });
    }
  
    async function loadAppointments() {
      appointments = await request("/appointments");
      renderAppointments();
    }
  
    document.querySelectorAll(".chip").forEach((c) =>
      c.addEventListener("click", () => {
        filter = c.dataset.filter;
        document.querySelectorAll(".chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
        renderAppointments();
      })
    );
  
    /* ---------- Consultation fee ---------- */
    $("feeForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("feeError").hidden = true;
      $("feeDone").hidden = true;
      try {
        const r = await request("/doctor/fee", { method: "PATCH", body: { fee: Number($("feeInput").value) } });
        $("feeDone").textContent = r.fee > 0
          ? "Saved. New bookings will cost " + naira(r.fee) + "."
          : "Saved. New bookings are free.";
        $("feeDone").hidden = false;
      } catch (err) {
        $("feeError").textContent = err.message;
        $("feeError").hidden = false;
      }
    });
    function showNotApproved(status) {
      $("mainArea").hidden = true;
      $("pendingBox").hidden = false;
      if (status === "rejected") {
        $("pendingTitle").textContent = "Your account was not approved";
        $("pendingText").textContent = "We could not approve this account. Please contact support if you think this is a mistake.";
      } else {
        $("pendingTitle").textContent = "Your account is waiting for approval";
        $("pendingText").textContent = "We are checking your MDCN number. Once you are approved you will get your doctor code and can start taking patients. Sign in again later to check.";
      }
    }
  
    /* ---------- Start ---------- */
    request("/me")
      .then((m) => {
        if (m.approvalStatus !== "approved") return showNotApproved(m.approvalStatus);
        user.doctorCode = m.doctorCode;
        $("code").textContent = m.doctorCode || "";
        $("feeInput").value = m.consultationFee || 0;
        loadPatients().catch(fail);
        loadAppointments().catch(fail);
        startSocket();
      })
      .catch(fail);
  })();
  