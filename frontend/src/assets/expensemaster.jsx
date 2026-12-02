import React, { useEffect, useState, useRef } from "react";

const API_BASE = import.meta.env.VITE_API_BASE;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

// Financial year (April -> March). Calendar month indices in FY display order.
const FY_ORDER = [3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2];

function calYearForFYMonth(fyStartYear, monthIndex) {
  return monthIndex >= 3 ? fyStartYear : fyStartYear + 1;
}

function toFYStartYear(d) {
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
}

function fyLabel(fyStartYear) {
  const next = String((fyStartYear + 1) % 100).padStart(2, "0");
  return `FY ${fyStartYear}-${next}`;
}

const fmt = (n) => "\u20B9" + Number(n || 0).toLocaleString("en-IN");

// Parse a date string at UTC midnight, then rebuild it in local time using the
// UTC calendar parts. This prevents a "2026-01-01" value (UTC midnight) from
// rolling back to Dec 31 in a behind-UTC timezone or shifting months elsewhere.
function parseUTCDate(dateStr) {
  if (!dateStr) return new Date(NaN);
  const d = new Date(dateStr);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const PERIOD_OPTIONS = [
  { key: "all", label: "Full Year", months: FY_ORDER },
  { key: "q1",  label: "Q1", months: [3, 4, 5],    sub: "Apr \u2013 Jun" },
  { key: "q2",  label: "Q2", months: [6, 7, 8],    sub: "Jul \u2013 Sep" },
  { key: "q3",  label: "Q3", months: [9, 10, 11],  sub: "Oct \u2013 Dec" },
  { key: "q4",  label: "Q4", months: [0, 1, 2],    sub: "Jan \u2013 Mar" },
  { key: "h1",  label: "H1", months: [3, 4, 5, 6, 7, 8],    sub: "Apr \u2013 Sep" },
  { key: "h2",  label: "H2", months: [9, 10, 11, 0, 1, 2],  sub: "Oct \u2013 Mar" },
];

function getYearsFromExpenses(expenses) {
  const years = new Set();
  expenses.forEach((exp) => {
    if (exp.type === "recurring") {
      const start = toFYStartYear(parseUTCDate(exp.startDate));
      const end = exp.endDate ? toFYStartYear(parseUTCDate(exp.endDate)) : toFYStartYear(new Date());
      for (let y = start; y <= Math.max(start, end); y++) years.add(y);
    } else if (exp.type === "one-time") {
      years.add(toFYStartYear(parseUTCDate(exp.date)));
    }
  });
  return Array.from(years).sort((a, b) => b - a);
}

function isRecurringActiveInMonth(exp, year, monthIndex) {
  const start = parseUTCDate(exp.startDate);
  const end = exp.endDate ? parseUTCDate(exp.endDate) : null;
  const monthStart = new Date(year, monthIndex, 1);
  const monthEnd = new Date(year, monthIndex + 1, 0);
  if (start > monthEnd) return false;
  if (end && end < monthStart) return false;
  return true;
}

function getOneTimeForMonth(expenses, year, monthIndex) {
  return expenses.filter((exp) => {
    if (exp.type !== "one-time") return false;
    const d = parseUTCDate(exp.date);
    return d.getFullYear() === year && d.getMonth() === monthIndex;
  });
}

function getRecurringForMonth(expenses, year, monthIndex) {
  return expenses.filter(
    (exp) => exp.type === "recurring" && isRecurringActiveInMonth(exp, year, monthIndex)
  );
}

function getMonthTotal(expenses, year, monthIndex) {
  const recurring = getRecurringForMonth(expenses, year, monthIndex);
  const oneTime = getOneTimeForMonth(expenses, year, monthIndex);
  return (
    recurring.reduce((s, e) => s + e.amount, 0) +
    oneTime.reduce((s, e) => s + e.amount, 0)
  );
}

function ExpenseAvatar({ name = "", oneTime = false }) {
  if (oneTime) {
    return (
      <div style={{
        width: 40, height: 40, borderRadius: 10, flexShrink: 0,
        background: "#fffbeb", border: "1px solid #fde68a",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 13,
      }}>{"\u26A1"}</div>
    );
  }
  const palette = ["#4f46e5", "#0891b2", "#7c3aed", "#0d9488", "#2563eb", "#db2777"];
  const color = palette[(name.charCodeAt(0) || 0) % palette.length];
  const initials = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <div style={{
      width: 40, height: 40, borderRadius: 10, flexShrink: 0,
      background: color + "10", border: `1px solid ${color}30`,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: 15, fontWeight: 600, color,
    }}>
      {initials}
    </div>
  );
}

export default function ExpenseMaster() {
  const [expenses, setExpenses]         = useState([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState(null);
  const [selectedYear, setSelectedYear] = useState(null);
  const [activePeriod, setActivePeriod] = useState("all");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

  const [selectedMonth, setSelectedMonth] = useState(null);
  const [monthDropdownOpen, setMonthDropdownOpen] = useState(false);
  const monthDropdownRef = useRef(null);

  useEffect(() => {
    async function fetchExpenses() {
      try {
        setLoading(true);
        const res = await fetch(`${API_BASE}/employee/all`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setExpenses(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    fetchExpenses();
  }, []);

  useEffect(() => {
    function handleOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setDropdownOpen(false);
      if (monthDropdownRef.current && !monthDropdownRef.current.contains(e.target)) setMonthDropdownOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const years = getYearsFromExpenses(expenses);

  useEffect(() => {
    if (years.length && selectedYear === null) setSelectedYear(years[0]);
  }, [years, selectedYear]);

  function selectPeriod(key) {
    setActivePeriod(key);
    setSelectedMonth(null);
    setDropdownOpen(false);
  }

  function selectSingleMonth(monthIndex) {
    setSelectedMonth(monthIndex);
    setMonthDropdownOpen(false);
  }

  function clearSingleMonth() {
    setSelectedMonth(null);
  }

  const currentPeriod = PERIOD_OPTIONS.find((p) => p.key === activePeriod);

  const visibleMonths =
    selectedMonth !== null ? [selectedMonth] : currentPeriod.months;

  const periodTotal =
    selectedYear !== null
      ? visibleMonths.reduce(
          (sum, mi) => sum + getMonthTotal(expenses, calYearForFYMonth(selectedYear, mi), mi),
          0
        )
      : 0;

  if (loading) {
    return (
      <div style={styles.centered}>
        <style>{"@keyframes spin { to { transform: rotate(360deg); } }"}</style>
        <div style={styles.spinner} />
        <p style={styles.loadingText}>Loading expenses...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={styles.centered}>
        <p style={styles.errorText}>Failed to load: {error}</p>
      </div>
    );
  }

  const recurringAll = expenses.filter((e) => e.type === "recurring");
  const oneTimeAll   = expenses.filter((e) => e.type === "one-time");

  // ─── Banner figures for the selected FY / period ───
  const now = new Date();
  const kpiMonth = (() => {
    if (selectedYear === null) return null;
    if (selectedMonth !== null) return selectedMonth;
    const cur = now.getMonth();
    if (toFYStartYear(now) === selectedYear && visibleMonths.includes(cur)) return cur;
    return visibleMonths[visibleMonths.length - 1];
  })();
  const kpiCalYr = kpiMonth !== null ? calYearForFYMonth(selectedYear, kpiMonth) : null;
  const monthlyRecurring = kpiMonth !== null
    ? getRecurringForMonth(expenses, kpiCalYr, kpiMonth).reduce((s, e) => s + e.amount, 0)
    : 0;
  const activeInPeriod = (type) => selectedYear === null ? 0 : expenses.filter((e) => e.type === type && visibleMonths.some((mi) => {
    const cy = calYearForFYMonth(selectedYear, mi);
    if (type === "recurring") return isRecurringActiveInMonth(e, cy, mi);
    const d = parseUTCDate(e.date);
    return d.getFullYear() === cy && d.getMonth() === mi;
  })).length;
  const activeRecurring = activeInPeriod("recurring");
  const activeOneTime = activeInPeriod("one-time");
  const isFullYear = selectedMonth === null && activePeriod === "all";
  const periodName = selectedMonth !== null
    ? `${MONTH_SHORT[selectedMonth]} ${calYearForFYMonth(selectedYear, selectedMonth)}`
    : isFullYear ? (selectedYear !== null ? fyLabel(selectedYear) : "") : `${currentPeriod.label} · ${currentPeriod.sub}`;

  const Chevron = ({ open }) => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: open ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.15s", color: "#64748b" }}>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );

  return (
    <div className="em-page" style={styles.page}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes emDrop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
        .em-page * { box-sizing: border-box; }
        .em-btn:hover { background: #f8fafc !important; border-color: #cbd5e1 !important; }
        .em-drop-item:hover { background: #f8fafc; }
        .em-month-cell:hover { border-color: #c7d2fe !important; color: #4338ca !important; }
        .em-year:hover { border-color: #cbd5e1 !important; }
        .em-table-scroll { overflow-x: auto; border-radius: 18px; border: 1px solid #e2e8f0; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,0.04); }
        .em-table-scroll::-webkit-scrollbar { height: 8px; }
        .em-table-scroll::-webkit-scrollbar-track { background: #f1f5f9; }
        .em-table-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        .em-table { border-collapse: separate; border-spacing: 0; white-space: nowrap; width: 100%; font-size: 14px; }
        .em-col-name { position: sticky; left: 0; z-index: 3; background: #fff; min-width: 250px; max-width: 280px; border-right: 1px solid #f1f5f9; }
        .em-col-name.head { background: #f8fafc; z-index: 4; }
        .em-th-month { background: rgba(248,250,252,0.8); color: #64748b; text-align: right; font-size: 13px; font-weight: 700; letter-spacing: 0.9px; text-transform: uppercase; padding: 16px 20px; border-bottom: 1px solid #e2e8f0; min-width: 130px; }
        .em-th-month.inactive { color: #cbd5e1; }
        .em-th-month.current { color: #4338ca; background: #eef2ff; }
        .em-th-year { font-size: 12px; font-weight: 400; color: #94a3b8; margin-top: 3px; letter-spacing: 0.3px; }
        .em-th-total { background: #eef2ff; color: #4338ca; text-align: right; font-size: 13px; font-weight: 700; letter-spacing: 0.9px; text-transform: uppercase; padding: 16px 22px; border-bottom: 1px solid #e2e8f0; border-left: 1px solid #e0e7ff; min-width: 150px; }
        tr.em-row td { transition: background 0.12s; }
        tr.em-row:hover td { background: #f8fafc !important; }
        tr.em-row:hover .em-col-name { background: #f8fafc !important; }
        .em-td-name { padding: 18px 22px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
        .em-td-amt { text-align: right; padding: 18px 20px; font-variant-numeric: tabular-nums; font-size: 15px; border-bottom: 1px solid #f1f5f9; color: #1e293b; vertical-align: middle; }
        .em-td-amt.zero { color: #cbd5e1; }
        .em-td-amt.onetime { color: #b45309; background: #fffbeb; font-weight: 600; }
        .em-td-amt.current { background: rgba(238,242,255,0.5); }
        .em-td-yeartotal { text-align: right; padding: 18px 22px; font-variant-numeric: tabular-nums; font-size: 15px; font-weight: 700; color: #4338ca; border-bottom: 1px solid #f1f5f9; background: #eef2ff; border-left: 1px solid #e0e7ff; vertical-align: middle; }
        tr.em-totals td { background: #f8fafc; border-top: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; font-size: 16px; text-align: right; padding: 22px 20px; font-weight: 800; vertical-align: middle; }
      `}</style>

      {/* ─── Header ─── */}
      <div style={styles.header}>
        <div>
          <div style={styles.crumb}>Expense Tracker / Annual Breakdown</div>
          <h1 style={styles.title}>Expense Master</h1>
          <p style={styles.subtitle}>
            Financial-year (Apr-Mar) breakdown of all recurring and one-time expenses
          </p>
        </div>

        <div style={styles.headerRight}>
          <div style={styles.summaryBadges}>
            <span style={styles.badge("#4338ca", "#eef2ff", "#c7d2fe")}>{recurringAll.length} Recurring</span>
            <span style={styles.badge("#b45309", "#fffbeb", "#fde68a")}>{oneTimeAll.length} One-time</span>
          </div>

          <div style={styles.dropdownWrap} ref={monthDropdownRef}>
            <button
              className={selectedMonth !== null ? "" : "em-btn"}
              style={selectedMonth !== null ? { ...styles.monthBtn, ...styles.monthBtnActive } : styles.monthBtn}
              onClick={() => setMonthDropdownOpen((p) => !p)}
            >
              <span style={styles.periodBtnLabel}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7 }}><path d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                {selectedMonth !== null ? MONTHS[selectedMonth] : "By Month"}
              </span>
              <Chevron open={monthDropdownOpen} />
            </button>

            {monthDropdownOpen && (
              <div style={styles.dropdown}>
                <div style={styles.dropGroupLabel}>Single Month</div>
                <div style={styles.monthGrid}>
                  {FY_ORDER.map((mi) => {
                    const calYr = selectedYear !== null ? calYearForFYMonth(selectedYear, mi) : null;
                    const isActive = selectedMonth === mi;
                    return (
                      <button
                        key={mi}
                        className={isActive ? "" : "em-month-cell"}
                        style={isActive ? { ...styles.monthCell, ...styles.monthCellActive } : styles.monthCell}
                        onClick={() => selectSingleMonth(mi)}
                        title={calYr !== null ? `${MONTHS[mi]} ${calYr}` : MONTHS[mi]}
                      >
                        {MONTH_SHORT[mi]}
                      </button>
                    );
                  })}
                </div>
                {selectedMonth !== null && (
                  <>
                    <div style={styles.dropDivider} />
                    <button style={styles.clearMonthBtn} onClick={() => { clearSingleMonth(); setMonthDropdownOpen(false); }}>
                      {"✕"} Clear month filter
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div style={styles.dropdownWrap} ref={dropdownRef}>
            <button className="em-btn" style={styles.periodBtn} onClick={() => setDropdownOpen((prev) => !prev)}>
              <span style={styles.periodBtnLabel}>
                {currentPeriod.label !== "Full Year" && (
                  <span style={styles.periodBtnChip}>{currentPeriod.label}</span>
                )}
                {currentPeriod.label === "Full Year" ? "Full Year" : currentPeriod.sub}
              </span>
              <Chevron open={dropdownOpen} />
            </button>

            {dropdownOpen && (
              <div style={styles.dropdown}>
                <button
                  className="em-drop-item"
                  style={activePeriod === "all" && selectedMonth === null ? { ...styles.dropItem, ...styles.dropItemActive } : styles.dropItem}
                  onClick={() => selectPeriod("all")}
                >
                  <span style={styles.dropItemLabel}>Full Year</span>
                  <span style={styles.dropItemSub}>Apr {"–"} Mar</span>
                </button>

                {[["Quarters", "q"], ["Half-year", "h"]].map(([label, prefix]) => (
                  <React.Fragment key={prefix}>
                    <div style={styles.dropDivider} />
                    <div style={styles.dropGroupLabel}>{label}</div>
                    {PERIOD_OPTIONS.filter((p) => p.key.startsWith(prefix)).map((p) => (
                      <button
                        key={p.key}
                        className="em-drop-item"
                        style={activePeriod === p.key && selectedMonth === null ? { ...styles.dropItem, ...styles.dropItemActive } : styles.dropItem}
                        onClick={() => selectPeriod(p.key)}
                      >
                        <span style={styles.dropItemLabel}>
                          <span style={styles.dropChip}>{p.label}</span>
                          {p.sub}
                        </span>
                        <span style={styles.dropItemSub}>
                          {selectedYear !== null
                            ? "₹" + p.months.reduce((s, mi) => s + getMonthTotal(expenses, calYearForFYMonth(selectedYear, mi), mi), 0).toLocaleString("en-IN")
                            : "—"}
                        </span>
                      </button>
                    ))}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─── FY pills + legend ─── */}
      {years.length > 0 && (
        <div style={styles.yearRow}>
          <div style={styles.yearBar}>
            {years.map((yr) => (
              <button
                key={yr}
                className={selectedYear === yr ? "" : "em-year"}
                onClick={() => setSelectedYear(yr)}
                style={selectedYear === yr ? styles.yearBtnActive : styles.yearBtn}
              >
                {fyLabel(yr)}
              </button>
            ))}
          </div>
          <div style={styles.legend}>
            <span style={styles.legendItem}>
              <span style={{ ...styles.legendDot, background: "#4f46e5" }} />
              Recurring expense
            </span>
            <span style={styles.legendItem}>
              <span style={{ ...styles.legendDot, background: "#f59e0b" }} />
              One-time expense
            </span>
          </div>
        </div>
      )}

      {/* ─── Summary banner ─── */}
      {selectedYear !== null && (
        <div style={styles.kpi}>
          <div style={styles.kpiGrid}>
            <div>
              <div style={styles.kpiLabel}>Monthly Recurring</div>
              <div style={styles.kpiValue}>{fmt(monthlyRecurring)}</div>
              <div style={styles.kpiNote}>{kpiMonth !== null ? `${MONTHS[kpiMonth]} ${kpiCalYr}` : ""}</div>
            </div>
            <div>
              <div style={styles.kpiLabel}>{isFullYear ? "Annual Commitment" : "Period Total"}</div>
              <div style={styles.kpiValue}>{fmt(periodTotal)}</div>
              <div style={styles.kpiNote}>{periodName} · recurring + one-time</div>
            </div>
            <div>
              <div style={styles.kpiLabel}>Active Expenses</div>
              <div style={styles.kpiValue}>{activeRecurring} Recurring</div>
              <div style={styles.kpiNote}>{activeOneTime > 0 ? `+ ${activeOneTime} one-time` : "No one-time in this period"}</div>
            </div>
          </div>
          <span style={styles.kpiPill}>{periodName}</span>
        </div>
      )}

      {selectedYear !== null && !isFullYear && (
        <div style={styles.periodBar}>
          <div style={styles.periodBarLeft}>
            {selectedMonth !== null ? (
              <>
                <span style={styles.periodBarChip}>Month</span>
                <span style={styles.periodBarText}>
                  {MONTHS[selectedMonth]} {calYearForFYMonth(selectedYear, selectedMonth)} {"·"} {fyLabel(selectedYear)}
                </span>
              </>
            ) : (
              <>
                <span style={styles.periodBarChip}>{currentPeriod.label}</span>
                <span style={styles.periodBarText}>
                  {currentPeriod.sub} {"·"} {currentPeriod.months.length} months {"·"} {fyLabel(selectedYear)}
                </span>
              </>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <span style={styles.periodBarTotal}>{"₹"}{periodTotal.toLocaleString("en-IN")}</span>
            <button style={styles.periodBarClear} onClick={() => { setSelectedMonth(null); setActivePeriod("all"); }}>Show full year</button>
          </div>
        </div>
      )}

      {selectedYear !== null && (
        <FullYearMatrix expenses={expenses} fyYear={selectedYear} visibleMonths={visibleMonths} />
      )}

      {expenses.length === 0 && (
        <div style={styles.empty}>No expenses found.</div>
      )}
    </div>
  );
}

// Horizontal FY matrix: rows = expenses, columns = months (FY order).
function FullYearMatrix({ expenses, fyYear, visibleMonths }) {
  const recurringRows = expenses.filter((e) => e.type === "recurring").filter((e) =>
    visibleMonths.some((mi) =>
      isRecurringActiveInMonth(e, calYearForFYMonth(fyYear, mi), mi)
    )
  );

  const oneTimeRows = expenses.filter((e) => e.type === "one-time").filter((e) => {
    const d = parseUTCDate(e.date);
    return visibleMonths.some(
      (mi) => d.getMonth() === mi && d.getFullYear() === calYearForFYMonth(fyYear, mi)
    );
  });

  const rows = [...recurringRows, ...oneTimeRows];

  const cellAmount = (exp, mi) => {
    const calYr = calYearForFYMonth(fyYear, mi);
    if (exp.type === "recurring") {
      return isRecurringActiveInMonth(exp, calYr, mi) ? exp.amount : 0;
    }
    const d = parseUTCDate(exp.date);
    return d.getMonth() === mi && d.getFullYear() === calYr ? exp.amount : 0;
  };

  const colTotals = {};
  visibleMonths.forEach((mi) => {
    colTotals[mi] = getMonthTotal(expenses, calYearForFYMonth(fyYear, mi), mi);
  });
  const grandTotal = visibleMonths.reduce((s, mi) => s + colTotals[mi], 0);

  if (rows.length === 0) {
    return <div style={styles.empty}>No expenses in this period.</div>;
  }

  // Highlight the current month when viewing the current FY
  const today = new Date();
  const curMi = toFYStartYear(today) === fyYear ? today.getMonth() : null;

  return (
    <div className="em-table-scroll">
      <table className="em-table">
        <thead>
          <tr>
            <th className="em-col-name head" style={styles.thName}>Expense</th>
            {visibleMonths.map((mi) => {
              const calYr = calYearForFYMonth(fyYear, mi);
              const anyActive = colTotals[mi] > 0;
              return (
                <th key={mi} className={`em-th-month${anyActive ? "" : " inactive"}${mi === curMi ? " current" : ""}`} title={mi === curMi ? "This month" : undefined}>
                  {MONTH_SHORT[mi]}
                  <div className="em-th-year">{calYr}</div>
                </th>
              );
            })}
            <th className="em-th-total">{visibleMonths.length === 12 ? `${fyLabel(fyYear)} Total` : "Total"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((exp) => {
            const rowTotal = visibleMonths.reduce((s, mi) => s + cellAmount(exp, mi), 0);
            const isOneTime = exp.type === "one-time";
            return (
              <tr key={exp._id} className="em-row">
                <td className="em-col-name em-td-name">
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <ExpenseAvatar name={exp.expenseName || "?"} oneTime={isOneTime} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 600, color: "#0f172a", overflow: "hidden", textOverflow: "ellipsis" }} title={exp.expenseName}>
                        {exp.expenseName}
                      </div>
                      <div style={{ fontSize: 13, color: "#64748b", marginTop: 4, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", whiteSpace: "normal" }}>
                        <span style={isOneTime ? styles.tagOneTime : styles.tagRecurring}>
                          {isOneTime ? "One-time" : "Recurring"}
                        </span>
                        {exp.expenseType && <span>· {exp.expenseType}</span>}
                      </div>
                    </div>
                  </div>
                </td>
                {visibleMonths.map((mi) => {
                  const amt = cellAmount(exp, mi);
                  const cur = mi === curMi ? " current" : "";
                  if (amt === 0) {
                    return <td key={mi} className={`em-td-amt zero${cur}`}>{"\u2014"}</td>;
                  }
                  return (
                    <td key={mi} className={`em-td-amt${isOneTime ? " onetime" : ""}${cur}`}>
                      {fmt(amt)}
                    </td>
                  );
                })}
                <td className="em-td-yeartotal">{fmt(rowTotal)}</td>
              </tr>
            );
          })}

          <tr className="em-totals">
            <td className="em-col-name" style={styles.totalsNameCell}>
              Monthly Total
              <div style={{ fontSize: 13, color: "#64748b", marginTop: 3, fontWeight: 400, letterSpacing: 0 }}>
                Recurring + one-time
              </div>
            </td>
            {visibleMonths.map((mi) => (
              <td key={mi} style={{ color: colTotals[mi] > 0 ? "#4338ca" : "#cbd5e1", background: mi === curMi ? "#eef2ff" : undefined }}>
                {colTotals[mi] > 0 ? fmt(colTotals[mi]) : "\u2014"}
              </td>
            ))}
            <td style={{ color: "#312e81", fontWeight: 800, background: "#e0e7ff", borderLeft: "1px solid #c7d2fe" }}>
              {fmt(grandTotal)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const FONT = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
const styles = {
  page: { width: "100%", minHeight: "100vh", padding: "clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px", fontFamily: FONT, color: "#0f172a", background: "#f8fafc", boxSizing: "border-box" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 22, flexWrap: "wrap", gap: 16 },
  crumb: { fontSize: 12, fontWeight: 600, letterSpacing: 1.2, textTransform: "uppercase", color: "#4f46e5", marginBottom: 6 },
  title: { margin: 0, fontSize: "clamp(26px, 2.4vw, 32px)", fontWeight: 700, color: "#0f172a", letterSpacing: "-0.7px" },
  subtitle: { margin: "6px 0 0", fontSize: 15, color: "#64748b" },
  headerRight: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  summaryBadges: { display: "flex", gap: 8, alignItems: "center" },
  badge: (color, bg, border) => ({ background: bg, color, fontSize: 14, fontWeight: 600, padding: "6px 15px", borderRadius: 999, border: `1px solid ${border}`, whiteSpace: "nowrap" }),
  dropdownWrap: { position: "relative" },
  periodBtn: { display: "flex", alignItems: "center", gap: 10, height: 40, padding: "0 15px", borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#334155", fontFamily: FONT, fontSize: 14, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap", transition: "all 0.15s", boxShadow: "0 1px 2px rgba(15,23,42,0.05)" },
  periodBtnLabel: { display: "flex", alignItems: "center", gap: 8 },
  periodBtnChip: { background: "#4f46e5", color: "#fff", fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 5, letterSpacing: "0.5px" },
  monthBtn: { display: "flex", alignItems: "center", gap: 10, height: 40, padding: "0 15px", borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#334155", fontFamily: FONT, fontSize: 14, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap", transition: "all 0.15s", boxShadow: "0 1px 2px rgba(15,23,42,0.05)" },
  monthBtnActive: { background: "#1e1b4b", borderColor: "#1e1b4b", color: "#fff" },
  monthGrid: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, padding: "8px 10px 6px" },
  monthCell: { padding: "9px 0", borderRadius: 8, border: "1px solid #e2e8f0", background: "#fff", color: "#334155", fontFamily: FONT, fontSize: 13, fontWeight: 500, cursor: "pointer", transition: "all 0.12s" },
  monthCellActive: { background: "#4f46e5", borderColor: "#4f46e5", color: "#fff", fontWeight: 600 },
  clearMonthBtn: { width: "100%", padding: "9px 12px", border: "none", background: "none", color: "#e11d48", fontFamily: FONT, fontSize: 13, fontWeight: 600, cursor: "pointer", textAlign: "left", borderRadius: 8 },
  dropdown: { position: "absolute", top: "calc(100% + 8px)", right: 0, minWidth: 250, background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, boxShadow: "0 16px 40px rgba(15,23,42,0.16)", zIndex: 100, overflow: "hidden", padding: 6, animation: "emDrop 0.12s ease" },
  dropItem: { display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", padding: "9px 11px", border: "none", background: "none", cursor: "pointer", textAlign: "left", fontFamily: FONT, fontSize: 13.5, color: "#334155", transition: "background 0.1s", gap: 10, borderRadius: 9 },
  dropItemActive: { background: "#eef2ff", color: "#4338ca", fontWeight: 600 },
  dropItemLabel: { display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 500, color: "inherit" },
  dropItemSub: { fontSize: 12.5, color: "#94a3b8", fontWeight: 400, fontVariantNumeric: "tabular-nums" },
  dropChip: { background: "#eef2ff", color: "#4338ca", fontSize: 10.5, fontWeight: 700, padding: "2px 7px", borderRadius: 5, border: "1px solid #c7d2fe", letterSpacing: "0.4px" },
  dropDivider: { height: 1, background: "#f1f5f9", margin: "5px 0" },
  dropGroupLabel: { padding: "6px 11px 4px", fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.08em", textTransform: "uppercase" },

  yearRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap", marginBottom: 22 },
  yearBar: { display: "flex", gap: 8, flexWrap: "wrap" },
  yearBtn: { padding: "8px 20px", borderRadius: 999, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontFamily: FONT, fontSize: 14, fontWeight: 500, cursor: "pointer", transition: "all 0.15s" },
  yearBtnActive: { padding: "8px 20px", borderRadius: 999, border: "1px solid #1e1b4b", background: "#1e1b4b", color: "#fff", fontFamily: FONT, fontSize: 14, fontWeight: 600, cursor: "pointer", boxShadow: "0 2px 6px rgba(30,27,75,0.25)" },
  legend: { display: "flex", gap: 22, fontSize: 14, color: "#475569", fontWeight: 500, flexWrap: "wrap" },
  legendItem: { display: "flex", alignItems: "center", gap: 8 },
  legendDot: { width: 10, height: 10, borderRadius: "50%", display: "inline-block" },

  kpi: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20, flexWrap: "wrap", borderRadius: 18, padding: "clamp(20px, 2vw, 28px) clamp(20px, 2.2vw, 30px)", marginBottom: 26, color: "#fff", background: "linear-gradient(90deg, #1e1b4b 0%, #312e81 55%, #3730a3 100%)", boxShadow: "0 12px 28px rgba(30,27,75,0.2)" },
  kpiGrid: { flex: "1 1 560px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "clamp(18px, 3vw, 44px)" },
  kpiLabel: { fontSize: 13, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", color: "rgba(199,210,254,0.85)" },
  kpiValue: { fontSize: "clamp(24px, 2.3vw, 32px)", fontWeight: 700, letterSpacing: "-0.6px", marginTop: 6, fontVariantNumeric: "tabular-nums" },
  kpiNote: { fontSize: 12.5, color: "#a5b4fc", marginTop: 4 },
  kpiPill: { padding: "7px 16px", borderRadius: 999, fontSize: 14, fontWeight: 600, background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.16)", color: "#e0e7ff", whiteSpace: "nowrap" },

  periodBar: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: "12px 18px", marginBottom: 18, boxShadow: "0 1px 2px rgba(15,23,42,0.04)" },
  periodBarLeft: { display: "flex", alignItems: "center", gap: 10 },
  periodBarChip: { background: "#4f46e5", color: "#fff", fontSize: 11.5, fontWeight: 700, padding: "3px 9px", borderRadius: 6, letterSpacing: "0.4px" },
  periodBarText: { fontSize: 14, color: "#334155", fontWeight: 500 },
  periodBarTotal: { fontSize: 17, fontWeight: 800, color: "#0f172a", fontVariantNumeric: "tabular-nums" },
  periodBarClear: { border: "1px solid #e2e8f0", background: "#fff", color: "#4338ca", borderRadius: 8, padding: "6px 12px", fontFamily: FONT, fontSize: 13, fontWeight: 600, cursor: "pointer" },

  thName: { padding: "16px 22px", textAlign: "left", fontSize: 13, fontWeight: 700, letterSpacing: "0.9px", textTransform: "uppercase", color: "#64748b", background: "#f8fafc", borderBottom: "1px solid #e2e8f0" },
  totalsNameCell: { padding: "20px 22px", fontSize: 18, fontWeight: 700, color: "#0f172a", letterSpacing: "-0.2px", textAlign: "left", borderTop: "1px solid #e2e8f0", background: "#f8fafc" },
  tagRecurring: { fontSize: 11.5, background: "#eef2ff", color: "#4338ca", padding: "2px 7px", borderRadius: 5, fontWeight: 600, border: "1px solid #e0e7ff" },
  tagOneTime: { fontSize: 11.5, background: "#fffbeb", color: "#b45309", padding: "2px 7px", borderRadius: 5, fontWeight: 600, border: "1px solid #fde68a" },
  empty: { textAlign: "center", padding: "56px 20px", color: "#94a3b8", fontSize: 14.5, background: "#fff", border: "1px dashed #e2e8f0", borderRadius: 18, fontFamily: FONT },
  centered: { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "60vh", gap: 12, fontFamily: FONT, background: "#f8fafc" },
  spinner: { width: 32, height: 32, border: "2.5px solid #e2e8f0", borderTop: "2.5px solid #4f46e5", borderRadius: "50%", animation: "spin 0.8s linear infinite" },
  loadingText: { color: "#64748b", fontSize: 14 },
  errorText: { color: "#dc2626", fontSize: 14 },
};