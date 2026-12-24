// node tools/stamp.mjs "2027-01-15 short name"   Run after every change in iphone-test/, before publishing.
// Gives the version a new name (so phones notice the update) and renews the file list in BUILD_INFO.json.
import fs from "node:fs"; import { createHash } from "node:crypto";
const dir = new URL("../iphone-test/", import.meta.url), label = process.argv[2]?.trim();
if (!/^\d{4}-\d\d-\d\d [\w .-]{3,40}$/.test(label || "")) { console.error('Give a date and a short name, for example: node tools/stamp.mjs "2027-01-15 bigger buttons"'); process.exit(1); }
const edit = (name, find, put) => { const f = new URL(name, dir), s = fs.readFileSync(f, "utf8"); if (!find.test(s)) throw Error("Not found in " + name); fs.writeFileSync(f, s.replace(find, put)); };
edit("sw.js", /roam-iphone-test-shell-[^"]+/, "roam-iphone-test-shell-" + label.replace(/[^\w.-]+/g, "-"));
edit("index.html", /<br>Build [^<]+/, "<br>Build " + label);
const cached = [...fs.readFileSync(new URL("sw.js", dir), "utf8").matchAll(/"\.\/([^"]+)"/g)].map(m => m[1]), missing = fs.readdirSync(dir).filter(f => /\.(js|css|html)$/.test(f) && f !== "sw.js" && !cached.includes(f));
if (missing.length) { console.error("Add to the list in sw.js, or Roam will not work offline: " + missing.join(", ")); process.exit(1); }
const info = new URL("BUILD_INFO.json", dir), j = JSON.parse(fs.readFileSync(info, "utf8")); j.buildLabel = label;
j.files = Object.fromEntries(["sw.js", ...cached].map(f => [f, createHash("sha256").update(fs.readFileSync(new URL(f, dir))).digest("hex")])); fs.writeFileSync(info, JSON.stringify(j, null, 2) + "\n"); console.log("Ready: " + label);
