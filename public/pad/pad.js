// Drifting's controller page: Skalet's controller page sends a phone here while Drifting runs (zirbel.json
// controls.page), as the same player in the same seat. Drifting reads keys, so every control is on or off: the left
// thumb rocks the steering ('dpad.x', the arrow keys), the side it is on, and slides across to counter-steer; the right
// thumb rests between the GAS ('rt') at the edge and the E-BRAKE ('a') beside it at the same height, and rolls from one
// to the other; the BRAKE ('lt') is over the e-brake. CAMERA is 'x', RESET 'y', PAUSE 'start'. The player picks the hand
// and moves the steering and the pedals (arrange.js). Plain ES2017 for old phones: no ?., ?? or object spread.
import { controls } from '/.skalet/controls.js';
import { arrange } from './arrange.js';

const surface = document.getElementById('surface');
const $ = (id) => document.getElementById(id);

// Held upright, the surface turns a quarter so it lies landscape; 1rem is a hundredth of its short side.
let turned = false;
function lay() {
  turned = innerHeight > innerWidth;
  const w = turned ? innerHeight : innerWidth;
  const h = turned ? innerWidth : innerHeight;
  surface.style.width = w + 'px';
  surface.style.height = h + 'px';
  surface.classList.toggle('turned', turned);
  document.documentElement.style.fontSize = Math.min(h, w / 1.6) / 100 + 'px';
  arranged.apply();
}
function measure() {
  for (const c of all) c.box = boxOf(c.el);
}
const onSurface = (x, y) => (turned ? { x: y, y: innerWidth - x } : { x: x, y: y });
function boxOf(el) {
  let x = 0;
  let y = 0;
  for (let e = el; e && e !== surface; e = e.offsetParent) {
    x += e.offsetLeft;
    y += e.offsetTop;
  }
  return { x: x, y: y, w: el.offsetWidth, h: el.offsetHeight };
}
const inside = (b, p) => p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + b.h;

function button(el) {
  return {
    el: el,
    box: null,
    held: 0,
    down() {
      this.held++;
    },
    move() {},
    up() {
      this.held--;
    },
    out(state) {
      el.classList.toggle('down', this.held > 0);
      if (this.held > 0) state[el.dataset.id] = 1;
    },
  };
}

/** The rocker: left of its middle steers left, right of it right, and a sliver between is straight; the thumb keeps
 *  it wherever it slides, so the steering never drops mid-slide. */
function rocker(el) {
  const left = $('left');
  const right = $('right');
  return {
    el: el,
    box: null,
    fingers: [],
    down(f) {
      this.fingers.push(f);
    },
    move() {},
    up(f) {
      this.fingers.splice(this.fingers.indexOf(f), 1);
    },
    out(state) {
      const f = this.fingers[this.fingers.length - 1];
      let dir = 0;
      if (f) {
        const k = (f.x - this.box.x) / this.box.w - 0.5;
        dir = k < -0.02 ? -1 : k > 0.02 ? 1 : 0;
      }
      left.classList.toggle('down', dir < 0);
      right.classList.toggle('down', dir > 0);
      if (dir) state['dpad.x'] = dir;
    },
  };
}

const steer = rocker($('rocker'));
const all = [steer, button($('ebrake')), button($('brake')), button($('gas')), button($('camera')), button($('reset')), button($('pause'))];

// Fingers by touch id ('m' the mouse): the rocker's for good, any other's until it slides onto the next (off the
// gas onto nothing keeps the gas).
const fingers = {};
let pad = null;
function at(p) {
  for (const c of all) if (inside(c.box, p)) return c;
  return null;
}
function down(id, x, y) {
  const p = onSurface(x, y);
  const f = { x: p.x, y: p.y, on: at(p) };
  fingers[id] = f;
  if (f.on) f.on.down(f);
  send();
}
function move(id, x, y) {
  const f = fingers[id];
  if (!f) return;
  const p = onSurface(x, y);
  f.x = p.x;
  f.y = p.y;
  if (f.on !== steer) {
    const next = at(p);
    if (next && next !== f.on && next !== steer) {
      if (f.on) f.on.up(f);
      f.on = next;
      next.down(f);
    }
  }
  send();
}
function up(id) {
  const f = fingers[id];
  if (!f) return;
  delete fingers[id];
  if (f.on) f.on.up(f);
  send();
}
function letGo() {
  for (const id of Object.keys(fingers)) up(id);
}
function send() {
  const state = {};
  for (const c of all) c.out(state);
  if (pad) pad.link.input(state);
}

const each = (fn) => (e) => {
  if (e.cancelable) e.preventDefault();
  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    fn('t' + t.identifier, t.clientX, t.clientY);
  }
};
const opts = { passive: false };
document.addEventListener('touchstart', each(down), opts);
document.addEventListener('touchmove', each(move), opts);
document.addEventListener('touchend', each(up), opts);
document.addEventListener('touchcancel', each(up), opts);
document.addEventListener('mousedown', (e) => down('m', e.clientX, e.clientY));
document.addEventListener('mousemove', (e) => move('m', e.clientX, e.clientY));
document.addEventListener('mouseup', () => up('m'));
document.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('blur', letGo);
// Left- or right-handed, and the steering and pedals where the player's thumbs want them (Edit, in the top bar).
const arranged = arrange({
  game: 'drifting',
  surface: surface,
  sections: [$('rocker'), $('pedals')],
  toSurface: onSurface,
  button: $('top'),
  buttonClass: 'edit',
  words: {
    edit: 'EDIT',
    left: 'LEFT-HANDED',
    right: 'RIGHT-HANDED',
    reset: 'RESET',
    done: 'DONE',
    hint: 'Drag the steering and the pedals to where your thumbs want them',
  },
  onEdit: letGo,
  onLaid: measure,
});
addEventListener('resize', lay);
addEventListener('orientationchange', () => setTimeout(lay, 150));
lay();

const SAY = {
  'no-link': ['NO SESSION', 'Scan the code on the screen to drive.'],
  connecting: ['CONNECTING', 'Is the phone on the same wifi as the screen?'],
  reconnecting: ['RECONNECTING', 'Hold on …'],
  ended: ['SESSION OVER', 'Scan the code on the screen again to drive.'],
  away: ['SCREEN GONE', 'Waiting for it to come back …'],
  seat: ['ALL CARS TAKEN', 'You get one as soon as one is free.'],
  wait: ['STAND BY', 'Waiting for the screen …'],
};
function show(link) {
  const playing = link.status === 'connected' && link.seat !== null && link.displays.length > 0 && !link.away;
  const key =
    link.status !== 'connected' ? link.status : link.away ? 'away' : link.seat === null ? 'seat' : playing ? '' : 'wait';
  $('seat').firstChild.textContent = link.seat === null ? 'P–' : 'P' + link.seat;
  $('status').hidden = !key;
  if (key) {
    $('status-title').textContent = SAY[key][0];
    $('status-text').textContent = SAY[key][1];
    letGo();
  }
}

pad = controls.controller({
  onChange: show,
  onRumble: (r) => {
    if (navigator.vibrate) navigator.vibrate(Math.min(r.ms, 400));
  },
});
