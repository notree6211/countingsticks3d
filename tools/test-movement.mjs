// Headless movement sanity test: node tools/test-movement.mjs (run `npm run build` first)
import { readFileSync } from "node:fs";
import { CollisionWorld } from "../shared/collision.js";
import { createPlayerState, playerMove, dropToFloor } from "../shared/movement.js";
import { IN } from "../shared/constants.js";
const J = JSON.parse(readFileSync(new URL("../shared/de_dust2/de_dust2.compiled.json", import.meta.url)));
const w = new CollisionWorld(J.brushes);
const T = J.transform; const W=(x,y,z)=>[T.posX+x*T.scale, T.posY-y*T.scale, z];
let s = createPlayerState(dropToFloor(w, W(1500,3700,120)));
console.log("spawn", s.origin.map(v=>v.toFixed(1)));
const tick=(cmd,n=1)=>{for(let i=0;i<n;i++) playerMove(s,{forwardmove:0,sidemove:0,buttons:0,yaw:90,pitch:0,...cmd},w,{maxspeed:250});};
tick({},10); console.log("onground",s.onGround, s.origin[2].toFixed(2));
// accelerate north (yaw 90 = +Y = plotter up)
let t=0; while(Math.hypot(s.velocity[0],s.velocity[1])<249 && t<200){tick({forwardmove:450,buttons:IN.FORWARD});t++;}
console.log("ticks to 249u/s",t,"speed",Math.hypot(s.velocity[0],s.velocity[1]).toFixed(2));
// stop: friction
t=0; while(Math.hypot(s.velocity[0],s.velocity[1])>0 && t<200){tick({});t++;} console.log("stop ticks",t);
// jump height
const z0=s.origin[2]; let maxz=z0; tick({buttons:IN.JUMP}); t=1; while(!s.onGround&&t<200){tick({});maxz=Math.max(maxz,s.origin[2]);t++;}
console.log("jump height",(maxz-z0).toFixed(2),"airtime ticks",t);
// crouch jump
const z1=s.origin[2]; maxz=z1; tick({buttons:IN.JUMP}); t=1; while(!s.onGround&&t<200){tick({buttons:IN.DUCK});maxz=Math.max(maxz,s.origin[2]);t++;}
tick({},40);
console.log("crouch jump feet height",(maxz-z1).toFixed(2));
// walk + duck speeds
const sp=()=>Math.hypot(s.velocity[0],s.velocity[1]).toFixed(2);
s = createPlayerState(dropToFloor(w, W(3550,2000,20)));
tick({forwardmove:450,buttons:IN.FORWARD|IN.SPEED},100); console.log("walk speed (knife)",sp());
tick({forwardmove:450,buttons:IN.FORWARD|IN.DUCK},100); console.log("duck speed (knife)",sp());
// strafe bhop test: hold forward while jumping on landing tick with mouse turning
s = createPlayerState(dropToFloor(w, W(3550,2200,20)));
let yaw=90;
for(let i=0;i<60;i++) tick({forwardmove:450,buttons:IN.FORWARD,yaw});
let jumps=0, peak=0;
for(let i=0;i<64*4;i++){
  const air=!s.onGround;
  yaw += air? 1.2*(Math.floor(i/40)%2?1:-1):0;
  const side = air? (Math.floor(i/40)%2? -450:450):0;
  let b = s.onGround? IN.JUMP:0; if(s.onGround) jumps++;
  playerMove(s,{forwardmove:air?0:450,sidemove:side,buttons:b,yaw,pitch:0},w,{maxspeed:250});
  peak=Math.max(peak,+sp());
}
console.log("bhop jumps",jumps,"peak speed",peak.toFixed(1),"final",sp(), "pos", s.origin.map(v=>v.toFixed(0)));
// step up test: stairs cat (plotter 2550,1500 at 0) walk north up stairs
s = createPlayerState(dropToFloor(w, W(2550,1520,20)));
for(let i=0;i<120;i++) tick({forwardmove:450,buttons:IN.FORWARD,yaw:90});
console.log("after cat stairs z", s.origin[2].toFixed(1), "plotter y", ((T.posY-s.origin[1])/T.scale).toFixed(0));
// spiral: start upper tunnel (1000,1950) z32 walk east
s = createPlayerState(dropToFloor(w, W(1050,1960,40)));
for(let i=0;i<64;i++) tick({forwardmove:450,buttons:IN.FORWARD,yaw:0});
console.log("spiral after east", s.origin.map(v=>v.toFixed(0)), "plotter",((s.origin[0]-T.posX)/T.scale).toFixed(0),((T.posY-s.origin[1])/T.scale).toFixed(0));
for(let i=0;i<64;i++) tick({forwardmove:450,buttons:IN.FORWARD,yaw:90});
console.log("spiral after north", s.origin.map(v=>v.toFixed(0)), "plotter",((s.origin[0]-T.posX)/T.scale).toFixed(0),((T.posY-s.origin[1])/T.scale).toFixed(0));
