import React, { useState, useRef, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { UserButton, useUser } from '@clerk/clerk-react'

const Navbar = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [analyticsOpen, setAnalyticsOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const dropdownRef = useRef(null)
  const analyticsRef = useRef(null)
  // Top bar menus (Analytics links + Quick Entry)
  const [topMenu, setTopMenu] = useState(null) // null | 'analytics' | 'quick'
  const topAnalyticsRef = useRef(null)
  const topQuickRef = useRef(null)
  const { user } = useUser()

  const TITLE_MAP = {
    '/': 'Home',
    '/employeetable': 'Expense',
    '/employee': 'Add Expense',
    '/expensemaster': 'Expense Master',
    '/salestable': 'Sales',
    '/salesform': 'Add Sale',
    '/salesanl': 'Sales Analytics',
    '/projecttable': 'Projects',
    '/project': 'Add Project',
    '/projectmaster': 'Project Master',
    '/projectanl': 'Project Analytics',
    '/expenseanl': 'Expense Analytics',
    '/incometracker': 'Income Tracker',
    '/borrow': 'Borrow',
    '/lending': 'Lending',
    '/staff': 'Staff',
    '/staffform': 'Add Staff',
    '/attendance': 'Attendance',
    '/customers': 'Customers',
    '/companies': 'Companies',
    '/invoices': 'Invoices',
    '/support': 'Support',
  }

  const pageTitle = TITLE_MAP[location.pathname] || 'Home'

  const ANALYTICS_LINKS = [
    { label: 'Project Analytics', path: '/projectanl', icon: '📊' },
    { label: 'Sales Analytics',   path: '/salesanl',   icon: '📈' },
    { label: 'Expense Analytics', path: '/expenseanl', icon: '🧾' },
  ]
  const QUICK_LINKS = [
    { label: 'Add expense',  path: '/employee',        icon: '🧾' },
    { label: 'Add sale',     path: '/salesform',       icon: '🛒' },
    { label: 'Add project',  path: '/project',         icon: '📁' },
    { label: 'Add customer', path: '/customers?add=1', icon: '🏢' },
    { label: 'Add staff',    path: '/staffform',       icon: '👤' },
  ]

  // "FY 2026-27 • December"
  const fyNow = (() => {
    const d = new Date()
    const fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
    return `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')} • ${d.toLocaleString('en-IN', { month: 'long' })}`
  })()

  const mainNavItems = [
    {
      label: 'Home',
      path: '/',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 10.5L12 3l9 7.5"/>
          <path d="M5 9.5V21h5v-6h4v6h5V9.5"/>
        </svg>
      ),
    },
    {
      label: 'Expense',
      path: '/employeetable',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="16" y1="13" x2="8" y2="13"/>
          <line x1="16" y1="17" x2="8" y2="17"/>
        </svg>
      ),
    },
    {
      label: 'Sales',
      path: '/salestable',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/>
          <polyline points="16 7 22 7 22 13"/>
        </svg>
      ),
    },
    {
      label: 'Projects',
      path: '/projecttable',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="20" height="14" rx="2"/>
          <path d="M8 21h8M12 17v4"/>
        </svg>
      ),
    },
    {
      label: 'Staff',
      path: '/staff',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
          <circle cx="9" cy="7" r="4"/>
          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
          <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
      ),
    },
    {
      label: 'Income Tracker',
      path: '/incometracker',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <line x1="12" y1="1" x2="12" y2="23"/>
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
        </svg>
      ),
    },
    {
      label: 'Borrow',
      path: '/borrow',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
          <line x1="12" y1="1" x2="12" y2="23"/>
          <polyline points="7 8 3 12 7 16"/>
        </svg>
      ),
    },
    {
      label: 'Lending',
      path: '/lending',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 5h7.5a3.5 3.5 0 0 1 0 7h-5a3.5 3.5 0 0 0 0 7H18"/>
          <line x1="12" y1="1" x2="12" y2="23"/>
          <polyline points="17 8 21 12 17 16"/>
        </svg>
      ),
    },
    {
      label: 'Customers',
      path: '/customers',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 21h18"/>
          <path d="M5 21V7l7-4 7 4v14"/>
          <line x1="9" y1="10" x2="9" y2="10.01"/>
          <line x1="15" y1="10" x2="15" y2="10.01"/>
          <line x1="9" y1="14" x2="9" y2="14.01"/>
          <line x1="15" y1="14" x2="15" y2="14.01"/>
          <path d="M10 21v-3h4v3"/>
        </svg>
      ),
    },
    {
      label: 'Invoices',
      path: '/invoices',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/>
          <line x1="9" y1="7" x2="15" y2="7"/>
          <line x1="9" y1="11" x2="15" y2="11"/>
          <line x1="9" y1="15" x2="13" y2="15"/>
        </svg>
      ),
    },
    {
      label: 'Companies',
      path: '/companies',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="2" width="16" height="20" rx="2"/>
          <line x1="9" y1="6" x2="9" y2="6.01"/><line x1="15" y1="6" x2="15" y2="6.01"/>
          <line x1="9" y1="10" x2="9" y2="10.01"/><line x1="15" y1="10" x2="15" y2="10.01"/>
          <line x1="9" y1="14" x2="9" y2="14.01"/><line x1="15" y1="14" x2="15" y2="14.01"/>
          <path d="M10 22v-4h4v4"/>
        </svg>
      ),
    },
    {
      label: 'Attendance',
      path: '/attendance',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="18" rx="2"/>
          <line x1="16" y1="2" x2="16" y2="6"/>
          <line x1="8" y1="2" x2="8" y2="6"/>
          <line x1="3" y1="10" x2="21" y2="10"/>
          <path d="M9 16l2 2 4-4"/>
        </svg>
      ),
    },
  ]

  const masterNavItems = [
    {
      label: 'Expense Master',
      path: '/expensemaster',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2"/>
          <line x1="3" y1="9" x2="21" y2="9"/>
          <line x1="3" y1="15" x2="21" y2="15"/>
          <line x1="9" y1="9" x2="9" y2="21"/>
        </svg>
      ),
    },
    {
      label: 'Project Master',
      path: '/projectmaster',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="20" height="14" rx="2"/>
          <path d="M8 21h8M12 17v4"/>
          <line x1="7" y1="8" x2="17" y2="8"/>
          <line x1="7" y1="12" x2="13" y2="12"/>
        </svg>
      ),
    },
  ]

  // ─── Menu groups (same groups in the top bar and the side bar) ───
  const iconOf = Object.fromEntries([...mainNavItems, ...masterNavItems].map(i => [i.path, i.icon]))
  const plusIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>
    </svg>
  )
  const monthIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
      <line x1="3" y1="10" x2="21" y2="10"/><rect x="7" y="13" width="4" height="4" rx="0.5"/>
    </svg>
  )
  const payrollIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v6M18 9v6"/>
    </svg>
  )
  const NAV_GROUPS = [
    { key: 'expenses', label: 'Expenses', items: [
      // Opens the Expense page, which shows this month's view (state lets the page open it on purpose)
      { label: 'Month view',      path: '/employeetable', state: { openMonthView: true }, icon: monthIcon },
      { label: 'Add new expense', path: '/employee',      icon: plusIcon },
      { label: 'Expense Master',  path: '/expensemaster', icon: iconOf['/expensemaster'] },
    ] },
    { key: 'projects', label: 'Projects', items: [
      { label: 'Projects',       path: '/projecttable',  icon: iconOf['/projecttable'] },
      { label: 'Add project',    path: '/project',       icon: plusIcon },
      { label: 'Project Master', path: '/projectmaster', icon: iconOf['/projectmaster'] },
      { label: 'Attendance',     path: '/attendance',    icon: iconOf['/attendance'] },
    ] },
    { key: 'org', label: 'Organization', items: [
      { label: 'Invoices',  path: '/invoices',  icon: iconOf['/invoices'] },
      { label: 'Companies', path: '/companies', icon: iconOf['/companies'] },
      { label: 'Customers', path: '/customers', icon: iconOf['/customers'] },
    ] },
    { key: 'money', label: 'Borrow & Lending', items: [
      { label: 'Borrow',  path: '/borrow',  icon: iconOf['/borrow'] },
      { label: 'Lending', path: '/lending', icon: iconOf['/lending'] },
    ] },
    { key: 'staff', label: 'Staff', items: [
      { label: 'Staff',         path: '/staff',      icon: iconOf['/staff'] },
      { label: 'Attendance',    path: '/attendance', icon: iconOf['/attendance'] },
      { label: 'Staff Payroll', path: '/staff',      state: { staffTab: 'payroll' }, icon: payrollIcon },
    ] },
  ]
  // Side bar only: pages that aren't in a group above
  const MORE_ITEMS = [
    { label: 'Sales',          path: '/salestable',    icon: iconOf['/salestable'] },
    { label: 'Income Tracker', path: '/incometracker', icon: iconOf['/incometracker'] },
  ]
  // Same page, different tab (Staff / Staff Payroll) → tell them apart by the tab in the link
  const isOn = (i) => location.pathname === i.path &&
    ((i.state && i.state.staffTab) || 'directory') === ((location.state && location.state.staffTab) || 'directory')
  const groupActive = (g) => g.items.some(i => i.path === location.pathname)
  const go = (item) => {
    setTopMenu(null)
    setSidebarOpen(false)
    navigate(item.path, item.state ? { state: item.state } : undefined)
  }

  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setDropdownOpen(false)
      if (analyticsRef.current && !analyticsRef.current.contains(e.target)) setAnalyticsOpen(false)
      const inTop = (topAnalyticsRef.current && topAnalyticsRef.current.contains(e.target)) ||
                    (topQuickRef.current && topQuickRef.current.contains(e.target))
      if (!inTop) setTopMenu(null)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => { setTopMenu(null) }, [location.pathname])

  const handleOverlayClick = () => {
    setSidebarOpen(false)
    setDropdownOpen(false)
    setAnalyticsOpen(false)
  }

  const handleAddNavigate = (path) => {
    setDropdownOpen(false)
    setSidebarOpen(false)
    navigate(path)
  }

  const handleAnalyticsNavigate = (path) => {
    setAnalyticsOpen(false)
    setSidebarOpen(false)
    navigate(path)
  }

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
        *, *::before, *::after { box-sizing: border-box; }

        .topbar {
          position: fixed;
          top: 0; left: 0; right: 0;
          z-index: 200;
          height: 56px;
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 0 16px;
          background: rgba(255,255,255,0.85);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          border-bottom: 1px solid #ececec;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        }

        .topbar-spacer { height: 56px; width: 100%; flex-shrink: 0; }

        /* Quick links in the top bar */
        .topnav { display: flex; align-items: center; gap: 2px; margin-left: 14px; padding-left: 14px; border-left: 1px solid #e2e8f0; height: 28px; }
        .topnav-link {
          display: inline-flex; align-items: center; gap: 5px; height: 34px; padding: 0 12px; border: none; border-radius: 9px;
          background: none; font-family: inherit; font-size: 13.5px; font-weight: 500; color: #475569; cursor: pointer;
          transition: background 0.13s, color 0.13s; white-space: nowrap;
        }
        .topnav-link:hover { background: #f1f5f9; color: #0f172a; }
        .topnav-link.active { background: #eef2ff; color: #3730a3; font-weight: 600; }
        .topnav-caret { transition: transform 0.15s ease; }
        .topnav-caret.open { transform: rotate(180deg); }
        .topnav-menu-wrap { position: relative; }
        .topnav-menu {
          position: absolute; top: calc(100% + 8px); left: 0; z-index: 300; min-width: 210px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 6px;
          box-shadow: 0 16px 40px rgba(15,23,42,0.16); animation: fadeDown 0.12s ease;
        }
        .topnav-menu.right { left: auto; right: 0; }
        .topnav-menu-item {
          display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: none; border-radius: 9px;
          background: none; font-family: inherit; font-size: 13.5px; font-weight: 500; color: #334155; cursor: pointer; text-align: left;
        }
        .topnav-menu-item:hover { background: #eef2ff; color: #3730a3; }
        .topnav-menu-item.active { background: #eef2ff; color: #3730a3; font-weight: 600; }
        .topnav-menu-item .ic { width: 20px; text-align: center; }

        .topbar-right { margin-left: auto; display: flex; align-items: center; gap: 10px; }
        .topbar-fy {
          display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 12px; border-radius: 9px;
          background: #eef2ff; border: 1px solid #e0e7ff; color: #3730a3; font-size: 12.5px; font-weight: 700; white-space: nowrap;
        }
        .topbar-quick {
          display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 14px; border: none; border-radius: 9px;
          background: #4f46e5; color: #fff; font-family: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
          box-shadow: 0 6px 16px -6px rgba(79,70,229,0.6); transition: background 0.13s;
        }
        .topbar-quick:hover { background: #4338ca; }
        .topbar-user { display: flex; align-items: center; }

        @media (max-width: 1439px) { .topbar-fy { display: none; } }
        @media (max-width: 1240px) { .topnav { display: none; } }
        .nav-group-label { padding-top: 12px; font-weight: 600; color: #6b7280; text-transform: uppercase; font-size: 10.5px; letter-spacing: 0.8px; }
        @media (max-width: 520px)  { .topbar-quick-label { display: none; } .topbar-quick { padding: 0 10px; } .topbar-title { font-size: 15px; } }

        .topbar-title {
          font-size: 16px;
          font-weight: 600;
          color: #18181b;
          letter-spacing: -0.2px;
        }

        .hamburger-btn {
          z-index: 200;
          width: 40px;
          height: 40px;
          border-radius: 10px;
          border: 1px solid #e5e7eb;
          background: #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background 0.18s ease;
          box-shadow: 0 1px 2px rgba(16,24,40,0.05);
          flex-shrink: 0;
        }
        .hamburger-btn:hover { background: #f9fafb; }
        .hamburger-btn.open { background: #f3f4f6; border-color: #d1d5db; }
        .hamburger-lines { display: flex; flex-direction: column; gap: 4px; width: 16px; }
        .hamburger-lines span {
          display: block; height: 1.6px; border-radius: 2px;
          background: #4b5563;
        }

        .sidebar-overlay {
          position: fixed; inset: 0;
          background: rgba(17, 24, 39, 0.35);
          z-index: 99; backdrop-filter: blur(2px);
          animation: fadeIn 0.2s ease;
        }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }

        .navbar {
          position: fixed; top: 0; left: 0;
          height: 100vh; width: 248px;
          background: #ffffff;
          display: flex; flex-direction: column;
          z-index: 100;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
          border-right: 1px solid #ececec;
          transform: translateX(-100%);
          transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .navbar.open { transform: translateX(0); }

        .navbar-brand {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 16px 16px; flex-shrink: 0;
          cursor: pointer;
          border-bottom: 1px solid #f1f1f1;
        }
        .navbar-brand-left { display: flex; align-items: center; gap: 10px; }
        .brand-logo {
          width: 32px; height: 32px; border-radius: 9px;
          background: #18181b; display: flex; align-items: center; justify-content: center;
          flex-shrink: 0;
        }
        .brand-logo svg { color: #fff; }
        .brand-name { font-size: 15px; font-weight: 600; color: #18181b; letter-spacing: -0.2px; }
        .brand-chevrons { color: #9ca3af; display: flex; }

        .navbar-inner {
          flex: 1; overflow-y: auto; padding: 8px 12px 12px;
          display: flex; flex-direction: column; gap: 1px; scrollbar-width: none;
        }
        .navbar-inner::-webkit-scrollbar { display: none; }

        .nav-section-label {
          font-size: 11px; font-weight: 500; color: #9ca3af;
          letter-spacing: 0.3px; padding: 14px 10px 6px;
        }

        .nav-btn {
          display: flex; align-items: center; gap: 11px;
          width: 100%; padding: 8px 10px;
          border-radius: 8px; border: none;
          background: none; font-family: inherit;
          font-size: 13.5px; font-weight: 500; color: #4b5563;
          cursor: pointer; text-align: left; transition: all 0.13s;
        }
        .nav-btn svg { color: #6b7280; flex-shrink: 0; }
        .nav-btn:hover { background: #f7f7f7; color: #18181b; }
        .nav-btn:hover svg { color: #18181b; }
        .nav-btn.active { background: #f3f4f6; color: #18181b; font-weight: 600; }
        .nav-btn.active svg { color: #18181b; }

        .nav-divider {
          height: 1px;
          background: #f1f1f1;
          margin: 10px 4px;
        }

        .nav-add-wrapper, .nav-analytics-wrapper { position: relative; margin-top: 1px; }

        .nav-add-btn, .nav-analytics-btn {
          display: flex; align-items: center; justify-content: space-between;
          width: 100%; padding: 8px 10px; border-radius: 8px; border: none;
          background: none; font-family: inherit;
          font-size: 13.5px; font-weight: 500; color: #4b5563; cursor: pointer;
          transition: all 0.13s;
        }
        .nav-add-btn:hover, .nav-analytics-btn:hover { background: #f7f7f7; color: #18181b; }
        .nav-add-btn:hover svg, .nav-analytics-btn:hover svg { color: #18181b; }
        .nav-add-btn-left, .nav-analytics-btn-left { display: flex; align-items: center; gap: 11px; }
        .nav-add-btn-left svg, .nav-analytics-btn-left svg { color: #6b7280; }
        .nav-add-chevron, .nav-analytics-chevron { color: #9ca3af; transition: transform 0.15s ease; }
        .nav-add-chevron.open, .nav-analytics-chevron.open { transform: rotate(180deg); }

        .nav-add-dropdown {
          position: absolute;
          top: 100%;
          left: 0;
          right: 0;
          z-index: 10;
          background: #ffffff;
          border: 1px solid #ececec;
          border-radius: 10px;
          overflow: hidden;
          margin-top: 4px;
          box-shadow: 0 8px 24px rgba(16,24,40,0.12);
          animation: fadeDown 0.12s ease;
        }
        @keyframes fadeDown {
          from { opacity: 0; transform: translateY(-4px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .nav-add-dropdown-item {
          display: flex; align-items: center; gap: 10px;
          width: 100%; padding: 9px 13px; border: none; background: none;
          font-family: inherit; font-size: 13px; font-weight: 500;
          color: #4b5563; cursor: pointer; text-align: left; transition: all 0.12s;
        }
        .nav-add-dropdown-item svg { color: #6b7280; flex-shrink: 0; }
        .nav-add-dropdown-item:hover { background: #f7f7f7; color: #18181b; }
        .nav-add-dropdown-item:hover svg { color: #18181b; }
        .nav-add-dropdown-divider { height: 1px; background: #f1f1f1; }

        .nav-support-tag {
          margin-left: auto; font-size: 10px; font-weight: 700; letter-spacing: 0.3px;
          color: #4338ca; background: #eef2ff; border: 1px solid #e0e7ff;
          border-radius: 999px; padding: 1px 7px;
        }

        .sidebar-user {
          display: flex; align-items: center; gap: 10px;
          padding: 12px 16px; border-top: 1px solid #f1f1f1; flex-shrink: 0;
        }
        .user-meta { display: flex; flex-direction: column; line-height: 1.3; overflow: hidden; }
        .user-name {
          font-size: 13px; font-weight: 600; color: #18181b;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .user-role {
          font-size: 11px; font-weight: 400; color: #9ca3af;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
      `}</style>

      <div className="topbar">
        <button
          className={`hamburger-btn${sidebarOpen ? ' open' : ''}`}
          onClick={() => setSidebarOpen(prev => !prev)}
          aria-label="Toggle navigation"
        >
          <div className="hamburger-lines">
            <span /><span /><span />
          </div>
        </button>
        <span className="topbar-title">{pageTitle}</span>

        {/* Top menu: Home + groups */}
        <nav className="topnav" aria-label="Main menu" ref={topAnalyticsRef}>
          <button
            className={`topnav-link${location.pathname === '/' ? ' active' : ''}`}
            onClick={() => { setTopMenu(null); navigate('/') }}
          >
            Home
          </button>
          {NAV_GROUPS.map(g => (
            <div key={g.key} className="topnav-menu-wrap">
              <button
                className={`topnav-link${groupActive(g) ? ' active' : ''}`}
                onClick={() => setTopMenu(m => (m === g.key ? null : g.key))}
                aria-haspopup="menu"
                aria-expanded={topMenu === g.key}
              >
                {g.label}
                <svg className={`topnav-caret${topMenu === g.key ? ' open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              {topMenu === g.key && (
                <div className="topnav-menu" role="menu">
                  {g.items.map(i => (
                    <button key={i.path + i.label} role="menuitem"
                      className={`topnav-menu-item${isOn(i) ? ' active' : ''}`}
                      onClick={() => go(i)}>
                      <span className="ic">{i.icon}</span>{i.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          <button
            className={`topnav-link${location.pathname === '/incometracker' ? ' active' : ''}`}
            onClick={() => { setTopMenu(null); navigate('/incometracker') }}
          >
            Income Tracker
          </button>
          <div className="topnav-menu-wrap">
            <button
              className={`topnav-link${ANALYTICS_LINKS.some(a => a.path === location.pathname) ? ' active' : ''}`}
              onClick={() => setTopMenu(m => (m === 'analytics' ? null : 'analytics'))}
              aria-haspopup="menu"
              aria-expanded={topMenu === 'analytics'}
            >
              Analytics
              <svg className={`topnav-caret${topMenu === 'analytics' ? ' open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
            {topMenu === 'analytics' && (
              <div className="topnav-menu right" role="menu">
                {ANALYTICS_LINKS.map(a => (
                  <button key={a.path} role="menuitem"
                    className={`topnav-menu-item${location.pathname === a.path ? ' active' : ''}`}
                    onClick={() => { setTopMenu(null); navigate(a.path) }}>
                    <span className="ic">{a.icon}</span>{a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </nav>

        <div className="topbar-right">
          <span className="topbar-fy" title="Current financial year and month">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            {fyNow}
          </span>
          <div className="topnav-menu-wrap" ref={topQuickRef}>
            <button
              className="topbar-quick"
              onClick={() => setTopMenu(m => (m === 'quick' ? null : 'quick'))}
              aria-haspopup="menu"
              aria-expanded={topMenu === 'quick'}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              <span className="topbar-quick-label">Quick Entry</span>
            </button>
            {topMenu === 'quick' && (
              <div className="topnav-menu right" role="menu">
                {QUICK_LINKS.map(q => (
                  <button key={q.path} role="menuitem" className="topnav-menu-item"
                    onClick={() => { setTopMenu(null); navigate(q.path) }}>
                    <span className="ic">{q.icon}</span>{q.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="topbar-user"><UserButton fallbackRedirectUrl="/" /></div>
        </div>
      </div>
      <div className="topbar-spacer" />

      {sidebarOpen && (
        <div className="sidebar-overlay" onClick={handleOverlayClick} />
      )}

      <nav className={`navbar${sidebarOpen ? ' open' : ''}`}>
        <div className="navbar-brand" onClick={() => { navigate('/'); setSidebarOpen(false) }}>
          <div className="navbar-brand-left">
            <div className="brand-logo">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2a10 10 0 1 0 10 10A6 6 0 0 1 12 2z"/>
              </svg>
            </div>
            <span className="brand-name">Kalki Consulting</span>
          </div>
          <div className="brand-chevrons">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="7 15 12 20 17 15"/>
              <polyline points="7 9 12 4 17 9"/>
            </svg>
          </div>
        </div>

        <div className="navbar-inner">
          <span className="nav-section-label">Navigation</span>

          <button
            className={`nav-btn${location.pathname === '/' ? ' active' : ''}`}
            onClick={() => { navigate('/'); setSidebarOpen(false) }}
          >
            {iconOf['/']}
            Home
          </button>

          {NAV_GROUPS.map(g => (
            <React.Fragment key={g.key}>
              <span className="nav-section-label nav-group-label">{g.label}</span>
              {g.items.map(i => (
                <button
                  key={i.path + i.label}
                  className={`nav-btn${isOn(i) ? ' active' : ''}`}
                  onClick={() => go(i)}
                >
                  {i.icon}
                  {i.label}
                </button>
              ))}
            </React.Fragment>
          ))}

          <span className="nav-section-label nav-group-label">More</span>
          {MORE_ITEMS.map(i => (
            <button
              key={i.path}
              className={`nav-btn${isOn(i) ? ' active' : ''}`}
              onClick={() => go(i)}
            >
              {i.icon}
              {i.label}
            </button>
          ))}

          <div className="nav-divider" />
          <span className="nav-section-label" style={{ paddingTop: 0 }}>Actions</span>

          <div className="nav-add-wrapper" ref={dropdownRef}>
            <button className="nav-add-btn" onClick={() => setDropdownOpen(prev => !prev)}>
              <div className="nav-add-btn-left">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                </svg>
                Add New
              </div>
              <svg className={`nav-add-chevron${dropdownOpen ? ' open' : ''}`} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>

            {dropdownOpen && (
              <div className="nav-add-dropdown">
                <button className="nav-add-dropdown-item" onClick={() => handleAddNavigate('/employee')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <polyline points="14 2 14 8 20 8"/>
                  </svg>
                  Expense
                </button>
                <div className="nav-add-dropdown-divider" />
                <button className="nav-add-dropdown-item" onClick={() => handleAddNavigate('/staffform')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                    <circle cx="8.5" cy="7" r="4"/>
                    <line x1="20" y1="8" x2="20" y2="14"/>
                    <line x1="17" y1="11" x2="23" y2="11"/>
                  </svg>
                  Add Employee
                </button>
                <div className="nav-add-dropdown-divider" />
                <button className="nav-add-dropdown-item" onClick={() => handleAddNavigate('/project')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
                  </svg>
                  Project
                </button>
                <div className="nav-add-dropdown-divider" />
                <button className="nav-add-dropdown-item" onClick={() => handleAddNavigate('/salesform')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                  </svg>
                  Sales
                </button>
                <div className="nav-add-dropdown-divider" />
                <button className="nav-add-dropdown-item" onClick={() => handleAddNavigate('/customers?add=1')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 21h18"/>
                    <path d="M5 21V7l7-4 7 4v14"/>
                    <line x1="12" y1="9" x2="12" y2="15"/>
                    <line x1="9" y1="12" x2="15" y2="12"/>
                  </svg>
                  Customer
                </button>
              </div>
            )}
          </div>

          <div className="nav-analytics-wrapper" ref={analyticsRef}>
            <button className="nav-analytics-btn" onClick={() => setAnalyticsOpen(prev => !prev)}>
              <div className="nav-analytics-btn-left">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="20" x2="18" y2="10"/>
                  <line x1="12" y1="20" x2="12" y2="4"/>
                  <line x1="6" y1="20" x2="6" y2="14"/>
                </svg>
                View Analytics
              </div>
              <svg className={`nav-analytics-chevron${analyticsOpen ? ' open' : ''}`} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>

            {analyticsOpen && (
              <div className="nav-add-dropdown">
                <button className="nav-add-dropdown-item" onClick={() => handleAnalyticsNavigate('/projectanl')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
                  </svg>
                  Project Analytics
                </button>
                <div className="nav-add-dropdown-divider" />
                <button className="nav-add-dropdown-item" onClick={() => handleAnalyticsNavigate('/salesanl')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/>
                    <polyline points="16 7 22 7 22 13"/>
                  </svg>
                  Sales Analytics
                </button>
                <div className="nav-add-dropdown-divider" />
                <button className="nav-add-dropdown-item" onClick={() => handleAnalyticsNavigate('/expenseanl')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <polyline points="14 2 14 8 20 8"/>
                    <line x1="16" y1="13" x2="8" y2="13"/>
                    <line x1="16" y1="17" x2="8" y2="17"/>
                  </svg>
                  Expense Analytics
                </button>
              </div>
            )}
          </div>

          <div className="nav-divider" />
          <span className="nav-section-label" style={{ paddingTop: 0 }}>Help</span>

          <button
            className={`nav-btn${location.pathname === '/support' ? ' active' : ''}`}
            onClick={() => { navigate('/support'); setSidebarOpen(false) }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
              <line x1="8" y1="9" x2="16" y2="9"/>
              <line x1="8" y1="13" x2="13" y2="13"/>
            </svg>
            Support
            <span className="nav-support-tag">Chat</span>
          </button>
        </div>

        <div className="sidebar-user">
          <UserButton fallbackRedirectUrl="/" />
          <div className="user-meta">
            <span className="user-name">{user?.fullName || user?.username || 'Account'}</span>
            <span className="user-role">{user?.primaryEmailAddress?.emailAddress || ''}</span>
          </div>
        </div>
      </nav>
    </>
  )
}

export default Navbar