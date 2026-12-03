(function () {
    const user = requireRole("patient");
    if (!user) return;
  
    const $ = (id) => document.getElementById(id);
    let me = null;
  
    $("who").textContent = user.name;
    $("logout").addEventListener("click", logout);
  
    /* ---------- Tabs ---------- */
    function showTab(name) {
      document.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", String(x.dataset.tab === name)));
      $("panel-chat").hidden = name !== "chat";
      $("panel-appointments").hidden = name !== "appointments";
    }
    document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));
  
    /* ---------- Chat ---------- */
    const seen = new Set();
    function addMessage(m) {
      if (seen.has(m._id)) return;
      seen.add(m._id);
      $("empty").hidden = true;
      const mine = m.sender === me.id;
      const bubble = el("div", "bubble " + (mine ? "mine" : "theirs"));
      bubble.append(document.createTextNode(m.text));
      bubble.append(el("time", "", fmtTime(m.createdAt)));
      $("msgs").append(bubble);
      $("msgs").scrollTop = $("msgs").scrollHeight;
    }
  
    function startChat() {
      request("/messages").then((list) => list.forEach(addMessage)).catch((e) => showPageError(e.message));
  
      const socket = io({ auth: { token: store.get("token") } });
      socket.on("connect", () => {
        $("status").textContent = "Connected";
        $("status").classList.add("on");
        $("sendBtn").disabled = false;
        socket.emit("join", {});
      });
      socket.on("disconnect", () => {
        $("status").textContent = "Connecting...";
        $("status").classList.remove("on");
        $("sendBtn").disabled = true;
      });
      socket.on("connect_error", (err) => {
        if (err.message === "Unauthorized") logout();
      });
      socket.on("message", addMessage);
  
      $("msgForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = $("msgInput").value.trim();
        if (!text) return;
        socket.emit("message", { text });
        $("msgInput").value = "";
      });
    }
  
    /* ---------- Appointments ---------- */
    const STATUS = {
      pending: "Waiting for doctor",
      confirmed: "Confirmed",
      declined: "Declined",
      completed: "Completed",
    };
  
    function nowLocal() {
      const d = new Date();
      d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      return d.toISOString().slice(0, 16);
    }
    $("apptDate").min = nowLocal();
  
    async function loadAppointments() {
      const list = await request("/appointments");
      $("apptList").replaceChildren();
      $("apptEmpty").hidden = list.length > 0;
      list.forEach((a) => {
        const li = el("li", "appt");
        const left = el("div");
        left.append(el("strong", "", fmtDate(a.date)));
        if (a.reason) left.append(el("p", "reason", a.reason));
        if (a.paymentStatus === "paid") left.append(el("p", "reason", "Paid " + naira(a.fee)));
        if (a.paymentStatus === "unpaid" && a.status !== "declined" && a.status !== "completed") {
          left.append(el("p", "reason", "Fee: " + naira(a.fee) + ". Pay to get your appointment confirmed."));
          const pay = el("button", "btn btn-sm", "Pay " + naira(a.fee));
          pay.type = "button";
          pay.addEventListener("click", () => payNow(a._id, pay));
          const row = el("div", "appt-actions");
          row.append(pay);
          left.append(row);
        }
        const status = a.status in STATUS ? a.status : "pending";
        li.append(left, el("span", "badge " + status, STATUS[status]));
        $("apptList").append(li);
      });
    }
  
    $("apptForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("apptError").hidden = true;
      $("apptDone").hidden = true;
      const btn = $("apptBtn");
      btn.disabled = true;
      btn.textContent = "Sending...";
      try {
        await request("/appointments", {
          method: "POST",
          body: { date: new Date($("apptDate").value).toISOString(), reason: $("apptReason").value },
        });
        $("apptForm").reset();
        $("apptDone").textContent = "Appointment requested. Your doctor will confirm it.";
        $("apptDone").hidden = false;
        await loadAppointments();
      } catch (err) {
        $("apptError").textContent = err.message;
        $("apptError").hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = "Request appointment";
      }
    });
  
    function showPageError(msg) {
      $("pageError").textContent = msg;
      $("pageError").hidden = false;
    }
  
    /* ---------- Payments ---------- */
    async function payNow(id, btn) {
      btn.disabled = true;
      btn.textContent = "Opening payment...";
      try {
        const { authorizationUrl } = await request("/payments/initialize", { method: "POST", body: { appointmentId: id } });
        location.href = authorizationUrl; // Paystack payment page
      } catch (e) {
        showPageError(e.message);
        btn.disabled = false;
        btn.textContent = "Try again";
      }
    }
  
    // Paystack sends the patient back here with ?reference=... in the address
    async function verifyReturn() {
      const params = new URLSearchParams(location.search);
      const ref = params.get("reference") || params.get("trxref");
      if (!ref) return;
      history.replaceState(null, "", location.pathname);
      showTab("appointments");
      try {
        const r = await request("/payments/verify", { method: "POST", body: { reference: ref } });
        $("pageNotice").textContent = r.paid
          ? "Payment received. Your doctor will confirm your appointment."
          : "We have not received your payment yet. If you were charged, refresh this page in a minute.";
        $("pageNotice").hidden = false;
        await loadAppointments();
      } catch (e) {
        showPageError(e.message);
      }
    }
  
    /* ---------- Start ---------- */
    request("/me")
      .then((data) => {
        me = data;
        const d = me.doctor;
        $("where").textContent = d ? d.name + (d.hospital ? ", " + d.hospital : "") : "No doctor linked";
        if (d) $("chatDoctor").textContent = d.name;
        $("feeNote").textContent = d && d.consultationFee > 0
          ? "Consultation fee: " + naira(d.consultationFee) + ". You pay after booking, and your doctor confirms once it is paid."
          : "";
        startChat();
        loadAppointments().then(verifyReturn).catch((e) => showPageError(e.message));
      })
      .catch((e) => {
        if (e.status === 401) logout();
        else showPageError(e.message);
      });
  })();
  