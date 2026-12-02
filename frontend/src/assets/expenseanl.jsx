import React, { useEffect, useRef, useState, useMemo } from 'react'
import * as d3 from 'd3'

// ── Light SaaS theme ──────────────────────────────────────────────────────────
const BG      = '#f8fafc'
const CARD    = '#ffffff'
const CARDALT = '#f8fafc'
const BORDER  = '#e2e8f0'
const BORDERSOFT = '#f1f5f9'
const GRID    = '#eef2f7'
const TEXT    = '#0f172a'
const SUB     = '#64748b'
const MUTED   = '#94a3b8'
const A1      = '#4f46e5'  // indigo (primary)
const A2      = '#dc2626'  // rose
const A3      = '#059669'  // emerald
const A4      = '#d97706'  // amber
const A5      = '#7c3aed'  // purple
const COLORS  = [A1, '#0891b2', A3, A4, A5, '#0d9488', A2, '#db2777']
const DONUT_COLORS = [A1, A4, A3, A2]  // ring and its legend use the same colours
const CACHE_KEY = 'local_employee_data_cache'
const API_BASE = import.meta.env.VITE_API_BASE

function fmt(n) {
  if (n >= 1e6) return `₹${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}K`
  return `₹${Math.round(n)}`
}

function NoData() {
  return (
    <div style={{ height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span style={{ fontSize: 13, color: MUTED }}>No data for this filter</span>
    </div>
  )
}

function Tooltip({ id, accent = A1 }) {
  return (
    <div id={id} style={{
      position: 'absolute', background: '#0f172a',
      border: 'none', borderRadius: 10, zIndex: 5,
      padding: '8px 12px', fontSize: 12, color: '#fff',
      pointerEvents: 'none', opacity: 0,
      transition: 'opacity .15s', whiteSpace: 'nowrap',
      boxShadow: '0 10px 24px rgba(15,23,42,0.25)'
    }} />
  )
}

// ── 1. Stacked Bar – monthly expense by expenseType ───────────────────────────
function StackedBar({ data }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    d3.select(el).selectAll('*').remove()
    if (!data.length) return
    const W = el.clientWidth, H = 270
    const m = { top: 20, right: 20, bottom: 48, left: 64 }
    const w = W - m.left - m.right, h = H - m.top - m.bottom

    const monthKey = d => {
      const raw = d.date ?? d.startDate ?? d.createdAt
      if (!raw) return 'N/A'
      const dt = new Date(raw)
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
    }

    const types = [...new Set(data.map(d => d.expenseType ?? 'Other'))]
    const months = [...new Set(data.map(monthKey))].sort()

    const matrix = months.map(mo => {
      const row = { month: mo }
      types.forEach(t => { row[t] = 0 })
      data.filter(d => monthKey(d) === mo).forEach(d => {
        row[d.expenseType ?? 'Other'] += d.amount ?? 0
      })
      return row
    })

    const stack = d3.stack().keys(types)(matrix)
    const x = d3.scaleBand().domain(months).range([0, w]).padding(0.3)
    const y = d3.scaleLinear().domain([0, d3.max(stack[stack.length - 1], d => d[1]) * 1.12]).range([h, 0])
    const color = d3.scaleOrdinal().domain(types).range(COLORS)

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H)
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`)

    g.append('g').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(''))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('line').attr('stroke', GRID))

    const tip = d3.select('#sb-tip')
    stack.forEach((layer, li) => {
      g.selectAll(`rect.l${li}`).data(layer).join('rect')
        .attr('class', `l${li}`)
        .attr('x', d => x(d.data.month))
        .attr('width', x.bandwidth())
        .attr('y', h).attr('height', 0)
        .attr('fill', color(layer.key)).attr('rx', li === stack.length - 1 ? 4 : 0)
        .style('cursor', 'pointer')
        .on('mouseover', (ev, d) => {
          tip.style('opacity', 1)
            .html(`<b>${layer.key}</b><br/>${d.data.month}<br/>${fmt(d[1] - d[0])}`)
            .style('left', `${ev.offsetX + 12}px`).style('top', `${ev.offsetY - 36}px`)
        })
        .on('mouseout', () => tip.style('opacity', 0))
        .transition().duration(600).ease(d3.easeCubicOut)
        .attr('y', d => y(d[1])).attr('height', d => y(d[0]) - y(d[1]))
    })

    g.append('g').attr('transform', `translate(0,${h})`)
      .call(d3.axisBottom(x).tickSize(0))
      .call(a => a.select('.domain').attr('stroke', BORDER))
      .call(a => a.selectAll('text').attr('fill', MUTED).attr('dy', '1.5em').style('font-size', '11px'))

    g.append('g').call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('text').attr('fill', MUTED).style('font-size', '11px'))
      .call(a => a.selectAll('line').remove())

    const lg = svg.append('g').attr('transform', `translate(${m.left}, ${H - 14})`)
    types.forEach((t, i) => {
      const gx = lg.append('g').attr('transform', `translate(${i * 110}, 0)`)
      gx.append('rect').attr('width', 9).attr('height', 9).attr('y', -9).attr('rx', 2).attr('fill', color(t))
      gx.append('text').attr('x', 13).attr('fill', SUB).style('font-size', '11px').text(t)
    })
  }, [data])

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ width: '100%' }} />
      {!data.length && <NoData />}
      <Tooltip id="sb-tip" accent={A1} />
    </div>
  )
}

// ── 2. Donut – recurring vs one-time ─────────────────────────────────────────
function TypeDonut({ data }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    d3.select(el).selectAll('*').remove()
    if (!data.length) return
    const size = Math.min(el.clientWidth, 220)
    const r = size / 2, ir = r * 0.54

    const grouped = d3.rollup(data, v => d3.sum(v, d => d.amount ?? 0), d => d.type ?? 'unknown')
    const entries = Array.from(grouped, ([k, v]) => ({ key: k, value: v }))
    const total = d3.sum(entries, d => d.value)
    const color = d3.scaleOrdinal().domain(entries.map(d => d.key)).range(DONUT_COLORS)

    const svg = d3.select(el).append('svg').attr('width', size).attr('height', size)
    const g = svg.append('g').attr('transform', `translate(${r},${r})`)

    const pie = d3.pie().value(d => d.value).sort(null)
    const arc = d3.arc().innerRadius(ir).outerRadius(r - 4)
    const arcH = d3.arc().innerRadius(ir).outerRadius(r + 5)
    const tip = d3.select('#do-tip')

    g.selectAll('path').data(pie(entries)).join('path')
      .attr('fill', d => color(d.data.key)).attr('stroke', CARD).attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('mouseover', function (ev, d) {
        d3.select(this).transition().duration(120).attr('d', arcH)
        const pct = ((d.data.value / total) * 100).toFixed(1)
        tip.style('opacity', 1)
          .html(`<b style="text-transform:capitalize">${d.data.key}</b><br/>${fmt(d.data.value)}<br/>${pct}%`)
          .style('left', `${ev.offsetX + 14}px`).style('top', `${ev.offsetY - 36}px`)
      })
      .on('mouseout', function () {
        d3.select(this).transition().duration(120).attr('d', arc)
        tip.style('opacity', 0)
      })
      .transition().duration(700).attrTween('d', function (d) {
        const i = d3.interpolate({ startAngle: 0, endAngle: 0 }, d)
        return t => arc(i(t))
      })

    g.append('text').attr('text-anchor', 'middle').attr('dy', '-0.3em')
      .attr('fill', MUTED).style('font-size', '11px').text('Total')
    g.append('text').attr('text-anchor', 'middle').attr('dy', '1em')
      .attr('fill', TEXT).style('font-size', '15px').style('font-weight', 700).text(fmt(total))
  }, [data])

  const legendEntries = useMemo(() => {
    if (!data.length) return []
    const grouped = d3.rollup(data, v => d3.sum(v, d => d.amount ?? 0), d => d.type ?? 'unknown')
    return Array.from(grouped, ([k, v]) => ({ key: k, value: v }))
  }, [data])

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
      <div style={{ position: 'relative' }}>
        <div ref={ref} style={{ width: 220 }} />
        <Tooltip id="do-tip" accent={A2} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {legendEntries.length === 0
          ? <span style={{ fontSize: 12, color: MUTED }}>No data</span>
          : legendEntries.map((e, i) => (
            <div key={e.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ width: 10, height: 10, borderRadius: 2, background: DONUT_COLORS[i % DONUT_COLORS.length], flexShrink: 0 }} />
              <span style={{ fontSize: 12, color: SUB, textTransform: 'capitalize' }}>{e.key}</span>
              <span style={{ fontSize: 12, color: TEXT, marginLeft: 'auto', paddingLeft: 20, fontVariantNumeric: 'tabular-nums' }}>{fmt(e.value)}</span>
            </div>
          ))
        }
      </div>
    </div>
  )
}

// ── 3. Horizontal Bar – top expense names ────────────────────────────────────
function TopExpenses({ data }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    d3.select(el).selectAll('*').remove()
    if (!data.length) return

    const byName = d3.rollup(data, v => d3.sum(v, d => d.amount ?? 0), d => d.expenseName ?? 'Unnamed')
    const entries = Array.from(byName, ([k, v]) => ({ name: k, value: v }))
      .sort((a, b) => b.value - a.value).slice(0, 8)

    const W = el.clientWidth, H = entries.length * 38 + 40
    const m = { top: 10, right: 80, bottom: 20, left: 130 }
    const w = W - m.left - m.right, h = H - m.top - m.bottom

    const x = d3.scaleLinear().domain([0, entries[0].value * 1.1]).range([0, w])
    const y = d3.scaleBand().domain(entries.map(d => d.name)).range([0, h]).padding(0.28)

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H)
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`)

    const defs = svg.append('defs')
    entries.forEach((e, i) => {
      const grad = defs.append('linearGradient').attr('id', `hg${i}`).attr('x1', 0).attr('y1', 0).attr('x2', 1).attr('y2', 0)
      grad.append('stop').attr('offset', '0%').attr('stop-color', COLORS[i % COLORS.length]).attr('stop-opacity', 0.95)
      grad.append('stop').attr('offset', '100%').attr('stop-color', COLORS[i % COLORS.length]).attr('stop-opacity', 0.45)
    })

    const tip = d3.select('#hb-tip')
    g.selectAll('rect').data(entries).join('rect')
      .attr('y', d => y(d.name)).attr('height', y.bandwidth())
      .attr('x', 0).attr('width', 0)
      .attr('fill', (_, i) => `url(#hg${i})`).attr('rx', 4)
      .style('cursor', 'pointer')
      .on('mouseover', (ev, d) => {
        tip.style('opacity', 1).html(`<b>${d.name}</b><br/>${fmt(d.value)}`)
          .style('left', `${ev.offsetX + 12}px`).style('top', `${ev.offsetY - 28}px`)
      })
      .on('mouseout', () => tip.style('opacity', 0))
      .transition().duration(700).ease(d3.easeCubicOut).attr('width', d => x(d.value))

    g.selectAll('text.val').data(entries).join('text')
      .attr('class', 'val')
      .attr('y', d => y(d.name) + y.bandwidth() / 2 + 4)
      .attr('x', d => x(d.value) + 6)
      .attr('fill', SUB).style('font-size', '11px').text(d => fmt(d.value))

    g.append('g').call(d3.axisLeft(y).tickSize(0))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('text').attr('fill', TEXT).style('font-size', '11px'))

    g.append('g').attr('transform', `translate(0,${h})`)
      .call(d3.axisBottom(x).ticks(4).tickFormat(fmt).tickSize(0))
      .call(a => a.select('.domain').attr('stroke', BORDER))
      .call(a => a.selectAll('text').attr('fill', MUTED).style('font-size', '10px'))
  }, [data])

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ width: '100%' }} />
      {!data.length && <NoData />}
      <Tooltip id="hb-tip" accent={A3} />
    </div>
  )
}

// ── 4. Line Chart – cumulative expense over time ──────────────────────────────
function CumulativeLine({ data }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    d3.select(el).selectAll('*').remove()
    if (!data.length) return
    const W = el.clientWidth, H = 260
    const m = { top: 20, right: 20, bottom: 40, left: 64 }
    const w = W - m.left - m.right, h = H - m.top - m.bottom

    const points = data
      .map(d => ({ date: new Date(d.date ?? d.startDate ?? d.createdAt), amount: d.amount ?? 0 }))
      .filter(d => !isNaN(d.date)).sort((a, b) => a.date - b.date)

    let cum = 0
    const series = points.map(d => ({ date: d.date, cumulative: (cum += d.amount) }))

    const x = d3.scaleTime().domain(d3.extent(series, d => d.date)).range([0, w]).nice()
    const y = d3.scaleLinear().domain([0, d3.max(series, d => d.cumulative) * 1.1 || 1]).range([h, 0])

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H)
    const g = svg.append('g').attr('transform', `translate(${m.left},${m.top})`)

    const defs = svg.append('defs')
    const grad = defs.append('linearGradient').attr('id', 'clGrad').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 1)
    grad.append('stop').attr('offset', '0%').attr('stop-color', A1).attr('stop-opacity', 0.2)
    grad.append('stop').attr('offset', '100%').attr('stop-color', A1).attr('stop-opacity', 0)

    g.append('g').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(''))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('line').attr('stroke', GRID))

    const area = d3.area().x(d => x(d.date)).y0(h).y1(d => y(d.cumulative)).curve(d3.curveCatmullRom)
    const line = d3.line().x(d => x(d.date)).y(d => y(d.cumulative)).curve(d3.curveCatmullRom)

    g.append('path').datum(series).attr('fill', 'url(#clGrad)').attr('d', area)
    g.append('path').datum(series).attr('fill', 'none').attr('stroke', A1).attr('stroke-width', 2.5).attr('d', line)

    const tip = d3.select('#cl-tip')
    g.selectAll('circle').data(series).join('circle')
      .attr('cx', d => x(d.date)).attr('cy', d => y(d.cumulative))
      .attr('r', 4).attr('fill', A1).attr('stroke', CARD).attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('mouseover', (ev, d) => {
        tip.style('opacity', 1)
          .html(`<b>${d.date.toLocaleDateString()}</b><br/>Cumulative: ${fmt(d.cumulative)}`)
          .style('left', `${ev.offsetX + 12}px`).style('top', `${ev.offsetY - 36}px`)
      })
      .on('mouseout', () => tip.style('opacity', 0))

    g.append('g').attr('transform', `translate(0,${h})`)
      .call(d3.axisBottom(x).ticks(5).tickSize(0))
      .call(a => a.select('.domain').attr('stroke', BORDER))
      .call(a => a.selectAll('text').attr('fill', MUTED).attr('dy', '1.4em').style('font-size', '11px'))

    g.append('g').call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('text').attr('fill', MUTED).style('font-size', '11px'))
      .call(a => a.selectAll('line').remove())
  }, [data])

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ width: '100%' }} />
      {!data.length && <NoData />}
      <Tooltip id="cl-tip" accent={A3} />
    </div>
  )
}

// ── 5. Payment Status Heat-map (month × type) ─────────────────────────────────
function PaymentHeatmap({ data }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    d3.select(el).selectAll('*').remove()
    if (!data.length) return

    const types = [...new Set(data.map(d => d.expenseType ?? 'Other'))]
    const monthKey = d => {
      const raw = d.date ?? d.startDate ?? d.createdAt
      if (!raw) return 'N/A'
      const dt = new Date(raw)
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
    }
    const months = [...new Set(data.map(monthKey))].sort()

    const cell = 36, pad = { top: 20, right: 20, bottom: 60, left: 110 }
    const W = Math.max(el.clientWidth, months.length * cell + pad.left + pad.right)
    const H = types.length * cell + pad.top + pad.bottom

    const matrix = []
    months.forEach(mo => {
      types.forEach(ty => {
        const val = d3.sum(data.filter(d => monthKey(d) === mo && (d.expenseType ?? 'Other') === ty), d => d.amount ?? 0)
        matrix.push({ month: mo, type: ty, value: val })
      })
    })

    const maxVal = d3.max(matrix, d => d.value) || 1
    const colorScale = d3.scaleSequential(d3.interpolateRgb('#e0e7ff', '#312e81')).domain([0, maxVal])

    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H)
    const g = svg.append('g').attr('transform', `translate(${pad.left},${pad.top})`)

    const x = d3.scaleBand().domain(months).range([0, months.length * cell]).padding(0.05)
    const y = d3.scaleBand().domain(types).range([0, types.length * cell]).padding(0.05)

    const tip = d3.select('#hm-tip')
    g.selectAll('rect').data(matrix).join('rect')
      .attr('x', d => x(d.month)).attr('y', d => y(d.type))
      .attr('width', x.bandwidth()).attr('height', y.bandwidth())
      .attr('fill', d => d.value ? colorScale(d.value) : GRID).attr('rx', 3)
      .style('cursor', 'pointer')
      .on('mouseover', (ev, d) => {
        tip.style('opacity', 1)
          .html(`<b>${d.type}</b><br/>${d.month}<br/>${fmt(d.value)}`)
          .style('left', `${ev.offsetX + 12}px`).style('top', `${ev.offsetY - 36}px`)
      })
      .on('mouseout', () => tip.style('opacity', 0))

    g.append('g').attr('transform', `translate(0,${types.length * cell})`)
      .call(d3.axisBottom(x).tickSize(0))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('text').attr('fill', MUTED).attr('dy', '1.4em')
        .style('font-size', '11px').attr('transform', 'rotate(-30)').style('text-anchor', 'end'))

    g.append('g').call(d3.axisLeft(y).tickSize(0))
      .call(a => a.select('.domain').remove())
      .call(a => a.selectAll('text').attr('fill', TEXT).style('font-size', '11px'))
  }, [data])

  return (
    <div style={{ position: 'relative', overflowX: 'auto' }}>
      <div ref={ref} style={{ width: '100%' }} />
      {!data.length && <NoData />}
      <Tooltip id="hm-tip" accent={A5} />
    </div>
  )
}

// One figure inside the indigo banner (tone: '' | 'green' | 'amber' | 'rose' | 'violet')
function KPI({ label, value, tone = '', sub }) {
  return (
    <div className="an-kpi-item">
      <div className="an-kpi-lbl">{label}</div>
      <div className={`an-kpi-val ${tone}`}>{value}</div>
      {sub && <div className="an-kpi-note">{sub}</div>}
    </div>
  )
}

function ChartCard({ title, sub, accent = A1, children }) {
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
  )
}

function CategoryDropdown({ categories, selected, onSelect }) {
  const [open, setOpen] = useState(false)
  const ref = useRef()

  useEffect(() => {
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} style={{ position: 'relative', userSelect: 'none' }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8, height: 44,
          padding: '0 16px', borderRadius: 12, fontFamily: 'inherit',
          border: `1px solid ${selected ? '#a5b4fc' : '#cbd5e1'}`,
          background: selected ? '#eef2ff' : CARD,
          color: selected ? '#3730a3' : TEXT,
          fontSize: 13.5, fontWeight: 600, cursor: 'pointer',
          transition: 'all .2s', whiteSpace: 'nowrap',
          boxShadow: open ? '0 0 0 4px rgba(99,102,241,0.12)' : '0 1px 2px rgba(15,23,42,0.05)'
        }}
      >
        <span style={{ fontSize: 15 }}>🗂</span>
        {selected ? selected : 'View by Category'}
        <span style={{
          display: 'inline-block', marginLeft: 2,
          transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
          transition: 'transform .2s', fontSize: 11, opacity: 0.7
        }}>▼</span>
      </button>

      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 8px)', right: 0,
          background: '#ffffff', border: `1px solid ${BORDER}`,
          borderRadius: 14, overflow: 'hidden', zIndex: 999,
          minWidth: 220, maxHeight: 360, overflowY: 'auto',
          boxShadow: '0 16px 40px rgba(15,23,42,0.16)',
          animation: 'dropIn .15s ease'
        }}>
          <div
            onClick={() => { onSelect(null); setOpen(false) }}
            style={{
              padding: '10px 16px', fontSize: 13, cursor: 'pointer',
              color: !selected ? A1 : SUB,
              background: !selected ? `${A1}0d` : 'transparent',
              borderBottom: `1px solid ${BORDERSOFT}`,
              display: 'flex', alignItems: 'center', gap: 8,
              transition: 'background .15s'
            }}
            onMouseEnter={e => e.currentTarget.style.background = `${A1}0d`}
            onMouseLeave={e => e.currentTarget.style.background = !selected ? `${A1}0d` : 'transparent'}
          >
            <span>🌐</span> All Categories
          </div>

          {categories.map((cat, i) => (
            <div
              key={cat}
              onClick={() => { onSelect(cat); setOpen(false) }}
              style={{
                padding: '10px 16px', fontSize: 13, cursor: 'pointer',
                color: selected === cat ? COLORS[i % COLORS.length] : TEXT,
                background: selected === cat ? `${COLORS[i % COLORS.length]}10` : 'transparent',
                display: 'flex', alignItems: 'center', gap: 10,
                transition: 'background .15s',
                borderBottom: i < categories.length - 1 ? `1px solid ${BORDERSOFT}` : 'none'
              }}
              onMouseEnter={e => e.currentTarget.style.background = `${COLORS[i % COLORS.length]}10`}
              onMouseLeave={e => e.currentTarget.style.background = selected === cat ? `${COLORS[i % COLORS.length]}10` : 'transparent'}
            >
              <span style={{
                width: 8, height: 8, borderRadius: '50%',
                background: COLORS[i % COLORS.length], flexShrink: 0
              }} />
              {cat}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CategoryDrilldown({ data, category, accentColor }) {
  const catData = data.filter(d => (d.expenseType ?? 'Other') === category)

  const total     = d3.sum(catData, d => d.amount ?? 0)
  const avg       = catData.length ? total / catData.length : 0
  const max       = d3.max(catData, d => d.amount ?? 0) ?? 0
  const recurring = catData.filter(d => d.type === 'recurring').length
  const oneTime   = catData.filter(d => d.type === 'one-time').length

  return (
    <div>
      <div className="an-kpi">
        <KPI label="Category Total"  value={fmt(total)}            tone="green"  sub={`All ${category} expenses`} />
        <KPI label="Records"         value={catData.length}                      sub="In this category" />
        <KPI label="Average"         value={fmt(Math.round(avg))}  tone="violet" sub="Per entry" />
        <KPI label="Highest"         value={fmt(max)}              tone="rose"   sub="Single entry" />
        <KPI label="Recurring"       value={recurring}             tone="amber"  sub="Recurring entries" />
        <KPI label="One-time"        value={oneTime}                             sub="One-time entries" />
      </div>

      <div className="an-grid half">
        <ChartCard title="Cumulative Spend" sub={`${category} · running total over time`} accent={accentColor}>
          <CumulativeLine data={catData} />
        </ChartCard>
        <ChartCard title="Recurring vs One-time" sub={`${category} · split by type`} accent={A4}>
          <TypeDonut data={catData} />
        </ChartCard>
      </div>

      <div className="an-grid half">
        <ChartCard title="Top Expense Names" sub={`${category} · biggest entries`} accent={A3}>
          <TopExpenses data={catData} />
        </ChartCard>
        <ChartCard title="All Entries" sub={`${catData.length} ${category} record${catData.length !== 1 ? 's' : ''}`} accent={accentColor}>
          <ExpenseTable data={catData} accent={accentColor} />
        </ChartCard>
      </div>
    </div>
  )
}

function ExpenseTable({ data, accent }) {
  const sorted = [...data].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))
  return (
    <div style={{ maxHeight: 280, overflowY: 'auto', fontSize: 12 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <thead>
          <tr style={{ borderBottom: `1px solid ${BORDER}` }}>
            {['Name', 'Type', 'Amount', 'Date'].map(h => (
              <th key={h} style={{ padding: '10px 10px', textAlign: 'left', color: SUB, fontWeight: 700, fontSize: 10.5, letterSpacing: '0.6px', textTransform: 'uppercase', background: '#f8fafc', position: 'sticky', top: 0 }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((d, i) => {
            const raw = d.date ?? d.startDate ?? d.createdAt
            const dateStr = raw ? new Date(raw).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
            return (
              <tr key={d._id ?? i} style={{ borderBottom: `1px solid ${BORDERSOFT}` }}
                onMouseEnter={e => e.currentTarget.style.background = CARDALT}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                <td style={{ padding: '9px 10px', color: TEXT }}>{d.expenseName ?? '—'}</td>
                <td style={{ padding: '9px 10px' }}>
                  <span style={{
                    padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 600,
                    background: d.type === 'recurring' ? `${A4}18` : `${A1}18`,
                    color: d.type === 'recurring' ? A4 : A1,
                    textTransform: 'capitalize'
                  }}>{d.type ?? '—'}</span>
                </td>
                <td style={{ padding: '9px 10px', color: accent, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(d.amount ?? 0)}</td>
                <td style={{ padding: '9px 10px', color: MUTED }}>{dateStr}</td>
              </tr>
            )
          })}
          {!sorted.length && (
            <tr><td colSpan={4} style={{ padding: '24px', textAlign: 'center', color: MUTED }}>No entries</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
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
        @keyframes dropIn { from { opacity:0; transform:translateY(-6px) } to { opacity:1; transform:translateY(0) } }
`

const Expenseanl = () => {
  const [expenses, setExpenses]       = useState([])
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState(null)
  const [filter, setFilter]           = useState('all')
  const [activeCategory, setCategory] = useState(null)

  useEffect(() => {
    const cachedData = sessionStorage.getItem(CACHE_KEY)
    if (cachedData) {
      const parsed = JSON.parse(cachedData)
      setExpenses(Array.isArray(parsed) ? parsed : [])
      setLoading(false)
      return
    }

    // Rewritten with native JavaScript fetch instead of custom useApi hook wrappers
    fetch(`${API_BASE}/employee/all`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then(d => { 
        const verifiedData = Array.isArray(d) ? d : []
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(verifiedData))
        setExpenses(verifiedData)
        setLoading(false) 
      })
      .catch(e => { setError(e.message); setLoading(false) })
  }, [])

  const allCategories = useMemo(() =>
    [...new Set(expenses.map(e => e.expenseType ?? 'Other'))].sort()
  , [expenses])

  const filtered = filter === 'all' ? expenses : expenses.filter(e => e.type === filter)

  const totalAmount = d3.sum(filtered, d => d.amount ?? 0)
  const avgAmount   = filtered.length ? totalAmount / filtered.length : 0
  const maxAmount   = d3.max(filtered, d => d.amount ?? 0) ?? 0
  const recurring   = filtered.filter(d => d.type === 'recurring').length
  const oneTime     = filtered.filter(d => d.type === 'one-time').length

  const catAccent   = activeCategory
    ? COLORS[allCategories.indexOf(activeCategory) % COLORS.length]
    : A1

  if (loading) return (
    <div className="an-state"><style>{STYLES}</style><div className="an-spin" />Fetching expense records…</div>
  )

  if (error) return (
    <div className="an-state err"><style>{STYLES}</style>Error: {error}</div>
  )

  return (
    <div className="an-page">
      <style>{STYLES}</style>

      {/* ── Header ── */}
      <div className="an-head">
        <div>
          <div className="an-eyebrow">Analytics<span>/</span>Expenses{activeCategory ? <><span>/</span>{activeCategory}</> : null}</div>
          <h1 className="an-title">{activeCategory ? `${activeCategory} Expenses` : 'Expense Analytics'}</h1>
          <p className="an-sub">
            {activeCategory
              ? `${filtered.filter(d => (d.expenseType ?? 'Other') === activeCategory).length} records · ${activeCategory} category`
              : `${filtered.length} records · all time`}
          </p>
        </div>

        <CategoryDropdown
          categories={allCategories}
          selected={activeCategory}
          onSelect={cat => setCategory(cat)}
        />
      </div>

      <div className="an-seg" role="tablist" aria-label="Expense type">
        {['all', 'recurring', 'one-time'].map(f => (
          <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)} role="tab" aria-selected={filter === f}>{f}</button>
        ))}
      </div>

      {activeCategory ? (
        <CategoryDrilldown
          data={filtered}
          category={activeCategory}
          accentColor={catAccent}
        />
      ) : (
        <>
          <div className="an-kpi">
            <KPI label="Total Expenses"  value={fmt(totalAmount)}           tone="green"  sub="All records combined" />
            <KPI label="Total Records"   value={filtered.length}                          sub="In database" />
            <KPI label="Average Expense" value={fmt(Math.round(avgAmount))} tone="violet" sub="Per record" />
            <KPI label="Highest Expense" value={fmt(maxAmount)}             tone="rose"   sub="Single entry" />
            <KPI label="Recurring"       value={recurring}                  tone="amber"  sub="Active recurring" />
            <KPI label="One-time"        value={oneTime}                                  sub="Single payments" />
          </div>

          <div className="an-grid half">
            <ChartCard title="Monthly Expenses by Type" sub="Stacked by expense type" accent={A1}>
              <StackedBar data={filtered} />
            </ChartCard>
            <ChartCard title="Recurring vs One-time" sub="Share of total amount" accent={A4}>
              <TypeDonut data={filtered} />
            </ChartCard>
          </div>

          <div className="an-grid half">
            <ChartCard title="Cumulative Expense Over Time" sub="Running total" accent={A5}>
              <CumulativeLine data={filtered} />
            </ChartCard>
            <ChartCard title="Top Expense Names" sub="Biggest 8 by amount" accent={A3}>
              <TopExpenses data={filtered} />
            </ChartCard>
          </div>

          <ChartCard title="Expense Heatmap" sub="Month × category · darker = more spent" accent={A2}>
            <PaymentHeatmap data={filtered} />
          </ChartCard>
        </>
      )}
    </div>
  )
}

export default Expenseanl