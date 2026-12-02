import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";

const TABS = ["recurring", "one-time"];
const CACHE_KEY = 'local_employee_data_cache';
const API_BASE = import.meta.env.VITE_API_BASE;

// ── Autocomplete Input ────────────────────────────────────────────────────
const AutocompleteInput = ({ value, onChange, suggestions, placeholder, hasError, onBlur, autoFocus = false }) => {
  const [open, setOpen]           = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapRef                   = useRef(null);

  const filtered = value.trim()
    ? suggestions.filter((s) => s.toLowerCase().includes(value.toLowerCase()) && s.toLowerCase() !== value.toLowerCase())
    : suggestions; // show all when empty (on focus)

  // Close on outside click
  useEffect(() => {
    const handler = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleChange = (e) => {
    onChange(e.target.value);
    setOpen(true);
    setActiveIdx(-1);
  };

  const handleSelect = (val) => {
    onChange(val);
    setOpen(false);
    setActiveIdx(-1);
  };

  const handleKeyDown = (e) => {
    if (!open || filtered.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter" && activeIdx >= 0) {
      e.preventDefault();
      handleSelect(filtered[activeIdx]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  // Highlight matching portion
  const highlight = (text) => {
    const idx = text.toLowerCase().indexOf(value.toLowerCase());
    if (idx === -1 || !value.trim()) return text;
    return (
      <>
        {text.slice(0, idx)}
        <mark style={{ background: "#f3f4f6", color: "#18181b", padding: 0, borderRadius: 2, fontWeight: 600 }}>
          {text.slice(idx, idx + value.length)}
        </mark>
        {text.slice(idx + value.length)}
      </>
    );
  };

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <input
        className={`ep-input${hasError ? " err" : ""}`}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={() => filtered.length > 0 && setOpen(true)}
        onBlur={onBlur}
        placeholder={placeholder}
        type="text"
        autoFocus={autoFocus}
        autoComplete="off"
      />
      {open && filtered.length > 0 && (
        <ul className="ep-autocomplete-list">
          {filtered.map((item, i) => (
            <li
              key={item}
              className={`ep-autocomplete-item${i === activeIdx ? " active" : ""}`}
              onMouseDown={() => handleSelect(item)}
              onMouseEnter={() => setActiveIdx(i)}
            >
              <span className="ep-ac-icon">🏷</span>
              <span>{highlight(item)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// ── Main Component ────────────────────────────────────────────────────────
const Employee = () => {
  const navigate = useNavigate();

  const [expenseType, setExpenseType]           = useState("");
  const [expenseTypeError, setExpenseTypeError] = useState("");
  const [expenseName, setExpenseName]           = useState("");
  const [expenseNameError, setExpenseNameError] = useState("");
  const [existingTypes, setExistingTypes]       = useState([]);
  // Full list of {expenseType, expenseName} so name suggestions can be
  // scoped to the chosen type.
  const [existingExpenses, setExistingExpenses] = useState([]);

  // Broad segregation bucket: "Home" or "Office". Defaults to Office.
  const [category, setCategory] = useState("Office");

  const [type, setType] = useState("recurring");

  const [recurringData, setRecurringData] = useState({ amount: "", startDate: "", endDate: "" });
  const [oneTimeData, setOneTimeData]     = useState({ amount: "", date: "" });
  const [errors, setErrors]               = useState({});
  const [toast, setToast]                 = useState(null);
  const [success, setSuccess]             = useState(false);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  // Fetch existing expense types + names for autocomplete
  useEffect(() => {
    const ingest = (data) => {
      const types = [...new Set(data.map((e) => e.expenseType).filter(Boolean))];
      setExistingTypes(types);
      setExistingExpenses(
        data
          .filter((e) => e.expenseName)
          .map((e) => ({ expenseType: e.expenseType || "", expenseName: e.expenseName }))
      );
    };

    const load = async () => {
      try {
        const cached = sessionStorage.getItem(CACHE_KEY);
        const employees = cached ? JSON.parse(cached) : null;

        if (employees) {
          ingest(employees);
        } else {
          const res = await fetch(`${API_BASE}/employee/all`);
          if (res.ok) {
            const data = await res.json();
            ingest(data);
          }
        }
      } catch (err) {
        console.warn("Could not load expense data for autocomplete:", err);
      }
    };
    load();
  }, []);

  // Name suggestions: if the typed type matches an existing type, scope names
  // to that type; otherwise suggest all known names. De-duplicated.
  const typeMatch = expenseType.trim().toLowerCase();
  const nameSuggestions = (() => {
    const scoped = typeMatch
      ? existingExpenses.filter((e) => e.expenseType.toLowerCase() === typeMatch)
      : [];
    const source = scoped.length > 0 ? scoped : existingExpenses;
    return [...new Set(source.map((e) => e.expenseName))];
  })();

  const handleRecurringChange = (e) => {
    const { name, value } = e.target;
    setRecurringData((p) => ({ ...p, [name]: value }));
    if (errors[name]) setErrors((p) => ({ ...p, [name]: false }));
  };

  const handleOneTimeChange = (e) => {
    const { name, value } = e.target;
    setOneTimeData((p) => ({ ...p, [name]: value }));
    if (errors[name]) setErrors((p) => ({ ...p, [name]: false }));
  };

  const handleTabChange = (tab) => { setType(tab); setErrors({}); };

  const parseDate = (val) => {
    val = val.trim();
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(val)) {
      const [day, month, year] = val.split("/");
      return new Date(`${year}-${month.padStart(2,"0")}-${day.padStart(2,"0")}`);
    }
    if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(val)) {
      const [day, month, year] = val.split("-");
      return new Date(`${year}-${month.padStart(2,"0")}-${day.padStart(2,"0")}`);
    }
    return new Date(val);
  };

  const validate = () => {
    const e = {};
    if (!expenseType.trim()) e.expenseType = "Expense type is required";
    if (!expenseName.trim()) e.expenseName = "Expense name is required";
    if (type === "recurring") {
      if (!recurringData.amount)    e.amount    = "Amount is required";
      if (!recurringData.startDate) e.startDate = "Start date is required";
    } else {
      if (!oneTimeData.amount) e.amount = "Amount is required";
      if (!oneTimeData.date.trim()) { e.date = "Date is required"; }
      else { const p = parseDate(oneTimeData.date); if (isNaN(p.getTime())) e.date = "Enter a valid date (e.g. 25/05/2025)"; }
    }
    return e;
  };

  const handleSubmit = async () => {
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setExpenseTypeError(newErrors.expenseType || "");
      setExpenseNameError(newErrors.expenseName || "");
      setErrors(newErrors);
      showToast("Please fill in all required fields.");
      return;
    }

    let payload;
    if (type === "recurring") {
      payload = { type: "recurring", category, expenseType: expenseType.trim(), expenseName: expenseName.trim(), amount: Number(recurringData.amount), startDate: recurringData.startDate, endDate: recurringData.endDate || null };
    } else {
      const parsed = parseDate(oneTimeData.date);
      payload = { type: "one-time", category, expenseType: expenseType.trim(), expenseName: expenseName.trim(), amount: Number(oneTimeData.amount), date: parsed.toISOString().split("T")[0] };
    }

    try {
      const response = await fetch(`${API_BASE}/employee/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const err = await response.json();
        showToast(err.message || "Server error. Please try again.");
        return;
      }

      await response.json();

      // SMART CACHE INVALIDATION
      sessionStorage.removeItem(CACHE_KEY);

      setSuccess(true);
      setTimeout(() => {
        setSuccess(false);
        navigate("/employeetable");
      }, 2800);
    } catch (err) {
      console.error(err);
      showToast("Something went wrong!");
    }
  };

  const handleCancel = () => navigate("/employeetable");

  // ── Live receipt preview values (display only) ──
  const previewAmount = type === "recurring" ? recurringData.amount : oneTimeData.amount;
  const previewAmountNum = Number(previewAmount);
  const previewAmountStr =
    previewAmount && !isNaN(previewAmountNum)
      ? previewAmountNum.toLocaleString("en-IN")
      : null;
  const fmtNiceDate = (val) => {
    if (!val) return null;
    const d = type === "recurring" ? new Date(val) : parseDate(val);
    if (isNaN(d?.getTime?.())) return val;
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };
  const previewStart = type === "recurring" ? fmtNiceDate(recurringData.startDate) : null;
  const previewEnd   = type === "recurring" ? fmtNiceDate(recurringData.endDate) : null;
  const previewDate  = type === "one-time" ? fmtNiceDate(oneTimeData.date) : null;

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500&display=swap');
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; }
        input[type=number] { -moz-appearance: textfield; }

        .ep-page {
          width: 100%; min-height: 100vh; background: #f8fafc; color: #0f172a;
          padding: clamp(16px, 2.4vw, 36px) clamp(14px, 2.6vw, 40px) 64px;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        }
        .ep-wrap { max-width: 1240px; margin: 0 auto; }

        /* Page header */
        .ep-crumb { display: flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 600; letter-spacing: 1.3px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .ep-crumb .sep { color: #cbd5e1; }
        .ep-title { font-size: clamp(26px, 2.4vw, 32px); font-weight: 700; color: #0f172a; letter-spacing: -0.7px; line-height: 1.15; }
        .ep-sub { font-size: 15px; color: #64748b; margin-top: 6px; line-height: 1.5; }

        /* Card */
        .ep-shell {
          margin-top: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px;
          box-shadow: 0 1px 3px rgba(15,23,42,0.04); overflow: hidden;
        }
        .ep-accent { height: 6px; background: linear-gradient(90deg, #4f46e5 0%, #6366f1 50%, #38bdf8 100%); }
        .ep-body { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: clamp(20px, 3vw, 40px); padding: clamp(20px, 3vw, 40px); align-items: start; }
        .ep-form-col { display: flex; flex-direction: column; gap: 4px; }

        /* Live preview */
        .ep-receipt {
          align-self: stretch; display: flex; flex-direction: column;
          background: linear-gradient(180deg, #f8fafc 0%, rgba(241,245,249,0.6) 100%);
          border: 1px solid #e2e8f0; border-radius: 20px; padding: clamp(20px, 2vw, 30px);
          box-shadow: inset 0 2px 4px rgba(15,23,42,0.04);
          position: sticky; top: 20px;
        }
        .ep-rc-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; }
        .ep-rc-tag { font-size: 13px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; color: #94a3b8; }
        .ep-rc-pill { font-size: 14px; font-weight: 600; padding: 4px 13px; border-radius: 99px; }
        .ep-rc-pill.recurring { background: #e0e7ff; color: #3730a3; }
        .ep-rc-pill.onetime { background: #fef3c7; color: #b45309; }
        .ep-rc-amount { font-size: clamp(32px, 3vw, 42px); font-weight: 800; color: #0f172a; letter-spacing: -1px; font-variant-numeric: tabular-nums; line-height: 1.1; display: flex; align-items: baseline; gap: 4px; }
        .ep-rc-amount .cur { font-size: 0.7em; color: #94a3b8; font-weight: 700; }
        .ep-rc-amount.empty .num { color: #0f172a; }
        .ep-rc-name { font-size: 19px; font-weight: 600; color: #475569; margin-top: 10px; min-height: 24px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ep-rc-name.filled { color: #0f172a; }
        .ep-rc-type { font-size: 14px; color: #94a3b8; margin-top: 3px; min-height: 18px; }
        .ep-rc-section { margin-top: 20px; padding-bottom: 20px; border-bottom: 1px solid rgba(226,232,240,0.9); }
        .ep-rc-label { display: block; font-size: 13px; font-weight: 500; letter-spacing: 1.1px; text-transform: uppercase; color: #94a3b8; margin-bottom: 8px; }
        .ep-rc-cat { display: inline-flex; align-items: center; gap: 7px; font-size: 15px; font-weight: 500; color: #1e293b; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 7px 14px; box-shadow: 0 1px 1px rgba(15,23,42,0.03); }
        .ep-rc-rows { margin-top: 18px; display: flex; flex-direction: column; gap: 14px; }
        .ep-rc-row { display: flex; align-items: center; justify-content: space-between; font-size: 15px; }
        .ep-rc-row .k { color: #64748b; font-weight: 500; }
        .ep-rc-row .v { color: #1e293b; font-weight: 600; font-variant-numeric: tabular-nums; }
        .ep-rc-row .v.muted { color: #1e293b; }
        .ep-rc-foot { margin-top: auto; padding-top: 22px; border-top: 1px solid rgba(226,232,240,0.6); display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13.5px; color: #94a3b8; }
        .ep-rc-foot-left { display: flex; align-items: center; gap: 8px; }
        .ep-rc-spacer { flex: 1; min-height: 24px; }
        .ep-ping { position: relative; width: 9px; height: 9px; display: inline-flex; }
        .ep-ping::before { content: ''; position: absolute; inset: 0; border-radius: 50%; background: #34d399; opacity: 0.7; animation: epPing 1.4s cubic-bezier(0,0,0.2,1) infinite; }
        .ep-ping::after { content: ''; position: relative; width: 9px; height: 9px; border-radius: 50%; background: #10b981; }
        @keyframes epPing { 75%, 100% { transform: scale(2.2); opacity: 0; } }
        .ep-rc-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12.5px; color: #94a3b8; }

        /* Fields */
        .ep-section-divider { font-size: 13.5px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 1.2px; padding-top: 22px; border-top: 1px solid #f1f5f9; margin: 8px 0 18px; }
        .ep-field { display: flex; flex-direction: column; margin-bottom: 26px; }
        .ep-field:last-child { margin-bottom: 0; }
        .ep-label { font-size: 14px; font-weight: 600; color: #334155; letter-spacing: 0.8px; text-transform: uppercase; margin-bottom: 10px; }
        .ep-required { color: #f43f5e; margin-left: 3px; }
        .ep-input { width: 100%; height: 52px; padding: 0 18px; border-radius: 12px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; font-size: 16px; font-family: 'Inter', sans-serif; outline: none; transition: border-color 0.18s, box-shadow 0.18s; }
        .ep-input::placeholder { color: #94a3b8; }
        .ep-input:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.15); }
        .ep-input:hover:not(:focus) { border-color: #94a3b8; }
        .ep-input.err { border-color: #f43f5e; background: #fff1f2; }
        .ep-input.has-prefix { padding-left: 40px; font-size: 18px; font-weight: 500; height: 56px; }
        .ep-input[type=date] { color: #334155; }
        .ep-hint { font-size: 14px; color: #94a3b8; margin-top: 8px; }
        .ep-err  { font-size: 13.5px; color: #e11d48; font-weight: 500; margin-top: 8px; }
        .ep-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
        .ep-prefix-wrap { position: relative; display: flex; align-items: center; }
        .ep-prefix { position: absolute; left: 17px; font-size: 18px; font-weight: 500; color: #94a3b8; pointer-events: none; z-index: 1; }
        .ep-tab-row { display: flex; background: #f1f5f9; border-radius: 14px; padding: 5px; gap: 4px; margin-bottom: 26px; }
        .ep-tab { flex: 1; display: flex; align-items: center; justify-content: center; gap: 8px; height: 44px; border: none; background: transparent; cursor: pointer; font-size: 15px; font-weight: 600; color: #64748b; font-family: 'Inter', sans-serif; transition: all 0.15s; border-radius: 10px; }
        .ep-tab:hover { color: #0f172a; }
        .ep-tab.active { color: #4338ca; background: #ffffff; box-shadow: 0 1px 3px rgba(15,23,42,0.1); }
        .ep-tab .ic-rec { color: #4f46e5; }
        .ep-tab .ic-one { color: #f59e0b; }

        /* Category toggle (Home / Office) */
        .ep-cat-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
        .ep-cat-btn { display: flex; align-items: center; justify-content: center; gap: 12px; height: 68px; border-radius: 14px; border: 1px solid #e2e8f0; background: #fff; color: #334155; font-family: 'Inter', sans-serif; font-size: 18px; font-weight: 500; cursor: pointer; transition: all 0.15s; }
        .ep-cat-btn:hover { background: #f8fafc; border-color: #cbd5e1; }
        .ep-cat-btn.active { border: 2px solid #0f172a; background: #0f172a; color: #fff; box-shadow: 0 4px 12px rgba(15,23,42,0.2); }
        .ep-cat-ic { font-size: 22px; }

        .ep-footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin: 0 clamp(20px, 3vw, 40px); padding: 26px 0 clamp(20px, 3vw, 34px); border-top: 1px solid #f1f5f9; }
        .ep-footer-note { font-size: 15px; color: #94a3b8; }
        .ep-btn-group { display: flex; gap: 14px; }
        .ep-btn-cancel { height: 48px; padding: 0 26px; border-radius: 12px; border: 1px solid #cbd5e1; background: #fff; font-family: 'Inter', sans-serif; font-size: 15.5px; font-weight: 600; color: #334155; cursor: pointer; transition: all 0.15s; }
        .ep-btn-cancel:hover { background: #f8fafc; color: #0f172a; }
        .ep-btn-submit { display: flex; align-items: center; gap: 9px; height: 48px; padding: 0 26px; border-radius: 12px; border: none; background: #0f172a; font-family: 'Inter', sans-serif; font-size: 15.5px; font-weight: 600; color: #fff; cursor: pointer; transition: background 0.15s, transform 0.1s; box-shadow: 0 2px 8px rgba(15,23,42,0.2); }
        .ep-btn-submit:hover { background: #000; transform: translateY(-1px); }
        .ep-btn-submit:active { transform: translateY(0); }

        /* ── Autocomplete dropdown ── */
        .ep-autocomplete-list {
          position: absolute; top: calc(100% + 6px); left: 0; right: 0;
          background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px;
          box-shadow: 0 12px 32px rgba(15,23,42,0.14); list-style: none;
          z-index: 100; padding: 5px; max-height: 240px; overflow-y: auto;
        }
        .ep-autocomplete-item { display: flex; align-items: center; gap: 10px; padding: 10px 13px; font-size: 15px; color: #334155; border-radius: 9px; cursor: pointer; transition: background 0.12s; font-family: 'Inter', sans-serif; }
        .ep-autocomplete-item:hover, .ep-autocomplete-item.active { background: #eef2ff; color: #3730a3; }
        .ep-ac-icon { font-size: 13px; flex-shrink: 0; opacity: 0.7; }

        /* ── Error toast ── */
        .ep-toast { position: fixed; bottom: 26px; left: 50%; transform: translateX(-50%); padding: 13px 18px; border-radius: 12px; font-family: 'Inter', sans-serif; font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 10px; z-index: 9999; box-shadow: 0 10px 30px rgba(15,23,42,0.18); animation: toastIn 0.28s cubic-bezier(0.18,0.89,0.32,1.28); max-width: 380px; background: #ffffff; color: #e11d48; border: 1px solid #fecdd3; }
        .ep-toast-ic { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; flex-shrink: 0; background: #f43f5e; }
        @keyframes toastIn { from { opacity: 0; transform: translate(-50%, 16px) scale(0.96); } to { opacity: 1; transform: translate(-50%, 0) scale(1); } }

        @media (max-width: 900px) {
          .ep-body { grid-template-columns: 1fr; }
          .ep-receipt { position: static; }
        }
        @media (max-width: 560px) {
          .ep-grid { grid-template-columns: 1fr; }
          .ep-cat-btn { height: 56px; font-size: 16px; }
          .ep-footer { flex-direction: column-reverse; align-items: stretch; }
          .ep-btn-group > button { flex: 1; justify-content: center; }
        }

        /* ── Full-screen success overlay ── */
        .ep-overlay {
          position: fixed; inset: 0; z-index: 10000;
          display: flex; align-items: center; justify-content: center;
          background: rgba(248,250,252,0.72);
          backdrop-filter: blur(10px) saturate(1.1);
          -webkit-backdrop-filter: blur(10px) saturate(1.1);
          animation: ovFade 0.4s ease forwards;
          font-family: 'Inter', sans-serif;
        }
        @keyframes ovFade { from { opacity: 0; } to { opacity: 1; } }

        .ep-ov-panel {
          position: relative;
          width: 100%; max-width: 380px; margin: 0 20px;
          background: rgba(255,255,255,0.85);
          border: 1px solid rgba(255,255,255,0.9);
          border-radius: 24px;
          padding: 40px 36px 32px;
          text-align: center;
          box-shadow: 0 24px 80px rgba(16,24,40,0.18), 0 2px 8px rgba(16,24,40,0.06);
          animation: panelIn 0.5s cubic-bezier(0.18,0.89,0.32,1.28) forwards;
          overflow: hidden;
        }
        @keyframes panelIn { from { opacity: 0; transform: translateY(18px) scale(0.95); } to { opacity: 1; transform: translateY(0) scale(1); } }

        .ep-ov-glow {
          position: absolute; top: -40px; left: 50%; transform: translateX(-50%);
          width: 260px; height: 260px; border-radius: 50%;
          background: radial-gradient(circle, rgba(34,197,94,0.16) 0%, rgba(34,197,94,0) 70%);
          pointer-events: none;
        }

        .ep-ov-check { position: relative; width: 76px; height: 76px; margin: 0 auto 22px; }
        .ep-ov-check > svg { width: 100%; height: 100%; transform: rotate(-90deg); }
        .ep-ov-ring {
          fill: none; stroke: #22c55e; stroke-width: 4; stroke-linecap: round;
          stroke-dasharray: 226; stroke-dashoffset: 226;
          animation: ringDraw 0.7s ease forwards 0.15s;
        }
        @keyframes ringDraw { to { stroke-dashoffset: 0; } }
        .ep-ov-disc {
          position: absolute; inset: 12px; border-radius: 50%;
          background: linear-gradient(135deg, #22c55e, #16a34a);
          display: flex; align-items: center; justify-content: center;
          transform: scale(0); animation: discPop 0.45s cubic-bezier(0.18,0.89,0.32,1.28) forwards 0.45s;
          box-shadow: 0 6px 18px rgba(34,197,94,0.35);
        }
        @keyframes discPop { from { transform: scale(0); } 60% { transform: scale(1.12); } to { transform: scale(1); } }
        .ep-ov-tick { width: 30px; height: 30px; transform: none !important; }
        .ep-ov-tick path {
          fill: none; stroke: #fff; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round;
          stroke-dasharray: 40; stroke-dashoffset: 40;
          animation: tickDraw 0.4s ease forwards 0.7s;
        }
        @keyframes tickDraw { to { stroke-dashoffset: 0; } }

        .ep-ov-title {
          font-size: 21px; font-weight: 600; color: #18181b; letter-spacing: -0.3px;
          margin-bottom: 7px; opacity: 0; animation: fadeUp 0.45s ease forwards 0.7s;
        }
        .ep-ov-sub {
          font-size: 13.5px; color: #6b7280; line-height: 1.5;
          opacity: 0; animation: fadeUp 0.45s ease forwards 0.82s;
        }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

        .ep-ov-progress {
          margin-top: 24px; height: 4px; width: 100%;
          background: #eef0f2; border-radius: 99px; overflow: hidden;
          opacity: 0; animation: fadeUp 0.4s ease forwards 0.95s;
        }
        .ep-ov-bar {
          height: 100%; width: 100%;
          background: linear-gradient(90deg, #22c55e, #16a34a);
          border-radius: 99px;
          transform-origin: left;
          transform: scaleX(0);
          animation: barFill 1.8s linear forwards 1s;
        }
        @keyframes barFill { from { transform: scaleX(0); } to { transform: scaleX(1); } }

        .ep-ov-foot {
          margin-top: 12px; font-size: 11.5px; color: #9ca3af;
          display: flex; align-items: center; justify-content: center; gap: 6px;
          opacity: 0; animation: fadeUp 0.4s ease forwards 1s;
        }
        .ep-ov-dot { width: 5px; height: 5px; border-radius: 50%; background: #22c55e; animation: pulse 1s ease-in-out infinite; }
        @keyframes pulse { 0%,100% { opacity: 0.3; } 50% { opacity: 1; } }

        @media (max-width: 760px) {
          .ep-body { grid-template-columns: 1fr; }
          .ep-form-col { border-right: none; border-bottom: 1px solid #f1f1f1; padding: 20px 18px; }
          .ep-receipt { padding: 20px 18px 26px; }
          .ep-band { padding: 22px 20px 20px; }
          .ep-band-title { font-size: 22px; }
          .ep-footer { padding: 16px 18px; }
          .ep-grid { grid-template-columns: 1fr; }
          .ep-toast { left: 16px; right: 16px; bottom: 16px; max-width: none; }
        }
      `}</style>

      <div className="ep-page">
        <div className="ep-wrap">

          {/* Page header */}
          <div className="ep-crumb">
            <span>Corporate Ledger</span>
            <span className="sep">/</span>
            <span>Expense Entry</span>
          </div>
          <h1 className="ep-title">Add New Expense</h1>
          <p className="ep-sub">Fill in the details to register a recurring or one-time expense record. Your entry previews on the right as you type.</p>

          <div className="ep-shell">
            <div className="ep-accent" />

            <div className="ep-body">

              {/* ── Form column ── */}
              <div className="ep-form-col">

                {/* Category toggle: Home / Office */}
                <div className="ep-field">
                  <label className="ep-label">Category <span className="ep-required">*</span></label>
                  <div className="ep-cat-row">
                    {["Home", "Office"].map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`ep-cat-btn${category === c ? " active" : ""}`}
                        onClick={() => setCategory(c)}
                        aria-pressed={category === c}
                      >
                        <span className="ep-cat-ic">{c === "Home" ? "🏡" : "🏢"}</span>
                        {c}
                      </button>
                    ))}
                  </div>
                  <span className="ep-hint">Which bucket this expense belongs to</span>
                </div>

                {/* Expense Type — with autocomplete */}
                <div className="ep-field">
                  <label className="ep-label">Expense Type <span className="ep-required">*</span></label>
                  <AutocompleteInput
                    value={expenseType}
                    onChange={(val) => { setExpenseType(val); if (expenseTypeError) setExpenseTypeError(""); }}
                    suggestions={existingTypes}
                    placeholder="e.g. Salary, Rent, Utilities…"
                    hasError={!!expenseTypeError}
                    onBlur={() => {}}
                    autoFocus
                  />
                  {expenseTypeError
                    ? <span className="ep-err">⚠ {expenseTypeError}</span>
                    : <span className="ep-hint">The broad category this expense belongs to</span>}
                </div>

                {/* Expense Name — with autocomplete */}
                <div className="ep-field">
                  <label className="ep-label">Expense Name <span className="ep-required">*</span></label>
                  <AutocompleteInput
                    value={expenseName}
                    onChange={(val) => { setExpenseName(val); if (expenseNameError) setExpenseNameError(""); }}
                    suggestions={nameSuggestions}
                    placeholder="e.g. Office Supplies, Rahul Salary…"
                    hasError={!!expenseNameError}
                    onBlur={() => {}}
                  />
                  {expenseNameError
                    ? <span className="ep-err">⚠ {expenseNameError}</span>
                    : <span className="ep-hint">
                        {expenseType.trim() && nameSuggestions.length > 0
                          ? `Existing names under "${expenseType.trim()}" — or type a new one`
                          : "The specific label for this expense record"}
                      </span>}
                </div>

                {/* Amount & schedule */}
                <div className="ep-section-divider">Amount &amp; Schedule</div>

                <div className="ep-tab-row" role="tablist">
                  {TABS.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={type === tab}
                      className={`ep-tab${type === tab ? " active" : ""}`}
                      onClick={() => handleTabChange(tab)}
                    >
                      {tab === "recurring" ? (
                        <>
                          <svg className="ic-rec" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2" /><polyline points="21 3 21 9 15 9" /><polyline points="3 21 3 15 9 15" /></svg>
                          Recurring
                        </>
                      ) : (
                        <>
                          <svg className="ic-one" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" /></svg>
                          One-Time
                        </>
                      )}
                    </button>
                  ))}
                </div>

                {type === "recurring" ? (
                  <RecurringForm data={recurringData} errors={errors} onChange={handleRecurringChange} />
                ) : (
                  <OneTimeForm data={oneTimeData} errors={errors} onChange={handleOneTimeChange} />
                )}
              </div>

              {/* ── Live preview ── */}
              <div className="ep-receipt" aria-live="polite">
                <div className="ep-rc-head">
                  <span className="ep-rc-tag">Draft Entry</span>
                  <span className={`ep-rc-pill ${type === "recurring" ? "recurring" : "onetime"}`}>
                    {type === "recurring" ? "Recurring" : "One-time"}
                  </span>
                </div>

                <div className={`ep-rc-amount${previewAmountStr ? "" : " empty"}`}>
                  <span className="cur">₹</span><span className="num">{previewAmountStr || "0"}</span>
                </div>
                <div className={`ep-rc-name${expenseName.trim() ? " filled" : ""}`} title={expenseName.trim() || undefined}>
                  {expenseName.trim() || "Expense Name"}
                </div>
                {expenseType.trim() && <div className="ep-rc-type">{expenseType.trim()}</div>}

                <div className="ep-rc-section">
                  <span className="ep-rc-label">Category</span>
                  <span className="ep-rc-cat">{category === "Home" ? "🏡" : "🏢"} {category}</span>
                </div>

                <div className="ep-rc-rows">
                  {type === "recurring" ? (
                    <>
                      <div className="ep-rc-row"><span className="k">Frequency</span><span className="v">Every month</span></div>
                      <div className="ep-rc-row"><span className="k">Starts</span><span className="v">{previewStart || "—"}</span></div>
                      <div className="ep-rc-row"><span className="k">Ends</span><span className="v">{previewEnd || "Ongoing"}</span></div>
                    </>
                  ) : (
                    <>
                      <div className="ep-rc-row"><span className="k">Type</span><span className="v">Single payment</span></div>
                      <div className="ep-rc-row"><span className="k">Date</span><span className="v">{previewDate || "—"}</span></div>
                    </>
                  )}
                </div>

                <div className="ep-rc-spacer" />
                <div className="ep-rc-foot">
                  <span className="ep-rc-foot-left"><span className="ep-ping" /> Live preview • saved on submit</span>
                  <span className="ep-rc-mono">Expense Ledger</span>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="ep-footer">
              <span className="ep-footer-note"><span style={{ color: "#f43f5e" }}>*</span> Required fields</span>
              <div className="ep-btn-group">
                <button type="button" className="ep-btn-cancel" onClick={handleCancel}>Cancel</button>
                <button type="button" className="ep-btn-submit" onClick={handleSubmit}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                  Add Expense
                </button>
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* Error toast (bottom-right) */}
      {toast && (
        <div className="ep-toast">
          <span className="ep-toast-ic">!</span>
          {toast}
        </div>
      )}

      {/* Full-screen success overlay */}
      {success && (
        <div className="ep-overlay">
          <div className="ep-ov-panel">
            <div className="ep-ov-glow" />
            <div className="ep-ov-check">
              <svg viewBox="0 0 80 80">
                <circle className="ep-ov-ring" cx="40" cy="40" r="36" />
              </svg>
              <div className="ep-ov-disc">
                <svg className="ep-ov-tick" viewBox="0 0 24 24">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </div>
            </div>
            <div className="ep-ov-title">Expense added</div>
            <div className="ep-ov-sub">Your expense record has been saved successfully.</div>
            <div className="ep-ov-progress"><div className="ep-ov-bar" /></div>
            <div className="ep-ov-foot">
              <span className="ep-ov-dot" /> Redirecting to expenses&hellip;
            </div>
          </div>
        </div>
      )}
    </>
  );
};

const RecurringForm = ({ data, errors, onChange }) => (
  <div>
    <div className="ep-field">
      <label className="ep-label">Amount <span className="ep-required">*</span></label>
      <div className="ep-prefix-wrap">
        <span className="ep-prefix">₹</span>
        <input className={`ep-input has-prefix${errors.amount ? " err" : ""}`} name="amount" value={data.amount} onChange={onChange} placeholder="0.00" type="number" min="0" />
      </div>
      {errors.amount && <span className="ep-err">⚠ {errors.amount}</span>}
    </div>
    <div className="ep-grid">
      <div className="ep-field">
        <label className="ep-label">Start Date <span className="ep-required">*</span></label>
        <input className={`ep-input${errors.startDate ? " err" : ""}`} name="startDate" value={data.startDate} onChange={onChange} type="date" />
        {errors.startDate && <span className="ep-err">⚠ {errors.startDate}</span>}
      </div>
      <div className="ep-field">
        <label className="ep-label">End Date</label>
        <input className="ep-input" name="endDate" value={data.endDate} onChange={onChange} type="date" />
      </div>
    </div>
  </div>
);

const OneTimeForm = ({ data, errors, onChange }) => (
  <div>
    <div className="ep-field">
      <label className="ep-label">Amount <span className="ep-required">*</span></label>
      <div className="ep-prefix-wrap">
        <span className="ep-prefix">₹</span>
        <input className={`ep-input has-prefix${errors.amount ? " err" : ""}`} name="amount" value={data.amount} onChange={onChange} placeholder="0.00" type="number" min="0" />
      </div>
      {errors.amount && <span className="ep-err">⚠ {errors.amount}</span>}
    </div>
    <div className="ep-field">
      <label className="ep-label">Date <span className="ep-required">*</span></label>
      <input className={`ep-input${errors.date ? " err" : ""}`} name="date" value={data.date} onChange={onChange} placeholder="e.g. 25/05/2025 or 25-05-2025" type="text" />
      {errors.date ? <span className="ep-err">⚠ {errors.date}</span> : <span className="ep-hint">Type the date in any common format</span>}
    </div>
  </div>
);

export default Employee;