/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        pulse: {
          primary: '#2563eb',    // Blue-600
          secondary: '#f97316',  // Orange-500
          accent: '#06b6d4',     // Cyan-500
          bg: '#f8fafc',         // Slate-50 (light bg)
          bgDark: '#18181b',     // Zinc-900 (dark bg)
          surface: '#ffffff',    // White
          surfaceDark: '#27272a', // Zinc-800 (dark surface)
          border: '#e4e4e7',     // Zinc-200 (light border)
          borderDark: '#3f3f46', // Zinc-700 (dark border)
          muted: '#71717a',      // Zinc-500 (muted text)
        }
      },
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      }
    },
  },
  plugins: [],
}
