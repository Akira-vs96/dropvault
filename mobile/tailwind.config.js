/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        primary: "#6366F1",
        bgDark: "#09090B",
        cardDark: "#18181B",
        borderDark: "#27272A",
      },
    },
  },
  plugins: [],
};
