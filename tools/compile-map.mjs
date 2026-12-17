// Compiles shared/<map>/*.txt into shared/<map>/<map>.compiled.json
// usage: node tools/compile-map.mjs [de_dust2]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { compileMap } from "../shared/mapcompiler.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const map = process.argv[2] || "de_dust2";
const dir = join(root, "shared", map);
const read = (k) => {
  const p = join(dir, `${map}_${k}.txt`);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
};
const t0 = Date.now();
const out = compileMap({ walls: read("walls"), floors: read("floors"), ramps: read("ramps"), boxes: read("boxes"), doors: read("doors") });
out.name = map;
const dest = join(dir, `${map}.compiled.json`);
writeFileSync(dest, JSON.stringify(out));
const tris = Object.fromEntries(Object.entries(out.render).map(([k, v]) => [k, v.length / 9]));
console.log(`[compile-map] ${map}: ${out.brushes.length} brushes, tris ${JSON.stringify(tris)}, ledges ${out.info.ledges}, ${Date.now() - t0}ms -> ${dest}`);
