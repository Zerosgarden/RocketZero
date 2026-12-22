# RocketZero

A rocket falls towards a ship at 950 km/h and lands itself. You try to stop it.

![The rocket seconds before touchdown](docs/landing.jpg)

Turn up the wind, kill the engines, jam a fin, cut the GPS, set the ship adrift, or grab the rocket with the mouse and pull.
The autopilot has to deal with it. If it crashes, the game tells you why.

Land on a ship at dusk, on a pad at the coast, or on a dry salt lake with nothing but room.

| Coast | Desert |
| --- | --- |
| ![Landing pad at the coast](docs/coast.jpg) | ![Dry salt lake](docs/desert.jpg) |

## Run it

```
npm start
```

Then open http://127.0.0.1:8850/. You need Node 20 or newer. There is nothing to install and no build step.

| Key | |
| --- | --- |
| `W` `A` `S` `D`, `Q` `E` | fly around freely, `Shift` is faster, `F` stops following the rocket |
| drag the rocket | pull it, further is stronger |
| `1` to `9` | sabotage |
| `C`, `L`, `R` | next camera, next place, new flight |

## Could this work in real life?

That is the rule for this project: nothing happens that a real rocket could not do. It is modelled on a Falcon 9 class
booster.

- **It cannot hover.** Even at its lowest throttle, one engine pushes harder than the rocket weighs. It has to reach zero
  speed exactly at the deck. That manoeuvre is called a hoverslam.
- **The autopilot is blind to the real world.** It only gets what instruments deliver: gyros and accelerometers with drift,
  GPS that is late and slightly wrong, a radar altimeter, tank and actuator readings with noise. Where it is, how strong the wind is
  and what has broken, it has to work out by itself. A test checks that it cannot peek.
- **Every flight is different.** Mass, thrust, drag, engine timing and sensor errors vary from rocket to rocket. The
  autopilot only knows the design values.
- **It thinks ahead.** Several times a second it plays through the rest of the flight with a simple model of itself and
  improves its plan of lean angles, including the wind it expects further down.
- **The ship does not talk to the rocket.** Both aim for the same GPS position.
- **Broken means broken.** Each engine used for landing has one igniter charge. Cold gas and fuel run out. The leg shock absorbers
  crush once.

The numbers of the rocket, the deck and the sensors are listed in [docs/NUMBERS.md](docs/NUMBERS.md), marked as published,
derived or estimated. Most are estimates, because the real figures are not public.

### Landing in 40 m/s of wind

That is hurricane force. The rocket needs four things for it, and all of them could be built:

1. It lights three engines late and brakes hard, so that the wind has less time.
2. It lands on two engines. The wind grips the tall tube and tries to tip it with more torque than a single engine can hold.
3. It touches down leaning into the wind, like an aircraft in a crosswind.
4. Every foot shoots an anchor into the ground and pulls itself down. Without that, any rocket of this shape falls over at
   about 30 m/s, however well it lands. The US Navy has tested
   [anchors like this](https://apps.dtic.mil/sti/pdfs/ADA026202.pdf). On the ship the deck would need a grid for them to grip.

Anchors, storm-proof legs and the bending load it may take are my own design choices. A real Falcon 9 does not have them.

Left out so far: fuel sloshing in the tanks, bending of the tube, and air stirred up around the ship.

## How good is it?

100 flights per case on the ship, `npm run campaign -- 100 50000`:

| Case | Landed |
| --- | --- |
| Wind 0, 10, 20 and 30 m/s | 400 of 400 |
| Wind 40 m/s, ship (300 flights) | 89 % |
| Wind 40 m/s, coast and desert (300 flights each) | 98 %, 97 % |
| Wind 50 m/s | 3 % |
| Rough sea | 100 % |
| Engine dies while falling | 100 % |
| Engine dies during the landing burn | 93 % |
| Engine dies in 40 m/s of wind | 16 % |
| Two engines die | 0 % |
| Thrust drops to 70 % | 86 % |
| One grid fin jams | 100 % |
| Engine stops swivelling | 98 % |
| GPS lost | 96 % |
| Radar lost | 100 % |
| Fuel leak | 36 % |
| Ship adrift | 46 % |

If the centre engine dies, it lights two others. That works down to about 60 m above the deck. Below 40 m it is too late.

## Where things are

- `src/core` the physics: rocket, air, sea, sensors
- `src/flight` the autopilot: navigation, planning ahead, control
- `src/app` the 3D view, made with [three.js](https://threejs.org)
- `scripts/campaign.mjs` thousands of test flights, `scripts/tune.mjs` finds better settings
- `tests` physics checked against textbook results

MIT licence. Not connected to SpaceX.
