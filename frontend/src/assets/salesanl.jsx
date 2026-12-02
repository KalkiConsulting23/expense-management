import React, { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
const API_BASE = import.meta.env.VITE_API_BASE;

// ── Light SaaS theme tokens ─────────────────────────────────────────────────
const ACCENT  = '#0f172a';   // primary (dark) — lines, key figures
const ACCENT2 = '#e11d48';   // red — scatter / highest
const ACCENT3 = '#4f46e5';   // blue — bars
const ACCENT4 = '#7c3aed';   // purple — avg
const ACCENT5 = '#059669';   // green
const BG      = '#f8fafc';   // page background
const CARD    = '#ffffff';   // card surface
const BORDER  = '#e2e8f0';   // borders / grid lines
const GRID    = '#eef2f7';   // lighter grid lines
const TEXT    = '#0f172a';   // primary text
const MUTED   = '#94a3b8';   // muted text / axis labels
const SUBTLE  = '#64748b';   // secondary text
const SALES_CACHE_KEY = 'local_sales_data_cache';

function fmt(n) {
  if (n >= 1e6) return `₹${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}K`;
  return `₹${n}`;
}

function RevenueChart({ data }) {
  const ref = useRef();
  useEffect(() => {
    if (!data.length) return;
    const el = ref.current;
    d3.select(el).selectAll('*').remove();
    const W = el.clientWidth, H = 260;
    const m = { top: 20, right: 20, bottom: 40, left: 60 };
    const w = W - m.left - m.right, h = H - m.top - m.bottom;

    const byMonth = d3.rollup(data, v => d3.sum(v, d => d.amount ?? d.totalAmount ?? 0), d => {
      const dt = new Date(d.createdAt ?? d.date ?? d.saleDate);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    });
    const series = Array.from(byMonth, ([k, v]) => ({ month: k, revenue: v })).sort((a, b) => a.month.localeCompare(b.month));

    const x = d3.scalePoint().domain(series.map(d => d.month)).range([0, w]).padding(0.3);
    const y = d3.scaleLinear().domain([0, d3.max(series, d => d.revenue) * 1.15]).range([h, 0]);

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H);
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);

    const defs = svg.append('defs');
    const grad = defs.append('linearGradient').attr('id', 'areaGrad').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 1);
    grad.append('stop').attr('offset', '0%').attr('stop-color', ACCENT3).attr('stop-opacity', 0.18);
    grad.append('stop').attr('offset', '100%').attr('stop-color', ACCENT3).attr('stop-opacity', 0);

    g.append('g').attr('class', 'grid').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat('')).call(a => a.select('.domain').remove()).call(a => a.selectAll('line').attr('stroke', GRID));

    const area = d3.area().x(d => x(d.month)).y0(h).y1(d => y(d.revenue)).curve(d3.curveCatmullRom);
    g.append('path').datum(series).attr('fill', 'url(#areaGrad)').attr('d', area);

    const line = d3.line().x(d => x(d.month)).y(d => y(d.revenue)).curve(d3.curveCatmullRom);
    g.append('path').datum(series).attr('fill', 'none').attr('stroke', ACCENT3).attr('stroke-width', 2.5).attr('d', line);

    const tooltip = d3.select('#rev-tooltip');
    g.selectAll('circle').data(series).join('circle')
      .attr('cx', d => x(d.month)).attr('cy', d => y(d.revenue))
      .attr('r', 5).attr('fill', ACCENT3).attr('stroke', CARD).attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('mouseover', (event, d) => { tooltip.style('opacity', 1).html(`<b>${d.month}</b><br/>${fmt(d.revenue)}`).style('left', `${event.offsetX + 12}px`).style('top', `${event.offsetY - 28}px`); })
      .on('mouseout', () => tooltip.style('opacity', 0));

    g.append('g').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).tickSize(0)).call(a => a.select('.domain').attr('stroke', BORDER)).call(a => a.selectAll('text').attr('fill', MUTED).attr('dy', '1.4em').style('font-size', '11px'));
    g.append('g').call(d3.axisLeft(y).ticks(5).tickFormat(fmt)).call(a => a.select('.domain').remove()).call(a => a.selectAll('text').attr('fill', MUTED).style('font-size', '11px')).call(a => a.selectAll('line').remove());
  }, [data]);

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ width: '100%' }} />
      <div id="rev-tooltip" style={{ position: 'absolute', background: '#0f172a', border: 'none', boxShadow: '0 10px 24px rgba(15,23,42,0.25)', borderRadius: 10, padding: '8px 12px', fontSize: 12, color: '#fff', zIndex: 5, pointerEvents: 'none', opacity: 0, transition: 'opacity .15s', whiteSpace: 'nowrap' }} />
    </div>
  );
}

function SalesBarChart({ data }) {
  const ref = useRef();
  useEffect(() => {
    if (!data.length) return;
    const el = ref.current;
    d3.select(el).selectAll('*').remove();
    const W = el.clientWidth, H = 260;
    const m = { top: 20, right: 20, bottom: 40, left: 60 };
    const w = W - m.left - m.right, h = H - m.top - m.bottom;

    const byMonth = d3.rollup(data, v => v.length, d => {
      const dt = new Date(d.createdAt ?? d.date ?? d.saleDate);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    });
    const series = Array.from(byMonth, ([k, v]) => ({ month: k, count: v })).sort((a, b) => a.month.localeCompare(b.month));

    const x = d3.scaleBand().domain(series.map(d => d.month)).range([0, w]).padding(0.35);
    const y = d3.scaleLinear().domain([0, d3.max(series, d => d.count) * 1.2]).range([h, 0]);

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H);
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);

    const defs = svg.append('defs');
    const grad = defs.append('linearGradient').attr('id', 'barGrad').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 1);
    grad.append('stop').attr('offset', '0%').attr('stop-color', ACCENT3).attr('stop-opacity', 1);
    grad.append('stop').attr('offset', '100%').attr('stop-color', ACCENT3).attr('stop-opacity', 0.45);

    g.append('g').attr('class', 'grid').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat('')).call(a => a.select('.domain').remove()).call(a => a.selectAll('line').attr('stroke', GRID));

    const tooltip = d3.select('#bar-tooltip');
    g.selectAll('rect').data(series).join('rect')
      .attr('x', d => x(d.month)).attr('y', h).attr('width', x.bandwidth()).attr('height', 0).attr('fill', 'url(#barGrad)').attr('rx', 4).style('cursor', 'pointer')
      .on('mouseover', (event, d) => { tooltip.style('opacity', 1).html(`<b>${d.month}</b><br/>${d.count} sales`).style('left', `${event.offsetX + 12}px`).style('top', `${event.offsetY - 28}px`); })
      .on('mouseout', () => tooltip.style('opacity', 0))
      .transition().duration(600).ease(d3.easeCubicOut).attr('y', d => y(d.count)).attr('height', d => h - y(d.count));

    g.append('g').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).tickSize(0)).call(a => a.select('.domain').attr('stroke', BORDER)).call(a => a.selectAll('text').attr('fill', MUTED).attr('dy', '1.4em').style('font-size', '11px'));
    g.append('g').call(d3.axisLeft(y).ticks(5).tickFormat(d => d)).call(a => a.select('.domain').remove()).call(a => a.selectAll('text').attr('fill', MUTED).style('font-size', '11px')).call(a => a.selectAll('line').remove());
  }, [data]);

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ width: '100%' }} />
      <div id="bar-tooltip" style={{ position: 'absolute', background: '#0f172a', border: 'none', boxShadow: '0 10px 24px rgba(15,23,42,0.25)', borderRadius: 10, padding: '8px 12px', fontSize: 12, color: '#fff', zIndex: 5, pointerEvents: 'none', opacity: 0, transition: 'opacity .15s', whiteSpace: 'nowrap' }} />
    </div>
  );
}

function DonutChart({ data }) {
  const ref = useRef();
  useEffect(() => {
    if (!data.length) return;
    const el = ref.current;
    d3.select(el).selectAll('*').remove();
    const size = Math.min(el.clientWidth, 260);
    const r = size / 2, ir = r * 0.55;

    const keyField = ['source', 'status', 'category', 'type', 'paymentMethod'].find(k => data[0]?.[k]);
    if (!keyField) return;

    const byKey = d3.rollup(data, v => d3.sum(v, d => d.amount ?? d.totalAmount ?? 1), d => d[keyField] ?? 'Unknown');
    const entries = Array.from(byKey, ([k, v]) => ({ key: k, value: v })).sort((a, b) => b.value - a.value);

    const colors = [ACCENT3, ACCENT5, '#0891b2', ACCENT4, '#f59e0b', ACCENT2];
    const color = d3.scaleOrdinal().domain(entries.map(d => d.key)).range(colors);

    const svg = d3.select(el).append('svg').attr('width', size).attr('height', size);
    const g = svg.append('g').attr('transform', `translate(${r},${r})`);

    const pie = d3.pie().value(d => d.value).sort(null);
    const arc = d3.arc().innerRadius(ir).outerRadius(r - 4);
    const arcHover = d3.arc().innerRadius(ir).outerRadius(r + 4);
    const tooltip = d3.select('#donut-tooltip');
    const total = d3.sum(entries, d => d.value);

    g.selectAll('path').data(pie(entries)).join('path')
      .attr('fill', d => color(d.data.key)).attr('stroke', CARD).attr('stroke-width', 2).attr('d', arc).style('pointer', 'pointer')
      .on('mouseover', function (event, d) {
        d3.select(this).transition().duration(150).attr('d', arcHover);
        const pct = ((d.data.value / total) * 100).toFixed(1);
        tooltip.style('opacity', 1).html(`<b>${d.data.key}</b><br/>${fmt(d.data.value)}<br/>${pct}%`).style('left', `${event.offsetX + 12}px`).style('top', `${event.offsetY - 36}px`);
      })
      .on('mouseout', function () { d3.select(this).transition().duration(150).attr('d', arc); tooltip.style('opacity', 0); })
      .transition().duration(700).ease(d3.easeCubicOut).attrTween('d', function (d) { const i = d3.interpolate({ startAngle: 0, endAngle: 0 }, d); return t => arc(i(t)) });

    g.append('text').attr('text-anchor', 'middle').attr('dy', '-0.2em').attr('fill', MUTED).style('font-size', '13px').text('Total');
    g.append('text').attr('text-anchor', 'middle').attr('dy', '1.1em').attr('fill', TEXT).style('font-size', '15px').style('font-weight', 700).text(fmt(total));
  }, [data]);

  const keyField = ['source', 'status', 'category', 'type', 'paymentMethod'].find(k => data[0]?.[k]);
  const entries = keyField ? Array.from(d3.rollup(data, v => d3.sum(v, d => d.amount ?? d.totalAmount ?? 1), d => d[keyField] ?? 'Unknown'), ([k, v]) => ({ key: k, value: v })).sort((a, b) => b.value - a.value) : [];
  const colors = [ACCENT3, ACCENT5, '#0891b2', ACCENT4, '#f59e0b', ACCENT2];

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
      <div style={{ position: 'relative' }}>
        <div ref={ref} style={{ width: 240 }} />
        <div id="donut-tooltip" style={{ position: 'absolute', background: '#0f172a', border: 'none', boxShadow: '0 10px 24px rgba(15,23,42,0.25)', borderRadius: 10, padding: '8px 12px', fontSize: 12, color: '#fff', zIndex: 5, pointerEvents: 'none', opacity: 0, transition: 'opacity .15s', whiteSpace: 'nowrap' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {entries.map((e, i) => (
          <div key={e.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 10, height: 10, borderRadius: 2, background: colors[i % colors.length], flexShrink: 0 }} />
            <span style={{ fontSize: 12, color: SUBTLE, textTransform: 'capitalize' }}>{e.key}</span>
            <span style={{ fontSize: 12, color: TEXT, marginLeft: 'auto', paddingLeft: 16, fontWeight: 500 }}>{fmt(e.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ScatterChart({ data }) {
  const ref = useRef();
  useEffect(() => {
    if (!data.length) return;
    const el = ref.current;
    d3.select(el).selectAll('*').remove();
    const W = el.clientWidth, H = 260;
    const m = { top: 20, right: 20, bottom: 40, left: 60 };
    const w = W - m.left - m.right, h = H - m.top - m.bottom;

    const points = data.map(d => ({ date: new Date(d.createdAt ?? d.date ?? d.saleDate), amount: d.amount ?? d.totalAmount ?? 0 })).filter(d => !isNaN(d.date));
    const x = d3.scaleTime().domain(d3.extent(points, d => d.date)).range([0, w]).nice();
    const y = d3.scaleLinear().domain([0, d3.max(points, d => d.amount) * 1.15]).range([h, 0]);

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H);
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`);

    g.append('g').attr('class', 'grid').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat('')).call(a => a.select('.domain').remove()).call(a => a.selectAll('line').attr('stroke', GRID));

    const tooltip = d3.select('#scatter-tooltip');
    g.selectAll('circle').data(points).join('circle')
      .attr('cx', d => x(d.date)).attr('cy', d => y(d.amount)).attr('r', 0).attr('fill', ACCENT2).attr('opacity', 0.7).attr('stroke', 'none').style('cursor', 'pointer')
      .on('mouseover', (event, d) => { tooltip.style('opacity', 1).html(`<b>${d.date.toLocaleDateString()}</b><br/>${fmt(d.amount)}`).style('left', `${event.offsetX + 12}px`).style('top', `${event.offsetY - 28}px`); })
      .on('mouseout', () => tooltip.style('opacity', 0))
      .transition().duration(500).ease(d3.easeBounceOut).attr('r', 5);

    g.append('g').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).ticks(5).tickSize(0)).call(a => a.select('.domain').attr('stroke', BORDER)).call(a => a.selectAll('text').attr('fill', MUTED).attr('dy', '1.4em').style('font-size', '11px'));
    g.append('g').call(d3.axisLeft(y).ticks(5).tickFormat(fmt)).call(a => a.select('.domain').remove()).call(a => a.selectAll('text').attr('fill', MUTED).style('font-size', '11px')).call(a => a.selectAll('line').remove());
  }, [data]);

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ width: '100%' }} />
      <div id="scatter-tooltip" style={{ position: 'absolute', background: '#0f172a', border: 'none', boxShadow: '0 10px 24px rgba(15,23,42,0.25)', borderRadius: 10, padding: '8px 12px', fontSize: 12, color: '#fff', zIndex: 5, pointerEvents: 'none', opacity: 0, transition: 'opacity .15s', whiteSpace: 'nowrap' }} />
    </div>
  );
}

// ── Card ──────────────────────────────────────────────────────────────────────
function ChartCard({ title, sub, accent = ACCENT3, children }) {
  return (
    <div className="an-card" style={{ '--accent': accent }}>
      <div className="an-card-head">
        <div className="an-card-title">
          <div>
            <h3>{title}</h3>
            {sub && <p>{sub}</p>}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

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

const Salesanl = () => {
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const cachedData = sessionStorage.getItem(SALES_CACHE_KEY);
    if (cachedData) {
      setSales(JSON.parse(cachedData));
      setLoading(false);
      return;
    }

    fetch(`${API_BASE}/sales`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => {
        const verifiedData = Array.isArray(d) ? d : [];
        sessionStorage.setItem(SALES_CACHE_KEY, JSON.stringify(verifiedData));
        setSales(verifiedData);
        setLoading(false);
      })
      .catch(e => { setError(e.message); setLoading(false); });
  }, []);

  const totalRevenue = d3.sum(sales, d => d.amount ?? d.totalAmount ?? 0);
  const avgSale = sales.length ? totalRevenue / sales.length : 0;
  const maxSale = d3.max(sales, d => d.amount ?? d.totalAmount ?? 0) ?? 0;

  if (loading) return (
    <div className="an-state"><style>{STYLES}</style><div className="an-spin" />Loading sales data…</div>
  );

  if (error) return (
    <div className="an-state err"><style>{STYLES}</style>Error: {error}</div>
  );

  return (
    <div className="an-page">
      <style>{STYLES}</style>

      {/* ── Header ── */}
      <div className="an-head">
        <div>
          <div className="an-eyebrow">Analytics<span>/</span>Sales</div>
          <h1 className="an-title">Sales Analytics</h1>
          <p className="an-sub">{sales.length} record{sales.length !== 1 ? 's' : ''} · all time</p>
        </div>
      </div>

      {/* ── KPI banner ── */}
      <div className="an-kpi">
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Total Revenue</div>
          <div className="an-kpi-val green">{fmt(totalRevenue)}</div>
          <div className="an-kpi-note">All sales combined</div>
        </div>
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Total Sales</div>
          <div className="an-kpi-val">{sales.length}</div>
          <div className="an-kpi-note">Records</div>
        </div>
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Avg. Sale</div>
          <div className="an-kpi-val violet">{fmt(Math.round(avgSale))}</div>
          <div className="an-kpi-note">Per transaction</div>
        </div>
        <div className="an-kpi-item">
          <div className="an-kpi-lbl">Highest Sale</div>
          <div className="an-kpi-val amber">{fmt(maxSale)}</div>
          <div className="an-kpi-note">Single transaction</div>
        </div>
      </div>

      {sales.length === 0 ? (
        <div className="an-card" style={{ textAlign: 'center', color: MUTED, padding: '48px 20px' }}>No sales recorded yet.</div>
      ) : (
        <>
          <div className="an-grid half">
            <ChartCard title="Monthly Revenue" sub="Sales amount per month">
              <RevenueChart data={sales} />
            </ChartCard>
            <ChartCard title="Sales Count by Month" sub="Number of sales per month" accent={ACCENT5}>
              <SalesBarChart data={sales} />
            </ChartCard>
          </div>
          <div className="an-grid half">
            <ChartCard title="Revenue by Payment Method" sub="Cash, UPI and card" accent={ACCENT4}>
              <DonutChart data={sales} />
            </ChartCard>
            <ChartCard title="Sale Amounts Over Time" sub="Every sale as a dot" accent={ACCENT2}>
              <ScatterChart data={sales} />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
};

export default Salesanl;