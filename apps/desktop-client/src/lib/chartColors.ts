/**
 * Shared chart color palette with light/dark mode variants.
 * Used by all analytics/dashboard chart components.
 */
export const chartColors = {
  light: {
    primary: '#2563eb',    // blue-600
    secondary: '#f97316',  // orange-500
    accent: '#06b6d4',     // cyan-500
    success: '#16a34a',    // green-600
    warning: '#eab308',    // yellow-500
    danger: '#dc2626',     // red-600
    muted: '#71717a',      // zinc-500
    border: '#e4e4e7',     // zinc-200
    background: '#ffffff',
    text: '#18181b',       // zinc-900
    textMuted: '#71717a',  // zinc-500
    gridLine: '#f4f4f5',   // zinc-100
    series: [
      '#2563eb', '#f97316', '#06b6d4', '#16a34a',
      '#eab308', '#dc2626', '#8b5cf6', '#ec4899',
      '#14b8a6', '#f59e0b',
    ],
  },
  dark: {
    primary: '#3b82f6',    // blue-500
    secondary: '#fb923c',  // orange-400
    accent: '#22d3ee',     // cyan-400
    success: '#22c55e',    // green-500
    warning: '#facc15',    // yellow-400
    danger: '#ef4444',     // red-500
    muted: '#a1a1aa',      // zinc-400
    border: '#3f3f46',     // zinc-700
    background: '#27272a', // zinc-800
    text: '#fafafa',       // zinc-50
    textMuted: '#a1a1aa',  // zinc-400
    gridLine: '#3f3f46',   // zinc-700
    series: [
      '#3b82f6', '#fb923c', '#22d3ee', '#22c55e',
      '#facc15', '#ef4444', '#a78bfa', '#f472b6',
      '#2dd4bf', '#fbbf24',
    ],
  },
} as const;

export type ChartColorMode = keyof typeof chartColors;

/** Get chart colors based on current theme */
export function getChartColors(isDark: boolean) {
  return isDark ? chartColors.dark : chartColors.light;
}
