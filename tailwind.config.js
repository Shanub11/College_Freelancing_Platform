const { fontFamily } = require("tailwindcss/defaultTheme");

/**
 * CollegeGig design system
 * ------------------------
 * Warm paper, near-black ink, one signal colour. Squared geometry, hairline
 * borders, almost no shadow. Type pairing: Instrument Serif for display,
 * Instrument Sans for UI, IBM Plex Mono for labels and figures.
 */
module.exports = {
  mode: "jit",
  darkMode: "class",
  purge: ["./index.html", "./src/**/*.{vue,js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Instrument Sans", "Inter", ...fontFamily.sans],
        display: ["Instrument Serif", "Georgia", ...fontFamily.serif],
        mono: ["IBM Plex Mono", ...fontFamily.mono],
      },
      fontSize: {
        "display-xl": ["4.75rem", { lineHeight: "0.98", letterSpacing: "-0.03em" }],
        "display-lg": ["3.75rem", { lineHeight: "1.02", letterSpacing: "-0.03em" }],
        "display": ["2.75rem", { lineHeight: "1.06", letterSpacing: "-0.02em" }],
        "heading-lg": ["2rem", { lineHeight: "1.15", letterSpacing: "-0.015em" }],
        "heading": ["1.5rem", { lineHeight: "1.25", letterSpacing: "-0.01em" }],
        "heading-sm": ["1.25rem", { lineHeight: "1.35" }],
        "body-lg": ["1.0625rem", { lineHeight: "1.65" }],
        "body": ["0.9375rem", { lineHeight: "1.6" }],
        "body-sm": ["0.8125rem", { lineHeight: "1.55" }],
        "caption": ["0.75rem", { lineHeight: "1.45" }],
        "micro": ["0.6875rem", { lineHeight: "1.35" }],
      },
      borderRadius: {
        DEFAULT: "4px",
        secondary: "3px",
        container: "8px",
        md: "5px",
        lg: "6px",
        xl: "8px",
        "2xl": "10px",
        "3xl": "14px",
      },
      boxShadow: {
        DEFAULT: "0 1px 2px rgba(20, 20, 15, 0.06)",
        hover: "0 2px 10px rgba(20, 20, 15, 0.08)",
        card: "0 1px 0 rgba(20, 20, 15, 0.04)",
        "card-hover": "0 6px 24px rgba(20, 20, 15, 0.08)",
        glow: "none",
        "glow-lg": "none",
        "inner-glow": "inset 0 1px 0 rgba(255,255,255,0.5)",
      },
      colors: {
        // Warm neutrals: remap Tailwind's default cool gray so every legacy
        // text-gray-*/bg-gray-* class sits on the paper palette instead of the
        // blue-tinted slate that made the product look like a template.
        gray: {
          50: "#F7F5EF",
          100: "#EFEBE1",
          200: "#E2DDCF",
          300: "#CFC8B6",
          400: "#A79C84",
          500: "#6F654F",
          600: "#5C5443",
          700: "#3E392E",
          800: "#26231B",
          900: "#14140F",
          950: "#0C0C09",
        },
        // Ink — the neutral spine of the product.
        ink: {
          50: "#F7F5EF",
          100: "#EFEBE1",
          200: "#E0DACC",
          300: "#C9C1AD",
          400: "#A79C84",
          500: "#6F654F",
          600: "#5C5443",
          700: "#3E392E",
          800: "#26231B",
          900: "#14140F",
          DEFAULT: "#14140F",
        },
        // Primary resolves to ink so existing bg-primary-600 buttons become
        // quiet black buttons instead of the default indigo.
        primary: {
          50: "#F4F2EB",
          100: "#E9E5D9",
          200: "#D5CEBD",
          300: "#B9AF98",
          400: "#958A72",
          500: "#6F6653",
          600: "#1E1C15",
          DEFAULT: "#1E1C15",
          700: "#14140F",
          800: "#0C0C09",
          900: "#060604",
          hover: "#33302A",
        },
        secondary: {
          DEFAULT: "#6B6455",
          hover: "#4A4439",
        },
        accent: {
          DEFAULT: "#B4441C",
          50: "#FBF3EE",
          100: "#F6E4D9",
          200: "#EEC8B4",
          300: "#E0A383",
          400: "#CF7A4F",
          500: "#C05A2C",
          600: "#B4441C",
          700: "#8F3415",
          hover: "#8F3415",
        },
        success: {
          50: "#F0F5EF",
          500: "#4F7A52",
          600: "#3F6642",
          700: "#335234",
        },
        warning: {
          50: "#FBF5E9",
          500: "#B07C25",
          600: "#96671B",
        },
        danger: {
          50: "#FAEFED",
          500: "#B23A2C",
          600: "#9A2E22",
        },
        surface: {
          DEFAULT: "#FFFFFF",
          secondary: "#F7F5EF",
          tertiary: "#EFEBE1",
        },
        dark: {
          bg: "#12120E",
          surface: "#1A1915",
          "surface-2": "#23211C",
          border: "#332F27",
          text: "#F5F2E9",
          "text-secondary": "#BDB6A5",
        },
        // Hairline colours for dark surfaces (border tokens, not fills).
        line: {
          DEFAULT: "#2F2C24",
          strong: "#3D392F",
        },
      },
      spacing: {
        "form-field": "16px",
        section: "32px",
        "18": "4.5rem",
        "88": "22rem",
      },
      animation: {
        "fade-in": "fadeIn 0.4s ease-out",
        "fade-in-up": "fadeInUp 0.5s ease-out",
        "fade-in-down": "fadeInDown 0.35s ease-out",
        "slide-in-right": "slideInRight 0.25s ease-out",
        "slide-in-left": "slideInLeft 0.25s ease-out",
        "scale-in": "scaleIn 0.2s ease-out",
        float: "none",
        "pulse-soft": "pulseSoft 2s ease-in-out infinite",
        shimmer: "shimmer 2s linear infinite",
        "bounce-soft": "none",
        gradient: "none",
        "count-up": "countUp 1s ease-out",
      },
      keyframes: {
        fadeIn: { "0%": { opacity: "0" }, "100%": { opacity: "1" } },
        fadeInUp: {
          "0%": { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        fadeInDown: {
          "0%": { opacity: "0", transform: "translateY(-8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        slideInRight: {
          "0%": { opacity: "0", transform: "translateX(12px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        slideInLeft: {
          "0%": { opacity: "0", transform: "translateX(-12px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        scaleIn: {
          "0%": { opacity: "0", transform: "scale(0.98)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        pulseSoft: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.55" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        countUp: {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      backdropBlur: { xs: "2px" },
      transitionDuration: { "400": "400ms" },
    },
  },
  variants: {
    extend: {
      boxShadow: ["hover", "active", "dark"],
      opacity: ["dark"],
      backgroundColor: ["dark", "hover", "active"],
      textColor: ["dark", "hover"],
      borderColor: ["dark", "hover", "focus"],
    },
  },
};
