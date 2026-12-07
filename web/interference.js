// The desktop renderer rolls channels horizontally; samples crossing the edge
// wrap to the opposite side of the same scanline.
const wrap = (x, size) => ((x % size) + size) % size;

// Python rounds exact half-pixels to even, including negative offsets.
function nearest(x) {
  const n = Math.floor(x);
  return x - n === .5 ? n + (n & 1) : Math.round(x);
}

export class GlitchTiming {
  constructor() {
    this.lastBurst = -Infinity;
    this.gain = 1;
  }

  trigger(time, gain = 1) {
    this.lastBurst = time;
    this.gain = gain;
  }

  strength(time, gazeSpeed) {
    if (gazeSpeed > 2.8 && time - this.lastBurst > 1.9) this.trigger(time, .95);
    const age = time - this.lastBurst;
    const envelope = age < .85
      ? Math.min(1, .72 + age * 6) * Math.min(1, (.85 - age) / .38)
        * this.gain * (.86 + .14 * Math.cos(age * 19))
      : 0;
    const phase = time % 2.83;
    return Math.max(.13 + .08 * Math.sin(time * 2 * Math.PI * .37),
                    1 - Math.abs(phase - 1.21) / .32,
                    .90 * (1 - Math.abs(phase - 1.70) / .16), envelope);
  }
}

function readTexture(image) {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", {willReadFrequently: true});
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

export class Interference {
  constructor(field, rim, blue) {
    this.width = rim.width;
    this.height = rim.height;
    this.scale = this.height / 356;
    this.blue = blue;
    this.field = readTexture(field);
    this.fieldWidth = field.width;
    this.fieldHeight = field.height;
    this.skin = readTexture(rim).filter((_, i) => i % 4 === 3);
    this.crop = new Uint8ClampedArray(this.width * this.height * 4);
    // Three copies of the scanline let every channel sample across either edge.
    this.row = new Uint8ClampedArray(this.width * 4 * 3);
    this.carrier = new Uint8ClampedArray(this.row.length);
    this.bandMix = new Uint8ClampedArray(256 * 256);
    for (let base = 0; base < 256; base++) {
      for (let shifted = 0; shifted < 256; shifted++) {
        this.bandMix[base * 256 + shifted] = .22 * base + .94 * shifted;
      }
    }
  }

  drift(pixels, t) {
    const {width, height, fieldWidth, fieldHeight, field, scale, crop, skin} = this;
    const dx = wrap(nearest((21*t + 7*Math.sin(t*.8)) * scale), fieldWidth);
    const dy = wrap(nearest((10*t + 6*Math.cos(t*.64)) * scale), fieldHeight);
    const first = Math.min(width, fieldWidth - dx);
    for (let y = 0; y < height; y++) {
      const source = ((dy + y) % fieldHeight) * fieldWidth * 4;
      const dst = y * width * 4;
      crop.set(field.subarray(source + dx*4, source + (dx+first)*4), dst);
      if (first < width) crop.set(field.subarray(source, source + (width-first)*4), dst + first*4);
    }
    for (let i = 0, p = 0; i < skin.length; i++, p += 4) {
      if (skin[i]) {
        pixels[p] += crop[p];
        pixels[p+1] += crop[p+1];
        pixels[p+2] += crop[p+2];
      }
    }
  }

  // Snapshot before writing, so intersecting ribbons see the previous ribbon's result.
  repeatRow(target, pixels, start) {
    const stride = this.width * 4;
    target.set(pixels.subarray(start, start + stride));
    target.copyWithin(stride, 0, stride);
    target.copyWithin(2 * stride, 0, stride);
  }

  ribbon(pixels, t, pulse, i, phase) {
    const {width, height, scale, row, carrier, skin, crop, bandMix, blue} = this;
    const thickness = nearest(scale * ((i === 0 ? 14 : 4 + (i*3)%9) + 8*pulse));
    const top = nearest(phase*(height+thickness)) - thickness;
    const sign = i%2 ? -1 : 1;
    const echo = sign * nearest(scale * (2.5 + 1.4*Math.sin(t*4+i) + 8.5*pulse));
    const tear = sign * nearest(scale * (2 + 4*Math.sin(t*3.3+i) + 23*pulse));
    const hot = -4 * (tear+echo), cold = -4 * (tear-echo);
    const redTap = blue ? cold : hot, greenTap = cold+1, blueTap = (blue ? hot : cold)+2;
    const offset = 8 * tear;
    const gain = .72 + .7*pulse;
    const alternate = i%3 === 1;
    const rc = alternate && !blue ? 2 : 0;
    const gc = alternate ? (blue ? 2 : 0) : 1;
    const bc = alternate && !blue ? 0 : 2;
    const stride = width*4;
    for (let y = Math.max(0, top); y < Math.min(height, top+thickness); y++) {
      const start = y*stride;
      this.repeatRow(row, pixels, start);
      this.repeatRow(carrier, crop, start);
      for (let x = 0; x < width; x++) {
        if (pulse <= .25 && !skin[y*width+x]) continue;
        const j = stride + x*4, p = start + x*4, k = j + offset;
        pixels[p]   = bandMix[row[j]*256 + row[j+redTap]]     + gain*carrier[k+rc];
        pixels[p+1] = bandMix[row[j+1]*256 + row[j+greenTap]] + gain*carrier[k+gc];
        pixels[p+2] = bandMix[row[j+2]*256 + row[j+blueTap]]  + gain*carrier[k+bc];
      }
    }
  }

  split(pixels, tick, pulse) {
    const {width, height, row, blue} = this;
    const separation = nearest((4 + 12*pulse) * (tick%5 < 3 ? 1 : -1));
    const redTap = (blue ? 4 : -4) * separation;
    const greenTap = -4 * Math.floor(-separation / 2) + 1;
    const blueTap = -redTap + 2;
    const mix = Math.min(.90, (pulse-.32)*1.6);
    const stride = width*4;
    for (let y = 0; y < height; y++) {
      const start = y*stride;
      this.repeatRow(row, pixels, start);
      for (let x = 0; x < stride; x += 4) {
        const j = stride+x, p = start+x;
        pixels[p]   = row[j]   + mix*(row[j+redTap]   - row[j]);
        pixels[p+1] = row[j+1] + mix*(row[j+greenTap] - row[j+1]);
        pixels[p+2] = row[j+2] + mix*(row[j+blueTap]  - row[j+2]);
      }
    }
  }

  apply(ctx, t, pulse) {
    const frame = ctx.getImageData(0, 0, this.width, this.height);
    this.drift(frame.data, t);
    const sweep = wrap(t*.23 + .08*Math.sin(t*1.7), 1);
    const tick = Math.floor(t*23);
    for (let i = 0; i < 4+Math.floor(5*pulse); i++) {
      const phase = i < 4 ? sweep*(i%2 ? -.73 : 1) + i*.269
                          : tick*.373 + .191*i + Math.sin(i*1.4);
      this.ribbon(frame.data, t, pulse, i, wrap(phase,1));
    }
    if (pulse > .32) this.split(frame.data, tick, pulse);
    ctx.putImageData(frame, 0, 0);
  }
}
