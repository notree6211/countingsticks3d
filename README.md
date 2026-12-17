# countingsticks3d (CS:WSS)

A lightweight browser Counter-Strike: three.js client, Cloudflare Worker + Durable Object server, a CS:GO-accurate
movement engine and a box-geometry de_dust2 compiled from plain text files. No textures yet, just shadows.

## Run / deploy

```bash
npm install
npm run dev        # wrangler dev -> http://localhost:8787 (runs the build step automatically)
npm run deploy     # wrangler deploy
npm test           # headless movement sanity check (run `npm run build` once first)
```

`wrangler.jsonc` has a custom build (`node tools/build.mjs`) that runs before every local `wrangler dev` / `wrangler deploy`.
**Cloudflare Workers Builds ignores custom builds**, so in the dashboard set **Build command: `npm run build`**
(deploy command `npx wrangler deploy`, preview command `npx wrangler preview`; the `previews` block in `wrangler.jsonc`
is what `wrangler preview` needs). The build step:

1. compiles every map in `shared/<map>/` into `shared/<map>/<map>.compiled.json`
2. mirrors `shared/` into `client/shared/` (git-ignored) so the browser can import the same modules as the worker.

## Layout

| Path | What |
| --- | --- |
| `shared/movement.js` | Source movement: port of CS:GO `CGameMovement` / `CCSGameMovement` (64 tick) |
| `shared/collision.js` | Brush world + swept AABB traces (Quake/Source `ClipBoxToBrush`) |
| `shared/mapcompiler.js` | Text files -> collision brushes + render meshes (ledges, stairs, spiral, doors, boxes) |
| `shared/gameconfig.json` | **All movement convars, player, game rules, net, recoil, hitgroups, render colours** |
| `shared/weaponconfig.json` | **One block per weapon/item**: price, killReward, damage, damageScale, speeds, spread, recoil, box model |
| `shared/maps.js` | Spawn points, map metadata |
| `worker/index.js` | Durable Object game room: roster, chat, 32 Hz snapshots, server-side damage/kills/respawns, dropped items |
| `client/src/game/` | Game loop, input, client weapons, remote-player interpolation, dropped items |
| `client/src/render/` | Map meshes + lighting, player model with hitboxes, weapon box models, viewmodel |
| `client/src/ui/` | HUD, CS2 crosshair (render + share codes), menu panels (stats / conventions / how to play / settings), scoreboard |
| `tools/` | `build.mjs`, `compile-map.mjs`, `test-movement.mjs` |

The server sends `gameconfig.json` and `weaponconfig.json` to every client on join, so the backend is the source of truth:
edit a JSON file, redeploy, and every client uses the new values. Add a weapon or item by adding a block.

## Units & coordinates

Everything is Hammer units. The plotter coordinates (`0..4096`) are the radar × 4096, which is 1.1 HU per plotter unit, so the
compiler applies CS2's real dust2 overview transform: `X = -2476 + x·1.1`, `Y = 3239 − y·1.1`. Z values are Hammer heights as written.
In-game positions and `getpos` match CS2 de_dust2 coordinates.

## Map text formats (`shared/de_dust2/`)

All files use `POLYGON STOP` to end a shape, and paste straight into `mapplotter.html` (the `(z)` suffix is ignored when plotting).

* `*_walls.txt`: wall loops (`OUTER WALLS` faces inward, every other loop is a solid block). Walls are one-sided visually,
  with a 16u solid slab behind each face, so the culled side still collides. Height is −192..320.
* `*_floors.txt`: `NAME  z` then points. Each floor is a solid column, so the floor can't be walked under.
* `*_ramps.txt`:
  * ramp: `NAME` + 4 points `[x,y](z)`, two high and two low. The top edge should match the top floor; the bottom edge just needs to overlap.
  * stairs: `STAIRS NAME <steps>` + 4 points. Built as real steps, each ≤ 18u (sv_stepsize).
  * curved stairs: `SPIRAL NAME` + `center [x,y]`, `radius r0 r1`, `angle a0 a1` (degrees, 0 = east, 90 = south on the plotter),
    `z first last`, `steps n`.
* `*_boxes.txt`: `BOX NAME (zmin,zmax)` + footprint points (boxes, cars, xbox, sill…).
* `*_doors.txt`: `DOORS NAME`, `hinge [x,y] [x,y]`, `z zmin zmax`, `open angleA angleB`. Every door uses the same rectangular double-door model.
* **Ledges are automatic.** Wherever a flat floor drops to a lower surface with no ramp, stairs or wall, the compiler adds a lip
  32u above the upper floor and 32u wide, extended down to the lower floor (A site, mid curb, pit, tunnel railings…).

Heights, stairs, boxes and door positions were checked against Valve's dust2 collision mesh (via
[awpy-data](https://github.com/pnxenopoulos/awpy-data)) for reference.

## Movement (CS:GO feel)

64 tick, no subtick. CS:GO acceleration with weapon speed (`sv_accelerate_use_weapon_speed`), friction 5.2, accelerate 5.5,
air-accelerate 12 with the 30u/s wishspeed cap, half-gravity integration, step-up 18, CS:GO ducking (duck speed, crouch-spam penalty,
+9u leg tuck in air), walk 0.52×, duck 0.34×, CS:GO tagging slowdown, fall damage. Bhop restrictions are off: no stamina,
no `PreventBunnyJumping` and no auto-bhop. Scroll-wheel jumps register for exactly one tick, so consistent bhops are possible.
Weapon speeds: knife 250, Glock 240, AKM 215.

## Netcode

Client-predicted movement is sent at 32 Hz. The server batches every player's state into 32 Hz snapshots, and clients render remote
players 100 ms in the past with interpolation. Hits are detected by the shooter against what they see (the visible box model is the
hitbox: head ×4, chest ×1, stomach ×1.25, arms ×1, legs ×0.75). The server validates each hit (fire rate, one hit per shot, alive, teams)
and owns HP, kills, deaths, respawns, inventories and dropped weapons. Chat history and uptime are persisted in Durable Object storage,
and the socket reconnects automatically.

## Controls

WASD · Space / mouse wheel jump · Ctrl or C duck · Shift walk · Mouse1 fire · Mouse2 knife stab · R reload · 1/2/3 · Q last weapon · G drop ·
E pick up · Tab scoreboard · Y / U chat · M change team · \` console (`help`) · Esc menu. Everything is rebindable in Settings → Keybinds.

Console highlights: `sensitivity`, `m_yaw`, `fov_cs`, `viewmodel_fov`, `viewmodel_offset_x/y/z`, all CS2 crosshair cvars, `crosshair_import <code>`,
`crosshair_export`, `cl_showinfo`, `bind`, `getpos`, `noclip` (only when you're alone), `kill`.

## Not done yet

Rounds/bomb/economy (prices are already in the config), armor, real sounds, textures and real models.

Credits: the crosshair share-code format is ported from [akiver/csgo-sharecode](https://github.com/akiver/csgo-sharecode) (MIT).
