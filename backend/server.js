const express = require("express");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const cors = require("cors");
const { clerkMiddleware, getAuth } = require("@clerk/express");

dotenv.config();

const app = express();

// 1. Explicit CORS configuration to allow Authorization headers and preflight checks
const allowedOrigins = [
  "http://localhost:5173",
  "https://expenses-emc1.onrender.com",
];

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) callback(null, true);
      else callback(new Error("Not allowed by CORS"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  })
);

app.use(express.json({ limit: "2mb" })); // 2mb: room for a company logo
app.use(express.urlencoded({ extended: true }));

// 2. Attach Clerk middleware to populate auth state on requests
app.use(clerkMiddleware());

// 3. Strict authentication check with detailed console output for debugging
const requireAuth = (req, res, next) => {
  const { userId } = getAuth(req);
  if (!userId) {
    console.warn(`[AUTH FAILED] ${req.method} ${req.originalUrl} - No valid Bearer token provided.`);
    return res.status(401).json({
      error: "Unauthorized",
      message: "Missing or invalid Clerk authentication token in Authorization header.",
    });
  }
  req.userId = userId;
  next();
};

// 4. Roles: staff members (their email is in Staff) are "employees" and may only
//    use their own attendance. Everyone else is an "admin" with the full dashboard.
const { requireAdmin } = require("./middleware/role");

// Route imports
const employeeRoutes = require("./routes/employeeRoutes");
const projectRoutes = require("./routes/projectRoute");
const salesRoutes = require("./routes/salesRoute");
const borrowRoutes = require("./routes/borrowRoutes");
const lendingRoutes = require("./routes/lendingRoutes");
const budgetRoutes = require("./routes/budgetRoutes");
const staffRoutes = require("./routes/staffRoutes");
const attendanceRoutes = require("./routes/attendanceRoutes");
const myAttendanceRoutes = require("./routes/myAttendanceRoutes");
const customerRoutes = require("./routes/customerRoutes");
const companyRoutes = require("./routes/companyRoutes");
const invoiceRoutes = require("./routes/invoiceRoutes");

// Health Check Endpoint (public)
app.get("/api/health", (req, res) => {
  res.json({ status: "OK", timestamp: new Date() });
});

// Employee routes (any signed-in user — each route checks sign-in itself):
//   GET   /api/me                    → { role: 'admin' | 'employee', staff, rules }
//   GET   /api/my-attendance         → employee's own month
//   PATCH /api/my-attendance/mark    → employee marks today (Present / Half Day / WFH)
// Past-day access (must come before myAttendanceRoutes):
//   GET   /api/my-attendance/access     → employee's active access from the admin
//   PATCH /api/my-attendance/mark-past  → employee marks a past day inside that access
// 
if (typeof attendanceRoutes.staffRouter === "function") {
  app.use("/api", attendanceRoutes.staffRouter); // from routes/attendanceRoutes.js
} else {
  console.error("[attendance] routes/attendanceRoutes.js does not export staffRouter — staff past-day access is off. Replace that file with the latest one.");
}
app.use("/api", myAttendanceRoutes);

// Admin-only routes (employees get 403)
app.use("/api/employee", requireAuth, requireAdmin, employeeRoutes);
app.use("/api/project", requireAuth, requireAdmin, projectRoutes);
app.use("/api/sales", requireAuth, requireAdmin, salesRoutes);
app.use("/api/borrow", requireAuth, requireAdmin, borrowRoutes);
app.use("/api/lending", requireAuth, requireAdmin, lendingRoutes);
app.use("/api/budget", requireAuth, requireAdmin, budgetRoutes);

/*
  NOTE FOR DEVELOPMENT:
  If you want to temporarily disable auth on Staff & Attendance while testing,
  remove `requireAuth, requireAdmin` from the routes below (e.g., `app.use("/api/staff", staffRoutes);`).
*/
app.use("/api/staff", requireAuth, requireAdmin, staffRoutes);
app.use("/api/attendance", requireAuth, requireAdmin, attendanceRoutes);

// Invoicing: customers (add / edit / GSTIN auto-fill)
app.use("/api/customers", requireAuth, requireAdmin, customerRoutes);

// Invoicing: your companies (logo, GSTIN, bank, invoice series) and invoices
app.use("/api/companies", requireAuth, requireAdmin, companyRoutes);
app.use("/api/invoices", requireAuth, requireAdmin, invoiceRoutes);

// ─── Keep-alive for Render's free plan ───
// Render puts a free web service to sleep after ~15 minutes without requests.
// Every 10 minutes the server calls its own public /api/health route so it stays awake.
// RENDER_EXTERNAL_URL is set automatically by Render (e.g. https://your-api.onrender.com);
// locally it isn't set, so nothing runs on your computer.
const KEEP_ALIVE_MINUTES = 10;
const startKeepAlive = () => {
  const selfUrl = process.env.RENDER_EXTERNAL_URL;
  if (!selfUrl) return;
  setInterval(async () => {
    try {
      const res = await fetch(`${selfUrl}/api/health`);
      console.log(`[keep-alive] ${new Date().toISOString()} → ${res.status}`);
    } catch (err) {
      console.warn(`[keep-alive] ping failed: ${err.message}`);
    }
  }, KEEP_ALIVE_MINUTES * 60 * 1000);
  console.log(`[keep-alive] pinging ${selfUrl}/api/health every ${KEEP_ALIVE_MINUTES} minutes`);
};

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

mongoose
  .connect(MONGO_URI)
  .then(() => {
    console.log("MongoDB Connected");
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      startKeepAlive();
    });
  })
  .catch((err) => {
    console.error("Connection failed:", err.message);
    process.exit(1);
  });