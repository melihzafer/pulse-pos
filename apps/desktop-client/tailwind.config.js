/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

// Colours are tokens declared in src/index.css. They switch with the .dark class,
// so components use bg-surface or text-ink and need no dark: variant.
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: token('canvas'),
        surface: { DEFAULT: token('surface'), sunken: token('surface-sunken') },
        line: { DEFAULT: token('line'), strong: token('line-strong') },
        ink: { DEFAULT: token('ink'), muted: token('ink-muted'), faint: token('ink-faint') },
        accent: { DEFAULT: token('accent'), hover: token('accent-hover'), soft: token('accent-soft'), ink: token('accent-ink') },
        good: { DEFAULT: token('good'), soft: token('good-soft') },
        warn: { DEFAULT: token('warn'), soft: token('warn-soft') },
        bad: { DEFAULT: token('bad'), soft: token('bad-soft'), solid: token('bad-solid') },
      },
      fontFamily: {
        sans: ['"Inter Variable"', '"Segoe UI"', 'sans-serif'],
        // For codes that people compare character by character: barcodes, serials, receipts
        mono: ['Consolas', '"Cascadia Mono"', 'monospace'],
      },
      boxShadow: {
        raised: '0 1px 2px rgb(var(--shadow) / 0.06)',
        overlay: '0 16px 40px -8px rgb(var(--shadow) / 0.28), 0 4px 12px rgb(var(--shadow) / 0.12)',
      },
      keyframes: {
        'overlay-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'dialog-in': { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'none' } },
      },
      animation: {
        'overlay-in': 'overlay-in 120ms ease-out',
        'dialog-in': 'dialog-in 160ms cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [],
}
