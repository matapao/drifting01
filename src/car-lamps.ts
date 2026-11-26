// Lamp faces drawn in code. The downloaded models get the look of their real lamps from textures, mostly photos of
// real parts, which the game leaves out; so each car's lamps are drawn here instead, cell by cell as the real ones
// are laid out, and laid over the lamp's own shape: across the car from its inner edge out, and on round the corner
// along the side, the same on both sides.

import { CanvasTexture, type Material, MeshStandardMaterial, SRGBColorSpace, Vector4 } from 'three';
import { FINISHES } from './car-finish';
import type { Finish, PackedMesh } from './car-pack';

/** A face's lamp as measured from its shape, in metres: across the car from the middle, up from the ground. */
interface FaceSize {
  /** Inner and outer edge across the car; the corner's z, where it turns along the side, and how far it runs there. */
  inner: number;
  outer: number;
  corner: number;
  wrap: number;
  low: number;
  high: number;
}

/** What a cell of a lamp is: the colour of its lens, and whether it lights with the tail lamps and brakes. */
type Light = 'tail' | 'red' | 'reflector' | 'amber' | 'clear' | 'smoke';
const LIGHTS: Record<Light, { colour: string; glow?: string }> = {
  tail: { colour: '#a8130f', glow: '#ff2c1a' },
  // Red that doesn't light with the brakes: a fog lamp, a reflector, a side marker.
  red: { colour: '#9c1311' },
  reflector: { colour: '#8e1311' },
  amber: { colour: '#e98b1d' },
  // A reversing lamp, a clear indicator, a parking lamp: frosted white.
  clear: { colour: '#d8dbdc' },
  // Smoked red, nearly black until it's lit.
  smoke: { colour: '#3b0f10', glow: '#ff2c1a' },
};

/** The moulding in a lens that breaks up the light: ribs across, a grid of small prisms, upright flutes, diamonds. */
type Lens = 'ribs' | 'grid' | 'flutes' | 'prisms' | 'plain';

/** Each face's slot in the atlas, in pixels, with a margin all round so neighbours don't bleed into it. */
const W = 512;
const H = 192;
const MX = 8;
const MY = 8;

/** Draws one face of a lamp, in metres: `x` across (past the outer edge, on round the corner) and `y` up. */
class Painter {
  private readonly scale: number;

  constructor(
    readonly size: FaceSize,
    private readonly g: CanvasRenderingContext2D,
    /** Top rows of the face's colour slot and of the slot for what lights, below it. */
    private readonly top: number,
  ) {
    this.scale = (W - 2 * MX) / Math.max(0.01, size.outer + size.wrap - size.inner);
  }

  /** The far end of the face: past the corner, as far along the side as the lamp runs. */
  get end(): number {
    return this.size.outer + this.size.wrap;
  }

  /** Height of the face, top to bottom. */
  get tall(): number {
    return this.size.high - this.size.low;
  }

  /** The height a share of the way up the face. */
  up(share: number): number {
    return this.size.low + share * this.tall;
  }

  /** The point a share of the way out along the face, past the corner if it wraps. */
  out(share: number): number {
    return this.size.inner + share * (this.end - this.size.inner);
  }

  private px(x: number): number {
    return MX + (x - this.size.inner) * this.scale;
  }

  private py(y: number): number {
    return this.top + MY + ((this.size.high - y) / Math.max(0.01, this.tall)) * (H - 2 * MY);
  }

  /** A size in metres, in pixels. */
  private len(m: number): number {
    return m * this.scale;
  }

  /** Fills the whole face, margins too, with a lens colour or a plain one. */
  fill(colour: Light | string): void {
    const { g } = this;
    g.fillStyle = colour in LIGHTS ? LIGHTS[colour as Light].colour : colour;
    g.fillRect(0, this.top, W, H);
    g.fillStyle = '#000';
    g.fillRect(0, this.top + H, W, H);
  }

  /** A cell of a lamp between x0 and x1 across and y0 and y1 up: its lens, the shading inside, and its light. */
  cell(x0: number, x1: number, y0: number, y1: number, light: Light, lens: Lens = 'grid', pitch = 0.006): void {
    const { g } = this;
    const [a, b, c, d] = [this.px(x0), this.py(y1), this.px(x1), this.py(y0)];
    const [w, h] = [c - a, d - b];
    if (w <= 0 || h <= 0) return;
    g.save();
    g.beginPath();
    g.rect(a, b, w, h);
    g.clip();
    g.fillStyle = LIGHTS[light].colour;
    g.fillRect(a, b, w, h);
    // Brighter at the bulb in the middle, darker into the corners and towards the bottom.
    const spot = g.createRadialGradient(a + w / 2, b + h * 0.45, 0, a + w / 2, b + h * 0.45, Math.max(w, h) * 0.75);
    spot.addColorStop(0, 'rgba(255,255,255,0.16)');
    spot.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = spot;
    g.fillRect(a, b, w, h);
    lensPattern(g, a, b, w, h, lens, Math.max(2.5, this.len(pitch)));
    // The lens's edge, in shadow.
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 3;
    g.strokeRect(a + 1.5, b + 1.5, w - 3, h - 3);
    g.restore();
    // What lights: the lens's own colour, brightest at the bulb, with the moulding showing through.
    const glow = LIGHTS[light].glow;
    if (!glow) return;
    g.save();
    g.beginPath();
    g.rect(a, b + H, w, h);
    g.clip();
    g.fillStyle = glow;
    g.fillRect(a, b + H, w, h);
    const hot = g.createRadialGradient(a + w / 2, b + H + h * 0.45, 0, a + w / 2, b + H + h * 0.45, Math.max(w, h) * 0.7);
    hot.addColorStop(0, 'rgba(255,220,200,0.35)');
    hot.addColorStop(1, 'rgba(0,0,0,0.35)');
    g.fillStyle = hot;
    g.fillRect(a, b + H, w, h);
    lensPattern(g, a, b + H, w, h, lens, Math.max(2.5, this.len(pitch)), 0.6);
    g.restore();
  }

  /**
   * A headlamp between x0 and x1 and y0 and y1: a chrome reflector behind a fluted lens, with the bulb's cap in
   * the middle; `round` for a round one, `bowls` for twin or quad reflectors side by side.
   */
  headlamp(x0: number, x1: number, y0: number, y1: number, { round = false, bowls = 1, radius = 0.012 } = {}): void {
    const { g } = this;
    const [a, b, c, d] = [this.px(x0), this.py(y1), this.px(x1), this.py(y0)];
    const [w, h] = [c - a, d - b];
    if (w <= 0 || h <= 0) return;
    const shape = (dy: number) => {
      g.beginPath();
      if (round) g.ellipse(a + w / 2, b + dy + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else g.roundRect(a, b + dy, w, h, Math.min(this.len(radius), w / 3, h / 3));
    };
    g.save();
    shape(0);
    g.clip();
    g.fillStyle = '#3c4146';
    g.fillRect(a, b, w, h);
    for (let k = 0; k < bowls; k++) {
      const bw = w / bowls;
      const cx = a + bw * (k + 0.5);
      const cy = b + h * 0.47;
      const r = Math.max(bw, h) * 0.6;
      const bowl = g.createRadialGradient(cx, cy, r * 0.04, cx, cy, r);
      bowl.addColorStop(0, '#e4e8eb');
      bowl.addColorStop(0.3, '#b3bac0');
      bowl.addColorStop(0.7, '#737a81');
      bowl.addColorStop(1, '#41474d');
      g.fillStyle = bowl;
      g.fillRect(a + bw * k, b, bw, h);
      // The bulb's cap: a small dull disc, a little lighter than the bowl round it.
      const cap = Math.min(bw, h) * 0.09;
      const shine = g.createRadialGradient(cx - cap * 0.35, cy - cap * 0.35, 0, cx, cy, cap);
      shine.addColorStop(0, '#f2f4f5');
      shine.addColorStop(1, '#7c838a');
      g.fillStyle = shine;
      g.beginPath();
      g.arc(cx, cy, cap, 0, Math.PI * 2);
      g.fill();
    }
    lensPattern(g, a, b, w, h, 'flutes', Math.max(3, this.len(0.008)), 1.3);
    // A band of prisms across the middle of the lens, where the dipped beam is cut off.
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(a, b + h * 0.44, w, h * 0.1);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fillRect(a, b + h * 0.54, w, Math.max(1, h * 0.014));
    // In the shade of the bonnet's edge at the top, and of the housing round the sides.
    const shade = g.createLinearGradient(0, b, 0, b + h);
    shade.addColorStop(0, 'rgba(0,0,0,0.35)');
    shade.addColorStop(0.3, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.12)');
    g.fillStyle = shade;
    g.fillRect(a, b, w, h);
    g.restore();
    g.save();
    shape(0);
    g.strokeStyle = '#1c1e21';
    g.lineWidth = 3;
    g.stroke();
    // Lit dimly, as headlamps look in daylight from in front: brighter at each reflector's middle.
    shape(H);
    g.clip();
    for (let k = 0; k < bowls; k++) {
      const bw = w / bowls;
      const cx = a + bw * (k + 0.5);
      const cy = b + H + h * 0.5;
      const lit = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(bw, h) * 0.6);
      lit.addColorStop(0, '#fff7e8');
      lit.addColorStop(1, '#4a4741');
      g.fillStyle = lit;
      g.fillRect(a + bw * k, b + H, bw, h);
    }
    g.restore();
  }

  /** A round lamp: rings of moulding round a reflector, in a lens colour, with a bright middle if `middle` is given. */
  ring(cx: number, cy: number, r: number, light: Light, middle?: Light): void {
    const { g } = this;
    const [x, y, rx, ry] = [this.px(cx), this.py(cy), this.len(r), (r / Math.max(0.01, this.tall)) * (H - 2 * MY)];
    g.save();
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = LIGHTS[light].colour;
    g.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    for (let k = 6; k >= 1; k--) {
      g.strokeStyle = k % 2 ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.14)';
      g.lineWidth = Math.max(1, rx * 0.06);
      g.beginPath();
      g.ellipse(x, y, (rx * k) / 6.4, (ry * k) / 6.4, 0, 0, Math.PI * 2);
      g.stroke();
    }
    const shade = g.createRadialGradient(x, y - ry * 0.2, 0, x, y, rx);
    shade.addColorStop(0, 'rgba(255,255,255,0.18)');
    shade.addColorStop(1, 'rgba(0,0,0,0.3)');
    g.fillStyle = shade;
    g.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    if (middle) {
      g.fillStyle = LIGHTS[middle].colour;
      g.beginPath();
      g.ellipse(x, y, rx * 0.36, ry * 0.36, 0, 0, Math.PI * 2);
      g.fill();
      lensPattern(g, x - rx * 0.36, y - ry * 0.36, rx * 0.72, ry * 0.72, 'grid', Math.max(2, rx * 0.12));
    }
    g.restore();
    const glow = LIGHTS[light].glow;
    if (!glow) return;
    g.save();
    g.beginPath();
    g.ellipse(x, y + H, rx, ry, 0, 0, Math.PI * 2);
    g.clip();
    const lit = g.createRadialGradient(x, y + H, 0, x, y + H, rx);
    lit.addColorStop(0, '#ff6a50');
    lit.addColorStop(0.7, glow);
    lit.addColorStop(1, '#5a0a06');
    g.fillStyle = lit;
    g.fillRect(x - rx, y + H - ry, rx * 2, ry * 2);
    if (middle && !LIGHTS[middle].glow) {
      g.fillStyle = '#000';
      g.beginPath();
      g.ellipse(x, y + H, rx * 0.36, ry * 0.36, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
}

/** The moulding of a lens over a w by h patch at (x, y): fine light and dark lines, `pitch` pixels apart. */
function lensPattern(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lens: Lens, pitch: number, strength = 1): void {
  if (lens === 'plain') return;
  const light = `rgba(255,255,255,${0.13 * strength})`;
  const dark = `rgba(0,0,0,${0.24 * strength})`;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (lens === 'ribs' || lens === 'grid') {
    for (let r = y; r < y + h; r += pitch) {
      g.fillStyle = light;
      g.fillRect(x, r, w, pitch * 0.28);
      g.fillStyle = dark;
      g.fillRect(x, r + pitch * 0.62, w, pitch * 0.22);
    }
  }
  if (lens === 'flutes' || lens === 'grid') {
    const step = lens === 'grid' ? pitch : pitch * 1.4;
    for (let c = x; c < x + w; c += step) {
      g.fillStyle = light;
      g.fillRect(c, y, step * 0.26, h);
      g.fillStyle = dark;
      g.fillRect(c + step * 0.6, y, step * 0.2, h);
    }
  }
  if (lens === 'prisms') {
    g.lineWidth = Math.max(1, pitch * 0.18);
    for (let k = -h; k < w + h; k += pitch) {
      g.strokeStyle = dark;
      g.beginPath();
      g.moveTo(x + k, y);
      g.lineTo(x + k + h, y + h);
      g.stroke();
      g.strokeStyle = light;
      g.beginPath();
      g.moveTo(x + k + h, y);
      g.lineTo(x + k, y + h);
      g.stroke();
    }
  }
  g.restore();
}

/** A face to draw on a car: on which finish, at which end, which part of it, and how. */
interface FaceSpec {
  on: Finish;
  /** The front (1) or the back (-1) of the car. */
  end: 1 | -1;
  /** Only the lamp further than this from the middle of the wheelbase, and within these bounds across and up. */
  beyond?: number;
  across?: [number, number];
  up?: [number, number];
  /** False for a lamp that doesn't run round the corner, such as a round headlamp in its bowl. */
  wrap?: boolean;
  draw(p: Painter): void;
}

/**
 * Rows of cells between column edges across, in metres from the inner edge out: each row its lights and how high
 * it runs, with a thin dark bar between neighbours. Reflectors get a lens of prisms, the rest ribs.
 */
function cells(p: Painter, xs: number[], rows: [lights: Light[], low: number, high: number][], pitch = 0.005): void {
  const gap = 0.0035;
  for (const [row, low, high] of rows) {
    row.forEach((light, c) => {
      p.cell(xs[c] + (c ? gap : 0), xs[c + 1] - (c < row.length - 1 ? gap : 0), low, high, light, light === 'reflector' ? 'prisms' : 'ribs', pitch);
    });
  }
}

/** Each car's lamps, as the real car's are laid out. */
const FACES: Record<string, FaceSpec[]> = {
  // Two rows of three, the outer column running round the corner: amber, the reversing lamp and the fog lamp's red
  // across the top, the tail and brake lamps' red below, in a ribbed lens. A rectangular headlamp beside a corner
  // lamp, amber over clear.
  v240: [
    {
      on: 'tail',
      end: -1,
      draw(p) {
        p.fill('#111214');
        cells(
          p,
          [p.size.inner, 0.462, 0.587, p.end],
          [
            [['red', 'clear', 'amber'], p.up(0.53), p.up(1) - 0.0035],
            [['tail', 'reflector', 'tail'], p.up(0) + 0.0035, p.up(0.47)],
          ],
          0.006,
        );
      },
    },
    {
      on: 'light',
      end: 1,
      draw(p) {
        p.fill('#1a1c1e');
        const split = 0.6695;
        p.headlamp(p.size.inner + 0.004, split - 0.004, p.up(0.06), p.up(0.94), { radius: 0.01 });
        p.cell(split + 0.003, p.end, p.up(0.5) + 0.002, p.up(0.97), 'amber', 'grid', 0.007);
        p.cell(split + 0.003, p.end, p.up(0.03), p.up(0.5) - 0.002, 'clear', 'grid', 0.007);
      },
    },
  ],
  // A smoked red band over amber, the reversing lamp at the inner end; wide grey headlamps ending in an amber corner,
  // with indicators in the bumper and fog lamps under them.
  laurel: [
    {
      on: 'tail',
      end: -1,
      draw(p) {
        p.fill('#141516');
        p.cell(p.size.inner, p.end, 0.744, 0.79, 'smoke', 'ribs', 0.005);
        p.cell(p.size.inner, 0.455, 0.677, 0.724, 'clear', 'grid', 0.005);
        p.cell(0.461, p.end, 0.677, 0.724, 'amber', 'ribs', 0.005);
      },
    },
    {
      on: 'light',
      end: 1,
      draw(p) {
        p.fill('#16181a');
        const corner = 0.745;
        p.headlamp(p.size.inner + 0.003, corner - 0.004, 0.616, 0.76, { bowls: 2, radius: 0.006 });
        p.cell(corner, p.end, 0.616, 0.76, 'amber', 'grid', 0.006);
        p.cell(0.465, 0.664, 0.465, 0.543, 'amber', 'ribs', 0.006);
        p.cell(0.47, 0.678, 0.333, 0.431, 'clear', 'flutes', 0.008);
      },
    },
  ],
  // Three bands, the clear indicator over two of red; the amber indicators at the headlamps' outer corners are drawn
  // on the corner of their clear cover.
  e36: [
    {
      on: 'tail',
      end: -1,
      draw(p) {
        p.fill('#141516');
        p.cell(p.size.inner, p.end, 0.766, 0.819, 'clear', 'grid', 0.005);
        p.cell(p.size.inner, p.end, 0.712, 0.765, 'tail', 'ribs', 0.005);
        p.cell(p.size.inner, p.end, 0.66, 0.711, 'tail', 'ribs', 0.005);
      },
    },
    {
      on: 'lamp',
      end: 1,
      across: [0.655, 0.8],
      draw(p) {
        p.fill('amber');
        p.cell(p.size.inner, p.end, p.size.low, p.size.high, 'amber', 'grid', 0.006);
      },
    },
  ],
  // A ribbed red band under amber and the clear reversing lamp, each its own part of the model; twin reflectors in
  // each headlamp and a clear corner, the indicators amber.
  s13: [
    { on: 'tail', end: -1, draw: whole('tail', 'ribs') },
    { on: 'signal', end: -1, draw: whole('amber', 'grid') },
    { on: 'light', end: -1, draw: whole('clear', 'grid') },
    {
      on: 'light',
      end: 1,
      draw(p) {
        p.fill('#1b1d20');
        p.headlamp(0.31, 0.453, 0.534, 0.616, { radius: 0.006 });
        p.headlamp(0.474, 0.63, 0.533, 0.616, { radius: 0.006 });
        p.cell(0.664, p.end, 0.54, 0.618, 'clear', 'grid', 0.006);
      },
    },
    { on: 'signal', end: 1, draw: whole('amber', 'grid') },
  ],
  // Red over amber, the reversing lamp at the inner end, in a chrome-rimmed lamp; round headlamps in their bowls and
  // amber indicators under the bumper.
  '240z': [
    {
      on: 'tail',
      end: -1,
      up: [0.45, 0.7],
      draw(p) {
        p.fill('#151617');
        const mid = p.up(0.5);
        p.cell(p.size.inner, p.end, mid + 0.003, p.size.high, 'tail', 'ribs', 0.005);
        p.cell(p.size.inner, 0.37, p.size.low, mid - 0.003, 'clear', 'grid', 0.005);
        p.cell(0.376, p.end, p.size.low, mid - 0.003, 'amber', 'ribs', 0.005);
      },
    },
    {
      on: 'light',
      end: 1,
      wrap: false,
      draw(p) {
        p.fill('#2a2d31');
        p.headlamp(p.size.inner, p.size.outer, p.size.low, p.size.high, { round: true });
      },
    },
    { on: 'signal', end: 1, draw: whole('amber', 'grid') },
  ],
  // Four round tail lamps, rings of red round each reflector; a projector and a reflector in each headlamp.
  r32: [
    {
      on: 'tail',
      end: -1,
      wrap: false,
      draw(p) {
        p.fill('#2a0606');
        p.ring(0.428, 0.7295, 0.0755, 'tail');
        p.ring(0.654, 0.7295, 0.0755, 'tail');
      },
    },
    {
      on: 'light',
      end: 1,
      up: [0.55, 0.75],
      draw(p) {
        p.fill('#1b1d20');
        p.headlamp(p.size.inner, p.size.outer, p.size.low, p.size.high, { bowls: 2, radius: 0.008 });
      },
    },
  ],
  // Two rows of five: the reversing lamp innermost, three reds, the indicator outermost, in a dark lens; four round
  // headlamps, and amber indicators in the bumper.
  e30: [
    {
      on: 'tail',
      end: -1,
      draw(p) {
        p.fill('#141516');
        cells(
          p,
          [p.size.inner, 0.36, 0.49, 0.585, 0.68, p.end],
          [
            [['clear', 'tail', 'reflector', 'tail', 'amber'], 0.652, 0.724],
            [['clear', 'red', 'reflector', 'red', 'amber'], 0.574, 0.645],
          ],
        );
      },
    },
    {
      on: 'light',
      end: 1,
      wrap: false,
      draw(p) {
        p.fill('#1a1c1f');
        p.headlamp(0.343, 0.476, 0.529, 0.663, { round: true });
        p.headlamp(0.518, 0.651, 0.529, 0.663, { round: true });
        p.cell(0.498, 0.642, 0.368, 0.438, 'amber', 'ribs', 0.005);
      },
    },
  ],
  // An oval lamp running round the corner: the round reversing lamp ringed in red at the inner end, then amber, then
  // red; clear parking lamps in the bumper with amber inside.
  mx5: [
    {
      on: 'tail',
      end: -1,
      up: [0.5, 0.75],
      draw(p) {
        p.fill('#1c0607');
        p.cell(0.468, 0.575, p.size.low, p.size.high, 'amber', 'grid', 0.005);
        p.cell(0.581, p.end, p.size.low, p.size.high, 'tail', 'grid', 0.005);
        p.ring(0.41, p.up(0.5), 0.056, 'tail', 'clear');
      },
    },
    {
      on: 'signal',
      end: 1,
      beyond: 1.5,
      across: [0.3, 0.66],
      wrap: false,
      draw(p) {
        p.fill('clear');
        p.cell(p.size.inner, p.end, p.size.low, p.size.high, 'clear', 'grid', 0.005);
        p.cell(p.out(0.18), p.out(0.82), p.up(0.25), p.up(0.75), 'amber', 'prisms', 0.005);
      },
    },
  ],
  // The pop-up headlamps' twin reflectors; the round tail lamps are modelled.
  fd: [
    {
      on: 'light',
      end: 1,
      up: [0.54, 0.72],
      draw(p) {
        p.fill('#1b1d20');
        p.headlamp(p.size.inner, p.size.outer, p.size.low, p.size.high, { bowls: 2, radius: 0.01 });
      },
    },
  ],
};

/** A lamp all of one light, edge to edge. */
function whole(light: Light, lens: Lens) {
  return (p: Painter) => {
    p.fill(light);
    p.cell(p.size.inner, p.end, p.size.low, p.size.high, light, lens, 0.005);
  };
}

/** Measures a face's lamp from the triangles of its finish on the body: where it is and how it turns the corner. */
function measure(body: PackedMesh, spec: FaceSpec): FaceSize | null {
  const position = body.geometry.attributes.position.array;
  const index = body.geometry.index!.array;
  const points: number[] = [];
  for (const g of body.groups) {
    if (g.kind !== spec.on) continue;
    for (let i = g.start; i < g.start + g.count; i++) {
      const v = index[i] * 3;
      const [x, y, z] = [Math.abs(position[v]), position[v + 1], position[v + 2]];
      if (z * spec.end <= (spec.beyond ?? 0)) continue;
      if (spec.across && (x < spec.across[0] || x > spec.across[1])) continue;
      if (spec.up && (y < spec.up[0] || y > spec.up[1])) continue;
      points.push(x, y, z);
    }
  }
  if (!points.length) return null;
  const size: FaceSize = { inner: Infinity, outer: -Infinity, corner: 0, wrap: 0, low: Infinity, high: -Infinity };
  for (let i = 0; i < points.length; i += 3) {
    size.inner = Math.min(size.inner, points[i]);
    size.outer = Math.max(size.outer, points[i]);
    size.low = Math.min(size.low, points[i + 1]);
    size.high = Math.max(size.high, points[i + 1]);
  }
  if (spec.wrap === false) return size;
  // The corner is the end of the lamp's outer edge furthest out along the car; it runs along the side from there.
  let corner = -Infinity;
  for (let i = 0; i < points.length; i += 3) if (points[i] > size.outer - EDGE) corner = Math.max(corner, points[i + 2] * spec.end);
  size.corner = corner * spec.end;
  for (let i = 0; i < points.length; i += 3) if (points[i] > size.outer - EDGE) size.wrap = Math.max(size.wrap, (size.corner - points[i + 2]) * spec.end);
  return size;
}

/** How near the outer edge a point has to be to count as on the side, past the corner. */
const EDGE = 0.02;

/** The brake lamps' brightness, which the brakes turn up; and the head and side lamps' own, steady. */
const brakeGlow = { value: 0.4 };
const GLOW: Partial<Record<Finish, { value: number }>> = { tail: brakeGlow, light: { value: 0.16 }, signal: { value: 0.2 } };
/** The tail lamp finishes with faces, whose plain parts brighten with the brakes too. */
const tailFaces = new Set<MeshStandardMaterial>();

/** Turns the tail lamps up under braking, faces and all. */
export function setBrakeLamps(braking: boolean): void {
  const level = braking ? 2.4 : 0.4;
  brakeGlow.value = level;
  FINISHES.tail.emissiveIntensity = level;
  for (const material of tailFaces) material.emissiveIntensity = level;
}

const VERTEX_PARS = 'varying vec3 vFacePos;\nvarying vec3 vFaceNormal;';
const FRAGMENT_PARS = `uniform sampler2D faceMap;
uniform vec4 faceRect[2];
uniform vec4 faceTurn[2];
uniform float faceGlow;
varying vec3 vFacePos;
varying vec3 vFaceNormal;`;

/**
 * Finds the face over a point of the lamp, front or back, and its colour and light there: across from the middle,
 * or on round the corner by how far along the side it is, where the lamp faces sideways out at its edge.
 */
const FACE_FRAGMENT = `
  int faceK = vFacePos.z > 0.0 ? 0 : 1;
  vec4 faceR = faceRect[faceK];
  vec4 faceT = faceTurn[faceK];
  float faceX = abs(vFacePos.x);
  vec3 faceN = normalize(vFaceNormal);
  bool faceWraps = faceR.y > faceT.x + 0.002;
  float faceU = (faceWraps && abs(faceN.x) > abs(faceN.z) && faceX > faceT.x - ${EDGE.toFixed(3)}) ? faceT.x + max(0.0, (faceT.y - vFacePos.z) * faceT.z) : faceX;
  vec2 faceUv = vec2((faceU - faceR.x) / max(faceR.y - faceR.x, 1e-4), (vFacePos.y - faceR.z) / max(faceR.w - faceR.z, 1e-4));
  float onFace = step(0.5, abs(faceT.z)) * step(faceT.w, vFacePos.z * faceT.z)
    * step(0.0, faceUv.x) * step(faceUv.x, 1.0) * step(0.0, faceUv.y) * step(faceUv.y, 1.0);
  faceUv = clamp(faceUv, 0.0, 1.0);
  vec2 faceAt = vec2((${MX.toFixed(1)} + faceUv.x * ${(W - 2 * MX).toFixed(1)}) / ${W.toFixed(1)},
    1.0 - (float(faceK * 2) * ${H.toFixed(1)} + ${MY.toFixed(1)} + (1.0 - faceUv.y) * ${(H - 2 * MY).toFixed(1)}) / ${(4 * H).toFixed(1)});
  vec3 faceLit = texture2D(faceMap, faceAt - vec2(0.0, 0.25)).rgb;
  diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(faceMap, faceAt).rgb, onFace);
  // A face drawn on a clear cover is a coloured lens there.
  diffuseColor.a = mix(diffuseColor.a, 1.0, onFace);`;

/** A finish with faces drawn on it: its lenses' colours, and their light. */
function faceMaterial(on: Finish, atlas: CanvasTexture, sizes: (FaceSize | null)[], ends: FaceSpec[]): MeshStandardMaterial {
  const base = FINISHES[on as Exclude<Finish, 'paint' | 'paint2'>];
  const material = base.clone();
  // A lens is clear plastic over its colour: glossy, but not metal.
  material.metalness = Math.min(base.metalness, 0.25);
  material.roughness = Math.min(base.roughness, 0.14);
  if (on === 'tail') tailFaces.add(material);
  const rect = sizes.map((s) => (s ? new Vector4(s.inner, s.outer + s.wrap, s.low, s.high) : new Vector4()));
  const turn = sizes.map((s, k) => (s ? new Vector4(s.outer, s.corner, ends[k].end, ends[k].beyond ?? 0) : new Vector4()));
  const uniforms = { faceMap: { value: atlas }, faceRect: { value: rect }, faceTurn: { value: turn }, faceGlow: GLOW[on] ?? { value: 0 } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacePos = position;\nvFaceNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${FACE_FRAGMENT}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance = mix(totalEmissiveRadiance, faceLit * faceGlow, onFace);');
  };
  material.customProgramCacheKey = () => 'car-lamp-face';
  return material;
}

/** The current car's finishes with faces and their drawings, kept while it's rebuilt in other colours and looks. */
let made: { id: string; finishes: Partial<Record<Finish, MeshStandardMaterial>>; atlases: CanvasTexture[] } | null = null;

/** The finishes of a car's body that carry lamp faces, drawn to fit its lamps; the last car's are let go. */
export function lampFinishes(id: string, body: PackedMesh): Partial<Record<Finish, Material>> {
  if (made?.id === id) return made.finishes;
  for (const material of Object.values(made?.finishes ?? {})) {
    tailFaces.delete(material);
    material.dispose();
  }
  made?.atlases.forEach((atlas) => atlas.dispose());
  const finishes: Partial<Record<Finish, MeshStandardMaterial>> = {};
  const atlases: CanvasTexture[] = [];
  const byFinish = new Map<Finish, FaceSpec[]>();
  for (const spec of FACES[id] ?? []) byFinish.set(spec.on, [...(byFinish.get(spec.on) ?? []), spec]);
  for (const [on, specs] of byFinish) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H * 4;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H * 4);
    // Front then back, each a colour slot over a slot for what lights.
    const ends: FaceSpec[] = [];
    const sizes = [1, -1].map((end, k) => {
      const spec = specs.find((s) => s.end === end);
      if (!spec) return null;
      const size = measure(body, spec);
      if (!size) return null;
      ends[k] = spec;
      spec.draw(new Painter(size, g, k * 2 * H));
      return size;
    });
    if (!sizes.some(Boolean)) continue;
    const atlas = new CanvasTexture(canvas);
    atlas.colorSpace = SRGBColorSpace;
    atlas.anisotropy = 4;
    atlases.push(atlas);
    finishes[on] = faceMaterial(on, atlas, sizes, ends);
  }
  made = { id, finishes, atlases };
  return finishes;
}
