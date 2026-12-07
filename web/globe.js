// Sample the native eye's surface on a sphere, one lighting calculation per ASCII cell.
const COLS = 224, ROWS = 89;
const TAU = Math.PI * 2;
const RADIUS = 0.505;
const IRIS = 0.279 / RADIUS;
const LIMBUS = Math.sqrt(1 - IRIS * IRIS);
const CORNEA = 0.72;
const CAP_CENTER = LIMBUS - Math.sqrt(CORNEA * CORNEA - IRIS * IRIS);

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export class Globe {
  constructor(material) {
    const atlas = document.createElement("canvas");
    this.width = atlas.width = material.width;
    this.height = atlas.height = material.height;
    const reader = atlas.getContext("2d", {willReadFrequently: true});
    reader.drawImage(material, 0, 0);
    this.colors = reader.getImageData(0, 0, atlas.width, atlas.height).data;

    this.canvas = document.createElement("canvas");
    this.canvas.width = COLS;
    this.canvas.height = ROWS;
    this.ctx = this.canvas.getContext("2d", {alpha: false});
    this.image = this.ctx.createImageData(COLS, ROWS);
    this.image.data.fill(255);
    this.normals = new Float32Array(COLS * ROWS * 4);
    for (let i = 0; i < COLS * ROWS; i++) {
      const x = ((i % COLS + 0.5) / COLS - 0.5) / RADIUS;
      const y = ((Math.floor(i / COLS) + 0.5) / ROWS - 0.5) * (712 / 1120) / RADIUS;
      const z = Math.sqrt(Math.max(0, 1 - x*x - y*y));
      const light = 0.16 + 0.63 * Math.max(0, -0.35*x - 0.41*y + 0.84*z) + 0.35*z;
      const edge = clamp((Math.abs(x) - 0.55) / 0.38, 0, 1);
      const grain = Math.sin(i * 13.71) * 0.038;
      this.normals.set([x, y, z, (light + grain) * (1 - 0.9*edge*edge*(3 - 2*edge))], i*4);
    }
    this.limb = new Float32Array(this.width);
    this.pupil = new Float32Array(this.width);
    for (let i = 0; i < this.width; i++) {
      const a = i * TAU / this.width;
      this.limb[i] = IRIS * (1 + .014*Math.sin(3*a + .4) + .012*Math.sin(7*a) + .006*Math.sin(13*a));
      this.pupil[i] = .47 * (1 + .045*Math.cos(a + .3) + .023*Math.sin(3*a)
                            + .024*Math.sin(5*a - .6) + .010*Math.sin(11*a));
    }
  }

  render(gazeX, gazeY, pupil) {
    const fx = gazeX * 0.285 / RADIUS, fy = gazeY * 0.32 * (712 / 1120) / RADIUS;
    const fz = Math.sqrt(1 - fx*fx - fy*fy);
    const horizontal = Math.hypot(fx, fz);
    const rx = fz / horizontal, rz = -fx / horizontal;
    const {normals, colors, width, height} = this;
    const out = this.image.data;
    for (let i = 0; i < out.length; i += 4) {
      const x = normals[i], y = normals[i+1], z = normals[i+2];
      const ox = x*rx + z*rz;
      const oy = x*fy*rz + y*horizontal - z*fy*rx;
      const oz = clamp(x*fx + y*fy + z*fz, -1, 1);
      const lon = Math.min(width-1, Math.floor((Math.atan2(oy, ox) / TAU + .5) * width));
      let polar = Math.acos(oz);
      if (oz > LIMBUS - .025) {
        const radial = Math.sqrt(Math.max(0, 1 - oz*oz)) / this.limb[lon];
        if (radial < 1) {
          const base = this.pupil[lon], edge = base * pupil;
          const mapped = radial < edge ? radial/pupil : base + (radial-edge)*(1-base)/(1-edge);
          polar = Math.asin(mapped*this.limb[lon]);
        }
      }
      const lat = Math.round(polar * (height-1) / Math.PI);
      const src = 4 * (lat * width + lon);
      const cx = (x - CAP_CENTER*fx) / CORNEA, cy = (y - CAP_CENTER*fy) / CORNEA;
      const cz = Math.sqrt(Math.max(0, 1 - cx*cx - cy*cy));
      let reflection = 0;
      if (cz > 0 && CAP_CENTER*fz + CORNEA*cz > z) {
        const key = clamp(-.115*cx - .145*cy + .98273*cz, 0, 1);
        const fill = clamp(.30*cx + .14*cy + .9436*cz, 0, 1);
        reflection = Math.min(1, .95*key**480 + .09*key**55 + .24*fill**680);
      }
      const diffuse = normals[i+3] * (1 - reflection);
      for (let k = 0; k < 3; k++) out[i+k] = colors[src+k]*diffuse + 250*reflection;
    }
    this.ctx.putImageData(this.image, 0, 0);
    return this.canvas;
  }
}
