# Hoverslam

A rocket falls towards a ship at 950 km/h and lands itself. You try to stop it.

![The rocket seconds before touchdown](docs/landing.jpg)

Turn up the wind, kill the engine, jam a fin, cut the GPS, set the ship adrift, or just grab the rocket and shove it.
The autopilot has to deal with it. If it crashes, the game tells you why.

## Run it

```
npm start
```

Then open http://127.0.0.1:8850/. You need Node 20 or newer. There is nothing to install and no build step.

Keys: `1` to `8` sabotage, `C` camera, `R` new flight.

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
- **The ship does not talk to the rocket.** Both aim for the same GPS position.
- **Broken means broken.** Each engine used for landing has one igniter charge. Cold gas and fuel run out. The leg shock absorbers
  crush once.

Every number is listed in [docs/NUMBERS.md](docs/NUMBERS.md), marked as published, derived or estimated. Many are
estimates, because the real figures are not public.

Left out so far: fuel sloshing in the tanks, bending of the tube, and air stirred up around the ship.

## How good is it?

300 flights per case, `npm run campaign -- 300 20000`:

| Case | Landed |
| --- | --- |
| Wind 0, 5 and 10 m/s | 900 of 900 |
| Wind 15 m/s | 99 % |
| Wind 20 m/s | 57 % |
| Wind 25 m/s | 0 % |
| Rough sea | 100 % |
| Centre engine dies while falling | 100 % |
| Centre engine dies during the landing burn | 92 % |
| Thrust drops to 70 % | 85 % |
| One grid fin jams | 100 % |
| Engine stops swivelling | 72 % |
| GPS lost | 91 % |
| Fuel leak | 33 % |
| Ship adrift | 50 % |

If the centre engine dies, it lights two others. That works down to about 60 m above the deck. Below 40 m it is too late.

## Where things are

- `src/core` the physics: rocket, air, sea, sensors
- `src/flight` the autopilot: navigation, guidance, control
- `src/app` the 3D view, made with [three.js](https://threejs.org)
- `scripts/campaign.mjs` thousands of test flights
- `tests` physics checked against textbook results

MIT licence. Not connected to SpaceX.
