// Copia React, ReactDOM, supabase-js y las fuentes desde node_modules a assets/ (sin CDN).
// Uso: npm install && npm run vendor && npm run build:css
import { copyFileSync, mkdirSync } from "node:fs";
const cp = (a, b) => { copyFileSync(new URL(`../node_modules/${a}`, import.meta.url), new URL(`../assets/${b}`, import.meta.url)); console.log("✓", b); };
mkdirSync(new URL("../assets/vendor/", import.meta.url), { recursive: true });
mkdirSync(new URL("../assets/fonts/", import.meta.url), { recursive: true });
cp("react/umd/react.production.min.js", "vendor/react.production.min.js");
cp("react-dom/umd/react-dom.production.min.js", "vendor/react-dom.production.min.js");
cp("@supabase/supabase-js/dist/umd/supabase.js", "vendor/supabase.js");
for (const w of [400, 500, 600, 700, 900]) cp(`@fontsource/inter/files/inter-latin-${w}-normal.woff2`, `fonts/inter-latin-${w}-normal.woff2`);
for (const w of [400, 600]) cp(`@fontsource/geist-mono/files/geist-mono-latin-${w}-normal.woff2`, `fonts/geist-mono-latin-${w}-normal.woff2`);
