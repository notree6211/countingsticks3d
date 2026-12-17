// Builds the compiled map: render meshes (one per material), lights with shadows, and the collision world.
import * as THREE from "three";
import { CollisionWorld } from "/shared/collision.js";
import { RENDER } from "/shared/constants.js";

export async function loadArena(url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`map load failed: ${res.status}`);
  const data = await res.json();
  const world = new CollisionWorld(data.brushes);
  const group = new THREE.Group();
  group.name = "arena";
  const colors = RENDER.colors || {};
  for (const [mat, arr] of Object.entries(data.render)) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(
      geo,
      new THREE.MeshLambertMaterial({ color: new THREE.Color(colors[mat] || "#999999"), side: THREE.FrontSide })
    );
    m.name = `map_${mat}`;
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.material = mat;
    group.add(m);
  }
  return { data, world, group };
}

export function createLighting(scene) {
  const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x6b5a45, 0.95);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 1.9);
  const dir = new THREE.Vector3(...(RENDER.sunDirection || [-0.45, 0.35, -0.82])).normalize();
  sun.castShadow = true;
  const size = RENDER.shadowMapSize || 2048;
  sun.shadow.mapSize.set(size, size);
  const r = RENDER.shadowRadius || 1400;
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 6000 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 1.5;
  scene.add(sun);
  scene.add(sun.target);
  const texel = (2 * r) / size;
  return {
    sun,
    /** keep the shadow frustum centred on the viewer, snapped to texels to avoid shimmering */
    follow(pos) {
      const cx = Math.round(pos.x / texel) * texel;
      const cy = Math.round(pos.y / texel) * texel;
      sun.target.position.set(cx, cy, 0);
      sun.position.set(cx - dir.x * 3000, cy - dir.y * 3000, -dir.z * 3000);
      sun.target.updateMatrixWorld();
    },
  };
}
