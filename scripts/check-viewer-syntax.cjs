const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "viewer.html"), "utf8");
const re = /<script type="module">([\s\S]*?)<\/script>/g;
const blocks = [...html.matchAll(re)].map(m => m[1]);
console.log("module blocks:", blocks.length);
blocks.forEach((src, i) => {
  const out = path.join(process.env.TEMP || "/tmp", `chk-viewer-${i}.mjs`);
  fs.writeFileSync(out, src);
  console.log(out);
});
