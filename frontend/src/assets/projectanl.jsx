import React, { useState, useEffect, useRef, useMemo } from 'react';
import * as d3 from 'd3';

// ─── CONFIG ───
const API_BASE = import.meta.env.VITE_API_BASE;
const PROJECT_CACHE_KEY = 'local_project_data_cache';

// ─── HELPERS ───
const fmt = (n) => {
  if (n == null || isNaN(n)) return '—';
  return n >= 1e7
    ? `₹${(n / 1e7).toFixed(1)}Cr`
    : n >= 1e5
    ? `₹${(n / 1e5).toFixed(1)}L`
    : `₹${(n / 1e3).toFixed(0)}K`;
};

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

const MONTH_ORDER = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// ─── Light SaaS theme tokens ───
const COLORS = {
  bg:        '#f8fafc',
  card:      '#ffffff',
  cardAlt:   '#f8fafc',
  border:    '#e2e8f0',
  borderSoft:'#f1f5f9',
  grid:      '#eef2f7',
  text:      '#0f172a',
  sub:       '#64748b',
  muted:     '#94a3b8',
};

const PALETTE = {
  expected: '#cbd5e1',   // slate (neutral baseline)
  billed:   '#4f46e5',   // indigo
  collected:'#059669',   // emerald
  outstanding: '#dc2626',// rose
  accent1: '#4f46e5',    // indigo (billed)
  accent2: '#059669',    // emerald (collected)
  accent3: '#4f46e5',    // indigo (trend / billed)
  accent4: '#7c3aed',    // purple (comparison)
};

const PROJECT_COLORS = ['#4f46e5','#0891b2','#7c3aed','#0d9488','#db2777','#ea580c'];

// ─── HOOKS ───
function useProjects() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState(null);

  useEffect(() => {
    // SMART CACHE LOOKUP
    const cachedData = sessionStorage.getItem(PROJECT_CACHE_KEY);
    if (cachedData) {
      setProjects(JSON.parse(cachedData));
      setLoading(false);
      return;
    }

    // Native fetch pipeline implementation directly targeting local port 5000
     fetch(`${API_BASE}/project/all`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(data => {
        sessionStorage.setItem(PROJECT_CACHE_KEY, JSON.stringify(data));
        setProjects(data);
        setLoading(false);
      })
      .catch(err => { setError(err.message); setLoading(false); });
  }, []);

  return { projects, loading, error };
}

// ─── D3 CHARTS ───

// Grouped Bar Chart
function GroupedBarChart({ data, keys, colors, height = 220 }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!data?.length) return;
    const el = svgRef.current;
    const W = el.clientWidth || 500;
    const H = height;
    const margin = { top: 16, right: 16, bottom: 36, left: 58 };
    const iW = W - margin.left - margin.right;
    const iH = H - margin.top - margin.bottom;

    d3.select(el).selectAll('*').remove();
    const svg = d3.select(el)
      .attr('width', W).attr('height', H)
      .append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const x0 = d3.scaleBand().domain(data.map(d => d.name)).range([0, iW]).padding(0.28);
    const x1 = d3.scaleBand().domain(keys).range([0, x0.bandwidth()]).padding(0.08);
    const yMax = d3.max(data, d => d3.max(keys, k => d[k])) || 1;
    const y  = d3.scaleLinear().domain([0, yMax * 1.12]).range([iH, 0]);

    svg.append('g').attr('class', 'grid')
      .call(d3.axisLeft(y).tickSize(-iW).tickFormat('').ticks(4))
      .call(g => g.select('.domain').remove())
      .call(g => g.selectAll('line').attr('stroke', COLORS.grid).attr('stroke-dasharray', '3,3'));

    const groups = svg.append('g').selectAll('.group').data(data).join('g')
      .attr('class', 'group')
      .attr('transform', d => `translate(${x0(d.name)},0)`);

    groups.selectAll('rect').data(d => keys.map(k => ({ key: k, value: d[k] || 0 })))
      .join('rect')
      .attr('x', d => x1(d.key))
      .attr('width', x1.bandwidth())
      .attr('y', iH)
      .attr('height', 0)
      .attr('fill', d => colors[keys.indexOf(d.key)])
      .attr('rx', 3)
      .transition().duration(700).delay((_, i) => i * 60)
      .attr('y', d => y(d.value))
      .attr('height', d => iH - y(d.value));

    svg.append('g').attr('transform', `translate(0,${iH})`)
      .call(d3.axisBottom(x0).tickSize(0))
      .call(g => g.select('.domain').attr('stroke', COLORS.border))
      .call(g => g.selectAll('text').attr('fill', COLORS.muted).attr('font-size', 11).attr('dy', 14));

    svg.append('g')
      .call(d3.axisLeft(y).ticks(4).tickFormat(fmt))
      .call(g => g.select('.domain').remove())
      .call(g => g.selectAll('text').attr('fill', COLORS.muted).attr('font-size', 10));
  }, [data, keys, colors, height]);

  return <svg ref={svgRef} style={{ width: '100%', height, display: 'block' }} />;
}

// Area / Line Chart for monthly trend
function TrendAreaChart({ data, height = 200 }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!data?.length) return;
    const el = svgRef.current;
    const W = el.clientWidth || 600;
    const H = height;
    const margin = { top: 16, right: 16, bottom: 36, left: 58 };
    const iW = W - margin.left - margin.right;
    const iH = H - margin.top - margin.bottom;

    d3.select(el).selectAll('*').remove();
    const svg = d3.select(el)
      .attr('width', W).attr('height', H)
      .append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const defs = svg.append('defs');
    [['gradAmt', PALETTE.accent3], ['gradPaid', PALETTE.accent2]].forEach(([id, color]) => {
      const g = defs.append('linearGradient').attr('id', id).attr('x1',0).attr('y1',0).attr('x2',0).attr('y2',1);
      g.append('stop').attr('offset','5%').attr('stop-color', color).attr('stop-opacity', 0.22);
      g.append('stop').attr('offset','95%').attr('stop-color', color).attr('stop-opacity', 0);
    });

    const x = d3.scalePoint().domain(data.map(d => d.month)).range([0, iW]).padding(0.2);
    const yMax = d3.max(data, d => Math.max(d.amt, d.paid)) || 1;
    const y = d3.scaleLinear().domain([0, yMax * 1.12]).range([iH, 0]);

    svg.append('g').attr('class','grid')
      .call(d3.axisLeft(y).tickSize(-iW).tickFormat('').ticks(4))
      .call(g => g.select('.domain').remove())
      .call(g => g.selectAll('line').attr('stroke', COLORS.grid).attr('stroke-dasharray','3,3'));

    const areaGen = key => d3.area()
      .x(d => x(d.month))
      .y0(iH).y1(d => y(d[key]))
      .curve(d3.curveMonotoneX);

    const lineGen = key => d3.line()
      .x(d => x(d.month))
      .y(d => y(d[key]))
      .curve(d3.curveMonotoneX);

    [['amt','gradAmt', PALETTE.accent3], ['paid','gradPaid', PALETTE.accent2]].forEach(([key, grad, color]) => {
      svg.append('path').datum(data).attr('fill', `url(#${grad})`).attr('d', areaGen(key));
      const path = svg.append('path').datum(data)
        .attr('fill','none').attr('stroke', color).attr('stroke-width', 2.2)
        .attr('d', lineGen(key));
      const len = path.node().getTotalLength();
      path.attr('stroke-dasharray', len).attr('stroke-dashoffset', len)
        .transition().duration(900).attr('stroke-dashoffset', 0);
    });

    svg.append('g').attr('transform', `translate(0,${iH})`)
      .call(d3.axisBottom(x).tickSize(0))
      .call(g => g.select('.domain').attr('stroke', COLORS.border))
      .call(g => g.selectAll('text').attr('fill', COLORS.muted).attr('font-size',10).attr('dy',14));

    svg.append('g')
      .call(d3.axisLeft(y).ticks(4).tickFormat(fmt))
      .call(g => g.select('.domain').remove())
      .call(g => g.selectAll('text').attr('fill', COLORS.muted).attr('font-size',10));
  }, [data, height]);

  return <svg ref={svgRef} style={{ width:'100%', height, display:'block' }} />;
}

// Donut Chart
function DonutChart({ data, colors, height = 200 }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!data?.length) return;
    const el = svgRef.current;
    const W = el.clientWidth || 220;
    const H = height;
    const r = Math.min(W, H) / 2 - 8;
    const ir = r * 0.58;

    d3.select(el).selectAll('*').remove();
    const svg = d3.select(el).attr('width', W).attr('height', H)
      .append('g').attr('transform', `translate(${W/2},${H/2})`);

    const pie = d3.pie().value(d => d.value).sort(null).padAngle(0.04);
    const arc = d3.arc().innerRadius(ir).outerRadius(r).cornerRadius(4);

    svg.selectAll('path').data(pie(data)).join('path')
      .attr('fill', (_, i) => colors[i % colors.length])
      .attr('stroke', COLORS.card).attr('stroke-width', 2)
      .attr('d', arc)
      .style('opacity', 0)
      .transition().duration(600).delay((_, i) => i * 80)
      .style('opacity', 1);

    const total = d3.sum(data, d => d.value);
    svg.append('text').attr('text-anchor','middle').attr('dy','-0.2em')
      .attr('fill', COLORS.text).attr('font-size', 14).attr('font-weight', 700)
      .text(fmt(total));
    svg.append('text').attr('text-anchor','middle').attr('dy','1.3em')
      .attr('fill', COLORS.muted).attr('font-size', 10)
      .text('Total');
  }, [data, colors, height]);

  return <svg ref={svgRef} style={{ width:'100%', height, display:'block' }} />;
}

// Horizontal Progress Bar
function HBarChart({ data, height = 220 }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!data?.length) return;
    const el = svgRef.current;
    const W = el.clientWidth || 300;
    const H = height;
    const margin = { top: 8, right: 50, bottom: 8, left: 10 };
    const iW = W - margin.left - margin.right;
    const rowH = (H - margin.top - margin.bottom) / data.length;

    d3.select(el).selectAll('*').remove();
    const svg = d3.select(el).attr('width', W).attr('height', H)
      .append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    data.forEach((d, i) => {
      const y = i * rowH + rowH * 0.15;
      const bh = rowH * 0.38;

      svg.append('text').attr('x', 0).attr('y', y - 2)
        .attr('fill', COLORS.sub).attr('font-size', 10)
        .text(d.name);

      svg.append('rect').attr('x', 0).attr('y', y + 4)
        .attr('width', iW).attr('height', bh)
        .attr('fill', COLORS.grid).attr('rx', 4);

      svg.append('rect').attr('x', 0).attr('y', y + 4)
        .attr('width', 0).attr('height', bh)
        .attr('fill', PROJECT_COLORS[i % PROJECT_COLORS.length]).attr('rx', 4)
        .transition().duration(700).delay(i * 80)
        .attr('width', iW * (d.value / 100));

      svg.append('text').attr('x', iW + 6).attr('y', y + 4 + bh / 2 + 4)
        .attr('fill', PROJECT_COLORS[i % PROJECT_COLORS.length])
        .attr('font-size', 11).attr('font-weight', 700)
        .text(`${d.value}%`);
    });
  }, [data, height]);

  return <svg ref={svgRef} style={{ width:'100%', height, display:'block' }} />;
}

const Panel = ({ title, sub, accent = '#4f46e5', right = null, children }) => (
  <div className="an-card" style={{ '--accent': accent }}>
    <div className="an-card-head">
      <div className="an-card-title">
        <div>
          <h3>{title}</h3>
          {sub && <p>{sub}</p>}
        </div>
      </div>
      {right}
    </div>
    {children}
  </div>
);

const LegendDot = ({ color, label }) => (
  <span><i style={{ background: color }} />{label}</span>
);

const STYLES = `
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .an-page, .an-page * { box-sizing: border-box; }
        .an-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }
        .an-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
        .an-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .an-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .an-title { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .an-sub { font-size: 13.5px; color: #64748b; margin: 0; }
        .an-select-wrap { position: relative; display: inline-flex; }
        .an-select {
          appearance: none; -webkit-appearance: none; height: 44px; min-width: 220px; max-width: 320px; padding: 0 40px 0 14px;
          border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: #0f172a; font: inherit; font-size: 13.5px; font-weight: 600;
          cursor: pointer; outline: none; box-shadow: 0 1px 2px rgba(15,23,42,.05);
        }
        .an-select:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .an-select-wrap svg { position: absolute; right: 14px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; }

        .an-kpi {
          position: relative; overflow: hidden; display: flex; align-items: stretch; flex-wrap: wrap; gap: 8px 0;
          border-radius: 20px; padding: 22px 8px; margin-bottom: 22px; color: #fff;
          background: linear-gradient(100deg,#1e1b4b 0%,#312e81 50%,#3730a3 100%); box-shadow: 0 14px 32px -12px rgba(49,46,129,.45);
        }
        .an-kpi::after { content: ''; position: absolute; right: -50px; top: -70px; width: 280px; height: 280px; border-radius: 50%; background: rgba(129,140,248,.16); filter: blur(36px); pointer-events: none; }
        .an-kpi-item { position: relative; flex: 1 1 160px; padding: 4px 22px; border-right: 1px solid rgba(255,255,255,.12); min-width: 0; }
        .an-kpi-item:last-of-type { border-right: none; }
        .an-kpi-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .an-kpi-val { font-size: clamp(20px,2vw,27px); font-weight: 800; letter-spacing: -.5px; margin-top: 6px; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .an-kpi-val.green { color: #6ee7b7; } .an-kpi-val.amber { color: #fcd34d; } .an-kpi-val.rose { color: #fda4af; } .an-kpi-val.violet { color: #c4b5fd; }
        .an-kpi-note { font-size: 11.5px; color: #a5b4fc; margin-top: 3px; }

        .an-grid { display: grid; gap: 20px; margin-bottom: 20px; }
        .an-grid.wide { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
        .an-grid.half { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
        .an-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 20px 22px; box-shadow: 0 1px 3px rgba(15,23,42,.04); min-width: 0; margin-bottom: 0; }
        .an-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
        .an-card-title { display: flex; gap: 10px; }
        .an-card-title::before { content: ''; width: 4px; border-radius: 4px; background: var(--accent, #4f46e5); flex-shrink: 0; }
        .an-card-title h3 { margin: 0; font-size: 15.5px; font-weight: 700; letter-spacing: -.2px; color: #0f172a; }
        .an-card-title p { margin: 3px 0 0; font-size: 12.5px; color: #64748b; }
        .an-legend { display: flex; gap: 16px; flex-wrap: wrap; font-size: 12.5px; color: #475569; }
        .an-legend span { display: inline-flex; align-items: center; gap: 6px; }
        .an-legend i { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }

        .an-seg { display: inline-flex; gap: 3px; padding: 4px; border-radius: 12px; background: #fff; border: 1px solid #e2e8f0; margin-bottom: 20px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
        .an-seg button { border: none; background: none; padding: 7px 14px; border-radius: 9px; font-family: inherit; font-size: 13px; font-weight: 600; color: #64748b; cursor: pointer; text-transform: capitalize; }
        .an-seg button:hover { color: #0f172a; }
        .an-seg button.on { background: #4f46e5; color: #fff; box-shadow: 0 4px 10px -4px rgba(79,70,229,.6); }

        .an-table { width: 100%; border-collapse: collapse; }
        .an-table th { text-align: left; font-size: 10.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: #64748b; padding: 11px 14px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
        .an-table td { padding: 13px 14px; border-bottom: 1px solid #f1f5f9; font-size: 13px; vertical-align: middle; font-variant-numeric: tabular-nums; }
        .an-table tbody tr:last-child td { border-bottom: none; }
        .an-scroll { overflow-x: auto; }
        .an-hint { font-size: 12px; color: #94a3b8; margin: 12px 0 0; }

        .an-state { min-height: 100vh; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 12px; background: #f8fafc; color: #64748b; font-family: 'Inter', sans-serif; font-size: 14px; }
        .an-state.err { color: #dc2626; }
        .an-spin { width: 30px; height: 30px; border: 2.5px solid #e2e8f0; border-top-color: #4f46e5; border-radius: 50%; animation: anSpin .7s linear infinite; }
        @keyframes anSpin { to { transform: rotate(360deg); } }

        @media (max-width: 1100px) { .an-grid.wide, .an-grid.half { grid-template-columns: 1fr; } }
        @media (max-width: 640px) {
          .an-kpi-item { flex-basis: 100%; border-right: none; padding: 8px 18px; }
          .an-select { min-width: 0; width: 100%; } .an-select-wrap { width: 100%; }
        }
`;

const Caret = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
);

const Projectanl = () => {
  const { projects, loading, error } = useProjects();
  const [selected, setSelected] = useState('all');

  if (loading) return (
    <div className="an-state"><style>{STYLES}</style><div className="an-spin" />Loading project data…</div>
  );

  if (error) return (
    <div className="an-state err"><style>{STYLES}</style>Failed to load: {error}</div>
  );

  if (!projects.length) return (
    <div className="an-state"><style>{STYLES}</style>No projects found.</div>
  );

  const active = selected === 'all' ? projects : projects.filter(p => (p._id || p.id) === selected);

  const totalExpected  = active.reduce((s, p) => s + (p.expectedAmount || 0), 0);
  const totalBilled    = active.reduce((s, p) => s + p.monthlyBreakdowns.reduce((a, b) => a + (b.amt || 0), 0), 0);
  const totalCollected = active.reduce((s, p) => s + p.monthlyBreakdowns.reduce((a, b) => a + (b.paid || 0), 0), 0);
  const totalOutstanding = totalBilled - totalCollected;

  const monthMap = {};
  active.forEach(p => {
    (p.monthlyBreakdowns || []).forEach(b => {
      const key = `${b.month} '${String(b.year).slice(2)}`;
      if (!monthMap[key]) monthMap[key] = { month: key, amt: 0, paid: 0, _sort: b.year * 12 + MONTH_ORDER.indexOf(b.month) };
      monthMap[key].amt  += (b.amt  || 0);
      monthMap[key].paid += (b.paid || 0);
    });
  });
  const trendData = Object.values(monthMap)
    .sort((a, b) => a._sort - b._sort)
    .map(({ _sort, ...d }) => ({ ...d, outstanding: d.amt - d.paid }));

  const barData = projects.map(p => ({
    name: p.projectName.split(' ').slice(0, 2).join(' '),
    Expected:  p.expectedAmount || 0,
    Billed:    p.monthlyBreakdowns.reduce((a, b) => a + (b.amt  || 0), 0),
    Collected: p.monthlyBreakdowns.reduce((a, b) => a + (b.paid || 0), 0),
  }));

  const typeMap = {};
  projects.forEach(p => {
    typeMap[p.projectType] = (typeMap[p.projectType] || 0) + (p.expectedAmount || 0);
  });
  const donutData = Object.entries(typeMap).map(([name, value]) => ({ name, value }));

  const effData = projects.map((p, i) => ({
    name: p.projectName.split(' ').slice(0, 2).join(' '),
    value: pct(
      p.monthlyBreakdowns.reduce((a, b) => a + (b.paid || 0), 0),
      p.monthlyBreakdowns.reduce((a, b) => a + (b.amt  || 0), 0)
    ),
    color: PROJECT_COLORS[i % PROJECT_COLORS.length],
  }));

  const selectedName = selected === 'all' ? null : (projects.find(p => (p._id || p.id) === selected) || {}).projectName;

  return (
    <div className="an-page">
      <style>{STYLES}</style>

      {/* ── Header ── */}
      <div className="an-head">
        <div>
          <div className="an-eyebrow">Analytics<span>/</span>Projects</div>
          <h1 className="an-title">Project Analytics</h1>
          <p className="an-sub">
            {selectedName ? <>Showing <b style={{ color: '#0f172a' }}>{selectedName}</b> · click its row again to see all</> : `Revenue across ${projects.length} project${projects.length !== 1 ? 's' : ''} · all time`}
          </p>
        </div>
        <div className="an-select-wrap">
          <select className="an-select" value={selected} onChange={e => setSelected(e.target.value)} aria-label="Project">
            <option value="all">All Projects</option>
            {projects.map(p => <option key={p._id || p.id} value={p._id || p.id}>{p.projectName}</option>)}
          </select>
          <Caret />
        </div>
      </div>

      {/* ── KPI banner ── */}
      <div className="an-kpi">
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Contract Value</div>
          <div className="an-kpi-val">{fmt(totalExpected)}</div>
          <div className="an-kpi-note">{active.length} project{active.length !== 1 ? 's' : ''}</div>
        </div>
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Total Billed</div>
          <div className="an-kpi-val violet">{fmt(totalBilled)}</div>
          <div className="an-kpi-note">{pct(totalBilled, totalExpected)}% of contract</div>
        </div>
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Total Collected</div>
          <div className="an-kpi-val green">{fmt(totalCollected)}</div>
          <div className="an-kpi-note">{pct(totalCollected, totalBilled)}% collection rate</div>
        </div>
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Outstanding</div>
          <div className={`an-kpi-val ${totalOutstanding > 0 ? 'rose' : 'green'}`}>{fmt(totalOutstanding)}</div>
          <div className="an-kpi-note">{totalOutstanding > 0 ? 'Pending recovery' : 'Fully cleared'}</div>
        </div>
      </div>

      <div className="an-grid wide">
        <Panel
          title="Monthly Revenue Trend"
          sub="Billed vs collected, month by month"
          accent={PALETTE.accent3}
          right={<div className="an-legend"><LegendDot color={PALETTE.accent3} label="Billed" /><LegendDot color={PALETTE.accent2} label="Collected" /></div>}
        >
          <TrendAreaChart data={trendData} height={230} />
        </Panel>

        <Panel title="By Project Type" sub="Contract value by type" accent={PALETTE.accent4}>
          <DonutChart data={donutData} colors={PROJECT_COLORS} height={180} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
            {donutData.map((d, i) => (
              <div key={d.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 11, background: '#f8fafc', border: '1px solid #f1f5f9' }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: PROJECT_COLORS[i % PROJECT_COLORS.length], flexShrink: 0 }} />
                <span style={{ fontSize: 13, color: '#334155', textTransform: 'capitalize' }}>{d.name}</span>
                <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(d.value)}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="an-grid wide">
        <Panel
          title="Project Revenue Comparison"
          sub="Expected, billed & collected by project"
          accent={PALETTE.accent4}
          right={<div className="an-legend"><LegendDot color={PALETTE.expected} label="Expected" /><LegendDot color={PALETTE.billed} label="Billed" /><LegendDot color={PALETTE.collected} label="Collected" /></div>}
        >
          <GroupedBarChart
            data={barData}
            keys={['Expected','Billed','Collected']}
            colors={[PALETTE.expected, PALETTE.billed, PALETTE.collected]}
            height={240}
          />
        </Panel>

        <Panel title="Collection Efficiency" sub="Collected ÷ billed per project" accent={PALETTE.accent2}>
          <HBarChart data={effData} height={Math.max(160, effData.length * 52)} />
        </Panel>
      </div>

      <Panel title="Project Summary" sub="Click a row to filter every chart to that project" accent={PALETTE.accent4}>
        <div className="an-scroll">
          <table className="an-table">
            <thead>
              <tr>
                {['Project','Type','Contract','Billed','Collected','Outstanding','Progress'].map(h => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {projects.map((p, i) => {
                const billed    = p.monthlyBreakdowns.reduce((a, b) => a + (b.amt  || 0), 0);
                const collected = p.monthlyBreakdowns.reduce((a, b) => a + (b.paid || 0), 0);
                const progress  = pct(collected, p.expectedAmount);
                const color     = PROJECT_COLORS[i % PROJECT_COLORS.length];
                const pid       = p._id || p.id;
                const isSel     = selected === pid;
                return (
                  <tr key={pid}
                    onClick={() => setSelected(isSel ? 'all' : pid)}
                    style={{ cursor: 'pointer', background: isSel ? '#eef2ff' : 'transparent', transition: 'background 0.15s' }}
                    onMouseEnter={e => { if (!isSel) e.currentTarget.style.background = '#fafbff'; }}
                    onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ width: 34, height: 34, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `${color}14`, color, fontSize: 12, fontWeight: 800, flexShrink: 0 }}>
                          {(p.projectName || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}
                        </span>
                        <span style={{ fontWeight: 700, color: '#0f172a' }}>{p.projectName}</span>
                      </div>
                    </td>
                    <td>
                      <span style={{ background: `${color}14`, color, borderRadius: 999, padding: '3px 10px', fontSize: 11, fontWeight: 700, textTransform: 'capitalize' }}>{p.projectType}</span>
                    </td>
                    <td style={{ fontWeight: 600 }}>{fmt(p.expectedAmount)}</td>
                    <td style={{ color: PALETTE.billed, fontWeight: 600 }}>{fmt(billed)}</td>
                    <td style={{ color: PALETTE.collected, fontWeight: 600 }}>{fmt(collected)}</td>
                    <td style={{ color: PALETTE.outstanding, fontWeight: 600 }}>{fmt(billed - collected)}</td>
                    <td style={{ minWidth: 140 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 7, background: COLORS.grid, borderRadius: 99, overflow: 'hidden' }}>
                          <div style={{ width: `${Math.min(100, progress)}%`, height: '100%', background: color, borderRadius: 99, transition: 'width 0.5s' }} />
                        </div>
                        <span style={{ color, fontSize: 12, fontWeight: 800, minWidth: 34, textAlign: 'right' }}>{progress}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};

export default Projectanl;