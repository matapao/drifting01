// The cars in the picker: engine, weight, drag and gearing for each, and where its model came from.
// Body sizes, wheelbase, track and tyre size are not listed here: they come from each car's model.

/** The packed model cars, made by tools/pack-cars.mjs from CC BY models; a car is offered once its file is here. */
const PACKED = import.meta.glob<string>('./assets/cars/*.car', { query: '?url', import: 'default', eager: true });
const packedModel = (id: string): string | null => PACKED[`./assets/cars/${id}.car`] ?? null;

export interface CarSpec {
  id: string;
  name: string;
  blurb: string;
  /** Packed model, or null for the textured retro car. */
  model: string | null;
  /** Mass with driver: the road car's, stripped, caged and with its swaps. */
  m: number;
  /** Share of the weight on the front wheels. */
  frontShare: number;
  /** Centre of mass height. */
  H: number;
  /** Drag coefficient times frontal area, in square metres. */
  dragArea: number;
  gears: number[];
  final: number;
  rev: number;
  redline: number;
  /** Engine torque in Nm by rpm, at full boost for a turbo engine. */
  torque: [rpm: number, nm: number][];
  turbo: boolean;
  power: string;
  /** Where the model came from. */
  credit: { title: string; author: string; url: string; licence: string };
}

const ALL_CARS: CarSpec[] = [
  {
    id: 'retro',
    name: 'Pro-am',
    blurb: 'A typical pro-am build: turbo, locked diff, 450 hp.',
    model: null,
    m: 1250,
    frontShare: 0.52,
    H: 0.48,
    dragArea: 0.64,
    // A 240SX five-speed; its 4.08 final drive on 205/55R16 tyres gears the same as 3.7 on these smaller ones.
    gears: [3.32, 1.9, 1.31, 1, 0.76],
    final: 3.7,
    rev: 3.38,
    redline: 7500,
    torque: [
      [1000, 200],
      [2000, 320],
      [3000, 470],
      [4000, 550],
      [4500, 560],
      [5500, 540],
      [6800, 470],
      [7500, 420],
    ],
    turbo: true,
    power: '450 hp',
    credit: {
      title: 'Retro Car With Interior (PSX asset)',
      author: 'Bricchi Games',
      url: 'https://bricchi-games.itch.io/retro-car-with-interior',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 's13',
    name: 'S13',
    blurb: 'The classic: a turbo four, light and balanced, and easy to throw into a slide.',
    model: packedModel('s13'),
    // A Silvia with its SR20DET on a bigger turbo: about 300 hp, through the stock five-speed.
    m: 1240,
    frontShare: 0.54,
    H: 0.47,
    dragArea: 0.61,
    gears: [3.321, 1.902, 1.308, 1, 0.759],
    final: 4.111,
    rev: 3.382,
    redline: 7500,
    torque: [
      [1000, 150],
      [2000, 230],
      [3000, 330],
      [4000, 380],
      [4500, 385],
      [5500, 370],
      [6500, 330],
      [7200, 290],
      [7600, 250],
    ],
    turbo: true,
    power: '300 hp',
    credit: {
      title: '1992 Nissan Silvia S13',
      author: 'bagged_ls (lstance)',
      url: 'https://sketchfab.com/3d-models/1992-nissan-silvia-s13-6fa8f1948f954e3b980b5e96f203815a',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: '180sx',
    name: '180SX',
    blurb: 'A turbo straight-six swapped in: more weight on the nose, more pull everywhere.',
    model: packedModel('180sx'),
    // A 180SX (sold as the 240SX abroad) with an RB25DET on one big turbo, about 400 hp, and its five-speed.
    m: 1300,
    frontShare: 0.56,
    H: 0.48,
    dragArea: 0.6,
    gears: [3.214, 1.925, 1.302, 1, 0.752],
    final: 4.083,
    rev: 3.369,
    redline: 7800,
    torque: [
      [1000, 170],
      [2000, 260],
      [3000, 390],
      [4000, 465],
      [5000, 480],
      [6000, 455],
      [7000, 405],
      [7500, 360],
      [7800, 320],
    ],
    turbo: true,
    power: '400 hp',
    credit: {
      title: 'Nissan 240SX',
      author: 'InstaSky',
      url: 'https://sketchfab.com/3d-models/nissan-240sx-8c653e23d1d74a5991c947e8a57887a3',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'laurel',
    name: 'Laurel',
    blurb: 'An eighties four-door on an old turbo six: soft, long and torquey. Big, lazy slides.',
    model: packedModel('laurel'),
    // A C32 Laurel on the L28 six with a turbo, about 330 hp, and the five-speed it shares with the old Silvias.
    m: 1330,
    frontShare: 0.55,
    H: 0.52,
    dragArea: 0.78,
    gears: [3.321, 1.902, 1.308, 1, 0.833],
    final: 3.9,
    rev: 3.382,
    redline: 6600,
    torque: [
      [1000, 180],
      [2000, 280],
      [3000, 390],
      [3500, 430],
      [4200, 450],
      [5000, 440],
      [5800, 405],
      [6400, 360],
      [6800, 320],
    ],
    turbo: true,
    power: '330 hp',
    credit: {
      title: 'Nissan laurel c32',
      author: 'Okopchi',
      url: 'https://sketchfab.com/3d-models/nissan-laurel-c32-ae7e2f7f60d3489a94ce7a9ebb1f958a',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'r32',
    name: 'R32',
    blurb: 'Big twin-turbo six, converted to rear drive like most drift R32s.',
    model: packedModel('r32'),
    // An RB26 on bigger turbos, about 500 hp, with the four-wheel drive taken out.
    m: 1420,
    frontShare: 0.57,
    H: 0.5,
    dragArea: 0.74,
    gears: [3.214, 1.925, 1.302, 1, 0.752],
    final: 4.111,
    rev: 3.369,
    redline: 8000,
    torque: [
      [1000, 200],
      [2000, 330],
      [3000, 480],
      [4000, 560],
      [4500, 570],
      [5500, 560],
      [7000, 502],
      [7800, 440],
    ],
    turbo: true,
    power: '500 hp',
    credit: {
      title: 'Nissan Skyline R32 GTR',
      author: 'Blue3D (Blueberry12)',
      url: 'https://sketchfab.com/3d-models/nissan-skyline-r32-gtr-e2a16f567a7e4d0ab99c0bd6460ba396',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: '240z',
    name: '240Z',
    blurb: 'A wide-body 240Z on three carburettors: light, loud and old-school. Keep it on the boil.',
    model: packedModel('240z'),
    // An S30 with a stroked L28 on triple carburettors, about 300 hp, and a five-speed.
    m: 1100,
    frontShare: 0.52,
    H: 0.45,
    dragArea: 0.66,
    gears: [3.321, 1.902, 1.308, 1, 0.833],
    final: 3.9,
    rev: 3.382,
    redline: 7500,
    torque: [
      [1000, 190],
      [2000, 240],
      [3000, 280],
      [4000, 315],
      [5200, 330],
      [6000, 322],
      [7000, 305],
      [7400, 280],
      [7700, 250],
    ],
    turbo: false,
    power: '300 hp',
    credit: {
      title: 'Nissan 240z Rocket Bunny',
      author: 'danok98',
      url: 'https://sketchfab.com/3d-models/nissan-240z-rocket-bunny-2e8630e7c085464cb332cec0f5faaef0',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: '350z',
    name: '350Z',
    blurb: 'Heavy and planted, with a big V6 that pulls from anywhere: drive it on the throttle.',
    model: packedModel('350z'),
    // A VQ35 V6 with headers and no turbo, about 320 hp, through the six-speed.
    m: 1490,
    frontShare: 0.53,
    H: 0.5,
    dragArea: 0.6,
    gears: [3.794, 2.324, 1.624, 1.271, 1, 0.794],
    final: 3.538,
    rev: 3.446,
    redline: 7500,
    torque: [
      [1000, 250],
      [2000, 300],
      [3000, 335],
      [4000, 360],
      [4800, 370],
      [5600, 360],
      [6400, 345],
      [7000, 326],
      [7500, 290],
    ],
    turbo: false,
    power: '320 hp',
    credit: {
      title: 'Nissan 350Z',
      author: 'Blue3D (Blueberry12)',
      url: 'https://sketchfab.com/3d-models/nissan-350z-0b6b898a28364c389b0ac82e9b476f1a',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'mx5',
    name: 'MX-5',
    blurb: 'Tiny, light and short: quick to turn in, and quick to spin. A small turbo four.',
    model: packedModel('mx5'),
    // An NA MX-5 with the 1.8 on a small turbo, about 250 hp, and its five-speed.
    m: 1060,
    frontShare: 0.52,
    H: 0.44,
    dragArea: 0.6,
    gears: [3.136, 1.888, 1.33, 1, 0.814],
    final: 4.3,
    rev: 3.758,
    redline: 7400,
    torque: [
      [1000, 110],
      [2000, 170],
      [3000, 250],
      [4000, 295],
      [5000, 300],
      [6000, 285],
      [6800, 262],
      [7300, 230],
      [7600, 200],
    ],
    turbo: true,
    power: '250 hp',
    credit: {
      title: '1990 Mazda Miata NA',
      author: 'Ricy (ngon_3d)',
      url: 'https://sketchfab.com/3d-models/1990-mazda-miata-na-7acee5044310499f85df631b203227b5',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'fd',
    name: 'FD',
    blurb: 'Twin-rotor on a big single turbo: little low down, then a scream to 9,000.',
    model: packedModel('fd'),
    // An FD RX-7 with its 13B on one big turbo instead of the stock pair, about 450 hp, and the five-speed.
    m: 1300,
    frontShare: 0.5,
    H: 0.45,
    dragArea: 0.57,
    gears: [3.483, 2.015, 1.391, 1, 0.762],
    final: 4.1,
    rev: 3.288,
    redline: 9000,
    torque: [
      [1000, 120],
      [2000, 190],
      [3000, 300],
      [4000, 400],
      [5000, 455],
      [6000, 470],
      [7000, 455],
      [8000, 400],
      [8800, 350],
      [9200, 310],
    ],
    turbo: true,
    power: '450 hp',
    credit: {
      title: 'Mazda RX-7',
      author: 'Jiaxing (saitoyang)',
      url: 'https://sketchfab.com/3d-models/mazda-rx-7-600f981cd5974bf5be71b488c3cacc43',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'e30',
    name: 'E30',
    blurb: 'Revvy straight-six swap, no turbo: keep it near the limiter.',
    model: packedModel('e30'),
    // An M3 shell with the later M3's S54 six: 343 hp at 7900 rpm, and the 325i's five-speed.
    m: 1280,
    frontShare: 0.51,
    H: 0.48,
    dragArea: 0.61,
    gears: [3.83, 2.2, 1.4, 1, 0.81],
    final: 3.91,
    rev: 3.46,
    redline: 8000,
    torque: [
      [1000, 170],
      [2000, 250],
      [3000, 300],
      [4000, 340],
      [4900, 365],
      [6000, 355],
      [7000, 335],
      [7900, 308],
      [8200, 280],
    ],
    turbo: false,
    power: '340 hp',
    credit: {
      title: '[FREE] BMW M3 E30',
      author: 'Martin Trafas (TinoD2)',
      url: 'https://sketchfab.com/3d-models/free-bmw-m3-e30-ac3c7013434e403e8faff87948caf422',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'e36',
    name: 'E36',
    blurb: 'Turbo straight-six in a long, stable chassis: it holds a slide at big angles.',
    model: packedModel('e36'),
    // An E36 M3 shell with an M50 six on a big single turbo, about 450 hp, and a five-speed with a shorter diff.
    m: 1420,
    frontShare: 0.52,
    H: 0.5,
    dragArea: 0.62,
    gears: [4.2, 2.49, 1.66, 1.24, 1],
    final: 3.45,
    rev: 3.85,
    redline: 7200,
    torque: [
      [1000, 180],
      [2000, 280],
      [3000, 430],
      [3500, 510],
      [4500, 560],
      [5500, 545],
      [6500, 495],
      [7000, 440],
      [7300, 400],
    ],
    turbo: true,
    power: '450 hp',
    credit: {
      title: 'BMW E36 M3',
      author: 'Martin Trafas (TinoD2)',
      url: 'https://sketchfab.com/3d-models/bmw-e36-m3-762b90efd3dc413cb61c3e3c8097b8ac',
      licence: 'CC BY 4.0',
    },
  },
  {
    id: 'v240',
    name: '240',
    blurb: 'The brick: a boxy saloon on a big turbo, long in the nose and happy sideways. Grassroots drifting in one car.',
    model: packedModel('v240'),
    // A 240 with the B230 redblock on a big turbo, about 350 hp, through the M90 five-speed.
    m: 1330,
    frontShare: 0.53,
    H: 0.52,
    dragArea: 0.88,
    gears: [3.54, 2.05, 1.38, 1, 0.81],
    final: 3.73,
    rev: 3.68,
    redline: 6800,
    torque: [
      [1000, 170],
      [2000, 260],
      [3000, 380],
      [3500, 440],
      [4500, 470],
      [5500, 450],
      [6200, 400],
      [6800, 350],
    ],
    turbo: true,
    power: '350 hp',
    credit: {
      title: 'Volvo 240 styled sedan car downloadable',
      author: 'Libau Media (robinmikart)',
      url: 'https://sketchfab.com/3d-models/volvo-240-styled-sedan-car-downloadable-66697669831b47cea7874fc8c4544e74',
      licence: 'CC BY 4.0',
    },
  },
];

/** The cars this build can show: the Pro-am always, the packed cars when their files are here. */
export const CARS: CarSpec[] = ALL_CARS.filter((spec) => spec.id === 'retro' || spec.model);

export const carById = (id: string): CarSpec => CARS.find((car) => car.id === id) ?? CARS[0];

/** A car's body as the physics needs it, measured from its model. Lengths along the car are from its model origin. */
export interface CarShape {
  frontAxle: number;
  rearAxle: number;
  /** Half the track. */
  halfTrack: number;
  RW: number;
  width: number;
  nose: number;
  tail: number;
  length: number;
}

/** The retro car model, measured at its 4.73 m length. */
export const RETRO_SHAPE: CarShape = {
  frontAxle: 1.281,
  rearAxle: -1.123,
  halfTrack: 0.709,
  RW: 0.289,
  width: 1.709,
  nose: 2.365,
  tail: -2.365,
  length: 4.73,
};
