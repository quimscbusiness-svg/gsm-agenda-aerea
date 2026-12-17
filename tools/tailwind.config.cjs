// Misma configuración de tema que la agenda original (paleta GSM).
module.exports = {
  content: ["./index.html", "./assets/app.js"],
  theme: { extend: {
    fontFamily: { sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"], mono: ['"Geist Mono"', "ui-monospace", "monospace"] },
    colors: { polar: "#F5F8FA", ink: "#15384C", line: "#D9E6EC", glacier: { 50: "#E6F2F8", 100: "#BFDDEB", 500: "#3F7C9C", 700: "#2F6785" }, racing: { DEFAULT: "#D5162D", 700: "#B8101F" } }
  } }
};
