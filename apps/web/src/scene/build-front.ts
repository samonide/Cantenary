/**
 * The order in which the cathedral goes up, and how far along it is.
 *
 * Every point has an "order": roughly its distance down the nave plus its height times a
 * steepness. A point stands once the front passes its order. The west front climbs fastest,
 * columns run ahead of the walls between them, and everything dwindles towards the east.
 * ORDER_GLSL is the same rule for the shaders, with some unevenness from bay to bay.
 */
const BAY = 16;
const COMPLETE = 10_000;
const BIN = 0.5;
/** Tall pieces are measured in slices of this many metres. */
const SLICE = 3;

export function layOrder(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const dz = z - Math.round(z / BAY) * BAY;
  let steepness = 9;
  // the west front: portal and corner towers ahead, the stretches between them behind
  if (z > 4) steepness = (ax < 13 ? 3.35 : ax < 20 ? 4.5 : ax < 30.5 ? 5 : 3.9) * (x < -13 ? 1.12 : 1);
  else if (Math.max(Math.abs(ax - 15), Math.abs(dz)) < 4.4) steepness = 5.2;
  else if (Math.max(Math.abs(ax - 24), Math.abs(dz)) < 4.4) steepness = 7;
  else if (ax > 34.1) steepness = 6.6;
  return Math.max(-z, 0) + y * steepness;
}

export const ORDER_GLSL = /* glsl */ `
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
/* Uneven courses, 0.5 to 0.7 m: x = course number, y = height of its bed, z = its depth. */
vec3 course(float y){ float k=floor(y/1.8), f=y-k*1.8;
  return f<.5? vec3(k*3.,k*1.8,.5) : f<1.2? vec3(k*3.+1.,k*1.8+.5,.7) : vec3(k*3.+2.,k*1.8+1.2,.6); }
/* Everything here is constant within one block of a CELL grid and one course, so breaks are square. */
const float CELL=1.3, SHIFT=.37;
bool built(vec3 p, float front){
  vec2 c=floor(p.xz/CELL+SHIFT), m=(c+.5-SHIFT)*CELL;
  float ax=abs(m.x), side=m.x<0.?-1.:1., bay=floor(m.y/16.+.5), dz=abs(m.y-bay*16.);
  bool west=m.y>4.;
  float k=9.;
  if(west) k=(ax<13.?3.35:ax<20.?4.5:ax<30.5?5.:3.9)*(m.x<-13.?1.12:1.); else if(max(abs(ax-15.),dz)<4.4) k=5.2; else if(max(abs(ax-24.),dz)<4.4) k=7.; else if(ax>34.1) k=6.6;
  /* unevenness by bay and by row of columns, never through the middle of one */
  float row=(ax<9.?0.:ax<19.5?1.:ax<29.5?2.:3.)*side;
  if(!west) k*=.86+.34*h1(vec2(bay,row)+40.);
  return max(-m.y,0.)+course(p.y+.001).y*k+(h1(c)-.5)*(west?10.:4.) < front || front>9999.; }`;

/**
 * Turns the share of stones laid into a front. It is weighted by real surface area, with the
 * early stones showing most: the dressed faces go up first, and the packed cores, vaults and
 * carving that take most of the years come after.
 */
const FACING_FIRST = 0.58;

export function createFrontMap(pieces: readonly Float32Array[]): (fraction: number) => number {
  const bins: number[] = [];
  let total = 0;
  for (const p of pieces) {
    for (let i = 0; i + 8 < p.length; i += 9) {
      const ux = p[i + 3]! - p[i]!, uy = p[i + 4]! - p[i + 1]!, uz = p[i + 5]! - p[i + 2]!;
      const vx = p[i + 6]! - p[i]!, vy = p[i + 7]! - p[i + 1]!, vz = p[i + 8]! - p[i + 2]!;
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      const low = Math.min(p[i + 1]!, p[i + 4]!, p[i + 7]!);
      const high = Math.max(p[i + 1]!, p[i + 4]!, p[i + 7]!);
      const x = (p[i]! + p[i + 3]! + p[i + 6]!) / 3;
      const z = (p[i + 2]! + p[i + 5]! + p[i + 8]!) / 3;
      const slices = Math.max(1, Math.ceil((high - low) / SLICE));
      for (let s = 0; s < slices; s++) {
        const bin = Math.floor(layOrder(x, Math.max(0, low + ((high - low) * (s + 0.5)) / slices), z) / BIN);
        bins[bin] = (bins[bin] ?? 0) + area / slices;
      }
      total += area;
    }
  }
  return (fraction) => {
    if (fraction >= 1) return COMPLETE;
    let wanted = Math.max(0, fraction) ** FACING_FIRST * total;
    for (let i = 0; i < bins.length; i++) {
      const area = bins[i] ?? 0;
      if (area > 0 && wanted <= area) return (i + wanted / area) * BIN;
      wanted -= area;
    }
    return bins.length * BIN;
  };
}
