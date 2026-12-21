import animate from "tailwindcss-animate";

/**
 * THE Tailwind config the build uses. Tailwind looks for tailwind.config.js,
 * .cjs, .mjs and only then .ts, so this file wins and tailwind.config.ts and
 * tailwind.config.nextjs.js are NOT read. Add design tokens here.
 */
export default {
  content: [
    "./app/**/*.{js,ts,jsx,tsx}",
    "./pages/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Insurigence brand, as fixed values so opacity modifiers work
        // (ring-brand-navy/15, bg-brand-mint/10). Same as --brand-* in globals.css.
        brand: {
          navy: "#0D2137",
          "navy-hover": "#16304D",
          mint: "#00E6A7",
          "mint-hover": "#00C992",
          "mint-text": "#00805F",
          canvas: "#F5F7FA",
          // Super Admin look: deep green, its hover, and gold.
          forest: "#0F5B3E",
          "forest-hover": "#0B4A31",
          gold: "#C8901E",
        },
      },
      fontFamily: {
        // Segoe UI everywhere (falls back to the system UI font off Windows).
        sans: ["var(--font-ui)"],
        display: ["var(--font-ui)"],
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgb(15 23 42 / 0.05)",
        card: "0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.04)",
        "card-hover": "0 2px 4px -1px rgb(15 23 42 / 0.06), 0 8px 16px -4px rgb(15 23 42 / 0.08)",
        pop: "0 4px 6px -2px rgb(15 23 42 / 0.05), 0 16px 32px -8px rgb(15 23 42 / 0.14)",
        modal: "0 24px 64px -12px rgb(15 23 42 / 0.28)",
        "inset-hairline": "inset 0 0 0 1px rgb(15 23 42 / 0.06)",
      },
      transitionTimingFunction: {
        "out-soft": "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  // Enter/exit animations for menus, dialogs and drawers (animate-in, fade-in-0, zoom-in-95…).
  plugins: [animate],
};
