# Every number, and where it comes from

Generated from `src/core/params.js` with `npm run numbers`. Do not edit by hand.

7 published, 1 derived, 41 estimated. The estimates are engineering guesses because the
real figures are not public. They are the first thing to replace if better data turns up.

## Published

| Name | Value | What it is | Source |
| --- | --- | --- | --- |
| `thrustSL` | 845000 N | Full thrust of one engine at sea level | https://en.wikipedia.org/wiki/SpaceX_Merlin |
| `thrustVac` | 914000 N | Full thrust of the same engine in vacuum (announced figure) | https://en.wikipedia.org/wiki/SpaceX_Merlin |
| `ispVac` | 311 s | Fuel efficiency in vacuum | https://en.wikipedia.org/wiki/SpaceX_Merlin |
| `throttleMin` | 0.4  | Deepest throttle. The stage table lists 57 % instead; at both values it cannot hover | https://en.wikipedia.org/wiki/SpaceX_Merlin |
| `dryMass` | 22200 kg | Empty mass of the first stage | https://en.wikipedia.org/wiki/Falcon_9_Full_Thrust |
| `length` | 42.6 m | Height of the first stage | https://en.wikipedia.org/wiki/Falcon_9_Full_Thrust |
| `diameter` | 3.7 m | Diameter | https://en.wikipedia.org/wiki/Falcon_9_Full_Thrust |

## Derived from published numbers

| Name | Value | What it is |
| --- | --- | --- |
| `nozzleArea` | 0.681 m² | (vacuum - sea-level thrust) / air pressure. Gives a 0.93 m nozzle; the published size is 0.92 m |

## Estimated

| Name | Value | What it is |
| --- | --- | --- |
| `gimbalMax` | 5 deg | How far an engine can swivel |
| `gimbalRate` | 20 deg/s | How fast it swivels |
| `gimbalOmega` | 28 rad/s | Actuator bandwidth |
| `ignitionDelay` | 0.6 s | From the start command until thrust builds up |
| `thrustLag` | 0.3 s | Time constant of thrust changes |
| `outerEngineOffset` | 1.25 m | Distance of the two outer landing engines from the centre |
| `propellant` | 4300 kg | Fuel left when our flight begins |
| `residual` | 120 kg | Fuel that never reaches the engines (sloshing, pipes) |
| `dryCg` | 15.7 m | Empty centre of gravity above the engine end (engines are heavy) |
| `dryInertia` | 4600000 kg m² | Resistance to tipping, from a simple three-part mass model |
| `rollInertia` | 90000 kg m² | Resistance to rolling (thin shell) |
| `propellantCg` | 12 m | Where the leftover propellant sits |
| `dragSub` | 0.95  | Drag coefficient well below the speed of sound |
| `dragTrans` | 1.35  | Drag coefficient near the speed of sound |
| `liftSlopeBase` | 2 1/rad | Slender-body theory, acts near the engine end |
| `crossflowCd` | 0.6  | Drag of the tube when air hits it from the side (large cylinder, turbulent flow) |
| `plumeShield` | 0.6  | How much a running engine shields the base from the airflow |
| `finArea` | 2 m² | Frontal area of one grid fin |
| `finLiftSlope` | 3 1/rad | Force per angle, per fin area |
| `finDrag` | 0.5  | Drag coefficient of one fin |
| `finMax` | 20 deg | Largest deflection |
| `finRate` | 45 deg/s | Actuator speed |
| `finHeight` | 39.5 m | Height of the fins above the engine end |
| `rcsForce` | 1500 N | One nitrogen thruster, either on or off |
| `rcsGas` | 100 kg | Nitrogen on board. When it is gone, it is gone |
| `rcsHeight` | 40.5 m | Height of the thrusters above the engine end |
| `legSpan` | 18 m | Foot to foot (widely quoted as about 60 ft) |
| `legDrop` | 2.2 m | How far the feet reach below the engines |
| `legDeployTime` | 2 s | Time to fold out and lock |
| `legStiffness` | 1800000 N/m | Per leg |
| `legDamping` | 350000 N s/m | Per leg: the struts swallow a bounce instead of springing back |
| `legCrushForce` | 450000 N | Per leg: above this the crush core folds for good. Chosen for storms, where the legs also carry the pull of the anchors |
| `legCrushStroke` | 0.8 m | Per leg: length of the crush core |
| `anchorHold` | 200000 N | Per foot: a small charge shoots an anchor on a cable into the ground at touchdown. US Navy tests of such anchors: 45 to 225 kN, depending on the ground (https://apps.dtic.mil/sti/pdfs/ADA026202.pdf) |
| `anchorDelay` | 0.12 s | From the trigger until the anchors hold |
| `anchorReach` | 2 m | How far a foot may still be off the ground when its anchor is fired |
| `winchSpeed` | 0.8 m/s | How fast the anchor cable is pulled in |
| `winchForce` | 40000 N | How hard the winch pulls. Its brake then holds far more, up to the strength of the anchor |
| `deckWidth` | 52 m | Width of the landing deck (widely quoted as 170 ft) |
| `deckLength` | 91 m | Length of the deck (300 ft barge) |
| `deckHeight` | 6.5 m | Deck above the waterline |
