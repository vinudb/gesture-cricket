# Gesture Cricket

A batting game for the TV. A camera watches you bat with a real (small) bat. The game
times your swing against the delivery and turns it into a dot ball, runs, a four, a six,
a catch, or your stumps flying. Two players, one side each: player 1 sets a target,
player 2 chases it, and a tie goes to a Super Over.

All five phases of the plan (`PLAN.html`) are in: the motion lab, the core batting game, the
phone-camera link, the stadium with kitted-out players, slow-motion replays and your own recorded
bowling action, the full match engine, and nets, challenges, records, Kids mode and a tutorial.

## Run it

Start the game server on the laptop (keep this Terminal window open while you play):

```bash
cd "/Volumes/Vinay HD Backup/Games/cricket" && python3 server.py
```

Open http://localhost:8650 in **Chrome** on the laptop, connect the laptop to the TV over
HDMI and press **F** for full screen.

### Phone camera (recommended)

The phone only watches you; the laptop draws the stadium. Only joint positions travel
over your Wi-Fi to the laptop. The video stays on the phone.

1. Phone and laptop on the **same Wi-Fi**.
2. In the game: **Play with camera** → Camera: **Phone camera**. A QR code and a 4-letter code appear.
3. Scan the QR code with the phone (Chrome on Android, Safari on iPhone).
4. **First time only**: the phone warns that the connection isn't private, because the laptop
   made its own certificate. Tap **Advanced → Proceed** (Android) or
   **Show details → visit this website** (iPhone). It's your own laptop.
5. On the phone tap **Start** and allow the camera. Put it on the tripod sideways.
   **Dim screen** saves battery; the page keeps the screen awake.
6. The TV shows "Ready!" once you're in your stance. The status pill shows the phone's frame
   rate and its delay to the laptop (normally 20–60 ms on home Wi-Fi).

If the Mac asks whether Python may accept incoming network connections, click **Allow**,
or the phone can't reach the laptop.

### Laptop camera

Camera: **This device's camera**. On a Mac with an iPhone you can also pick the iPhone in
Settings → Camera (Continuity Camera).

### Backup: screen mirroring (no laptop)

Open the address shown under the QR code (`https://<laptop-ip>:8443/`) on the phone, choose
**This device's camera**, screen-mirror the phone to the TV and run
**Calibrate timing**. Mirroring adds about 0.2 s of delay; calibration cancels it.
The laptop still has to run `server.py` to serve the page.

### Keyboard test mode

Try the game without a camera. Aim first, then hit as the ball reaches you:

- `←` / `→` move the aim around the field (screen left / right): Square leg, Mid-wicket, Straight,
  Cover, Point. The aim stays where you leave it and is shown bottom left. `↑` goes back to straight.
- `Space` hits along the ground · `A` hits in the air · `P` pull or cut · `D` defend.
  Hold `Shift` for full power.

## Modes

- **Match**: two players, one innings each, chase, Super Over on a tie. 5- and 10-over games
  start with a **powerplay** (only two fielders in the deep). A **no-ball** gives a run and a
  **free hit**: you can't be bowled or caught off the next ball. The final card shows each innings
  (runs, balls, strike rate, wagon wheel, runs per over) and the player of the match.
- **Nets practice**: endless balls, no wickets. Pick the bowler, length and line.
- **Challenges**: six one-innings goals (12 off the last over, two sixes in an over, survive the
  yorkers…), with up to three stars each.
- **Records**: highest innings, biggest six, most sixes, best strike rate, wins and challenge
  stars, kept in this browser.
- **Kids** bowling: slow, straight, nothing short, and much bigger timing windows.

Fours, sixes, catches and wickets get a **slow-motion replay** from another camera (the batter
front-on, the long lens from behind the bowler, then the ball's flight). Press `Space`, click, or
raise both hands to skip it; Settings → Slow-motion replays turns them off. Sixes set off fireworks.

## Your own bowler

Open **Bowler recorder** from the menu (`recorder.html`):

1. Film a real bowling action on a phone: tripod, landscape, good light, the last 5 or 6 strides,
   the delivery and the follow-through. Front-on from behind the batter's stumps is best.
2. Pick the video, say where the phone was and whether it's pace or spin, then **Find the bowler's
   joints**. The video is read on this computer and never uploaded.
3. Scrub to the frame where the ball leaves the hand and press **Ball leaves the hand here**.
   Trim the start and end, choose the smoothing, and watch the 3D bowler on the right.
4. **Save as the game's bowler**. Pace actions are used by the fast and medium bowlers, spin
   actions by the spinners. **Download** keeps a copy to load on another computer.

## Setting up the camera

1. Camera at **waist height**, **2.5 to 3 m** away, a little to the side you face when batting.
2. Stand side-on like a real batter, with the TV where the bowler is. Your whole body and
   the bat must be in view, with light in front of you.
3. Bat tape (optional but better): neon **green** band just below the shoulder of the bat,
   neon **pink** band 2 cm up from the toe, wrapped all the way round (see the tape guide in `PLAN.html`).
4. Hold your stance still until the skeleton turns green: the bowler then runs in.
5. Run the **Tutorial** once ("show me your stance"): stance, drive, loft, pull, defence and the
   hands-up button, with feedback on each swing.
6. Run **Calibrate timing** once: 6 easy balls, swing as each reaches you. The game learns
   your delay (camera + TV) and remembers it.

## How shots are read

- **Timing** is the moment your hands (or the bat toe) move fastest, compared with the moment
  the ball reaches you. Perfect is within ±40 ms, good ±80 ms, early or late ±150 ms gives an
  edge. Easy doubles these windows; Hard shrinks them by a third.
- **Direction** is the way your hands travel through the hitting zone, read from the 3D joint
  positions the tracker gives: swing through towards cover and it goes to cover, swing round to
  the leg side and it goes there. Timing nudges it, as in real cricket (a touch early drags it
  leg side, a touch late pushes it off side). Pull or cut is chosen by the same direction.
- **The bat on screen** in the batting view follows your hands and forearms, so you can see
  where your bat is as the ball arrives.
- **Power** is how fast you swing.
- **In the air**: swing from low to high and finish with your hands above your head.
  To keep it on the ground, finish at shoulder height.
- **Pull or cut**: meet the ball with your hands at chest height (a flat bat). Line decides
  which: off-side short balls are cut, the rest pulled. Don't play across a full ball.
- **Defence**: a small, soft push.

Between balls, **raise both hands above your head** for a second to press the button on
the screen (innings break, rematch), so nobody needs to walk to the laptop.

## Bowlers

Four kinds of bowler: **fast**, **medium**, **off spin** and **leg spin**. Menu → Bowlers picks
a new type every ball, a change each over, pace only or spin only. Each has variations: outswing
and inswing, slower balls, cutters, bouncers and yorkers for the quicks; arm balls, carrom balls,
googlies and flippers for the spinners. The speed gun shows what was bowled.

## Commentary

The crowd is quiet and only roars for sixes (Settings → Crowd: full crowd or off).
Settings → Commentator lists the voices your browser has; the game picks the most natural British
or Australian one by default. Big moments are spoken faster and higher. In Chrome on a Mac the best
are usually "Google UK English Male" or a Premium/Enhanced voice (add those in macOS System
Settings → Accessibility → Spoken Content → System voice → Manage voices).

## Keys

`Esc` pause · `L` motion lab (joints, bat bands, hand-speed graph, swing readout) ·
`R` (with the lab open) record joint data to a file for tuning, never video ·
`M` sound · `F` full screen

## Files

- `js/main.js`: game flow, menus, HUD, keyboard and camera input
- `js/scene.js`: floodlit stadium, crowd, players in kit with helmets, pads and gloves, the willow bat, replays, fireworks, cameras (Three.js)
- `js/ball.js`: delivery and hit physics
- `js/shot.js`: timing grades and turning a swing into a shot
- `js/field.js`: field placings, catches, runs
- `js/match.js`: overs, innings, target, Super Over
- `js/swing.js`: stance and swing detection from body joints
- `js/bat.js`: finds the pink and green tape bands
- `js/pose.js`: camera + MediaPipe body tracking
- `js/remote.js`: laptop side of the phone link (receives joints, syncs the two clocks)
- `sensor.html`, `js/sensor.js`: the phone camera page (`?demo=1` gives a simulated batter for testing)
- `server.py`: serves the game, gives the phone an https address, relays joints over Wi-Fi
- `js/lab.js`: motion lab overlay
- `js/audio.js`: synthesised crowd, bat and stumps sounds, spoken commentary
- `js/action.js`: recorded bowling actions (storage, smoothing, turning joints into bone rotations)
- `recorder.html`, `js/recorder.js`: the bowler recorder
- `assets/player.glb`: player model (three.js example model, Mixamo rig), dressed in team kit by the game

The camera video never leaves the device that films you and is never stored.
