// npm i express mongoose bcryptjs jsonwebtoken cors dotenv socket.io
// .env: MONGO_URI=...  JWT_SECRET=long-random-string  PORT=5000
require("dotenv").config();
require("node:dns").setServers(["8.8.8.8", "1.1.1.1"]);
const express = require("express");
const http = require("http");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const mongoose = require("mongoose");
const { Server } = require("socket.io");

process.on("unhandledRejection", (e) => console.error("Unhandled error:", e)); // keeps the server alive if one request fails
const app = express();
app.use(cors());
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } })); // rawBody is needed to check Paystack webhooks
app.use(express.static(require("path").join(__dirname, "public"))); // serves the frontend
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

/* ---------- MODELS ---------- */
const userSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ["doctor", "patient", "admin"], required: true },
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    phone: String,
    password: { type: String, required: true },
    // doctor only
    doctorCode: { type: String, unique: true, sparse: true },
    mdcnNumber: String, // Nigerian medical licence number
    hospital: String,
    consultationFee: { type: Number, default: 0 }, // naira per appointment, 0 = free
    approvalStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved" }, // doctors start as "pending"
    // patient only: the ONE doctor this patient is linked to
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
const User = mongoose.model("User", userSchema);

const Appointment = mongoose.model(
  "Appointment",
  new mongoose.Schema(
    {
      patient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      doctor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      date: { type: Date, required: true },
      reason: String,
      status: { type: String, enum: ["pending", "confirmed", "declined", "completed"], default: "pending" },
      fee: { type: Number, default: 0 }, // naira, copied from the doctor at booking time
      paymentStatus: { type: String, enum: ["free", "unpaid", "paid"], default: "free" },
      paymentRefs: [String],
      paidAt: Date,
    },
    { timestamps: true }
  )
);

const Message = mongoose.model(
  "Message",
  new mongoose.Schema(
    {
      patient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      doctor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      text: { type: String, required: true },
    },
    { timestamps: true }
  )
);

/* ---------- HELPERS ---------- */
const sign = (u) => jwt.sign({ id: u._id, role: u.role }, process.env.JWT_SECRET, { expiresIn: "7d" });

// What we send back about a user. A doctor who is not approved gets no code yet.
const publicUser = (u) => {
  const out = { id: u._id, name: u.name, role: u.role };
  if (u.role === "doctor") {
    out.approvalStatus = u.approvalStatus || "approved";
    if (out.approvalStatus === "approved") out.doctorCode = u.doctorCode;
  }
  return out;
};

const makeDoctorCode = async () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no confusing 0/O/1/I
  for (;;) {
    let c = "DR-";
    for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
    if (!(await User.exists({ doctorCode: c }))) return c;
  }
};

const auth = (roles = [], { allowUnapproved = false } = {}) => async (req, res, next) => {
  try {
    const token = (req.headers.authorization || "").replace("Bearer ", "");
    const { id } = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(id).select("-password");
    if (!user) return res.status(401).json({ message: "Unauthorized" });
    if (roles.length && !roles.includes(user.role)) return res.status(403).json({ message: "Forbidden" });
    if (user.role === "doctor" && ["pending", "rejected"].includes(user.approvalStatus) && !allowUnapproved)
      return res.status(403).json({ message: "Your account is waiting for approval", code: "NOT_APPROVED" });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: "Invalid or expired token" });
  }
};

/* ---------- AUTH ---------- */
// Doctor signs up -> system generates their code
app.post("/api/auth/doctor/register", async (req, res) => {
  try {
    const { name, email, phone, password, mdcnNumber, hospital } = req.body;
    if (await User.exists({ email: email.toLowerCase() })) return res.status(400).json({ message: "Email already used" });
    const doctor = await User.create({
      role: "doctor", name, email, phone, mdcnNumber, hospital, approvalStatus: "pending",
      password: await bcrypt.hash(password, 12),
      doctorCode: await makeDoctorCode(),
    });
    res.status(201).json({ token: sign(doctor), user: publicUser(doctor) });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// Patient signs up WITH a doctor code -> locked to that doctor
app.post("/api/auth/patient/register", async (req, res) => {
  try {
    const { name, email, phone, password, doctorCode } = req.body;
    const doctor = await User.findOne({
      role: "doctor", approvalStatus: { $nin: ["pending", "rejected"] }, // only approved doctors can take patients
      doctorCode: (doctorCode || "").trim().toUpperCase(),
    });
    if (!doctor) return res.status(400).json({ message: "Invalid doctor code" });
    if (await User.exists({ email: email.toLowerCase() })) return res.status(400).json({ message: "Email already used" });
    const patient = await User.create({
      role: "patient", name, email, phone, doctor: doctor._id,
      password: await bcrypt.hash(password, 12),
    });
    res.status(201).json({
      token: sign(patient),
      user: { id: patient._id, name, role: "patient", doctor: { id: doctor._id, name: doctor.name, hospital: doctor.hospital } },
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// One login route; "role" must match so patient can't use the doctor login
app.post("/api/auth/login", async (req, res) => {
  const { email, password, role } = req.body;
  const user = await User.findOne({ email: (email || "").toLowerCase(), role });
  if (!user || !(await bcrypt.compare(password, user.password)))
    return res.status(400).json({ message: "Wrong email or password" });
  res.json({ token: sign(user), user: publicUser(user) });
});

// Who am I? Used by the app on load (patients also get their linked doctor and that doctor's fee)
app.get("/api/me", auth([], { allowUnapproved: true }), async (req, res) => {
  const u = await User.findById(req.user._id).select("-password").populate("doctor", "name hospital consultationFee");
  res.json({
    ...publicUser(u), consultationFee: u.consultationFee || 0,
    doctor: u.doctor
      ? { id: u.doctor._id, name: u.doctor.name, hospital: u.doctor.hospital, consultationFee: u.doctor.consultationFee || 0 }
      : null,
  });
});

/* ---------- APPOINTMENTS ---------- */
// Patient books ONLY with their own doctor (doctor comes from DB, never from the request)
app.post("/api/appointments", auth(["patient"]), async (req, res) => {
  const date = new Date(req.body.date);
  if (isNaN(date) || date < new Date()) return res.status(400).json({ message: "Choose a future date" });
  const doctor = await User.findById(req.user.doctor).select("consultationFee");
  const fee = (doctor && doctor.consultationFee) || 0;
  const appt = await Appointment.create({
    patient: req.user._id, doctor: req.user.doctor, date, reason: req.body.reason,
    fee, paymentStatus: fee > 0 ? "unpaid" : "free",
  });
  res.status(201).json(appt);
});

app.get("/api/appointments", auth(), async (req, res) => {
  const filter = req.user.role === "doctor" ? { doctor: req.user._id } : { patient: req.user._id };
  res.json(await Appointment.find(filter).select("-paymentRefs").populate("patient doctor", "name phone hospital").sort({ date: 1 }));
});

// Doctor confirms / declines / completes
app.patch("/api/appointments/:id", auth(["doctor"]), async (req, res) => {
  const { status } = req.body;
  if (!["confirmed", "declined", "completed"].includes(status)) return res.status(400).json({ message: "Invalid status" });
  const appt = await Appointment.findOne({ _id: req.params.id, doctor: req.user._id });
  if (!appt) return res.status(404).json({ message: "Not found" });
  if (status === "confirmed" && appt.paymentStatus === "unpaid")
    return res.status(400).json({ message: "The patient has not paid yet" });
  // If you decline a PAID appointment, refund the patient from your Paystack dashboard.
  appt.status = status;
  await appt.save();
  res.json(appt);
});

/* ---------- DOCTOR FEE ---------- */
app.patch("/api/doctor/fee", auth(["doctor"]), async (req, res) => {
  const fee = Number(req.body.fee);
  if (!Number.isInteger(fee) || fee < 0 || fee > 1000000)
    return res.status(400).json({ message: "Enter a fee between 0 and 1,000,000 naira" });
  await User.updateOne({ _id: req.user._id }, { consultationFee: fee });
  res.json({ fee });
});

/* ---------- PAYMENTS (Paystack) ---------- */
// .env: PAYSTACK_SECRET_KEY=sk_test_...   APP_URL=http://localhost:5000   (Node 18+ for fetch)
const paystack = async (path, options = {}) => {
  const res = await fetch("https://api.paystack.co" + path, {
    ...options,
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.status) throw new Error(data.message || "Payment provider error");
  return data.data;
};

// Asks Paystack if the payment really succeeded, then marks the appointment paid. Safe to call twice.
async function settlePayment(reference) {
  const appt = await Appointment.findOne({ paymentRefs: reference });
  if (!appt) return null;
  if (appt.paymentStatus === "paid") return appt;
  const tx = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  if (tx.status === "success" && tx.currency === "NGN" && tx.amount === appt.fee * 100) {
    appt.paymentStatus = "paid";
    appt.paidAt = new Date();
    await appt.save();
  }
  return appt;
}

// Patient starts a payment -> we return the Paystack page to send them to
app.post("/api/payments/initialize", auth(["patient"]), async (req, res) => {
  try {
    const appt = await Appointment.findOne({ _id: req.body.appointmentId, patient: req.user._id });
    if (!appt) return res.status(404).json({ message: "Appointment not found" });
    if (appt.paymentStatus !== "unpaid") return res.status(400).json({ message: "Nothing to pay for this appointment" });
    if (appt.status === "declined" || appt.status === "completed")
      return res.status(400).json({ message: "This appointment is closed" });
    const reference = `apt_${appt._id}_${Date.now()}`;
    const tx = await paystack("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify({
        email: req.user.email, amount: appt.fee * 100, currency: "NGN", reference,
        callback_url: `${process.env.APP_URL}/patient.html`,
        metadata: { appointmentId: String(appt._id) },
      }),
    });
    appt.paymentRefs.push(reference);
    await appt.save();
    res.json({ authorizationUrl: tx.authorization_url });
  } catch (e) {
    res.status(502).json({ message: e.message });
  }
});

// Patient comes back from Paystack -> we confirm with Paystack before trusting it
app.post("/api/payments/verify", auth(["patient"]), async (req, res) => {
  try {
    const mine = await Appointment.exists({ paymentRefs: req.body.reference, patient: req.user._id });
    if (!mine) return res.status(404).json({ message: "Payment not found" });
    const appt = await settlePayment(req.body.reference);
    res.json({ paid: appt.paymentStatus === "paid" });
  } catch (e) {
    res.status(502).json({ message: e.message });
  }
});

// Paystack tells us directly (backup in case the patient closes the page after paying)
app.post("/api/payments/webhook", async (req, res) => {
  const hash = crypto.createHmac("sha512", process.env.PAYSTACK_SECRET_KEY || "").update(req.rawBody || "").digest("hex");
  if (hash !== req.headers["x-paystack-signature"]) return res.sendStatus(401);
  res.sendStatus(200);
  if (req.body.event === "charge.success") settlePayment(req.body.data.reference).catch(console.error);
});

/* ---------- ADMIN (owner dashboard) ---------- */
// There is NO route here that returns chat messages. Chats stay private between patient and doctor.
const admin = auth(["admin"]);
const safe = (fn) => (req, res) => fn(req, res).catch((e) => res.status(500).json({ message: e.message }));

app.get("/api/admin/stats", admin, safe(async (req, res) => {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const people = { $in: ["doctor", "patient"] };
  const [doctors, pendingDoctors, patients, messages, byStatus, revenue, newToday, apptsToday, recentUsers, recentPayments] =
    await Promise.all([
      User.countDocuments({ role: "doctor" }),
      User.countDocuments({ role: "doctor", approvalStatus: "pending" }),
      User.countDocuments({ role: "patient" }),
      Message.countDocuments(), // only a count, never the content
      Appointment.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
      Appointment.aggregate([{ $match: { paymentStatus: "paid" } }, { $group: { _id: null, total: { $sum: "$fee" }, n: { $sum: 1 } } }]),
      User.countDocuments({ role: people, createdAt: { $gte: startOfDay } }),
      Appointment.countDocuments({ createdAt: { $gte: startOfDay } }),
      User.find({ role: people }).sort({ createdAt: -1 }).limit(8).select("name role createdAt"),
      Appointment.find({ paymentStatus: "paid" }).sort({ paidAt: -1 }).limit(8).select("fee paidAt patient doctor").populate("patient doctor", "name"),
    ]);
  const st = Object.fromEntries(byStatus.map((x) => [x._id, x.n]));
  res.json({
    doctors, pendingDoctors, patients, messages, newToday, apptsToday,
    appointments: {
      total: Object.values(st).reduce((a, b) => a + b, 0),
      pending: st.pending || 0, confirmed: st.confirmed || 0, completed: st.completed || 0, declined: st.declined || 0,
    },
    revenue: { total: revenue[0] ? revenue[0].total : 0, count: revenue[0] ? revenue[0].n : 0 },
    recentUsers, recentPayments,
  });
}));

app.get("/api/admin/doctors", admin, safe(async (req, res) => {
  const [doctors, counts] = await Promise.all([
    User.find({ role: "doctor" }).select("-password").sort({ createdAt: -1 }),
    User.aggregate([{ $match: { role: "patient" } }, { $group: { _id: "$doctor", n: { $sum: 1 } } }]),
  ]);
  const patientCount = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
  res.json(doctors.map((d) => ({
    id: d._id, name: d.name, email: d.email, phone: d.phone, hospital: d.hospital, mdcnNumber: d.mdcnNumber,
    doctorCode: d.doctorCode, consultationFee: d.consultationFee || 0, approvalStatus: d.approvalStatus || "approved",
    createdAt: d.createdAt, patients: patientCount[String(d._id)] || 0,
  })));
}));

app.patch("/api/admin/doctors/:id", admin, safe(async (req, res) => {
  const { status } = req.body;
  if (!["approved", "rejected", "pending"].includes(status)) return res.status(400).json({ message: "Invalid status" });
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid id" });
  const d = await User.findOneAndUpdate({ _id: req.params.id, role: "doctor" }, { approvalStatus: status }, { new: true });
  if (!d) return res.status(404).json({ message: "Doctor not found" });
  res.json({ id: d._id, approvalStatus: d.approvalStatus });
}));

app.get("/api/admin/patients", admin, safe(async (req, res) => {
  res.json(await User.find({ role: "patient" }).select("name email phone createdAt doctor").populate("doctor", "name").sort({ createdAt: -1 }).limit(500));
}));

app.get("/api/admin/appointments", admin, safe(async (req, res) => {
  res.json(await Appointment.find().select("-paymentRefs").populate("patient doctor", "name").sort({ createdAt: -1 }).limit(300));
}));

/* ---------- CHAT (REST history + Socket.IO live) ---------- */
// Doctor lists their patients
app.get("/api/patients", auth(["doctor"]), async (req, res) => {
  res.json(await User.find({ role: "patient", doctor: req.user._id }).select("name phone email"));
});

const pairFor = (user, patientId) =>
  user.role === "patient" ? { patient: user._id, doctor: user.doctor }
  : { patient: patientId, doctor: user._id };

app.get("/api/messages", auth(), async (req, res) => {
  const pair = pairFor(req.user, req.query.patientId);
  const ok = await User.exists({ _id: pair.patient, doctor: pair.doctor });
  if (!ok) return res.status(403).json({ message: "Forbidden" });
  res.json(await Message.find(pair).sort({ createdAt: 1 }).limit(200));
});

io.use(async (socket, next) => {
  try {
    const { id } = jwt.verify(socket.handshake.auth.token, process.env.JWT_SECRET);
    socket.user = await User.findById(id).select("-password");
    if (!socket.user) throw new Error("no user");
    if (socket.user.role === "doctor" && ["pending", "rejected"].includes(socket.user.approvalStatus))
      return next(new Error("Not approved"));
    next();
  } catch {
    next(new Error("Unauthorized"));
  }
});

io.on("connection", (socket) => {
  const u = socket.user;
  if (u.role === "doctor") socket.join(`doctor:${u._id}`); // receives messages from all their patients
  // Patient joins room with their own doctor only; doctor joins a patient's room only if linked
  socket.on("join", async ({ patientId } = {}) => {
    const pair = pairFor(u, patientId);
    if (!(await User.exists({ _id: pair.patient, doctor: pair.doctor }))) return;
    socket.join(`chat:${pair.patient}:${pair.doctor}`);
  });
  socket.on("message", async ({ patientId, text } = {}) => {
    const pair = pairFor(u, patientId);
    if (!text || !(await User.exists({ _id: pair.patient, doctor: pair.doctor }))) return;
    const msg = await Message.create({ ...pair, sender: u._id, text: String(text).slice(0, 2000) });
    io.to(`chat:${pair.patient}:${pair.doctor}`).to(`doctor:${pair.doctor}`).emit("message", msg);
  });
});

/* ---------- START ---------- */
// .env: ADMIN_EMAIL=you@example.com   ADMIN_PASSWORD=a-long-password (10+ characters)
async function ensureAdmin() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return console.log("No ADMIN_EMAIL / ADMIN_PASSWORD in .env, so no admin account was created");
  if (ADMIN_PASSWORD.length < 10) return console.log("ADMIN_PASSWORD must be at least 10 characters");
  const existing = await User.findOne({ email: ADMIN_EMAIL.toLowerCase() });
if (existing) {
  if (existing.role === "admin" && !(await bcrypt.compare(ADMIN_PASSWORD, existing.password))) {
    existing.password = await bcrypt.hash(ADMIN_PASSWORD, 12);
    await existing.save();
    console.log("Admin password updated from .env");
  }
  return;
}
  await User.create({ role: "admin", name: "Admin", email: ADMIN_EMAIL, password: await bcrypt.hash(ADMIN_PASSWORD, 12) });
  console.log("Admin account created");
}

mongoose.connect(process.env.MONGO_URI).then(async () => {
  await ensureAdmin();
  server.listen(process.env.PORT || 5000, () => console.log("API running"));
});
