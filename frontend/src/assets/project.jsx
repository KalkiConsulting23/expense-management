import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";

const CURRENCY_SYMBOLS = {
  INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "د.إ", SGD: "S$",
};

// Domestic projects bill only in INR; international can pick any of these
const INTL_CURRENCIES = [
  { value: "USD", symbol: "$",   label: "USD" },
  { value: "EUR", symbol: "€",   label: "EUR" },
  { value: "GBP", symbol: "£",   label: "GBP" },
  { value: "AED", symbol: "د.إ", label: "AED" },
  { value: "SGD", symbol: "S$",  label: "SGD" },
];

const API_BASE = import.meta.env.VITE_API_BASE;
const GST_RATE = 0.18;
const PROJECT_CACHE_KEY = "local_project_data_cache";

const typeConfig = {
  hourly:  { icon: "⏱️", label: "Hourly",  sub: "Per-hour basis" },
  daily:   { icon: "🪙", label: "Daily",   sub: "Daily rate" },
  monthly: { icon: "📅", label: "Monthly", sub: "Monthly retainer" },
  milestone: { icon: "🎯", label: "Milestone", sub: "Fixed amount paid in parts" },
};

// One empty milestone row (percent of the project amount + its due date)
const blankMilestone = () => ({ key: Math.random().toString(36).slice(2), name: "", percent: "", dueDate: "" });

const SCOPES = [
  { value: "domestic",      icon: "🏠", label: "Domestic",      badge: "INR (₹)" },
  { value: "international", icon: "🌐", label: "International", badge: "Multi-fx" },
];

// Avatar palette for the staff picker (bg / text)
const AVATAR_TONES = [
  ["#d1fae5", "#065f46"], ["#dbeafe", "#1e40af"], ["#f3e8ff", "#6b21a8"],
  ["#fef3c7", "#92400e"], ["#ffe4e6", "#9f1239"], ["#cffafe", "#155e75"],
];

// Shared blank-form shape so every reset stays consistent
const BLANK_FORM = {
  projectScope: "domestic",
  projectName: "", projectType: "", currency: "INR",
  startDate: "", endDate: "", expectedAmount: "",
  defaultHourlyRate: "", defaultDailyRate: "",
  daysCycle: "30",
  // Monthly billing rule: "standard" = rate × days worked ÷ working days ·
  // "exceptional" = fullPayDays days or more → the full rate, fewer → rate × days ÷ fullPayDays
  billingRule: "standard",
  fullPayDays: "20",
  // Tax: amount entered is before GST
  gstApplicable: true,
  tdsPercent: "",
  // International: ₹ per 1 unit of the currency — the starting rate for each month
  // (you can change it for every month in the Project Tracker)
  defaultFxRate: "",
  // Team & project attendance (optional)
  loginTime: "",
  lateWindowMinutes: "30",
  assignedStaff: [],
  // Each assigned person's rate (per month / day / hour) → { staffId: "100" }
  staffRates: {},
  // Name on this project's invoices per person → { staffId: "Deepak – Consultant" } ('' = name — designation)
  staffBillName: {},
  // Customer to invoice for this project (optional)
  customerId: "",
  // Milestone projects: the whole project amount (expectedAmount) and its milestones
  projectAmount: "",
  milestones: [],
  // International projects paid in ₹: the fixed ₹ amount received (per month / day / hour).
  // It is shown in the project's currency with the exchange rate; later changes are made
  // month by month in the Project Tracker (⋯ → Pay received in ₹).
  receiveInInr: false,
  inrAmount: "",
};

// "09:00" → "9:00 AM"
const fmtTime12 = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return "";
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
};
// "09:00" + 30 → "09:30"
const addMinutes = (hhmm, mins) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return "";
  const t = Math.min(24 * 60 - 1, Number(m[1]) * 60 + Number(m[2]) + Number(mins || 0));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const staffName = (s) => `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.employeeId || "Staff";
const staffInitials = (s) => {
  const parts = staffName(s).split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "S";
};

// Preview helper: how many months forward this cycle pushes earned income
const monthsForwardPreview = (cycle) => {
  const c = Number(cycle);
  if (!c || c <= 15) return 0;
  return Math.floor(c / 30);
};

const PlusIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);
const InfoIcon = () => (
  <svg className="ap-hint-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" />
  </svg>
);

const AddProject = () => {
  const navigate = useNavigate();
  const [formData, setFormData] = useState({ ...BLANK_FORM });
  const [errors, setErrors]   = useState({});
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast]     = useState(null);

  const showToast = (type, msg) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const isIntl = formData.projectScope === "international";
  // Milestone project: a fixed project amount paid in parts, each with its own due date
  const isMilestone = formData.projectType === "milestone";
  const msPercent = formData.milestones.reduce((t, m) => t + (Number(m.percent) || 0), 0);
  const fmtPct = (n) => Math.round(n * 100) / 100;
  const setMilestone = (key, field, value) => {
    setFormData((p) => ({ ...p, milestones: p.milestones.map(m => (m.key === key ? { ...m, [field]: value } : m)) }));
    setErrors((p) => ({ ...p, milestones: undefined }));
  };
  const addMilestone = () => setFormData((p) => ({ ...p, milestones: [...p.milestones, blankMilestone()] }));
  const removeMilestone = (key) => setFormData((p) => ({ ...p, milestones: p.milestones.filter(m => m.key !== key) }));
  // International project paid in ₹ → you enter the ₹ amount you receive
  // Payments received in ₹ are entered when you record a payment on the invoice (Invoices → Record payment),
  // so a project only needs the staff rates and dates
  const inrMode = false;
  const inrAmt = Number(formData.inrAmount) || 0;
  const fxNum = Number(formData.defaultFxRate) || 0;
  // The ₹ amount in the project's currency (e.g. ₹1,00,000 ÷ 83.5 = $1,197.60)
  const inrInForeign = inrMode && fxNum > 0 ? Math.round((inrAmt / fxNum) * 100) / 100 : 0;

  // Project amount = total of the assigned staff's rates (paid in ₹ → the ₹ amount in the project's currency)
  const teamTotal = inrMode ? inrInForeign : Math.round(
    formData.assignedStaff.reduce((s, id) => s + (Number(formData.staffRates[id]) || 0), 0) * 100
  ) / 100;

  // Customers for the "Customer (bill to)" picker
  const [customers, setCustomers] = useState([]);
  const [customersLoading, setCustomersLoading] = useState(true);
  const loadCustomers = async () => {
    setCustomersLoading(true);
    try {
      const res = await fetch(`${API_BASE}/customers/all`);
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      setCustomers((Array.isArray(data) ? data : []).slice().sort((x, y) => String(x.legalName || "").localeCompare(String(y.legalName || ""))));
    } catch (err) {
      setCustomers([]);
    } finally {
      setCustomersLoading(false);
    }
  };
  useEffect(() => { loadCustomers(); }, []);
  // Coming back from adding a customer in another tab → refresh the list
  useEffect(() => {
    const onFocus = () => loadCustomers();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const chosenCustomer = customers.find((c) => String(c._id) === formData.customerId);

  // Staff list for the "Assign Staff" picker
  const [staffList, setStaffList] = useState([]);
  const [staffLoading, setStaffLoading] = useState(true);
  const [staffSearch, setStaffSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/staff/all`);
        if (!res.ok) throw new Error("bad status");
        const data = await res.json();
        if (!cancelled) setStaffList(Array.isArray(data) ? data : []);
      } catch (err) {
        if (!cancelled) setStaffList([]);
      } finally {
        if (!cancelled) setStaffLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const toggleStaff = (id) => {
    setFormData((p) => ({
      ...p,
      assignedStaff: p.assignedStaff.includes(id)
        ? p.assignedStaff.filter((x) => x !== id)
        : [...p.assignedStaff, id],
    }));
    setErrors((p) => ({ ...p, loginTime: undefined, assignedStaff: undefined, staffRates: undefined }));
  };

  const setStaffRate = (id, value) => {
    setFormData((p) => ({ ...p, staffRates: { ...p.staffRates, [id]: value } }));
    if (errors.staffRates) setErrors((p) => ({ ...p, staffRates: undefined }));
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((p) => ({ ...p, [name]: value }));
    if (errors[name]) setErrors((p) => ({ ...p, [name]: undefined }));
  };

  // Switching scope resets money fields to avoid stale GST/currency state
  const handleScopeChange = (scope) => {
    setFormData((p) => ({
      ...p,
      projectScope: scope,
      currency: scope === "international" ? "USD" : "INR",
      gstApplicable: scope !== "international",
      tdsPercent: "",
      defaultFxRate: "",
      receiveInInr: false,
      inrAmount: "",
      expectedAmount: "",
      defaultHourlyRate: "",
      defaultDailyRate: "",
    }));
  };

  const handleTypeChange = (type) => {
    setFormData((p) => ({
      ...p,
      projectType: type,
      milestones: type === "milestone" && !p.milestones.length ? [blankMilestone()] : p.milestones,
      expectedAmount: "",
      defaultHourlyRate: "",
      defaultDailyRate: "",
      currency: isIntl ? (p.currency || "USD") : "INR",
    }));
    setErrors((p) => ({ ...p, projectType: undefined }));
  };

  const validate = () => {
    const e = {};
    if (!formData.projectName.trim()) e.projectName = "Project name is required";
    if (!formData.projectType)        e.projectType  = "Select a billing type";
    if (formData.projectType === "monthly" && formData.billingRule === "exceptional") {
      const n = Number(formData.fullPayDays);
      if (!Number.isInteger(n) || n < 1 || n > 31) e.fullPayDays = "Enter the days for full pay (1–31)";
    }
    if (isMilestone) {
      if (!(Number(formData.projectAmount) > 0)) e.projectAmount = "Enter the project amount";
      if (!formData.milestones.length) e.milestones = "Add at least one milestone";
      else if (formData.milestones.some(m => !(Number(m.percent) > 0) || Number(m.percent) > 100)) e.milestones = "Give every milestone a percentage above 0";
      else if (formData.milestones.some(m => !m.dueDate)) e.milestones = "Pick a due date for every milestone";
      else if (msPercent > 100.0001) e.milestones = `The milestones add up to ${fmtPct(msPercent)}% — they can't be more than 100%`;
    }
    if (!formData.startDate)          e.startDate    = "Start date is required";
    if (!formData.endDate)            e.endDate      = "End date is required";
    if (formData.startDate && formData.endDate && formData.endDate < formData.startDate) {
      e.endDate = "End date must be after start date";
    }
    if (!formData.daysCycle || Number(formData.daysCycle) <= 0) {
      e.daysCycle = "Enter a valid days cycle";
    }
    if (isIntl && formData.defaultFxRate !== "" && !(Number(formData.defaultFxRate) > 0)) {
      e.defaultFxRate = "Enter a rate above 0";
    }
    if (!isIntl && formData.tdsPercent !== "" &&
        (Number(formData.tdsPercent) < 0 || Number(formData.tdsPercent) > 100)) {
      e.tdsPercent = "Enter 0 to 100%";
    }
    if (!isMilestone && formData.assignedStaff.length > 0 && !formData.loginTime) {
      e.loginTime = "Set a login time for the assigned staff";
    }
    if (formData.lateWindowMinutes !== "" &&
        (Number(formData.lateWindowMinutes) < 0 || Number(formData.lateWindowMinutes) > 240)) {
      e.lateWindowMinutes = "Enter 0 to 240 minutes";
    }
    if (inrMode) {
      // Paid in ₹: the ₹ amount is the project amount; the rate shows it in the project's currency
      if (!(inrAmt > 0)) e.inrAmount = "Enter the amount you receive in ₹";
      if (!(fxNum > 0)) e.defaultFxRate = `Enter the rate to show your ₹ pay in ${formData.currency}`;
      if (formData.projectType && formData.assignedStaff.length === 0) {
        e.assignedStaff = "Add at least one staff member — their attendance is tracked on this project";
      }
    } else if (formData.projectType && !isMilestone) {
      // The project amount comes from the staff rates
      if (formData.assignedStaff.length === 0) {
        e.assignedStaff = "Add at least one staff member — the project amount comes from their rates";
      } else if (formData.assignedStaff.some((id) => !(Number(formData.staffRates[id]) > 0))) {
        e.staffRates = "Enter a rate above 0 for every staff member";
      }
    }
    return e;
  };

  const handleSubmit = async () => {
    const errs = validate();
    if (Object.keys(errs).length) {
      setErrors(errs);
      showToast("error", "Please fix the highlighted fields.");
      return;
    }

    // Amounts are saved as entered, BEFORE GST:
    //   domestic → in ₹ · international → in the project's currency (e.g. USD).
    // For international projects the exchange rate is set for each month in the Project Tracker.
    // The project amount is the total of the team's rates (the server works it out the same way)
    // Paid in ₹: each person's rate is their share of the ₹ amount in the project's currency
    // (so the totals match); the ₹ amount itself is saved in inrPay and used for billing
    const inrShare = inrMode && formData.assignedStaff.length
      ? Math.max(0.01, Math.round((inrInForeign / formData.assignedStaff.length) * 100) / 100) : 0;
    const staffRatesList = isMilestone ? [] : formData.assignedStaff.map((id) => ({
      staffId: id,
      rate: inrMode ? inrShare : Number(formData.staffRates[id]) || 0,
      billName: String((formData.staffBillName || {})[id] || "").replace(/\s+/g, " ").trim(),
    }));
    const finalAmount = formData.projectType === "monthly" ? teamTotal : isMilestone ? Number(formData.projectAmount) || 0 : 0;
    const hourlyRateVal = formData.projectType === "hourly" ? teamTotal : 0;
    const dailyRateVal = formData.projectType === "daily" ? teamTotal : 0;

    const payload = {
      projectScope:      formData.projectScope,
      projectName:       formData.projectName.trim(),
      projectType:       formData.projectType,
      expectedAmount:    finalAmount,
      defaultHourlyRate: hourlyRateVal,
      defaultDailyRate:  dailyRateVal,
      currency:          formData.currency,
      startDate:         formData.startDate,
      endDate:           formData.endDate,
      daysCycle:         Number(formData.daysCycle),
      // Exceptional monthly project: days that count as a full month (0 = normal monthly)
      fullPayDays:       formData.projectType === "monthly" && formData.billingRule === "exceptional" ? Number(formData.fullPayDays) : 0,
      // Tax (domestic and international)
      // International projects: no GST and no TDS
      gstApplicable:     isIntl ? false : formData.gstApplicable,
      tdsPercent:        isIntl ? 0 : Number(formData.tdsPercent) || 0,
      // International: amounts are in the project's currency; starting monthly rate
      amountsInForeignCurrency: isIntl,
      defaultFxRate:     isIntl && formData.defaultFxRate !== "" ? Number(formData.defaultFxRate) : null,
      // Team & project attendance
      loginTime:         formData.loginTime,
      lateWindowMinutes: formData.lateWindowMinutes === "" ? 30 : Number(formData.lateWindowMinutes),
      assignedStaff:     isMilestone ? [] : formData.assignedStaff,
      staffRates:        staffRatesList,
      // Milestone project: each milestone's share of the project amount and its due date
      ...(isMilestone ? {
        milestones: formData.milestones.map(m => ({ name: m.name.trim(), percent: Number(m.percent), dueDate: m.dueDate })),
      } : {}),
      // Customer to invoice (empty = choose it when raising the invoice)
      customerId:        formData.customerId || null,
      // Paid in ₹: the amount received, from the start month (change it later month by month)
      receiveInInr:      inrMode,
      inrPay:            inrMode ? [{ from: formData.startDate.slice(0, 7), amount: inrAmt }] : [],
    };

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/project/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json();
        showToast("error", errData.message || "Server error. Please try again.");
        return;
      }
      await res.json();

      // SMART CACHE INVALIDATION
      sessionStorage.removeItem(PROJECT_CACHE_KEY);

      setSuccess(true);
      setFormData({ ...BLANK_FORM });
      setErrors({});
      setTimeout(() => {
        setSuccess(false);
        navigate("/projecttable");
      }, 2800);
    } catch (err) {
      showToast("error", "Network error — is the server running?");
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    setFormData({ ...BLANK_FORM });
    setErrors({});
    setSuccess(false);
    navigate("/projecttable");
  };

  const sym = CURRENCY_SYMBOLS[formData.currency] || "₹";

  // Base value for the previews = the team total
  const baseVal = isMilestone ? Number(formData.projectAmount) || 0 : teamTotal;
  const unit = isMilestone ? "" : formData.projectType === "hourly" ? " / hr" : formData.projectType === "daily" ? " / day" : " / month";
  const rateWord = formData.projectType === "hourly" ? "Hourly" : formData.projectType === "daily" ? "Daily" : "Monthly";
  const gstTotal = Number(baseVal) * (1 + GST_RATE);
  const fmt = (n) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

  // International preview uses the starting rate you typed (if any)
  const startRate = isIntl ? Number(formData.defaultFxRate) || 0 : 1;

  const fwd = monthsForwardPreview(formData.daysCycle);

  // ─── GST & TDS (domestic and international) ───
  // The rate / amount entered is BEFORE GST. International amounts are turned into ₹ with the month's rate.
  //   Invoice = amount + 18% GST    ·   TDS = amount × TDS%    ·   To be received = Invoice − TDS
  const taxBase = inrMode ? inrAmt : (Number(baseVal) || 0) * (isIntl ? startRate : 1);
  const taxGst = formData.gstApplicable ? taxBase * GST_RATE : 0;
  const taxTds = taxBase * (Number(formData.tdsPercent) || 0) / 100;
  const taxInvoice = taxBase + taxGst;
  const taxReceivable = taxInvoice - taxTds;

  // Small helper so every field renders label / error the same way
  const ErrorLine = ({ msg }) => (msg ? <div className="ap-err" role="alert">{msg}</div> : null);

  const taxBlock = (
    <div className="ap-stack-sm">
      <label className="ap-check">
        <input
          type="checkbox"
          name="gstApplicable"
          checked={formData.gstApplicable}
          onChange={(e) => setFormData((p) => ({ ...p, gstApplicable: e.target.checked }))}
        />
        <span className="ap-check-box" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <span className="ap-check-label">Add GST (18%) on the invoice</span>
      </label>

      <div className="ap-field" style={{ maxWidth: 220 }}>
        <label className="ap-label" htmlFor="tds-percent">
          TDS <span className="ap-muted">(deducted by client)</span>
        </label>
        <div className="ap-affix">
          <input
            id="tds-percent"
            className={`ap-input${errors.tdsPercent ? " err" : ""}`}
            name="tdsPercent"
            type="number"
            min="0"
            max="100"
            step="any"
            value={formData.tdsPercent}
            onChange={handleChange}
            placeholder="e.g. 2 or 10"
            style={{ paddingRight: 36 }}
          />
          <span className="ap-suffix">%</span>
        </div>
        <ErrorLine msg={errors.tdsPercent} />
      </div>

      {isIntl && !inrMode && Number(baseVal) > 0 && !(startRate > 0) && (formData.gstApplicable || Number(formData.tdsPercent) > 0) && (
        <div className="ap-hint"><InfoIcon /><span>GST and TDS are worked out in ₹ once you set the month's exchange rate.</span></div>
      )}
      {taxBase > 0 && (formData.gstApplicable || Number(formData.tdsPercent) > 0) && (
        <div className="ap-hint">
          <InfoIcon />
          <span>
            For <strong>₹{fmt(taxBase)}{unit}</strong>
            {isIntl && !inrMode && <> ({sym}{fmt(Number(baseVal))} × ₹{fmt(startRate)})</>}
            {inrMode && inrInForeign > 0 && <> (≈ {sym}{fmt(inrInForeign)})</>}:
            {formData.gstApplicable && <> + GST ₹{fmt(taxGst)}</>}
            {" "}= Invoice <strong>₹{fmt(taxInvoice)}</strong>
            {Number(formData.tdsPercent) > 0 && <> · − TDS {formData.tdsPercent}% ₹{fmt(taxTds)}</>}
            {" "}→ To be received <strong>₹{fmt(taxReceivable)}</strong>
          </span>
        </div>
      )}
    </div>
  );

  // ─── Team & rates: pick staff and give each person a rate ───
  const staffQuery = staffSearch.trim().toLowerCase();
  const shownStaff = staffList.filter((s) =>
    !staffQuery || `${staffName(s)} ${s.employeeId || ""} ${s.designation || ""}`.toLowerCase().includes(staffQuery));

  const teamBlock = (
    <div className="ap-field">
      <div className="ap-label">
        {inrMode ? <>Team <span className="ap-muted">(attendance is tracked; billing uses the ₹ amount above)</span></> : <>Team &amp; {rateWord} Rates ({formData.currency}, before GST)</>} <span className="ap-required">*</span>
      </div>

      {formData.assignedStaff.length > 0 && (
        <div className="ap-rate-list">
          {formData.assignedStaff.map((id) => {
            const s = staffList.find((x) => String(x._id) === id) || { firstName: "Staff" };
            const missing = errors.staffRates && !(Number(formData.staffRates[id]) > 0);
            return (
              <div key={id} className="ap-rate-row">
                <div className="ap-rate-name">
                  <div>{staffName(s)}</div>
                  {(s.employeeId || s.designation) && (
                    <div className="ap-staff-meta">{[s.employeeId, s.designation].filter(Boolean).join(" · ")}</div>
                  )}
                </div>
                {!inrMode && <div className="ap-prefix-wrap ap-rate-input">
                  <span className="ap-prefix">{sym}</span>
                  <input
                    className={`ap-input has-prefix${missing ? " err" : ""}`}
                    type="number"
                    min="0"
                    step="any"
                    value={formData.staffRates[id] ?? ""}
                    onChange={(e) => setStaffRate(id, e.target.value)}
                    placeholder="0"
                    aria-label={`${rateWord} rate for ${staffName(s)}`}
                    style={{ paddingRight: 54 }}
                  />
                  <span className="ap-suffix">{unit.replace(" / ", "/")}</span>
                </div>}
                <button type="button" className="ap-rate-remove" aria-label={`Remove ${staffName(s)}`} onClick={() => toggleStaff(id)}>×</button>
                <label className="ap-billname">
                  <span>Name on invoice</span>
                  <input
                    className="ap-input"
                    type="text"
                    maxLength={120}
                    value={(formData.staffBillName || {})[id] ?? ""}
                    onChange={(e) => { const v = e.target.value; setFormData((p) => ({ ...p, staffBillName: { ...(p.staffBillName || {}), [id]: v } })); }}
                    placeholder={[staffName(s), s.designation].filter(Boolean).join(" — ")}
                    aria-label={`Name on invoice for ${staffName(s)} on this project`}
                  />
                </label>
              </div>
            );
          })}
          {!inrMode && <div className="ap-rate-total">
            <span>
              {formData.projectType === "monthly" ? "Expected amount" : `Team ${rateWord.toLowerCase()} rate`}
              {" "}({formData.assignedStaff.length} staff)
            </span>
            <strong>{sym}{fmt(teamTotal)}{unit}</strong>
          </div>}
        </div>
      )}
      {errors.staffRates && <div className="ap-err">⚠ {errors.staffRates}</div>}
      {errors.assignedStaff && <div className="ap-err">⚠ {errors.assignedStaff}</div>}

      <div className="ap-label" style={{ marginTop: 12 }}>Add staff</div>
      {staffList.length > 5 && (
        <input
          className="ap-input"
          placeholder="Search staff…"
          value={staffSearch}
          onChange={(e) => setStaffSearch(e.target.value)}
          style={{ marginBottom: 8, padding: "9px 13px", fontSize: 13 }}
        />
      )}
      <div className="ap-staff-list">
        {staffLoading ? (
          <div className="ap-staff-empty">Loading staff…</div>
        ) : staffList.length === 0 ? (
          <div className="ap-staff-empty">No staff added yet. Add staff first — the project amount comes from their rates.</div>
        ) : shownStaff.length === 0 ? (
          <div className="ap-staff-empty">No match.</div>
        ) : shownStaff.map((s) => {
          const id = String(s._id);
          return (
            <label key={id} className="ap-staff-item">
              <input type="checkbox" checked={formData.assignedStaff.includes(id)} onChange={() => toggleStaff(id)} />
              <div style={{ minWidth: 0 }}>
                <div>{staffName(s)}</div>
                <div className="ap-staff-meta">{[s.employeeId, s.designation].filter(Boolean).join(" · ")}</div>
              </div>
            </label>
          );
        })}
      </div>

      {inrMode ? (
        <div className="ap-cycle-hint">
          {formData.projectType === "monthly"
            ? <>Each month is billed at the ₹ monthly pay above (not split by attendance).</>
            : <>Each month: the ₹ {rateWord.toLowerCase()} rate above × the days worked{formData.projectType === "hourly" ? " × 8 hours" : ""}.</>}
          {" "}Days worked come from the Attendance Tracker.
        </div>
      ) : (
      <div className="ap-cycle-hint">
        {formData.projectType === "monthly" && formData.billingRule === "exceptional" && (() => {
          const n = Number(formData.fullPayDays) || 20;
          return <>Exceptional: each person gets their full monthly rate for {n} days or more; fewer days → rate × days ÷ {n} (e.g. ₹20,000: {n}+ days = ₹20,000 · {n - 2} days = ₹{Math.round(20000 * (n - 2) / n).toLocaleString("en-IN")}).</>;
        })()}
        {formData.projectType === "monthly" && formData.billingRule !== "exceptional" && <>Each month: every person's rate × the days they worked ÷ working days, added up. Full attendance = the expected amount.</>}
        {formData.projectType === "daily" && <>Each month: every person's daily rate × the days they worked, added up.</>}
        {formData.projectType === "hourly" && <>Each month: every person's hourly rate × 8 hours × the days they worked, added up.</>}
        {" "}Days worked come from the Attendance Tracker.
      </div>
      )}
    </div>
  );

  // ─── International: currency + your own exchange rate ───
  const currencyPicker = (
    <div className="ap-stack-sm">
      <div className="ap-field">
        <div className="ap-label" id="cur-label">Billing Currency <span className="ap-required">*</span></div>
        <div className="ap-pills" role="radiogroup" aria-labelledby="cur-label">
          {INTL_CURRENCIES.map((c) => (
            <button
              key={c.value}
              role="radio"
              aria-checked={formData.currency === c.value}
              className={`ap-pill${formData.currency === c.value ? " active" : ""}`}
              onClick={() => setFormData((p) => ({ ...p, currency: c.value }))}
              type="button"
            >
              <strong>{c.symbol}</strong> {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ap-field" style={{ maxWidth: 260 }}>
        <label className="ap-label" htmlFor="fx-rate">
          Exchange Rate <span className="ap-muted">(₹ for 1 {formData.currency})</span>
        </label>
        <div className="ap-affix">
          <span className="ap-prefix">₹</span>
          <input
            id="fx-rate"
            className={`ap-input has-prefix${errors.defaultFxRate ? " err" : ""}`}
            name="defaultFxRate"
            type="number"
            min="0"
            step="any"
            value={formData.defaultFxRate}
            onChange={handleChange}
            placeholder="e.g. 83.50"
          />
        </div>
        <ErrorLine msg={errors.defaultFxRate} />
      </div>
      <div className="ap-hint">
        <InfoIcon />
        <span>
          Starting rate for each month — you can change the rate for every month in the Project Tracker.
          When the client pays, record it on the invoice in ₹ (Invoices → Record payment) — the invoice stays in {formData.currency}.
          {Number(baseVal) > 0 && startRate > 0 && (
            <> Now: {sym}{fmt(Number(baseVal))}{unit} × ₹{fmt(startRate)} = <strong>₹{fmt(Number(baseVal) * startRate)}</strong>{unit}</>
          )}
        </span>
      </div>
    </div>
  );


  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');

        .ap-page {
          --brand-50: #eef2ff; --brand-100: #e0e7ff; --brand-500: #6366f1; --brand-600: #4f46e5; --brand-700: #4338ca;
          --s-50: #f8fafc; --s-100: #f1f5f9; --s-200: #e2e8f0; --s-300: #cbd5e1; --s-400: #94a3b8;
          --s-500: #64748b; --s-600: #475569; --s-700: #334155; --s-900: #0f172a;
          --danger: #e11d48; --danger-bg: #fff1f2;
          min-height: 100vh; background: var(--s-50); color: var(--s-700);
          padding: 40px 24px 72px; font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
          -webkit-font-smoothing: antialiased;
        }
        .ap-page *, .ap-page *::before, .ap-page *::after { box-sizing: border-box; }
        .ap-page input[type=number]::-webkit-inner-spin-button,
        .ap-page input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        .ap-page input[type=number] { -moz-appearance: textfield; }
        .ap-wrap { max-width: 672px; margin: 0 auto; }

        /* breadcrumb */
        .ap-crumbs { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--brand-600); }
        .ap-crumbs button { all: unset; cursor: pointer; color: var(--brand-700); }
        .ap-crumbs button:hover { text-decoration: underline; }
        .ap-crumbs button:focus-visible { outline: 2px solid var(--brand-500); outline-offset: 3px; border-radius: 3px; }
        .ap-crumbs .sep { color: var(--s-300); }
        .ap-crumbs .cur { color: var(--s-500); font-weight: 500; }

        /* card */
        .ap-card { background: #fff; border: 1px solid var(--s-200); border-radius: 16px; box-shadow: 0 1px 2px rgba(15,23,42,.05); overflow: hidden; }
        .ap-card-head { padding: 32px 32px 24px; border-bottom: 1px solid var(--s-100); }
        .ap-eyebrow { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--s-400); margin-bottom: 6px; }
        .ap-heading { font-size: 24px; font-weight: 700; letter-spacing: -.02em; color: var(--s-900); line-height: 1.2; margin: 0; }
        .ap-sub { font-size: 14px; color: var(--s-500); margin: 4px 0 0; }
        .ap-body { padding: 32px; display: flex; flex-direction: column; gap: 28px; }

        /* fields */
        .ap-field { display: flex; flex-direction: column; min-width: 0; }
        .ap-label { display: block; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--s-700); margin-bottom: 8px; }
        .ap-label.sm { font-size: 12px; font-weight: 600; letter-spacing: 0; text-transform: none; margin-bottom: 6px; }
        .ap-required { color: var(--danger); font-weight: 600; }
        .ap-muted { color: var(--s-400); font-weight: 400; letter-spacing: 0; text-transform: none; }
        .ap-input {
          width: 100%; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--s-200); background: #fff;
          color: var(--s-900); font: inherit; font-size: 14px; outline: none;
          transition: border-color .15s, box-shadow .15s;
        }
        .ap-input::placeholder { color: var(--s-400); }
        .ap-input:hover:not(:focus) { border-color: var(--s-300); }
        .ap-input:focus { border-color: var(--brand-500); box-shadow: 0 0 0 3px rgba(99,102,241,.18); }
        .ap-input.err { border-color: var(--danger); background: var(--danger-bg); }
        .ap-input.err:focus { box-shadow: 0 0 0 3px rgba(225,29,72,.14); }
        .ap-input.has-prefix { padding-left: 34px; }
        .ap-prefix-wrap { position: relative; display: flex; align-items: center; }
        .ap-prefix { position: absolute; left: 13px; font-size: 14px; color: #9ca3af; pointer-events: none; z-index: 1; }
        .ap-suffix { position: absolute; right: 13px; font-size: 12.5px; color: #9ca3af; pointer-events: none; }
        .ap-date-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .ap-field { display: flex; flex-direction: column; }
        .ap-err { font-size: 11.5px; color: #dc2626; font-weight: 500; margin-top: 5px; }
        .ap-type-group { display: flex; gap: 10px; flex-wrap: wrap; }
        .ap-type-btn { display: flex; align-items: center; gap: 6px; padding: 10px 16px; border-radius: 10px; border: 1px solid #ececec; background: #fafafa; color: #6b7280; font-size: 12.5px; font-weight: 500; cursor: pointer; font-family: 'Inter', sans-serif; transition: all 0.18s; user-select: none; }
        .ap-type-btn:hover { border-color: #d1d5db; color: #18181b; }
        .ap-type-btn.active { border-color: #18181b; background: #f3f4f6; color: #18181b; }
        .ap-cur-group { display: flex; gap: 10px; flex-wrap: wrap; }
        .ap-cur-btn { display: flex; align-items: center; gap: 5px; padding: 9px 16px; border-radius: 10px; border: 1px solid #ececec; background: #fafafa; color: #6b7280; font-size: 13px; cursor: pointer; font-family: 'Inter', sans-serif; transition: all 0.18s; }
        .ap-cur-btn:hover { border-color: #d1d5db; color: #18181b; }
        .ap-cur-btn.active { border-color: #18181b; background: #f3f4f6; color: #18181b; font-weight: 500; }
        .ap-scope-group { display: flex; gap: 10px; }
        .ap-scope-btn { display: flex; align-items: center; gap: 8px; padding: 11px 20px; border-radius: 10px; border: 1px solid #ececec; background: #fafafa; color: #6b7280; font-size: 13px; font-weight: 500; cursor: pointer; font-family: 'Inter', sans-serif; transition: all 0.18s; user-select: none; }
        .ap-scope-btn:hover { border-color: #d1d5db; color: #18181b; }
        .ap-scope-btn.active { border-color: #18181b; background: #f3f4f6; color: #18181b; }
        .ap-radio-dot { width: 15px; height: 15px; border-radius: 50%; border: 2px solid #d1d5db; flex-shrink: 0; position: relative; transition: all 0.18s; }
        .ap-scope-btn.active .ap-radio-dot { border-color: #18181b; }
        .ap-scope-btn.active .ap-radio-dot::after { content: ''; position: absolute; inset: 2px; border-radius: 50%; background: #18181b; }
        .ap-gst-wrap { display: flex; flex-direction: column; gap: 8px; margin-top: 2px; }
        .ap-gst-row { display: inline-flex; align-items: center; gap: 9px; cursor: pointer; user-select: none; width: fit-content; }
        .ap-gst-box { width: 18px; height: 18px; border-radius: 6px; border: 1px solid #d1d5db; background: #fafafa; display: flex; align-items: center; justify-content: center; font-size: 11px; color: #fff; font-weight: 700; transition: all 0.16s; flex-shrink: 0; }
        .ap-gst-box.checked { background: #18181b; border-color: #18181b; }
        .ap-gst-label { font-size: 13px; font-weight: 500; color: #4b5563; }
        .ap-gst-hint { font-size: 12px; color: #6b7280; background: #fafafa; padding: 9px 13px; border-radius: 10px; border: 1px dashed #d1d5db; line-height: 1.5; }
        .ap-gst-hint strong { color: #18181b; }
        .ap-cycle-hint { font-size: 12px; color: #6b7280; background: #fafafa; padding: 9px 13px; border-radius: 10px; border: 1px dashed #d1d5db; line-height: 1.5; margin-top: 7px; }
        .ap-cycle-hint strong { color: #18181b; }
        .ap-section-label { font-size: 12px; font-weight: 600; color: #6b7280; display: flex; align-items: center; gap: 10px; margin: 4px 0; }
        .ap-section-label::after { content: ''; flex: 1; height: 1px; background: #f1f1f1; }
        .ap-info-box { font-size: 12px; color: #6b7280; background: #fafafa; padding: 12px 15px; border-radius: 10px; border: 1px dashed #d1d5db; line-height: 1.6; }
        .ap-time-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .ap-chips { display: flex; flex-wrap: wrap; gap: 6px; }
        .ap-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 7px 5px 11px; border-radius: 999px; background: #f3f4f6; border: 1px solid #e5e7eb; color: #18181b; font-size: 12.5px; font-weight: 500; }
        .ap-chip button { border: none; background: transparent; color: #6b7280; cursor: pointer; font-size: 15px; line-height: 1; padding: 0 2px; }
        .ap-chip button:hover { color: #dc2626; }
        .ap-staff-list { border: 1px solid #ececec; border-radius: 10px; max-height: 220px; overflow-y: auto; background: #fff; }
        .ap-staff-item { display: flex; align-items: center; gap: 10px; padding: 9px 13px; cursor: pointer; border-bottom: 1px solid #f4f4f5; font-size: 13px; color: #18181b; }
        .ap-staff-item:last-child { border-bottom: none; }
        .ap-staff-item:hover { background: #fafafa; }
        .ap-staff-item input { width: 15px; height: 15px; accent-color: #18181b; cursor: pointer; flex-shrink: 0; }
        .ap-staff-meta { font-size: 11px; color: #9ca3af; margin-top: 1px; }
        .ap-staff-empty { padding: 14px; font-size: 12.5px; color: #9ca3af; text-align: center; }
        .ap-rate-list { border: 1px solid #ececec; border-radius: 12px; overflow: hidden; margin-bottom: 4px; background: #fff; }
        .ap-rate-row { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-bottom: 1px solid #f4f4f5; }
        .ap-rate-name { flex: 1; min-width: 0; font-size: 13px; color: #18181b; font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
        .ap-rate-input { width: 168px; flex-shrink: 0; }
        .ap-rate-input .ap-input { padding-top: 8px; padding-bottom: 8px; font-size: 13.5px; }
        .ap-rate-remove { border: none; background: transparent; color: #9ca3af; font-size: 18px; line-height: 1; cursor: pointer; padding: 2px 4px; border-radius: 6px; }
        .ap-rate-remove:hover { color: #dc2626; background: #fef2f2; }
        .ap-rate-list .ap-rate-row { flex-wrap: wrap; }
        .ap-billname { flex-basis: 100%; display: flex; align-items: center; gap: 10px; font-size: 11.5px; color: #71717a; }
        .ap-billname span { white-space: nowrap; }
        .ap-billname .ap-input { flex: 1; min-width: 160px; padding: 7px 10px; font-size: 13px; }
        .ap-ms-row { flex-wrap: wrap; }
        .ap-ms-no { width: 22px; height: 22px; border-radius: 50%; background: #f3f4f6; color: #52525b; font-size: 11.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .ap-ms-name { flex: 1 1 180px; min-width: 140px; padding: 8px 11px; font-size: 13px; }
        .ap-ms-pct { width: 92px; flex-shrink: 0; }
        .ap-ms-pct .ap-input { padding: 8px 11px; font-size: 13px; }
        .ap-ms-amt { min-width: 90px; text-align: right; font-size: 13px; font-weight: 600; color: #18181b; font-variant-numeric: tabular-nums; }
        .ap-ms-date { width: 150px; flex-shrink: 0; padding: 8px 11px; font-size: 13px; }
        .ap-rate-total { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; background: #fafafa; font-size: 12.5px; color: #6b7280; }
        .ap-rate-total strong { font-size: 14px; color: #18181b; font-variant-numeric: tabular-nums; }
        .ap-optional { font-size: 10.5px; font-weight: 500; color: #9ca3af; background: #f3f4f6; padding: 2px 7px; border-radius: 20px; }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }
        .ap-usd-hint { font-size: 11.5px; color: #6b7280; font-weight: 500; margin-top: 7px; line-height: 1.5; }
        .ap-fx-note { color: #9ca3af; font-weight: 400; }
        .ap-actions { display: flex; justify-content: space-between; align-items: center; margin-top: 24px; padding-top: 20px; border-top: 1px solid #f1f1f1; }
        .ap-required-note { font-size: 12px; color: #9ca3af; }
        .ap-btn-cancel { padding: 11px 22px; border-radius: 10px; border: 1px solid #ececec; background: #fff; font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 500; color: #4b5563; cursor: pointer; transition: all 0.15s; }
        .ap-btn-cancel:hover { background: #f7f7f8; color: #18181b; border-color: #d1d5db; }
        .ap-btn-submit { display: flex; align-items: center; gap: 8px; padding: 11px 24px; border-radius: 10px; border: none; background: #18181b; font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 500; color: #fff; cursor: pointer; transition: background 0.15s, transform 0.1s; }
        .ap-btn-submit:hover:not(:disabled) { background: #000; transform: translateY(-1px); }
        .ap-btn-submit:active:not(:disabled) { transform: translateY(0); }
        .ap-btn-submit:disabled { opacity: 0.55; cursor: not-allowed; transform: none; }
        .ap-spinner { width: 13px; height: 13px; border: 2px solid rgba(255,255,255,0.35); border-top-color: #fff; border-radius: 50%; display: inline-block; animation: spin 0.7s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }

        /* customer dropdown */
        .ap-select { appearance: none; -webkit-appearance: none; padding-right: 38px; cursor: pointer; }
        .ap-select:disabled { color: var(--s-400); cursor: wait; }
        .ap-select-caret { position: absolute; right: 13px; color: var(--s-500); pointer-events: none; display: flex; }
        .ap-link { color: var(--brand-700); font-weight: 600; text-decoration: none; white-space: nowrap; }
        .ap-link:hover { text-decoration: underline; }

        /* small stacks + input with a prefix / suffix */
        .ap-stack-sm { display: flex; flex-direction: column; gap: 14px; }
        .ap-affix { position: relative; display: flex; align-items: center; }

        /* hint strip */
        .ap-hint { display: flex; align-items: flex-start; gap: 9px; margin-top: 0; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--s-100); background: var(--s-50); font-size: 12px; line-height: 1.55; color: var(--s-500); }
        .ap-hint strong { color: var(--s-900); font-weight: 600; }
        .ap-hint-ic { color: var(--brand-500); flex-shrink: 0; margin-top: 2px; }
        .ap-field > .ap-hint { margin-top: 8px; }

        /* option cards (scope + billing type) */
        .ap-opts { display: grid; gap: 12px; }
        .ap-opts.two { grid-template-columns: 1fr 1fr; }
        .ap-opts.three { grid-template-columns: repeat(3, 1fr); }
        .ap-opt { position: relative; display: flex; cursor: pointer; background: #fff; border: 1px solid var(--s-200); border-radius: 12px; transition: border-color .15s, background .15s, box-shadow .15s; }
        .ap-opt:hover { border-color: var(--s-300); background: var(--s-50); }
        .ap-opt input { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
        .ap-opt.active { border-color: var(--brand-600); background: rgba(238,242,255,.55); box-shadow: inset 0 0 0 1px var(--brand-600); }
        .ap-opt:has(input:focus-visible) { box-shadow: 0 0 0 3px rgba(99,102,241,.3); }
        .ap-opt.active:has(input:focus-visible) { box-shadow: inset 0 0 0 1px var(--brand-600), 0 0 0 3px rgba(99,102,241,.3); }
        .ap-scope { align-items: center; justify-content: space-between; gap: 10px; padding: 14px; }
        .ap-scope-l { display: flex; align-items: center; gap: 12px; font-size: 14px; font-weight: 600; color: var(--s-700); }
        .ap-opt.active .ap-scope-l { color: var(--s-900); }
        .ap-rule-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        @media (max-width: 560px) { .ap-rule-grid { grid-template-columns: 1fr; } }
        .ap-rule { flex-direction: column; align-items: flex-start; gap: 6px; padding: 13px 14px; text-align: left; }
        .ap-rule-text { font-size: 12px; color: var(--s-500); line-height: 1.45; padding-left: 28px; }
        .ap-radio { width: 16px; height: 16px; border-radius: 50%; border: 1.5px solid var(--s-300); background: #fff; flex-shrink: 0; position: relative; transition: border-color .15s; }
        .ap-opt.active .ap-radio { border-color: var(--brand-600); }
        .ap-opt.active .ap-radio::after { content: ''; position: absolute; inset: 3px; border-radius: 50%; background: var(--brand-600); }
        .ap-badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 6px; color: var(--s-500); background: var(--s-100); white-space: nowrap; }
        .ap-opt.active .ap-badge { color: var(--brand-700); background: rgba(224,231,255,.8); }
        .ap-type { flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 14px 10px; gap: 2px; }
        .ap-type-ic { font-size: 18px; line-height: 1; margin-bottom: 4px; }
        .ap-type-t { font-size: 12.5px; font-weight: 700; color: var(--s-700); }
        .ap-type-s { font-size: 11px; color: var(--s-400); }
        .ap-opt.active .ap-type-t { color: var(--brand-700); }
        .ap-opt.active .ap-type-s { color: var(--brand-600); font-weight: 500; }

        /* currency pills */
        .ap-pills { display: flex; flex-wrap: wrap; gap: 8px; }
        .ap-pill { display: inline-flex; align-items: center; gap: 5px; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--s-200); background: #fff; color: var(--s-600); font: inherit; font-size: 13px; cursor: pointer; transition: border-color .15s, background .15s, color .15s; }
        .ap-pill:hover { border-color: var(--s-300); background: var(--s-50); }
        .ap-pill.active { border-color: var(--brand-600); background: var(--brand-50); color: var(--brand-700); font-weight: 600; }
        .ap-pill:focus-visible { outline: 2px solid var(--brand-500); outline-offset: 2px; }

        /* section header (billing settings / team) */
        .ap-section { display: flex; flex-direction: column; gap: 18px; }
        .ap-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
        .ap-sec-title { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--s-900); }
        .ap-optional { font-size: 11px; font-weight: 500; letter-spacing: 0; text-transform: none; color: var(--s-500); background: var(--s-100); padding: 2px 8px; border-radius: 999px; }
        .ap-sec-aside { font-size: 12px; color: var(--s-400); }
        .ap-divided { padding-top: 24px; border-top: 1px solid var(--s-100); }
        .ap-panel { background: rgba(248,250,252,.9); border: 1px solid var(--s-200); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
        .ap-panel-note { font-size: 11.5px; line-height: 1.55; color: var(--s-500); margin: 0; }
        .ap-panel .ap-input { background: #fff; }

        /* GST checkbox */
        .ap-check { display: inline-flex; align-items: center; gap: 10px; cursor: pointer; width: fit-content; position: relative; user-select: none; }
        .ap-check input { position: absolute; opacity: 0; width: 1px; height: 1px; }
        .ap-check-box { width: 18px; height: 18px; border-radius: 5px; border: 1.5px solid var(--s-300); background: #fff; display: flex; align-items: center; justify-content: center; color: #fff; flex-shrink: 0; transition: background .15s, border-color .15s; }
        .ap-check-box svg { opacity: 0; transform: scale(.6); transition: opacity .15s, transform .15s; }
        .ap-check input:checked + .ap-check-box { background: var(--brand-600); border-color: var(--brand-600); }
        .ap-check input:checked + .ap-check-box svg { opacity: 1; transform: scale(1); }
        .ap-check input:focus-visible + .ap-check-box { box-shadow: 0 0 0 3px rgba(99,102,241,.3); }
        .ap-check-label { font-size: 13px; font-weight: 500; color: var(--s-600); }

        /* staff */
        .ap-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
        .ap-chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 6px 4px 11px; border-radius: 999px; background: var(--brand-50); border: 1px solid var(--brand-100); color: var(--brand-700); font-size: 12.5px; font-weight: 500; }
        .ap-chip button { border: none; background: transparent; color: var(--brand-600); cursor: pointer; font-size: 16px; line-height: 1; padding: 0 4px; border-radius: 50%; }
        .ap-chip button:hover { color: var(--danger); }
        .ap-chip button:focus-visible { outline: 2px solid var(--brand-500); }
        .ap-staff-list { border: 1px solid var(--s-200); border-radius: 12px; max-height: 248px; overflow-y: auto; background: #fff; }
        .ap-staff { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px; cursor: pointer; border-bottom: 1px solid var(--s-100); transition: background .12s; }
        .ap-staff:last-child { border-bottom: none; }
        .ap-staff:hover { background: var(--s-50); }
        .ap-staff-l { display: flex; align-items: center; gap: 12px; min-width: 0; }
        .ap-staff .ap-check-box { border-radius: 4px; width: 16px; height: 16px; }
        .ap-staff input { position: absolute; opacity: 0; width: 1px; height: 1px; }
        .ap-staff input:checked + .ap-check-box { background: var(--brand-600); border-color: var(--brand-600); }
        .ap-staff input:checked + .ap-check-box svg { opacity: 1; transform: scale(1); }
        .ap-staff input:focus-visible + .ap-check-box { box-shadow: 0 0 0 3px rgba(99,102,241,.3); }
        .ap-avatar { width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0; }
        .ap-staff-name { font-size: 14px; font-weight: 500; color: var(--s-700); line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ap-staff.on .ap-staff-name { font-weight: 600; color: var(--s-900); }
        .ap-staff-meta { font-size: 11px; color: var(--s-400); margin-top: 1px; }
        .ap-staff-rate { font-size: 12px; font-weight: 500; color: var(--s-400); white-space: nowrap; }
        .ap-staff.on .ap-staff-rate { color: var(--s-500); }
        .ap-staff-empty { padding: 18px 14px; font-size: 12.5px; color: var(--s-400); text-align: center; }

        /* actions */
        .ap-actions { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-top: 24px; border-top: 1px solid var(--s-100); }
        .ap-note { font-size: 12px; color: var(--s-400); }
        .ap-btns { display: flex; gap: 10px; }
        .ap-btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 22px; border-radius: 8px; border: none; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; transition: background .15s, box-shadow .15s; }
        .ap-btn:focus-visible { outline: 2px solid var(--brand-500); outline-offset: 2px; }
        .ap-btn.ghost { background: transparent; color: var(--s-600); }
        .ap-btn.ghost:hover { background: var(--s-100); color: var(--s-900); }
        .ap-btn.primary { background: var(--brand-600); color: #fff; box-shadow: 0 1px 2px rgba(79,70,229,.35); padding: 10px 24px; }
        .ap-btn.primary:hover:not(:disabled) { background: var(--brand-700); }
        .ap-btn.primary:active:not(:disabled) { background: #3730a3; }
        .ap-btn.primary:disabled { opacity: .6; cursor: not-allowed; }
        .ap-spinner { width: 14px; height: 14px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%; display: inline-block; animation: ap-spin .7s linear infinite; }
        @keyframes ap-spin { to { transform: rotate(360deg); } }

        /* error toast */
        .ap-toast { position: fixed; bottom: 28px; right: 28px; z-index: 9999; max-width: 340px; display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-radius: 12px; background: #fff; color: var(--danger); border: 1px solid #fecdd3; font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 500; box-shadow: 0 8px 28px rgba(15,23,42,.16); animation: ap-toast-in .25s ease-out; }
        .ap-toast-ic { width: 20px; height: 20px; border-radius: 50%; background: var(--danger); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; flex-shrink: 0; }
        @keyframes ap-toast-in { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }

        /* success overlay */
        .ap-overlay { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; background: rgba(248,250,252,.75); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); animation: ap-fade .35s ease forwards; font-family: 'Inter', sans-serif; }
        @keyframes ap-fade { from { opacity: 0; } to { opacity: 1; } }
        .ap-ov-panel { position: relative; width: 100%; max-width: 380px; margin: 0 20px; background: rgba(255,255,255,.92); border: 1px solid #fff; border-radius: 24px; padding: 40px 36px 32px; text-align: center; box-shadow: 0 24px 80px rgba(15,23,42,.18), 0 2px 8px rgba(15,23,42,.06); animation: ap-panel .45s cubic-bezier(.18,.89,.32,1.28) forwards; overflow: hidden; }
        @keyframes ap-panel { from { opacity: 0; transform: translateY(18px) scale(.95); } to { opacity: 1; transform: none; } }
        .ap-ov-glow { position: absolute; top: -40px; left: 50%; transform: translateX(-50%); width: 260px; height: 260px; border-radius: 50%; background: radial-gradient(circle, rgba(79,70,229,.14) 0%, rgba(79,70,229,0) 70%); pointer-events: none; }
        .ap-ov-check { position: relative; width: 76px; height: 76px; margin: 0 auto 22px; }
        .ap-ov-check > svg { width: 100%; height: 100%; transform: rotate(-90deg); }
        .ap-ov-ring { fill: none; stroke: var(--brand-600); stroke-width: 4; stroke-linecap: round; stroke-dasharray: 226; stroke-dashoffset: 226; animation: ap-ring .7s ease forwards .15s; }
        @keyframes ap-ring { to { stroke-dashoffset: 0; } }
        .ap-ov-disc { position: absolute; inset: 12px; border-radius: 50%; background: linear-gradient(135deg, #6366f1, #4338ca); display: flex; align-items: center; justify-content: center; transform: scale(0); animation: ap-disc .45s cubic-bezier(.18,.89,.32,1.28) forwards .45s; box-shadow: 0 6px 18px rgba(79,70,229,.35); }
        @keyframes ap-disc { from { transform: scale(0); } 60% { transform: scale(1.12); } to { transform: scale(1); } }
        .ap-ov-tick { width: 30px; height: 30px; }
        .ap-ov-tick path { fill: none; stroke: #fff; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 40; stroke-dashoffset: 40; animation: ap-tick .4s ease forwards .7s; }
        @keyframes ap-tick { to { stroke-dashoffset: 0; } }
        .ap-ov-title { font-size: 21px; font-weight: 700; color: var(--s-900); letter-spacing: -.02em; margin-bottom: 7px; opacity: 0; animation: ap-up .45s ease forwards .7s; }
        .ap-ov-sub { font-size: 14px; color: var(--s-500); line-height: 1.5; opacity: 0; animation: ap-up .45s ease forwards .82s; }
        @keyframes ap-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        .ap-ov-progress { margin-top: 24px; height: 4px; background: var(--s-100); border-radius: 99px; overflow: hidden; opacity: 0; animation: ap-up .4s ease forwards .95s; }
        .ap-ov-bar { height: 100%; background: linear-gradient(90deg, #6366f1, #4338ca); border-radius: 99px; transform-origin: left; transform: scaleX(0); animation: ap-bar 1.8s linear forwards 1s; }
        @keyframes ap-bar { to { transform: scaleX(1); } }
        .ap-ov-foot { margin-top: 12px; font-size: 12px; color: var(--s-400); display: flex; align-items: center; justify-content: center; gap: 6px; opacity: 0; animation: ap-up .4s ease forwards 1s; }
        .ap-ov-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--brand-600); animation: ap-pulse 1s ease-in-out infinite; }
        @keyframes ap-pulse { 0%,100% { opacity: .3; } 50% { opacity: 1; } }

        @media (max-width: 560px) {
          .ap-page { padding: 20px 12px 56px; }
          .ap-card-head, .ap-body { padding: 22px 18px; }
          .ap-row2, .ap-opts.two { grid-template-columns: 1fr; }
          .ap-opts.three { grid-template-columns: 1fr; }
          .ap-type { flex-direction: row; justify-content: flex-start; gap: 10px; text-align: left; padding: 12px 14px; }
          .ap-type-ic { margin: 0; }
          .ap-actions { flex-direction: column-reverse; align-items: stretch; }
          .ap-btns { justify-content: flex-end; }
          .ap-toast { left: 16px; right: 16px; bottom: 16px; max-width: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .ap-page *, .ap-overlay, .ap-overlay *, .ap-toast { animation-duration: .01ms !important; animation-delay: 0s !important; transition-duration: .01ms !important; }
        }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

        /* redirect progress bar */
        .ap-ov-progress {
          margin-top: 24px; height: 4px; width: 100%;
          background: #eef0f2; border-radius: 99px; overflow: hidden;
          opacity: 0; animation: fadeUp 0.4s ease forwards 0.95s;
        }
        .ap-ov-bar {
          height: 100%; width: 100%;
          background: linear-gradient(90deg, #22c55e, #16a34a);
          border-radius: 99px;
          transform-origin: left;
          transform: scaleX(0);
          animation: barFill 1.8s linear forwards 1s;
        }
        @keyframes barFill { from { transform: scaleX(0); } to { transform: scaleX(1); } }

        .ap-ov-foot {
          margin-top: 12px; font-size: 11.5px; color: #9ca3af;
          display: flex; align-items: center; justify-content: center; gap: 6px;
          opacity: 0; animation: fadeUp 0.4s ease forwards 1s;
        }
        .ap-ov-dot { width: 5px; height: 5px; border-radius: 50%; background: #22c55e; animation: pulse 1s ease-in-out infinite; }
        @keyframes pulse { 0%,100% { opacity: 0.3; } 50% { opacity: 1; } }

        @media (max-width: 520px) { .ap-card { padding: 24px 18px; } .ap-date-row, .ap-time-row { grid-template-columns: 1fr; } .ap-rate-input { width: 132px; } .ap-type-group { flex-direction: column; } .ap-toast { left: 16px; right: 16px; bottom: 16px; max-width: none; } }
      `}</style>

      <div className="ap-page">
        <div className="ap-wrap">
          <nav className="ap-crumbs" aria-label="Breadcrumb">
            <button type="button" onClick={() => navigate("/projecttable")}>Project Tracker</button>
            <span className="sep">/</span>
            <button type="button" onClick={() => navigate("/projecttable")}>Project Master</button>
            <span className="sep">/</span>
            <span className="cur" aria-current="page">Add New Project</span>
          </nav>

          <section className="ap-card">
            <div className="ap-card-head">
              <div className="ap-eyebrow">Project Setup</div>
              <h1 className="ap-heading">Add New Project</h1>
              <p className="ap-sub">Fill in the details below to initialise this project in your tracking ledger.</p>
            </div>

            <div className="ap-body">
              {/* Scope */}
              <div className="ap-field">
                <div className="ap-label">Project Scope <span className="ap-required">*</span></div>
                <div className="ap-opts two">
                  {SCOPES.map((s) => (
                    <label key={s.value} className={`ap-opt ap-scope${formData.projectScope === s.value ? " active" : ""}`}>
                      <input type="radio" name="projectScope" value={s.value} checked={formData.projectScope === s.value} onChange={() => handleScopeChange(s.value)} />
                      <span className="ap-scope-l"><span className="ap-radio" />{s.icon} {s.label}</span>
                      <span className="ap-badge">{s.badge}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Project name */}
              <div className="ap-field">
                <label className="ap-label" htmlFor="project-name">Project Name <span className="ap-required">*</span></label>
                <input id="project-name" className={`ap-input${errors.projectName ? " err" : ""}`} name="projectName" value={formData.projectName} onChange={handleChange} placeholder="e.g. SAC Implementation" />
                {errors.projectName && <div className="ap-err">⚠ {errors.projectName}</div>}
              </div>

              {/* Customer to invoice */}
              <div className="ap-field">
                <label className="ap-label" htmlFor="project-customer">
                  Customer <span className="ap-muted">(bill to · optional)</span>
                </label>
                <div className="ap-affix">
                  <select
                    id="project-customer"
                    className="ap-input ap-select"
                    name="customerId"
                    value={formData.customerId}
                    onChange={handleChange}
                    disabled={customersLoading}
                  >
                    <option value="">{customersLoading ? "Loading customers…" : customers.length ? "Select a customer…" : "No customers yet"}</option>
                    {customers.map((c) => (
                      <option key={c._id} value={String(c._id)}>
                        {c.legalName}{c.gstin ? ` · ${c.gstin}` : c.type === "international" ? ` · ${c.address?.country || "International"}` : ""}
                      </option>
                    ))}
                  </select>
                  <span className="ap-select-caret" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
                  </span>
                </div>
                <div className="ap-hint">
                  <InfoIcon />
                  <span>
                    {chosenCustomer
                      ? <>Invoices for this project will be billed to <strong>{chosenCustomer.legalName}</strong> (you can still change it when raising one).</>
                      : <>Pick who you'll invoice for this project — it's filled in automatically when you raise an invoice.</>}
                    {" "}Not in the list? <a href="/customers?add=1" target="_blank" rel="noreferrer" className="ap-link">Add a customer ↗</a>
                  </span>
                </div>
              </div>

              {/* Dates */}
              <div className="ap-date-row">
                <div className="ap-field">
                  <div className="ap-label">Start Date <span className="ap-required">*</span></div>
                  <input className={`ap-input${errors.startDate ? " err" : ""}`} name="startDate" value={formData.startDate} onChange={handleChange} type="date" />
                  {errors.startDate && <div className="ap-err">⚠ {errors.startDate}</div>}
                </div>
                <div className="ap-field">
                  <div className="ap-label">End Date <span className="ap-required">*</span></div>
                  <input className={`ap-input${errors.endDate ? " err" : ""}`} name="endDate" value={formData.endDate} onChange={handleChange} type="date" min={formData.startDate} />
                  {errors.endDate && <div className="ap-err">⚠ {errors.endDate}</div>}
                </div>
              </div>

            <div className="ap-field">
              <div className="ap-label">Payment Days Cycle <span className="ap-required">*</span></div>
              <div className="ap-prefix-wrap">
                <input
                  className={`ap-input${errors.daysCycle ? " err" : ""}`}
                  name="daysCycle"
                  value={formData.daysCycle}
                  onChange={handleChange}
                  placeholder="e.g. 30"
                  type="number"
                  min="1"
                  style={{ paddingRight: 46 }}
                />
                <span className="ap-suffix">days</span>
              </div>
              {errors.daysCycle && <div className="ap-err">⚠ {errors.daysCycle}</div>}
              <div className="ap-cycle-hint">
                {fwd === 0 ? (
                  <>Earned income stays in the <strong>same month</strong> it was worked.</>
                ) : (
                  <>Earned income is forwarded <strong>{fwd} month{fwd > 1 ? "s" : ""}</strong> ahead in the income tracker.</>
                )}
              </div>
            </div>

            <div className="ap-field">
              <div className="ap-label">Billing Type <span className="ap-required">*</span></div>
              <div className="ap-type-group">
                {["hourly", "daily", "monthly", "milestone"].map((t) => (
                  <button key={t} className={`ap-type-btn${formData.projectType === t ? " active" : ""}`} onClick={() => handleTypeChange(t)} type="button">
                    {typeConfig[t].icon} {typeConfig[t].label}
                    {formData.projectType === t && <span style={{ fontSize: 11 }}>✓</span>}
                  </button>
                ))}
              </div>
              {errors.projectType && <div className="ap-err">⚠ {errors.projectType}</div>}
            </div>

            {formData.projectType === "monthly" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className="ap-section-label">Monthly Base Settings</div>
                <div className="ap-field">
                  <div className="ap-label" id="rule-label">Project Category</div>
                  <div className="ap-rule-grid" role="radiogroup" aria-labelledby="rule-label">
                    {[
                      { value: "standard", title: "Standard", text: "Rate × days worked ÷ working days in the month" },
                      { value: "exceptional", title: "Exceptional", text: "Full rate after a set number of days; fewer days are paid per day" },
                    ].map(o => (
                      <button key={o.value} type="button" role="radio" aria-checked={formData.billingRule === o.value}
                        className={`ap-opt ap-rule${formData.billingRule === o.value ? " active" : ""}`}
                        onClick={() => { setFormData(f => ({ ...f, billingRule: o.value })); setErrors(x => ({ ...x, fullPayDays: undefined })); }}>
                        <span className="ap-scope-l"><span className="ap-radio" />{o.title}</span>
                        <span className="ap-rule-text">{o.text}</span>
                      </button>
                    ))}
                  </div>
                </div>
                {formData.billingRule === "exceptional" && (
                  <div className="ap-field" style={{ maxWidth: 320 }}>
                    <label className="ap-label" htmlFor="full-pay-days">Days for Full Pay <span className="ap-required">*</span></label>
                    <input id="full-pay-days" type="number" min="1" max="31" step="1"
                      className={`ap-input${errors.fullPayDays ? " err" : ""}`}
                      value={formData.fullPayDays}
                      onChange={e => { const v = e.target.value; setFormData(f => ({ ...f, fullPayDays: v })); setErrors(x => ({ ...x, fullPayDays: undefined })); }}
                      placeholder="20" />
                    {errors.fullPayDays && <div className="ap-err">⚠ {errors.fullPayDays}</div>}
                    <div className="ap-cycle-hint">
                      {(() => {
                        const n = Number(formData.fullPayDays) > 0 ? Number(formData.fullPayDays) : 20;
                        return <>{n} days or more = full monthly rate (more days don't add extra). Fewer than {n} → rate × days ÷ {n}. E.g. ₹20,000/month: {n}, {n + 1} or {n + 2} days → ₹20,000 · {Math.max(1, n - 2)} days → ₹{Math.round(20000 * Math.max(1, n - 2) / n).toLocaleString("en-IN")}.</>;
                      })()}
                    </div>
                  </div>
                )}
                {isIntl && currencyPicker}
                {teamBlock}
                {!isIntl && taxBlock}
              </div>
            )}

            {(formData.projectType === "hourly" || formData.projectType === "daily") && (
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className="ap-section-label">
                  {formData.projectType === "hourly" ? "Hourly Rate Settings" : "Daily Rate Settings"}
                </div>
                {isIntl && currencyPicker}
                {teamBlock}
                {!isIntl && taxBlock}
              </div>
            )}

            {isMilestone && (
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className="ap-section-label">Milestone Settings</div>
                {isIntl && currencyPicker}
                <div className="ap-field" style={{ maxWidth: 320 }}>
                  <label className="ap-label" htmlFor="project-amount">Project Amount ({formData.currency}, before GST) <span className="ap-required">*</span></label>
                  <div className="ap-prefix-wrap">
                    <span className="ap-prefix">{sym}</span>
                    <input id="project-amount" className={`ap-input has-prefix${errors.projectAmount ? " err" : ""}`} name="projectAmount" type="number" min="0" step="any"
                      value={formData.projectAmount} onChange={handleChange} placeholder="e.g. 100000" />
                  </div>
                  {errors.projectAmount && <div className="ap-err">⚠ {errors.projectAmount}</div>}
                </div>

                <div className="ap-field">
                  <div className="ap-label">Milestones <span className="ap-required">*</span> <span className="ap-muted">(% of the project amount · due date)</span></div>
                  {formData.milestones.length > 0 && (
                    <div className="ap-rate-list">
                      {formData.milestones.map((m, i) => {
                        const amt = (Number(formData.projectAmount) || 0) * (Number(m.percent) || 0) / 100;
                        return (
                          <div key={m.key} className="ap-rate-row ap-ms-row">
                            <span className="ap-ms-no">{i + 1}</span>
                            <input className="ap-input ap-ms-name" value={m.name} onChange={(e) => setMilestone(m.key, "name", e.target.value)}
                              placeholder={`Milestone ${i + 1} (e.g. Design sign-off)`} aria-label={`Milestone ${i + 1} name`} />
                            <div className="ap-prefix-wrap ap-ms-pct">
                              <input className="ap-input" type="number" min="0" max="100" step="any" value={m.percent}
                                onChange={(e) => setMilestone(m.key, "percent", e.target.value)} placeholder="10" aria-label={`Milestone ${i + 1} percent`} style={{ paddingRight: 30 }} />
                              <span className="ap-suffix">%</span>
                            </div>
                            <span className="ap-ms-amt" title="Project amount × %">{sym}{fmt(amt)}</span>
                            <input className="ap-input ap-ms-date" type="date" value={m.dueDate} onChange={(e) => setMilestone(m.key, "dueDate", e.target.value)} aria-label={`Milestone ${i + 1} due date`} />
                            <button type="button" className="ap-rate-remove" aria-label={`Remove milestone ${i + 1}`} onClick={() => removeMilestone(m.key)}>×</button>
                          </div>
                        );
                      })}
                      <div className="ap-rate-total">
                        <span>{formData.milestones.length} milestone{formData.milestones.length !== 1 ? "s" : ""} · {fmtPct(msPercent)}% of the project</span>
                        <strong>{sym}{fmt((Number(formData.projectAmount) || 0) * msPercent / 100)}</strong>
                      </div>
                    </div>
                  )}
                  <button type="button" className="ap-btn ghost" style={{ alignSelf: "flex-start", marginTop: 8 }} onClick={addMilestone}><PlusIcon /> Add milestone</button>
                  {errors.milestones && <div className="ap-err">⚠ {errors.milestones}</div>}
                  <div className="ap-cycle-hint">
                    {msPercent < 99.9999 && formData.milestones.length > 0 && Number(formData.projectAmount) > 0
                      ? <>{fmtPct(100 - msPercent)}% ({sym}{fmt((Number(formData.projectAmount) || 0) * (100 - msPercent) / 100)}) isn't in a milestone yet. </>
                      : null}
                    Each milestone shows in the Project Tracker in its due date's month — raise its invoice from there (⋯ → Raise invoice). E.g. {sym}1,00,000 · 10% → {sym}10,000.
                  </div>
                </div>
                {!isIntl && taxBlock}
              </div>
            )}

            {/* ─── Attendance login for the assigned staff ─── */}
            {!isMilestone && <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="ap-section-label">Attendance Login</div>

              <div className="ap-time-row">
                <div className="ap-field">
                  <div className="ap-label">
                    Daily Login Time {formData.assignedStaff.length > 0 && <span className="ap-required">*</span>}
                  </div>
                  <input
                    className={`ap-input${errors.loginTime ? " err" : ""}`}
                    name="loginTime"
                    type="time"
                    value={formData.loginTime}
                    onChange={handleChange}
                  />
                  {errors.loginTime && <div className="ap-err">⚠ {errors.loginTime}</div>}
                </div>
                <div className="ap-field">
                  <div className="ap-label">Login Window <span style={{ color: "#9ca3af", fontWeight: 400 }}>(0 = all day)</span></div>
                  <div className="ap-prefix-wrap">
                    <input
                      className={`ap-input${errors.lateWindowMinutes ? " err" : ""}`}
                      name="lateWindowMinutes"
                      type="number"
                      min="0"
                      max="240"
                      value={formData.lateWindowMinutes}
                      onChange={handleChange}
                      placeholder="30"
                      style={{ paddingRight: 52 }}
                    />
                    <span className="ap-suffix">mins</span>
                  </div>
                  {errors.lateWindowMinutes && <div className="ap-err">⚠ {errors.lateWindowMinutes}</div>}
                </div>
              </div>

              <div className="ap-cycle-hint" style={{ marginTop: 0 }}>
                {formData.loginTime && formData.lateWindowMinutes !== "" && Number(formData.lateWindowMinutes) === 0 ? (
                  <>Window is <strong>0</strong> → staff can log in <strong>any time</strong> during the day and are marked Present.</>
                ) : formData.loginTime ? (
                  <>
                    Staff can log in from <strong>{fmtTime12(formData.loginTime)}</strong> to <strong>{fmtTime12(addMinutes(formData.loginTime, formData.lateWindowMinutes === "" ? 30 : (Number(formData.lateWindowMinutes) || 0)))}</strong> = Present ·
                    closed after that
                  </>
                ) : (
                  <>Set the time the assigned staff log in to this project each day.</>
                )}
              </div>
            </div>}

              <div className="ap-actions">
                <span className="ap-note"><span className="ap-required">*</span> Required fields</span>
                <div className="ap-btns">
                  <button type="button" className="ap-btn ghost" onClick={handleCancel} disabled={loading}>Cancel</button>
                  <button type="button" className="ap-btn primary" onClick={handleSubmit} disabled={loading}>
                    {loading ? <><span className="ap-spinner" /> Saving…</> : <><PlusIcon /> Add Project</>}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Error toast (bottom-right) */}
      {toast && toast.type === "error" && (
        <div className="ap-toast" role="alert">
          <span className="ap-toast-ic">!</span>
          {toast.msg}
        </div>
      )}

      {/* Full-screen success overlay */}
      {success && (
        <div className="ap-overlay" role="status">
          <div className="ap-ov-panel">
            <div className="ap-ov-glow" />
            <div className="ap-ov-check">
              <svg viewBox="0 0 80 80"><circle className="ap-ov-ring" cx="40" cy="40" r="36" /></svg>
              <div className="ap-ov-disc">
                <svg className="ap-ov-tick" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </div>
            </div>
            <div className="ap-ov-title">Project added</div>
            <div className="ap-ov-sub">Your project has been saved successfully.</div>
            <div className="ap-ov-progress"><div className="ap-ov-bar" /></div>
            <div className="ap-ov-foot"><span className="ap-ov-dot" /> Redirecting to projects…</div>
          </div>
        </div>
      )}
    </>
  );
};

export default AddProject;