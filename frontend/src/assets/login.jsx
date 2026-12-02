import React from 'react'
import { SignIn } from '@clerk/clerk-react'

/* ---- Indigo / slate palette (same as the rest of the app) ---- */
const INDIGO = '#4f46e5'
const INDIGO_DARK = '#4338ca'
const INK = '#0f172a'
const BORDER = '#e2e8f0'
const BORDER_DARK = '#cbd5e1'
const MUTED = '#475569'
const LIGHT = '#94a3b8'

const clerkAppearance = {
  layout: {
    socialButtonsPlacement: 'bottom',
    socialButtonsVariant: 'blockButton',
  },
  variables: {
    colorPrimary: INDIGO,
    colorText: INK,
    colorTextSecondary: MUTED,
    colorBackground: '#ffffff',
    colorInputBackground: '#ffffff',
    colorInputText: INK,
    colorNeutral: INK,
    borderRadius: '12px',
    fontFamily: "'Inter', system-ui, sans-serif",
  },
  elements: {
    rootBox: { width: '100%' },
    // Clerk v5 wraps card + footer in a cardBox with a fixed 25rem width — this is what overflowed
    cardBox: {
      width: '100%',
      maxWidth: '100%',
      boxShadow: 'none',
      border: 'none',
      borderRadius: 0,
      overflow: 'visible',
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
    formFieldLabelRow: { padding: 0, margin: '0 0 6px 0' },
    formFieldLabel: {
      fontSize: '11.5px',
      fontWeight: 700,
      color: MUTED,
      margin: 0,
      paddingLeft: '2px',
    },
    formFieldInput: {
      background: '#ffffff',
      border: `1px solid ${BORDER_DARK}`,
      borderRadius: '12px',
      fontSize: '14px',
      height: '46px',
      padding: '0 14px',
      color: INK,
      fontWeight: 500,
      boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
      '&:focus': {
        borderColor: INDIGO,
        boxShadow: '0 0 0 4px rgba(99,102,241,0.14)',
      },
    },
    formFieldAction: { color: INDIGO, fontWeight: 600, fontSize: '12.5px' },
    formButtonPrimary: {
      background: INDIGO,
      borderRadius: '12px',
      fontSize: '15px',
      fontWeight: 700,
      textTransform: 'none',
      height: '48px',
      color: '#ffffff',
      boxShadow: '0 12px 30px -5px rgba(79,70,229,0.40)',
      '&:hover': { background: INDIGO_DARK },
      '&:focus': { boxShadow: '0 0 0 4px rgba(99,102,241,0.25)' },
    },
    socialButtonsBlockButton: {
      border: `1px solid ${BORDER_DARK}`,
      background: '#ffffff',
      borderRadius: '12px',
      fontSize: '13.5px',
      fontWeight: 600,
      color: INK,
      height: '46px',
      boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
      '&:hover': { background: '#f8fafc', borderColor: LIGHT },
    },
    socialButtonsBlockButtonText: { fontWeight: 600, color: INK },
    badge: { display: 'none' },
    dividerLine: { background: BORDER },
    dividerText: { color: '#9ca3af', fontSize: '12px', fontWeight: 500 },
    footer: { background: 'transparent', borderTop: 'none', marginTop: '8px' },
    footerActionText: { color: MUTED, fontSize: '13px' },
    footerActionLink: { color: INDIGO, fontWeight: 700, fontSize: '13px' },
    identityPreviewEditButton: { color: INDIGO },
    otpCodeFieldInput: { borderColor: BORDER_DARK, borderRadius: '10px' },
    alert: { borderRadius: '12px' },
    logoBox: { display: 'none' },
    footerPages: { display: 'none' },
  },
}

const Login = () => {
  const year = new Date().getFullYear()

  return (
    <div className="kl-root">
      {/* Background: dot grid + soft indigo glows */}
      <div className="kl-dots" aria-hidden="true" />
      <div className="kl-glow kl-glow-top" aria-hidden="true" />
      <div className="kl-glow kl-glow-bottom" aria-hidden="true" />

      {/* ===== Top bar ===== */}
      <header className="kl-topbar">
        <div className="kl-status">
          <span className="kl-status-dot" />
          Kalki Consulting · Business Portal
        </div>
        <div className="kl-top-links">
          <a href="mailto:prasang@kalki-consulting.com">Support</a>
          <span className="kl-sep">|</span>
          <a href="mailto:prasang@kalki-consulting.com" className="kl-mono">prasang@kalki-consulting.com</a>
        </div>
      </header>

      {/* ===== Centered card ===== */}
      <main className="kl-main">
        <div className="kl-card">
          <div className="kl-card-head">
            <div className="kl-logo">K</div>
            <div className="kl-brand-row">
              <h1 className="kl-brand">Kalki</h1>
              <span className="kl-badge">INDIA</span>
            </div>
            <div className="kl-tagline">Business Management Portal</div>
            <div className="kl-secure">
              <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" clipRule="evenodd" d="M10 1.944A11.954 11.954 0 012.166 5C2.056 5.649 2 6.319 2 7c0 5.225 3.34 9.67 8 11.317C14.66 16.67 18 12.225 18 7c0-.682-.057-1.35-.166-2.001A11.954 11.954 0 0110 1.944zM11 14a1 1 0 11-2 0 1 1 0 012 0zm0-7a1 1 0 10-2 0v3a1 1 0 102 0V7z" />
              </svg>
              Secure sign-in · Budgets, expenses &amp; invoicing
            </div>
          </div>

          <div className="kl-welcome">
            <h2>Welcome back</h2>
            <p>Sign in to manage your budgets, track expenses, and stay on top of your finances.</p>
          </div>

          <SignIn routing="hash" appearance={clerkAppearance} />

          <div className="kl-card-foot">
            <span className="kl-foot-pill">
              <span className="kl-foot-dot" />
              Access is by invitation · ask your admin if you can't sign in
            </span>
          </div>
        </div>
      </main>

      {/* ===== Footer ===== */}
      <footer className="kl-footer">
        <div className="kl-footer-in">
          <span className="kl-copy">&copy; {year} Kalki Consulting, Bhopal</span>
          <div className="kl-footer-links">
            <span>Privacy Policy</span>
            <a href="mailto:prasang@kalki-consulting.com">Contact</a>
          </div>
        </div>
      </footer>

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500&display=swap');
        html, body, #root { margin: 0; padding: 0; min-height: 100%; }

        .kl-root, .kl-root * { box-sizing: border-box; }
        .kl-root {
          position: relative; min-height: 100vh; width: 100%; overflow-x: hidden;
          display: flex; flex-direction: column; justify-content: space-between;
          background: #f8fafc; color: ${INK};
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
          -webkit-font-smoothing: antialiased;
        }

        /* ---- background ---- */
        .kl-dots {
          position: fixed; inset: 0; pointer-events: none; z-index: 0; opacity: .6;
          background-image: radial-gradient(rgba(99,102,241,0.15) 1px, transparent 1px);
          background-size: 28px 28px;
        }
        .kl-glow { position: fixed; pointer-events: none; z-index: 0; border-radius: 50%; filter: blur(64px); }
        .kl-glow-top {
          top: -160px; left: 50%; transform: translateX(-50%); width: 700px; height: 500px;
          background: linear-gradient(45deg, rgba(165,180,252,.30), rgba(233,213,255,.25), rgba(186,230,253,.30));
        }
        .kl-glow-bottom { bottom: -160px; right: 40px; width: 550px; height: 450px; background: rgba(199,210,254,.25); }

        /* ---- top bar ---- */
        .kl-topbar {
          position: relative; z-index: 2; width: 100%; max-width: 1040px; margin: 0 auto;
          padding: 24px 20px 0; display: flex; align-items: center; justify-content: space-between; gap: 12px;
          font-size: 12.5px; color: #64748b;
        }
        .kl-status { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; color: ${MUTED}; }
        .kl-status-dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; animation: klPulse 1.8s ease-in-out infinite; }
        @keyframes klPulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        .kl-top-links { display: flex; align-items: center; gap: 14px; }
        .kl-top-links a { color: #64748b; text-decoration: none; transition: color .15s; }
        .kl-top-links a:hover { color: ${INDIGO}; }
        .kl-sep { color: ${BORDER_DARK}; }
        .kl-mono {
          font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px;
          background: rgba(255,255,255,.7); border: 1px solid ${BORDER}; border-radius: 7px; padding: 3px 8px;
        }

        /* ===== Keep every Clerk block inside the card width ===== */
        .kalki-card .cl-rootBox,
        .kalki-card .cl-cardBox,
        .kalki-card .cl-card,
        .kalki-card .cl-main,
        .kalki-card .cl-form,
        .kalki-card .cl-footer,
        .kalki-card .cl-socialButtons,
        .kalki-card .cl-formFieldRow,
        .kalki-card .cl-formField,
        .kalki-card .cl-dividerRow {
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          box-sizing: border-box !important;
          margin-left: 0 !important;
          margin-right: 0 !important;
        }
        .kalki-card .cl-cardBox {
          box-shadow: none !important;
          border: none !important;
          border-radius: 0 !important;
          overflow: visible !important;
        }
        .kalki-card .cl-card { padding: 0 !important; gap: 20px; }

        /* Label sits flush above its input, never clipped */
        .kalki-card .cl-formFieldLabelRow { padding: 0 !important; margin: 0 0 6px !important; }
        .kalki-card .cl-formFieldLabel { display: block; white-space: nowrap; overflow: visible; }

        /* Inputs and buttons share the exact same width */
        .kalki-card .cl-formFieldInput,
        .kalki-card .cl-formButtonPrimary,
        .kalki-card .cl-socialButtonsBlockButton {
          width: 100% !important;
          box-sizing: border-box !important;
          margin: 0 !important;
        }

        /* "Last used" badge: keep it inside the button instead of hanging off the edge */
        .kalki-card .cl-socialButtonsBlockButton { position: relative; }
        .kalki-card [class*="lastAuthenticationStrategyBadge"] {
          position: absolute !important;
          top: -9px !important;
          right: 10px !important;
          background: #ffffff !important;
        }

        .kalki-card .cl-footer { border-top: none !important; padding: 0 !important; }

        .kalki-copyright {
          position: absolute;
          bottom: 16px; left: 0; right: 0;
          text-align: center;
          font-size: 11px; color: #9a9a9a; font-weight: 500;
          z-index: 3;
        }
        .kl-secure svg { color: ${INDIGO}; flex-shrink: 0; }

        .kl-welcome { margin: 24px 0 18px; padding-top: 20px; border-top: 1px solid #f1f5f9; }
        .kl-welcome h2 { margin: 0 0 4px; font-size: 18px; font-weight: 800; letter-spacing: -.02em; color: ${INK}; }
        .kl-welcome p { margin: 0; font-size: 13px; line-height: 1.5; color: #64748b; }

        .kl-card-foot { margin-top: 20px; padding-top: 14px; border-top: 1px solid #f1f5f9; text-align: center; }
        .kl-foot-pill {
          display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px; border-radius: 999px;
          background: rgba(241,245,249,.7); border: 1px solid ${BORDER}; font-size: 11.5px; font-weight: 500; color: #64748b;
        }
        .kl-foot-dot { width: 6px; height: 6px; border-radius: 50%; background: #10b981; flex-shrink: 0; }

        /* ---- keep every Clerk block inside the card width ---- */
        .kl-card .cl-rootBox,
        .kl-card .cl-cardBox,
        .kl-card .cl-card,
        .kl-card .cl-main,
        .kl-card .cl-form,
        .kl-card .cl-footer,
        .kl-card .cl-socialButtons,
        .kl-card .cl-formFieldRow,
        .kl-card .cl-formField,
        .kl-card .cl-dividerRow {
          width: 100% !important; min-width: 0 !important; max-width: 100% !important;
          box-sizing: border-box !important; margin-left: 0 !important; margin-right: 0 !important;
        }
        .kl-card .cl-cardBox { box-shadow: none !important; border: none !important; border-radius: 0 !important; overflow: visible !important; background: transparent !important; }
        .kl-card .cl-card { padding: 0 !important; gap: 18px; background: transparent !important; }
        .kl-card .cl-formFieldLabelRow { padding: 0 !important; margin: 0 0 7px !important; }
        .kl-card .cl-formFieldLabel { display: block; white-space: nowrap; overflow: visible; }
        .kl-card .cl-formFieldInput,
        .kl-card .cl-formButtonPrimary,
        .kl-card .cl-socialButtonsBlockButton { width: 100% !important; box-sizing: border-box !important; margin: 0 !important; }
        .kl-card .cl-socialButtonsBlockButton { position: relative; }
        .kl-card [class*="lastAuthenticationStrategyBadge"] {
          position: absolute !important; top: -9px !important; right: 10px !important; background: #ffffff !important;
        }
        .kl-card .cl-footer { border-top: none !important; padding: 0 !important; background: transparent !important; }

        /* ---- footer ---- */
        .kl-footer { position: relative; z-index: 2; border-top: 1px solid rgba(226,232,240,.6); background: rgba(255,255,255,.35); backdrop-filter: blur(4px); }
        .kl-footer-in {
          max-width: 1040px; margin: 0 auto; padding: 18px 20px; display: flex; align-items: center; justify-content: space-between;
          gap: 10px; flex-wrap: wrap; font-size: 12.5px; color: #64748b;
        }
        .kl-copy { color: ${LIGHT}; }
        .kl-footer-links { display: flex; gap: 20px; }
        .kl-footer-links a { color: #64748b; text-decoration: none; }
        .kl-footer-links a:hover { color: ${INDIGO}; }

        @media (max-width: 560px) {
          .kl-card { padding: 28px 20px 22px; border-radius: 22px; }
          .kl-mono { display: none; }
          .kl-sep { display: none; }
          .kl-footer-in { justify-content: center; text-align: center; }
        }
      `}</style>
    </div>
  )
}

export default Login