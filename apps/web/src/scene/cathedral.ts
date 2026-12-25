// @ts-nocheck -- procedural geometry: dense numeric construction, checked by rendering
import * as THREE from "three";

/** Plan of a piece: centre x, z; half-width, half-depth; cos, sin of its turn; 1 if round. */
export type Footprint = [number, number, number, number, number, number, number];

/** Builds the finished cathedral as triangle soup grouped by piece, with each piece's footprint. */
export function buildCathedralSoup(): { solid: Float32Array[]; footprints: Footprint[] } {
const solid = [], footprints = [];

function add(g, m, _e=true, bounds=null){
  const n = g.index ? g.toNonIndexed() : g;
  n.computeBoundingBox();
  const b = bounds ?? n.boundingBox, c = b.getCenter(new THREE.Vector3()).applyMatrix4(m), e = m.elements;
  footprints.push([c.x, c.z, (b.max.x-b.min.x)/2, (b.max.z-b.min.z)/2, e[0], -e[2], g.type==="CylinderGeometry"?1:0]);
  n.applyMatrix4(m);
  solid.push(n.attributes.position.array);
}
const M = (x,y,z,ry=0) => new THREE.Matrix4().makeRotationY(ry).setPosition(x,y,z);
const box = (w,h,d,x,y,z,ry=0,e=true) => add(new THREE.BoxGeometry(w,h,d), M(x,y,z,ry), e);
const prism = (r0,r1,h,n,x,y,z,e=true) => add(new THREE.CylinderGeometry(r1,r0,h,n,1,false), M(x,y+h/2,z), e);

/* A flat shape given thickness, centred on z unless `from` says otherwise. The faces are
   built here because three 0.175 leaves them off ExtrudeGeometry when bevels are disabled. */
function slab(shape, depth, m, from = -depth/2){
  const sides = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled:false }).translate(0,0,from);
  sides.computeBoundingBox();
  const bounds = sides.boundingBox.clone();
  add(sides, m, true, bounds);
  add(new THREE.ShapeGeometry(shape).translate(0,0,from+depth), m, true, bounds);
  const back = new THREE.ShapeGeometry(shape).toNonIndexed().translate(0,0,from);
  const p = back.attributes.position.array;
  for(let t=0;t<p.length;t+=9) for(let k=0;k<3;k++) [p[t+3+k], p[t+6+k]] = [p[t+6+k], p[t+3+k]]; // face outward
  add(back, m, true, bounds);
}

/* pointed arch outline: half width a, springing s, apex s+rise */
function archPts(a, s, rise, n=10){
  const c = (rise*rise - a*a)/(2*a), r = a + c, th = Math.atan2(rise, c), out = [];
  for(let i=0;i<=n;i++){ const t = th*i/n; out.push([c - r*Math.cos(t), s + r*Math.sin(t)]); }
  for(let i=n-1;i>=0;i--) out.push([-out[i][0], out[i][1]]);
  return out;
}
function hole(cx, base, a, s, rise){
  const p = new THREE.Path();
  p.moveTo(cx-a, base);
  for(const [x,y] of archPts(a,s,rise)) p.lineTo(cx+x, y);
  p.lineTo(cx+a, base); p.closePath();
  return p;
}
function wall(w, h, depth, holes, m, from = 0){
  const s = new THREE.Shape();
  s.moveTo(-w/2,from); s.lineTo(w/2,from); s.lineTo(w/2,h); s.lineTo(-w/2,h); s.closePath();
  s.holes = holes;
  slab(s, depth, m);
}
/* nested moulding ring around an opening */
function moulding(cx, base, a, s, rise, thick, depth, m){
  const sh = new THREE.Shape();
  const o = archPts(a+thick, s, rise+thick), i = archPts(a, s, rise);
  sh.moveTo(cx-a-thick, base);
  o.forEach(([x,y]) => sh.lineTo(cx+x,y));
  sh.lineTo(cx+a+thick, base); sh.lineTo(cx+a, base);
  [...i].reverse().forEach(([x,y]) => sh.lineTo(cx+x,y));
  sh.lineTo(cx-a, base); sh.closePath();
  slab(sh, depth, m);
}
/* The stone either side of an opening, as pieces of its own: an unfinished piece is cut within
   its bounds, so those must not take in the opening. */
function jambs(from, to, base, top, depth, m){
  for(const sd of [-1,1]) add(new THREE.BoxGeometry(to-from, top-base, depth).translate(sd*(from+to)/2, (base+top)/2, 0), m);
}
function rib(a, b, rise, r=.45){
  const pts = [];
  for(let i=0;i<=20;i++){
    const t = i/20, u = 2*t-1;
    const y = a.y + rise*(1-Math.pow(Math.abs(u),1.6));
    pts.push(new THREE.Vector3(a.x+(b.x-a.x)*t, y, a.z+(b.z-a.z)*t));
  }
  add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts,false,"catmullrom",.1), 28, r, 5), new THREE.Matrix4(), false);
}
function pier(x,z){
  prism(3.6,3.6,1.2,8,x,0,z); prism(3.1,2.6,1.4,8,x,1.2,z);
  prism(1.7,1.7,47,10,x,2.6,z);
  for(let k=0;k<8;k++){ const a=k*Math.PI/4; prism(.55,.55,45,6,x+Math.cos(a)*2,2.6,z+Math.sin(a)*2,false); }
  prism(2.2,3.2,1.8,8,x,46.5,z);
  const inward = -Math.sign(x);
  for(const dz of [-.8,0,.8]) prism(.3,.3,24,5,x+inward*2.3,48.3,z+dz,false);
}
function pinnacle(x,y,z,s=1){
  box(2.6*s,7*s,2.6*s,x,y+3.5*s,z); prism(1.8*s,.05,11*s,4,x,y+7*s,z);
}
const B = 16, W = 15, A = 33, N = 24, L = N*B;
const crossing = i => i>=14 && i<=16;
for(let i=0;i<=N;i++){
  const z = -i*B;
  for(const x of [-W,W]) pier(x,z);
  /* transverse ribs */
  rib(new THREE.Vector3(-W,57,z), new THREE.Vector3(W,57,z), 17, .65);
  if(crossing(i)) continue;
  for(const sd of [-1,1]){
    /* buttresses + flyers */
    box(3.4,38,3, sd*(A+2),19,z); box(2.8,12,2.6, sd*(A+1.8),44,z); pinnacle(sd*(A+1.8),50,z);
    rib(new THREE.Vector3(sd*(A+1),38,z), new THREE.Vector3(sd*(W+1.5),57,z), 9, .7);
    rib(new THREE.Vector3(sd*(A+1),27,z), new THREE.Vector3(sd*(W+1.5),45,z), 7, .5);
    pier(sd*24.001, z);
  }
}
for(let i=0;i<N;i++){
  const zc = -(i+.5)*B;
  const v = (x,y,dz) => new THREE.Vector3(x,y,zc+dz);
  rib(v(-W,57,-B/2), v(W,57,B/2), 17.6); rib(v(W,57,-B/2), v(-W,57,B/2), 17.6);
  rib(v(0,74.4,-B/2), v(0,74.4,B/2), .3, .35);
  rib(v(-W,57,0), v(0,66,0), 8, .3); rib(v(W,57,0), v(0,66,0), 8, .3);
  if(crossing(i)) continue;
  for(const sd of [-1,1]){
    const m = M(sd*W, 0, zc, Math.PI/2);
    const hs = [hole(0,27,5.6,27,11)];
    for(const c of [-4.6,-1.55,1.55,4.6]) hs.push(hole(c,41,1.15,44,2.6));
    for(const c of [-3.9,0,3.9]) hs.push(hole(c,51,1.45,c?62:64,4.4));
    jambs(5.6, B/2, 0, 27, 1.6, m); wall(B, 75, 1.6, hs, m, 27);
    jambs(5.6, 6.3, 0, 27, 2.6, m); moulding(0,27,5.6,27,11,.7,2.6,m);
    jambs(5, 5.5, 0, 27, 3.3, m); moulding(0,27,5,27,10.2,.5,3.3,m);
    for(const c of [-3.9,0,3.9]) moulding(c,51,1.45,c?62:64,4.4,.35,2.2,m);
    box(2.4,1,B, sd*W,39.6,zc); box(2.6,1.2,B, sd*W,49.4,zc); box(3,1.4,B, sd*W,75.6,zc);
    const am = M(sd*A, 0, zc, Math.PI/2);
    add(new THREE.BoxGeometry(B, 7, 1.6).translate(0,3.5,0), am);
    jambs(3.6, B/2, 7, 19, 1.6, am); wall(B, 30, 1.6, [hole(0,19,3.6,19,7)], am, 19);
    for(const c of [-1.2,1.2]) box(.3,17,.6, sd*A,15.5,zc+c);
    jambs(3.6, 4.2, 7, 19, 2.6, am); moulding(0,19,3.6,19,7,.6,2.6,am);
    box(2.6,1.2,B, sd*A,30.6,zc);
  }
}
/* transepts */
for(const sd of [-1,1]){
  for(const z of [-14*B, -17*B]){
    const m = M(sd*45, 0, z);
    wall(30, 75, 2, [hole(-7,10,3.4,44,9), hole(7,10,3.4,44,9)], m);
    for(const x of [34,48,60]) { box(3,66,4,sd*x,33,z+(z<-15*B?-2.5:2.5)); pinnacle(sd*x,66,z+(z<-15*B?-2.5:2.5)); }
  }
  const em = M(sd*60, 0, -15.5*B, Math.PI/2);
  wall(48, 82, 2.4, [hole(0,0,5,14,9), hole(-14,20,3,48,8), hole(14,20,3,48,8)], em);
  add(new THREE.TorusGeometry(10,.8,5,32), M(sd*61.6,56,-15.5*B,Math.PI/2));
}
/* crossing tower + spire */
for(const x of [-W,W]) for(const z of [-14*B,-17*B]) prism(3.4,3,130,8,x,0,z);
for(const [z,ry] of [[-14*B,0],[-17*B,0]]) wall(2*W,52,2,[hole(-7,8,3.4,34,8),hole(7,8,3.4,34,8)], M(0,78,z,ry));
for(const x of [-W,W]) wall(3*B,52,2,[hole(-12,8,3.4,34,8),hole(0,8,3.4,34,8),hole(12,8,3.4,34,8)], M(x,78,-15.5*B,Math.PI/2));
prism(20,.2,120,8,0,130,-15.5*B);
for(const x of [-W,W]) for(const z of [-14*B,-17*B]) pinnacle(x,130,z,2.2);
/* west front */
{
  const hs=[hole(0,0,7,16,12), hole(-23,0,4,11,7), hole(23,0,4,11,7)];
  for(const c of [-8,0,8]) hs.push(hole(c,35,2.4,40,5));
  wall(66, 78, 3, hs, M(0,0,7));
  for(let k=0;k<4;k++) moulding(0,0,7+k*1.1,16,12+k*1.1,1.1,2,M(0,0,9+k*1.3));
  for(const c of [-23,23]) for(let k=0;k<3;k++) moulding(c,0,4+k*.8,11,7+k*.8,.8,1.6,M(0,0,9+k));
  for(const r of [9.5,6,2.5]) add(new THREE.TorusGeometry(r,.45,5,32), M(0,61,9));
  for(let k=0;k<12;k++){ const g=new THREE.BoxGeometry(.4,7,.6).translate(0,6,0).rotateZ(k*Math.PI/6); add(g,M(0,61,9),false); }
  const g = new THREE.Shape(); g.moveTo(-18,0); g.lineTo(18,0); g.lineTo(0,26); g.closePath();
  slab(g, 2, M(0,78,6), 0);
  for(const sd of [-1,1]){
    const x = sd*27;
    for(const [y,h,w] of [[76,40,18],[116,36,15]]){
      for(const [dx,dz,ry] of [[0,w/2,0],[0,-w/2,0],[w/2,0,Math.PI/2],[-w/2,0,Math.PI/2]])
        wall(w,h,1.2,[hole(-w/5,5,w/9,h-12,6),hole(w/5,5,w/9,h-12,6)], M(x+dx,y,1+dz,ry));
      box(w+2,1.5,w+2,x,y+h,1);
      for(const a of [-1,1]) for(const b of [-1,1]) prism(1.4,1.2,h,6,x+a*w/2,y,1+b*w/2);
    }
    prism(10,.1,70,8,x,153,1);
    for(const a of [-1,1]) for(const b of [-1,1]) pinnacle(x+a*7.5,152,1+b*7.5,1.6);
    for(const bx of [18,36]){ box(3.5,74,6,sd*bx,37,9); pinnacle(sd*bx,74,9,1.4); }
  }
}
/* apse */
for(let k=0;k<7;k++){
  const t = (k+.5)/7*Math.PI, x = -Math.cos(t)*W, z = -L - Math.sin(t)*W;
  const ry = Math.atan2(x, z+L), w = 2*W*Math.sin(Math.PI/14);
  wall(w,75,1.6,[hole(0,8,2,30,6), hole(0,45,2,63,6)], M(x,0,z,ry));
  const tp = k/7*Math.PI, px=-Math.cos(tp)*W, pz=-L-Math.sin(tp)*W;
  rib(new THREE.Vector3(px,57,pz), new THREE.Vector3(0,74,-L), 2, .5);
  const bx=-Math.cos(tp)*(A-3), bz=-L-Math.sin(tp)*(A-3);
  box(3,34,3,bx,17,bz,Math.atan2(bx,bz+L)); pinnacle(bx,34,bz);
  rib(new THREE.Vector3(bx,32,bz), new THREE.Vector3(px,55,pz), 8, .6);
}
for(let i=0;i<=N;i++) for(const sd of [-1,1]){
  const z=-i*B, x=sd*W, ix=x-sd*3.2;
  for(const y of [13,25,37]) prism(2.75,2.95,.55,12,x,y,z,false);
  for(let k=0;k<10;k++){ const a=k*Math.PI/5; add(new THREE.DodecahedronGeometry(.6),M(x+Math.cos(a)*2.7,47.3,z+Math.sin(a)*2.7),false); }
  /* niche: bracket, saint, canopy */
  prism(.35,.85,1,6,ix,7,z,false); prism(.55,.28,2.1,8,ix,8,z,false); add(new THREE.SphereGeometry(.34,8,6),M(ix,10.4,z),false);
  prism(.95,1.05,.35,6,ix,11.6,z,false); prism(.85,.04,2.4,6,ix,11.95,z,false);
  if(!crossing(i)){ const gx=sd*(A+4.6); box(3.4,.5,.6,gx,36.5,z,0,false); add(new THREE.ConeGeometry(.45,1.3,6).rotateZ(-sd*1.9),M(gx+sd*2,36.7,z),false);
    for(let k=1;k<6;k++) for(const a of [-1,1]) add(new THREE.OctahedronGeometry(.34),M(sd*(A+1.8)+a*(1.8-k*.3),57+k*1.7,z),false); }
}
return { solid, footprints };
}
