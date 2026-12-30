import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        primary: "var(--color-primary)",
        ink: "var(--color-text)",
        muted: "var(--color-text-secondary)",
        line: "var(--color-border)"
      },
      fontFamily: {
        sans: ["IRANSansX", "Vazirmatn", "Tahoma", "Arial", "sans-serif"]
      }
    }
  },
  plugins: []
};

export default config;
