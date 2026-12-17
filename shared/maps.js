// Map metadata shared by client and server (spawns are in plotter coordinates, converted with MAP_TRANSFORM).
import { MAP_TRANSFORM } from "./mapcompiler.js";

export const toWorld = (x, y, z = 0) => [MAP_TRANSFORM.posX + x * MAP_TRANSFORM.scale, MAP_TRANSFORM.posY - y * MAP_TRANSFORM.scale, z];
export const toPlotter = (X, Y) => [(X - MAP_TRANSFORM.posX) / MAP_TRANSFORM.scale, (MAP_TRANSFORM.posY - Y) / MAP_TRANSFORM.scale];

const grid = (xs, ys, z, yawDeg) => xs.flatMap((x) => ys.map((y) => ({ pos: toWorld(x, y, z + 2), yaw: yawDeg })));

export const MAPS = {
  de_dust2: {
    name: "de_dust2",
    compiled: "/shared/de_dust2/de_dust2.compiled.json",
    spawns: {
      // T spawn faces north (toward mid / long), CT spawn faces south-west (toward mid doors / B)
      TR: grid([1400, 1480, 1560, 1640, 1720], [3640, 3760], 96, 90),
      CT: grid([2520, 2580, 2640], [660, 760, 860, 960], 96, 225),
    },
    spectator: { pos: toWorld(2000, 2000, 400), yaw: 90, pitch: 20 },
    sky: 0x87a8c4,
  },
};

export const DEFAULT_MAP = "de_dust2";
