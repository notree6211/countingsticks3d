// Build step (wrangler runs this before dev/deploy via wrangler.jsonc "build.command"):
//  1. compile every map in shared/<map>/ into <map>.compiled.json
//  2. mirror shared/ (js + json + compiled maps) into client/shared/ so the browser can import it
import { readdirSync, statSync, mkdirSync, copyFileSync, rmSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shared = join(root, "shared");
const out = join(root, "client", "shared");

for (const name of readdirSync(shared)) {
  const dir = join(shared, name);
  if (statSync(dir).isDirectory() && existsSync(join(dir, `${name}_walls.txt`))) {
    execFileSync(process.execPath, [join(root, "tools", "compile-map.mjs"), name], { stdio: "inherit" });
  }
}

rmSync(out, { recursive: true, force: true });
let n = 0;
const copy = (src, dst) => {
  for (const name of readdirSync(src)) {
    const s = join(src, name), d = join(dst, name);
    if (statSync(s).isDirectory()) copy(s, d);
    else if ([".js", ".json"].includes(extname(name))) {
      mkdirSync(dirname(d), { recursive: true });
      copyFileSync(s, d);
      n++;
    }
  }
};
copy(shared, out);
console.log(`[build] mirrored ${n} shared files -> client/shared/`);
