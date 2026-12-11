import React, { useEffect, useMemo, useRef } from 'react'
import { SignIn } from '@clerk/clerk-react'

/* ---- Mercury / monochrome palette ---- */
const BG = '#050505'
const MERCURY = '#e0e0e0'
const ACCENT = '#ffffff'
const TEXT_DIM = 'rgba(255,255,255,0.5)'
const LINE = 'rgba(255,255,255,0.12)'
const LINE_STRONG = 'rgba(255,255,255,0.22)'

const MONO = "'Space Mono', ui-monospace, monospace"

const clerkAppearance = {
  layout: {
    socialButtonsPlacement: 'bottom',
    socialButtonsVariant: 'blockButton',
  },
  variables: {
    colorPrimary: ACCENT,
    colorTextOnPrimaryBackground: '#000000',
    colorText: ACCENT,
    colorTextSecondary: TEXT_DIM,
    colorBackground: 'transparent',
    colorInputBackground: 'transparent',
    colorInputText: ACCENT,
    colorNeutral: ACCENT,
    colorDanger: '#ff6b6b',
    borderRadius: '0px',
    fontFamily: "'Inter', system-ui, sans-serif",
  },
  elements: {
    rootBox: { width: '100%' },
    cardBox: {
      width: '100%',
      maxWidth: '100%',
      boxShadow: 'none',
      border: 'none',
      borderRadius: 0,
      overflow: 'visible',
      background: 'transparent',
    },
    card: {
      boxShadow: 'none',
      border: 'none',
      background: 'transparent',
      padding: 0,
      margin: 0,
      width: '100%',
    },
    header: { display: 'none' },
    logoBox: { display: 'none' },
    badge: { display: 'none' },
    footerPages: { display: 'none' },

    formFieldLabelRow: { padding: 0, margin: '0 0 10px 0' },
    formFieldLabel: {
      fontFamily: MONO,
      fontSize: '11px',
      fontWeight: 400,
      letterSpacing: '1px',
      textTransform: 'uppercase',
      color: TEXT_DIM,
      margin: 0,
    },
    formFieldInput: {
      background: 'transparent',
      border: 'none',
      borderBottom: `1px solid ${LINE}`,
      borderRadius: 0,
      boxShadow: 'none',
      color: ACCENT,
      fontSize: '17px',
      height: '46px',
      padding: '0 2px',
      '&:focus': {
        borderBottomColor: MERCURY,
        boxShadow: `0 1px 0 0 ${MERCURY}, 0 8px 18px -10px rgba(224,224,224,0.6)`,
      },
    },
    formFieldAction: { fontFamily: MONO, fontSize: '10.5px', color: TEXT_DIM, textTransform: 'uppercase' },
    formFieldInputShowPasswordButton: { color: TEXT_DIM },

    formButtonPrimary: {
      background: ACCENT,
      color: '#000000',
      borderRadius: '40px',
      height: '56px',
      fontSize: '13px',
      fontWeight: 800,
      letterSpacing: '2px',
      textTransform: 'uppercase',
      boxShadow: '0 0 0 0 rgba(255,255,255,0)',
      transition: 'letter-spacing .3s, box-shadow .4s, transform .4s',
      '&:hover': {
        background: ACCENT,
        letterSpacing: '4px',
        boxShadow: '0 0 40px -6px rgba(224,224,224,0.55)',
      },
      '&:focus': { boxShadow: '0 0 0 3px rgba(255,255,255,0.25)' },
    },

    socialButtonsBlockButton: {
      background: 'rgba(255,255,255,0.03)',
      border: `1px solid ${LINE_STRONG}`,
      borderRadius: '40px',
      height: '48px',
      color: ACCENT,
      boxShadow: 'none',
      '&:hover': { background: 'rgba(255,255,255,0.08)', borderColor: MERCURY },
    },
    socialButtonsBlockButtonText: { fontFamily: MONO, fontSize: '11.5px', fontWeight: 400, letterSpacing: '1px', color: ACCENT },

    dividerLine: { background: LINE },
    dividerText: { fontFamily: MONO, color: TEXT_DIM, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '2px' },

    footer: { background: 'transparent', borderTop: 'none', marginTop: '6px' },
    footerActionText: { color: TEXT_DIM, fontSize: '12.5px' },
    footerActionLink: { color: ACCENT, fontWeight: 700, fontSize: '12.5px' },

    identityPreview: { background: 'rgba(255,255,255,0.04)', border: `1px solid ${LINE}` },
    identityPreviewText: { color: ACCENT },
    identityPreviewEditButton: { color: ACCENT },
    otpCodeFieldInput: { borderColor: LINE_STRONG, color: ACCENT, borderRadius: '8px' },
    alert: { borderRadius: '10px', background: 'rgba(255,107,107,0.08)' },
  },
}

const Login = () => {
  const year = new Date().getFullYear()

  // Random blob layout, generated once per mount
  const blobs = useMemo(
    () =>
      Array.from({ length: 6 }).map(() => ({
        size: Math.random() * 200 + 150,
        left: Math.random() * 80 + 10,
        top: Math.random() * 80 + 10,
        delay: Math.random() * -20,
        duration: Math.random() * 15 + 15,
      })),
    []
  )

  const blobRefs = useRef([])

  // Mouse parallax — desktop / fine pointers only, and off for reduced motion
  useEffect(() => {
    const finePointer = window.matchMedia('(pointer: fine)').matches
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!finePointer || reduced) return undefined

    let frame = 0
    const onMove = (e) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const x = e.clientX / window.innerWidth
        const y = e.clientY / window.innerHeight
        blobRefs.current.forEach((blob, i) => {
          if (!blob) return
          const speed = (i + 1) * 20
          blob.style.marginLeft = `${x * speed}px`
          blob.style.marginTop = `${y * speed}px`
        })
      })
    }
    document.addEventListener('mousemove', onMove)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('mousemove', onMove)
    }
  }, [])

  return (
    <div className="kl-root">
      {/* Gooey SVG filter */}
      <svg className="kl-svg-hidden" aria-hidden="true">
        <defs>
          <filter id="kl-gooey">
            <feGaussianBlur in="SourceGraphic" stdDeviation="12" result="blur" />
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 19 -9" result="goo" />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      {/* Liquid mercury background */}
      <div className="kl-stage" aria-hidden="true">
        {blobs.map((b, i) => (
          <div
            key={i}
            ref={(el) => {
              blobRefs.current[i] = el
            }}
            className="kl-blob"
            style={{
              '--size': `${b.size}px`,
              left: `${b.left}%`,
              top: `${b.top}%`,
              animationDelay: `${b.delay}s`,
              animationDuration: `${b.duration}s`,
            }}
          />
        ))}
      </div>
      <div className="kl-vignette" aria-hidden="true" />

      {/* ===== Top bar ===== */}
      <header className="kl-topbar">
        <div className="kl-status">
          <span className="kl-status-dot" />
          KALKI CONSULTING
        </div>
        <div className="kl-top-links">
          <a href="mailto:prasang@kalki-consulting.com">SUPPORT</a>
          <span className="kl-sep">/</span>
        </div>
      </header>

      {/* ===== Auth ===== */}
      <main className="kl-main">
        <div className="kl-auth">
          <header className="kl-head">
            <span className="kl-brand-id">Business Portal · India</span>
            <h1>
              KALKI
              <br />
              CONSULTING
            </h1>
            <p className="kl-sub">Budgets, expenses &amp; invoicing — sign in to continue.</p>
          </header>

          <div className="kl-clerk">
            <SignIn routing="hash" appearance={clerkAppearance} />
          </div>

          <div className="kl-note">
            <span className="kl-note-dot" />
            Access by invitation · ask your admin if you can't sign in
          </div>
        </div>
      </main>

      {/* ===== Footer ===== */}
      <footer className="kl-footer">
        <span>&copy; {year} Kalki Consulting, Bhopal</span>
        <div className="kl-footer-links">
          <span>PRIVACY</span>
          <a href="mailto:prasang@kalki-consulting.com">CONTACT</a>
        </div>
      </footer>

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;800&family=Space+Mono&display=swap');
        html, body, #root { margin: 0; padding: 0; min-height: 100%; background: ${BG}; }

        .kl-root, .kl-root * { box-sizing: border-box; -webkit-font-smoothing: antialiased; }
        .kl-root {
          position: relative;
          min-height: 100vh;
          min-height: 100dvh;
          width: 100%;
          overflow-x: hidden;
          display: flex;
          flex-direction: column;
          background: ${BG};
          color: ${ACCENT};
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
        }

        .kl-svg-hidden { position: absolute; width: 0; height: 0; }

        /* ---- liquid background ---- */
        .kl-stage {
          position: fixed; inset: 0; z-index: 0; pointer-events: none;
          filter: url('#kl-gooey');
          opacity: .6;
        }
        .kl-blob {
          position: absolute;
          width: var(--size); height: var(--size);
          background: linear-gradient(135deg, ${MERCURY}, #888);
          border-radius: 50%;
          filter: blur(20px);
          animation: klFloat 20s infinite alternate ease-in-out;
          box-shadow: inset -10px -10px 20px rgba(0,0,0,.5), 10px 10px 30px rgba(255,255,255,.2);
          transition: margin .1s ease-out;
          will-change: transform;
        }
        @keyframes klFloat {
          0%   { transform: translate(0, 0) scale(1); }
          33%  { transform: translate(10vw, 20vh) scale(1.2); }
          66%  { transform: translate(-5vw, 10vh) scale(.8); }
          100% { transform: translate(5vw, -10vh) scale(1.1); }
        }
        .kl-vignette {
          position: fixed; inset: 0; z-index: 1; pointer-events: none;
          background: radial-gradient(ellipse at center, rgba(5,5,5,.15) 0%, rgba(5,5,5,.75) 75%);
        }

        /* ---- top bar ---- */
        .kl-topbar {
          position: relative; z-index: 2;
          width: 100%; max-width: 1100px; margin: 0 auto;
          padding: 24px 28px 0;
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          font-family: ${MONO}; font-size: 10.5px; letter-spacing: 2px; color: ${TEXT_DIM};
        }
        .kl-status { display: inline-flex; align-items: center; gap: 10px; }
        .kl-status-dot {
          width: 7px; height: 7px; border-radius: 50%; background: ${MERCURY};
          box-shadow: 0 0 10px ${MERCURY}; animation: klPulse 1.8s ease-in-out infinite;
        }
        @keyframes klPulse { 0%,100% { opacity: 1 } 50% { opacity: .3 } }
        .kl-top-links { display: flex; align-items: center; gap: 12px; }
        .kl-top-links a { color: ${TEXT_DIM}; text-decoration: none; transition: color .3s; letter-spacing: 1px; }
        .kl-top-links a:hover { color: ${ACCENT}; }
        .kl-sep { opacity: .4; }

        /* ---- auth container ---- */
        .kl-main {
          position: relative; z-index: 2; flex: 1;
          display: flex; align-items: center; justify-content: center;
          padding: 32px 20px;
        }
        .kl-auth { width: 100%; max-width: 440px; padding: 40px; }

        .kl-head { margin-bottom: 44px; }
        .kl-brand-id {
          display: block; margin-bottom: 10px;
          font-family: ${MONO}; font-size: 10px; letter-spacing: 4px; text-transform: uppercase; color: ${TEXT_DIM};
        }
        .kl-head h1 {
          margin: 0 0 0 -4px;
          font-weight: 800; font-size: 3rem; line-height: .9; letter-spacing: -2px;
        }
        .kl-sub { margin: 16px 0 0; font-size: 13.5px; line-height: 1.5; color: ${TEXT_DIM}; font-weight: 300; }

        /* ---- Clerk: keep everything inside the column ---- */
        .kl-clerk .cl-rootBox,
        .kl-clerk .cl-cardBox,
        .kl-clerk .cl-card,
        .kl-clerk .cl-main,
        .kl-clerk .cl-form,
        .kl-clerk .cl-footer,
        .kl-clerk .cl-socialButtons,
        .kl-clerk .cl-formFieldRow,
        .kl-clerk .cl-formField,
        .kl-clerk .cl-dividerRow {
          width: 100% !important; min-width: 0 !important; max-width: 100% !important;
          margin-left: 0 !important; margin-right: 0 !important;
        }
        .kl-clerk .cl-cardBox { box-shadow: none !important; border: none !important; border-radius: 0 !important; overflow: visible !important; background: transparent !important; }
        .kl-clerk .cl-card { padding: 0 !important; gap: 26px; background: transparent !important; }
        .kl-clerk .cl-form { gap: 26px; }
        .kl-clerk .cl-formFieldLabel { white-space: nowrap; overflow: visible; }
        .kl-clerk .cl-formFieldInput,
        .kl-clerk .cl-formButtonPrimary,
        .kl-clerk .cl-socialButtonsBlockButton { width: 100% !important; margin: 0 !important; }
        .kl-clerk .cl-footer { border-top: none !important; padding: 0 !important; background: transparent !important; }
        .kl-clerk .cl-footer > div { background: transparent !important; }

        /* Mercury slide on focus — same as the original form-group */
        .kl-clerk .cl-formField { transition: transform .4s cubic-bezier(.2,1,.3,1); }
        .kl-clerk .cl-formField:focus-within { transform: translateX(10px); }

        /* Prevent iOS zoom on input focus */
        .kl-clerk input { font-size: 17px !important; }

        /* "Last used" badge on social button */
        .kl-clerk .cl-socialButtonsBlockButton { position: relative; }
        .kl-clerk [class*="lastAuthenticationStrategyBadge"] {
          position: absolute !important; top: -9px !important; right: 14px !important;
          background: ${BG} !important; color: ${TEXT_DIM} !important; border: 1px solid ${LINE} !important;
        }

        /* ---- invitation note ---- */
        .kl-note {
          margin-top: 34px; display: flex; align-items: center; gap: 10px;
          font-family: ${MONO}; font-size: 10px; letter-spacing: .5px; line-height: 1.5;
          color: ${TEXT_DIM}; text-transform: uppercase;
        }
        .kl-note-dot { width: 5px; height: 5px; border-radius: 50%; background: ${MERCURY}; flex-shrink: 0; }

        /* ---- footer ---- */
        .kl-footer {
          position: relative; z-index: 2;
          width: 100%; max-width: 1100px; margin: 0 auto;
          padding: 20px 28px 24px;
          display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
          font-family: ${MONO}; font-size: 10px; letter-spacing: 1px; color: rgba(255,255,255,.35);
        }
        .kl-footer-links { display: flex; gap: 22px; }
        .kl-footer-links a { color: ${TEXT_DIM}; text-decoration: none; transition: color .3s; }
        .kl-footer-links a:hover { color: ${ACCENT}; }

        /* ===== Tablet ===== */
        @media (max-width: 768px) {
          .kl-auth { padding: 24px 8px; }
          .kl-blob { width: calc(var(--size) * .7); height: calc(var(--size) * .7); }
        }

        /* ===== Phone ===== */
        @media (max-width: 480px) {
          .kl-topbar { padding: 18px 20px 0; font-size: 9.5px; letter-spacing: 1.5px; }
          .kl-hide-sm, .kl-sep { display: none; }
          .kl-main { align-items: flex-start; padding: 28px 20px 16px; }
          .kl-auth { padding: 8px 0; }
          .kl-head { margin-bottom: 32px; }
          .kl-head h1 { font-size: 2.5rem; letter-spacing: -1.5px; }
          .kl-clerk .cl-card, .kl-clerk .cl-form { gap: 22px; }
          .kl-clerk .cl-formField:focus-within { transform: translateX(6px); }
          .kl-footer { justify-content: center; text-align: center; padding: 16px 20px calc(20px + env(safe-area-inset-bottom)); }
          /* SVG gooey filter is costly on phones — keep the soft blur only */
          .kl-stage { filter: none; opacity: .45; }
          .kl-blob { width: calc(var(--size) * .55); height: calc(var(--size) * .55); filter: blur(28px); }
        }

        /* ===== Reduced motion ===== */
        @media (prefers-reduced-motion: reduce) {
          .kl-blob, .kl-status-dot { animation: none; }
          .kl-clerk .cl-formField:focus-within { transform: none; }
        }
      `}</style>
    </div>
  )
}

export default Login