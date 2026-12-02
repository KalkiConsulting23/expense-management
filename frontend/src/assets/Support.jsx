import React, { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'

// ─────────────────────────────────────────────────────────────
//  SUPPORT — FAQ chatbot (no backend, no API)
//  Everything the bot knows is in the FAQ list below.
//  To teach it something new: add an entry with a question, keywords and an answer.
//  `link` (optional) shows a button that opens that page of the app.
// ─────────────────────────────────────────────────────────────

const SUPPORT_EMAIL = 'kalki-consulting@gmail.com'
const SUPPORT_HOURS = 'Mon–Sat, 9:00 AM – 8:00 PM'

const FAQ = [
  {
    id: 'add-expense',
    topic: 'Expenses',
    q: 'How do I add an expense?',
    keywords: ['add expense', 'new expense', 'expense', 'spend', 'spent', 'bill paid', 'record expense', 'one time', 'one-time'],
    a: 'Open the Expense page and use "Add Expense". Pick the category, choose whether it is recurring (every month) or one-time, fill in the amount and date, and save. Recurring expenses then show in every month of the financial year.',
    link: { label: 'Add an expense', to: '/employee' },
  },
  {
    id: 'recurring',
    topic: 'Expenses',
    q: 'How do recurring expenses work?',
    keywords: ['recurring', 'monthly expense', 'every month', 'rent', 'emi', 'subscription', 'repeat'],
    a: 'A recurring expense is due every month. Each month you can record what you actually paid; anything unpaid stays as a balance for that month. The Month View shows what is due, paid and still pending.',
    link: { label: 'Open Expense', to: '/employeetable' },
  },
  {
    id: 'pools',
    topic: 'Budget pools',
    q: 'What are the Home and Office pools?',
    keywords: ['pool', 'home pool', 'office pool', 'budget', 'transfer', 'funds', 'available'],
    a: 'Home and Office are your two budget pools. Money added to a pool is available for that month, and payments are taken from the pool you choose. You can move money between them with "Transfer funds" in the Month View, and see every movement in History.',
    link: { label: 'Open Expense', to: '/employeetable' },
  },
  {
    id: 'borrow',
    topic: 'Personal accounts',
    q: 'How do I record a borrowing?',
    keywords: ['borrow', 'borrowing', 'loan', 'took loan', 'interest', 'tenure', 'repay', 'principal'],
    a: 'Go to Borrowings → "Add Borrowing". Enter who you borrowed from, the amount, the rate of interest (per month — use 0 if interest-free), the tenure in months and the date. The table then shows principal and interest due every month; click a green Paid cell to record a payment. Anything unpaid carries to the next month.',
    link: { label: 'Open Borrowings', to: '/borrow' },
  },
  {
    id: 'lend',
    topic: 'Personal accounts',
    q: 'How do I record money I lent?',
    keywords: ['lend', 'lending', 'lent', 'gave money', 'give money', 'received back', 'owe me', 'returned'],
    a: 'Go to Lending → "Add Lending" and enter the person, amount and date. When they pay you back, type the amount in "Add Payment" on their row and press Add — the remaining amount updates and the row shows Cleared once fully repaid.',
    link: { label: 'Open Lending', to: '/lending' },
  },
  {
    id: 'personal',
    topic: 'Personal accounts',
    q: 'Why don\'t Borrowings or Lending change my pools?',
    keywords: ['personal account', 'not linked', 'pool not changing', 'borrow pool', 'lending pool', 'separate'],
    a: 'Borrowings and Lending are personal accounts. They are kept separate and are not linked to the Home or Office pools, so adding or repaying them does not move money in either pool.',
  },
  {
    id: 'income',
    topic: 'Income',
    q: 'How does the Income Tracker work?',
    keywords: ['income', 'income tracker', 'received', 'to be received', 'carried forward', 'balance', 'outstanding', 'carry'],
    a: 'For every project and month it shows: This Month (what is due for the month), Carried Forward (unpaid from earlier months), Total To Be Received, Received (what came in that month) and the Balance carried to the next month. Pick a single month or "All months" of a financial year from the month picker.',
    link: { label: 'Open Income Tracker', to: '/incometracker' },
  },
  {
    id: 'working-month',
    topic: 'Income',
    q: 'Which month does an invoice payment show in?',
    keywords: ['working month', 'payment month', 'paid month', 'invoice month', 'wrong month', 'november', 'december', 'which month'],
    a: 'A paid invoice shows in the month the payment was received. Under the amount you\'ll see "for Nov 2026 work" — that is the working month set on the invoice. Click the received amount to see the invoice number, working month, invoice date and payment date.',
    link: { label: 'Open Income Tracker', to: '/incometracker' },
  },
  {
    id: 'invoice',
    topic: 'Invoices',
    q: 'How do I create an invoice?',
    keywords: ['invoice', 'create invoice', 'raise invoice', 'bill client', 'gst invoice', 'pdf', 'template'],
    a: 'Open Invoices and create a new invoice. Choose the customer and project, set the working month, add the amounts, and pick a template. You can download it as a PDF and mark it paid (with the payment date) when the money comes in.',
    link: { label: 'Open Invoices', to: '/invoices' },
  },
  {
    id: 'mark-paid',
    topic: 'Invoices',
    q: 'How do I mark an invoice as paid?',
    keywords: ['mark paid', 'paid invoice', 'payment received', 'invoice paid', 'unpaid', 'overdue'],
    a: 'In Invoices, use "Mark paid" on the invoice and enter the date the payment came in and the amount. It then appears in the Income Tracker in that month. Unpaid invoices past their due date show as Overdue.',
    link: { label: 'Open Invoices', to: '/invoices' },
  },
  {
    id: 'customer',
    topic: 'Invoices',
    q: 'How do I add a customer?',
    keywords: ['customer', 'client', 'add customer', 'gstin', 'gst number', 'pan', 'international', 'unregistered'],
    a: 'Open Customers → "Add Customer". Choose the type (GST registered, Unregistered or International). For GST customers, type the GSTIN — the state and PAN fill in automatically — then complete the address and contact details and save.',
    link: { label: 'Add a customer', to: '/customers?add=1' },
  },
  {
    id: 'project',
    topic: 'Projects',
    q: 'How do I add a project?',
    keywords: ['project', 'add project', 'new project', 'daily rate', 'hourly', 'monthly project', 'tds', 'project tracker'],
    a: 'Open Projects → "Add Project". Set the customer, type (monthly, daily or hourly), rate, start/end dates, GST and TDS. The Project Tracker then works out the amount to be received each month, using attendance for staff assigned to the project.',
    link: { label: 'Add a project', to: '/project' },
  },
  {
    id: 'attendance',
    topic: 'Staff',
    q: 'How do I mark attendance?',
    keywords: ['attendance', 'present', 'absent', 'leave', 'half day', 'late', 'wfh', 'mark attendance'],
    a: 'Open Attendance, choose the month, and click a staff member\'s day to set Present, Absent, Leave, Half Day, Late or WFH. The totals update automatically, and project attendance feeds the project amounts.',
    link: { label: 'Open Attendance', to: '/attendance' },
  },
  {
    id: 'staff',
    topic: 'Staff',
    q: 'How do I add a staff member?',
    keywords: ['staff', 'employee', 'add staff', 'team member', 'salary', 'department', 'hire'],
    a: 'Open Staff → "Add Staff". First and last name are required; fill in the rest (department, role, salary, contact) as needed. The employee ID is generated when you save.',
    link: { label: 'Add staff', to: '/staffform' },
  },
  {
    id: 'sales',
    topic: 'Sales',
    q: 'How do I record a sale?',
    keywords: ['sale', 'sales', 'add sale', 'cash', 'upi', 'card', 'bill number', 'transaction'],
    a: 'Open Sales → "Add Sale". Enter the customer name, 10-digit contact number, amount, bill number and payment method (Cash, UPI or Card), then save. It appears at the top of All Transactions, where you can search and filter by method.',
    link: { label: 'Add a sale', to: '/salesform' },
  },
  {
    id: 'fy',
    topic: 'General',
    q: 'Which financial year does the app use?',
    keywords: ['financial year', 'fy', 'april', 'march', 'year end', 'year'],
    a: 'The app follows the Indian financial year: April to March. For example, FY 2026-27 runs from April 2026 to March 2027.',
  },
  {
    id: 'access',
    topic: 'Account',
    q: 'I can\'t sign in / I can only see Attendance',
    keywords: ['login', 'log in', 'sign in', 'signin', 'access', 'invite', 'invitation', 'permission', 'only attendance', 'cannot see'],
    a: 'Access is by invitation. Admins see the full app; members see Attendance only. If you can\'t sign in or need more access, ask the admin to invite you or change your role.',
  },
  {
    id: 'data-missing',
    topic: 'Account',
    q: 'My data isn\'t showing / looks old',
    keywords: ['not showing', 'missing', 'old data', 'refresh', 'not updating', 'loading', 'error', 'blank'],
    a: 'Refresh the page first — some pages keep a short-term copy of your data. If it still looks wrong, sign out and back in. If the problem continues, email support with the page name and what you expected to see.',
  },
]

const QUICK = ['add-expense', 'borrow', 'income', 'invoice', 'attendance', 'pools']

const GREETING = /^(hi|hello|hey|hii+|namaste|good (morning|afternoon|evening))\b/
const THANKS = /\b(thanks|thank you|thx|ty|great|perfect|got it|ok thanks)\b/

// ─── Simple keyword matcher ───
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim()

function findAnswers(text) {
  const t = ` ${norm(text)} `
  const scored = FAQ.map(f => {
    let score = 0
    f.keywords.forEach(k => {
      const kw = norm(k)
      if (t.includes(` ${kw} `)) score += kw.includes(' ') ? 3 : 2      // whole word / phrase
      else if (kw.length > 3 && t.includes(kw)) score += 1               // part of a word (e.g. "borrowed")
    })
    return { f, score }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score)
  return scored
}

const timeNow = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })

const welcome = () => ({
  id: 'w',
  from: 'bot',
  time: timeNow(),
  text: 'Hi! I\'m the Kalki support assistant. Ask me how to do something in the app, or pick a question below.',
  quick: QUICK,
})

const Support = () => {
  const navigate = useNavigate()
  const [messages, setMessages] = useState(() => [welcome()])
  const [input, setInput] = useState('')
  const [typing, setTyping] = useState(false)
  const [topic, setTopic] = useState('All')
  const endRef = useRef(null)
  const inputRef = useRef(null)
  const timerRef = useRef(null)

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages, typing])
  useEffect(() => () => clearTimeout(timerRef.current), [])

  const botReply = (userText, forcedId) => {
    let reply
    if (forcedId) {
      const f = FAQ.find(x => x.id === forcedId)
      reply = { text: f.a, link: f.link }
    } else if (GREETING.test(norm(userText))) {
      reply = { text: 'Hello! What do you need help with?', quick: QUICK }
    } else if (THANKS.test(norm(userText))) {
      reply = { text: 'You\'re welcome! Anything else I can help with?' }
    } else {
      const hits = findAnswers(userText)
      if (hits.length === 0) {
        reply = { text: 'Sorry, I don\'t have an answer for that yet. You can email support and we\'ll get back to you.', fallback: true, quick: QUICK.slice(0, 3) }
      } else {
        const best = hits[0].f
        const more = hits.slice(1, 4).filter(h => h.score >= 2).map(h => h.f.id)
        reply = { text: best.a, link: best.link, title: best.q, quick: more.length ? more : undefined, quickLabel: 'Related questions' }
      }
    }
    setTyping(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setTyping(false)
      setMessages(m => [...m, { id: `b${Date.now()}`, from: 'bot', time: timeNow(), ...reply }])
    }, 550)
  }

  const send = (text, forcedId) => {
    const value = String(text || '').trim()
    if (!value || typing) return
    setMessages(m => [...m, { id: `u${Date.now()}`, from: 'user', time: timeNow(), text: value }])
    setInput('')
    botReply(value, forcedId)
    inputRef.current?.focus()
  }

  const ask = (id) => {
    const f = FAQ.find(x => x.id === id)
    if (f) send(f.q, id)
  }

  const resetChat = () => {
    clearTimeout(timerRef.current)
    setTyping(false)
    setMessages([welcome()])
  }

  // "Email support" — opens the mail app with the chat so far
  const mailHref = () => {
    const transcript = messages
      .filter(m => m.id !== 'w')
      .map(m => `${m.from === 'user' ? 'Me' : 'Bot'}: ${m.text}`)
      .join('\n')
    const body = `Hi,\n\nI need help with:\n\n\n---\nChat so far:\n${transcript || '(none)'}`
    return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Support request — Kalki portal')}&body=${encodeURIComponent(body)}`
  }

  const topics = ['All', ...Array.from(new Set(FAQ.map(f => f.topic)))]
  const topicList = FAQ.filter(f => topic === 'All' || f.topic === topic)

  return (
    <div className="sp-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .sp-page, .sp-page * { box-sizing: border-box; }
        .sp-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 40px;
        }

        /* Header */
        .sp-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
        .sp-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .sp-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .sp-title { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .sp-sub { font-size: 13.5px; color: #64748b; margin: 0; }
        .sp-online { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #3730a3; font-size: 12.5px; font-weight: 600; }
        .sp-online i { width: 8px; height: 8px; border-radius: 50%; background: #10b981; animation: spPulse 1.8s ease-in-out infinite; }
        @keyframes spPulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }

        .sp-grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 20px; align-items: start; }

        /* Chat card */
        .sp-chat { display: flex; flex-direction: column; height: calc(100vh - 190px); min-height: 520px; background: #fff; border: 1px solid #e2e8f0; border-radius: 22px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
        .sp-chat-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #e2e8f0; background: linear-gradient(135deg,#f8fafc,#eef2ff); }
        .sp-bot { display: flex; align-items: center; gap: 12px; }
        .sp-bot-av { position: relative; width: 44px; height: 44px; border-radius: 14px; background: #4f46e5; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 20px; box-shadow: 0 8px 20px rgba(79,70,229,.3); }
        .sp-bot-av::after { content: ''; position: absolute; right: -2px; bottom: -2px; width: 12px; height: 12px; border-radius: 50%; background: #10b981; border: 2px solid #fff; }
        .sp-bot-name { font-size: 15px; font-weight: 800; }
        .sp-bot-sub { font-size: 12px; color: #64748b; margin-top: 2px; }
        .sp-reset { height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; color: #334155; font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
        .sp-reset:hover { background: #f1f5f9; }

        .sp-msgs { flex: 1; overflow-y: auto; padding: 22px 20px; display: flex; flex-direction: column; gap: 14px; background-image: radial-gradient(rgba(99,102,241,.08) 1px, transparent 1px); background-size: 24px 24px; }
        .sp-msgs::-webkit-scrollbar { width: 8px; }
        .sp-msgs::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        .sp-row { display: flex; gap: 10px; align-items: flex-end; max-width: 82%; animation: spIn .22s ease; }
        .sp-row.user { align-self: flex-end; flex-direction: row-reverse; }
        @keyframes spIn { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }
        .sp-mini-av { width: 30px; height: 30px; border-radius: 10px; background: #eef2ff; border: 1px solid #c7d2fe; color: #4338ca; display: flex; align-items: center; justify-content: center; font-size: 14px; flex-shrink: 0; }
        .sp-bubble { padding: 12px 15px; border-radius: 16px; font-size: 14px; line-height: 1.55; }
        .sp-row.bot .sp-bubble { background: #fff; border: 1px solid #e2e8f0; border-bottom-left-radius: 5px; color: #1e293b; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
        .sp-row.user .sp-bubble { background: #4f46e5; color: #fff; border-bottom-right-radius: 5px; box-shadow: 0 6px 16px rgba(79,70,229,.25); }
        .sp-bubble-title { font-size: 11px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: #4f46e5; margin-bottom: 4px; }
        .sp-time { font-size: 10.5px; color: #94a3b8; margin-top: 5px; }
        .sp-row.user .sp-time { text-align: right; }
        .sp-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
        .sp-link-btn { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 13px; border-radius: 10px; border: none; background: #0f172a; color: #fff; font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; text-decoration: none; }
        .sp-link-btn:hover { background: #1e293b; }
        .sp-link-btn.ghost { background: #fff; color: #334155; border: 1px solid #cbd5e1; }
        .sp-link-btn.ghost:hover { background: #f1f5f9; }
        .sp-quick-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: #94a3b8; margin: 12px 0 6px; }
        .sp-chips { display: flex; gap: 7px; flex-wrap: wrap; }
        .sp-chip { border: 1px solid #c7d2fe; background: #eef2ff; color: #4338ca; border-radius: 999px; padding: 6px 12px; font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; text-align: left; transition: all .13s; }
        .sp-chip:hover { background: #e0e7ff; border-color: #a5b4fc; }
        .sp-chip:disabled { opacity: .5; cursor: default; }

        .sp-typing { display: inline-flex; gap: 4px; padding: 14px 16px; }
        .sp-typing i { width: 7px; height: 7px; border-radius: 50%; background: #a5b4fc; animation: spDot 1s infinite ease-in-out; }
        .sp-typing i:nth-child(2) { animation-delay: .15s } .sp-typing i:nth-child(3) { animation-delay: .3s }
        @keyframes spDot { 0%,80%,100% { transform: translateY(0); opacity: .5 } 40% { transform: translateY(-4px); opacity: 1 } }

        .sp-compose { display: flex; gap: 10px; padding: 14px 16px; border-top: 1px solid #e2e8f0; background: #fff; }
        .sp-input { flex: 1; height: 48px; padding: 0 16px; border: 1px solid #cbd5e1; border-radius: 14px; font-family: inherit; font-size: 14.5px; color: #0f172a; outline: none; transition: border .15s, box-shadow .15s; }
        .sp-input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .sp-send { display: inline-flex; align-items: center; gap: 8px; height: 48px; padding: 0 20px; border: none; border-radius: 14px; background: #4f46e5; color: #fff; font-family: inherit; font-size: 14px; font-weight: 700; cursor: pointer; box-shadow: 0 10px 24px -6px rgba(79,70,229,.45); transition: background .15s; }
        .sp-send:hover:not(:disabled) { background: #4338ca; }
        .sp-send:disabled { opacity: .5; cursor: not-allowed; box-shadow: none; }

        /* Side column */
        .sp-side { display: flex; flex-direction: column; gap: 16px; }
        .sp-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
        .sp-card-head { padding: 14px 18px; border-bottom: 1px solid #e2e8f0; font-size: 14px; font-weight: 700; }
        .sp-tabs { display: flex; gap: 6px; flex-wrap: wrap; padding: 12px 18px 4px; }
        .sp-tab { border: 1px solid #e2e8f0; background: #fff; color: #64748b; border-radius: 999px; padding: 4px 10px; font-family: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; }
        .sp-tab.on { background: #0f172a; border-color: #0f172a; color: #fff; }
        .sp-faq { max-height: 340px; overflow-y: auto; padding: 8px 10px 12px; }
        .sp-faq-item { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; text-align: left; border: none; background: transparent; padding: 10px 10px; border-radius: 10px; font-family: inherit; font-size: 13px; font-weight: 500; color: #334155; cursor: pointer; }
        .sp-faq-item:hover { background: #f1f5f9; color: #0f172a; }
        .sp-faq-item span { color: #94a3b8; font-size: 15px; }
        .sp-contact { background: linear-gradient(90deg,#1e1b4b 0%,#312e81 55%,#3730a3 100%); color: #fff; border-radius: 20px; padding: 20px; box-shadow: 0 12px 30px rgba(49,46,129,.25); }
        .sp-contact-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .sp-contact-title { font-size: 17px; font-weight: 800; margin: 6px 0 4px; }
        .sp-contact-sub { font-size: 12.5px; color: #c7d2fe; line-height: 1.5; }
        .sp-contact-row { display: flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 12.5px; color: #e0e7ff; }
        .sp-contact-btn { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 16px; height: 44px; border-radius: 12px; background: #fff; color: #312e81; font-size: 13.5px; font-weight: 700; text-decoration: none; }
        .sp-contact-btn:hover { background: #eef2ff; }

        @media (max-width: 1000px) {
          .sp-grid { grid-template-columns: 1fr; }
          .sp-chat { height: 70vh; }
        }
        @media (max-width: 560px) {
          .sp-row { max-width: 94%; }
          .sp-send span { display: none; }
          .sp-send { padding: 0 16px; }
        }
      `}</style>

      {/* ── Header ── */}
      <div className="sp-head">
        <div>
          <div className="sp-eyebrow">Help<span>/</span>Support</div>
          <h2 className="sp-title">Support</h2>
          <p className="sp-sub">Ask the assistant how to do something in the app, or email us if you're stuck.</p>
        </div>
        <span className="sp-online"><i /> Assistant available 24/7</span>
      </div>

      <div className="sp-grid">
        {/* ── Chat ── */}
        <div className="sp-chat">
          <div className="sp-chat-head">
            <div className="sp-bot">
              <div className="sp-bot-av">🤖</div>
              <div>
                <div className="sp-bot-name">Kalki Assistant</div>
                <div className="sp-bot-sub">Answers common questions instantly</div>
              </div>
            </div>
            <button className="sp-reset" onClick={resetChat}>↺ New chat</button>
          </div>

          <div className="sp-msgs">
            {messages.map(m => (
              <div key={m.id} className={`sp-row ${m.from}`}>
                {m.from === 'bot' && <div className="sp-mini-av">🤖</div>}
                <div>
                  <div className="sp-bubble">
                    {m.title && <div className="sp-bubble-title">{m.title}</div>}
                    {m.text}
                    {(m.link || m.fallback) && (
                      <div className="sp-actions">
                        {m.link && (
                          <button className="sp-link-btn" onClick={() => navigate(m.link.to)}>{m.link.label} →</button>
                        )}
                        {m.fallback && (
                          <a className="sp-link-btn" href={mailHref()}>✉ Email support</a>
                        )}
                      </div>
                    )}
                    {m.quick && (
                      <>
                        <div className="sp-quick-lbl">{m.quickLabel || 'Popular questions'}</div>
                        <div className="sp-chips">
                          {m.quick.map(id => {
                            const f = FAQ.find(x => x.id === id)
                            return f ? <button key={id} className="sp-chip" onClick={() => ask(id)} disabled={typing}>{f.q}</button> : null
                          })}
                        </div>
                      </>
                    )}
                  </div>
                  <div className="sp-time">{m.time}</div>
                </div>
              </div>
            ))}
            {typing && (
              <div className="sp-row bot">
                <div className="sp-mini-av">🤖</div>
                <div className="sp-bubble sp-typing" aria-label="Assistant is typing"><i /><i /><i /></div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form className="sp-compose" onSubmit={e => { e.preventDefault(); send(input) }}>
            <input
              ref={inputRef}
              className="sp-input"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Type your question… e.g. how do I record a loan?"
              aria-label="Your question"
              autoFocus
            />
            <button className="sp-send" type="submit" disabled={!input.trim() || typing}>
              <span>Send</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
            </button>
          </form>
        </div>

        {/* ── Side: browse questions + contact ── */}
        <div className="sp-side">
          <div className="sp-card">
            <div className="sp-card-head">Browse questions</div>
            <div className="sp-tabs">
              {topics.map(t => (
                <button key={t} className={`sp-tab${topic === t ? ' on' : ''}`} onClick={() => setTopic(t)}>{t}</button>
              ))}
            </div>
            <div className="sp-faq">
              {topicList.map(f => (
                <button key={f.id} className="sp-faq-item" onClick={() => ask(f.id)} disabled={typing}>
                  {f.q}<span>›</span>
                </button>
              ))}
            </div>
          </div>

          <div className="sp-contact">
            <div className="sp-contact-lbl">Still need help?</div>
            <div className="sp-contact-title">Talk to the team</div>
            <div className="sp-contact-sub">Email us and include what you were trying to do — the chat so far is added automatically.</div>
            <div className="sp-contact-row">✉ {SUPPORT_EMAIL}</div>
            <div className="sp-contact-row">🕘 {SUPPORT_HOURS}</div>
            <a className="sp-contact-btn" href={mailHref()}>✉ Email support</a>
          </div>
        </div>
      </div>
    </div>
  )
}

export default Support