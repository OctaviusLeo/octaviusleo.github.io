/* pov.js: the first-person view of a visitor robot in Nel's room (pass 2, 2026-12-05).
 *
 * The page draws a plain copy of the room itself with raw WebGL 1. No library, no external request, no cookie,
 * no storage. Unity renders nothing extra: the positions arrive from the relay as "state" messages.
 *
 * API (one global, window.NelPov):
 *   init(canvas)    -> true when WebGL started; false when it is missing (the page then stays joystick-only).
 *   setMe(n, hue)   -> the viewer's own robot number (1..20) and hue (0..1), from the relay's "joined" message.
 *   onState(msg)    -> feed one parsed {"t":"state",...} message. Returns false when the message was not usable.
 *                      Every field is checked; a broken message never throws and never moves anything out of the room.
 *   setStick(x, y)  -> the raw stick (x right, y up, -1..1). x turns the view, y moves forward or back.
 *                      Returns the WORLD vector {x, y} for {"t":"stick","x":..,"y":..} (x = world +X, y = world +Z).
 *   getStick()      -> the same world vector again, for the yaw of this moment (call it at each send).
 *   start(), stop() -> start and stop drawing. While stopped there is no timer, no frame and no listener work.
 *   debug()         -> {running, frames, x, z, yaw, others, nel, glLost, frameMs, robots:[{n, wheel, lean}]} for tests.
 *   SHOW_NUMBERS    -> true: the number badge above each other robot (the shared contract, section 3).
 *
 * World frame, as in Unity: metres, y up, the room is x -4..4 and z -4..4 and 3 m high. A yaw is in degrees,
 * 0 = facing +z, positive = clockwise seen from above, so forward = (sin yaw, cos yaw).
 */
(function () {
  "use strict";

  var SHOW_NUMBERS = true;

  // ---- the room -------------------------------------------------------------------------------------------------
  // Copied by hand on 2026-12-05 from the Unity source of C:\dev\ai-box-stream (main, 13898cb):
  //   unity/Assets/AIBox/Scripts/World/BoxLayout.cs   (room size, SeatCenter and SeatSize, the Furniture table)
  //   unity/Assets/AIBox/Editor/Setup.cs              (BuildBox lines 85-97: floor, walls, ceiling; Window, ChatScreenPanel)
  //   unity/Assets/AIBox/Editor/Setup.Room.cs         (the baseboards)
  //   tools/room_assets/build_props.py                (the rug: a disc of radius 1.30)
  // When the layout changes there, copy the numbers here again. Each row: centre x,y,z, size x,y,z, yaw in degrees,
  // colour r,g,b (0..1), and 1 for "unlit" (drawn at its own colour: the sky, the screen).
  // A furniture row is the prop's collider box (Position + BoxCenter, BoxSize), not its model. Colours of the
  // furniture are stand-ins chosen here; the room's colours are Unity's material colours.
  var WALL = [0.34, 0.31, 0.40], FLOOR = [0.43, 0.30, 0.23], FRAME = [0.26, 0.22, 0.20], BOARD = [0.36, 0.33, 0.45];
  var ROOM_BOXES = [
    // name,            cx,    cy,    cz,     sx,   sy,   sz,   yaw, colour,              unlit
    ["Floor",           0,    -0.1,   0,      8.4,  0.2,  8.4,  0,   FLOOR,               0],
    ["WallSouth",       0,     1.5,  -4.1,    8.4,  3,    0.2,  0,   WALL,                0],
    ["WallEast",        4.1,   1.5,   0,      0.2,  3,    8.4,  0,   WALL,                0],
    ["WallWest",       -4.1,   1.5,   0,      0.2,  3,    8.4,  0,   WALL,                0],
    // The north wall in four pieces around the window opening (x -3.0 to -1.4, y 1.0 to 2.3).
    ["WallNorthLeft",  -3.6,   1.5,   4.1,    1.2,  3,    0.2,  0,   WALL,                0],
    ["WallNorthRight",  1.4,   1.5,   4.1,    5.6,  3,    0.2,  0,   WALL,                0],
    ["WallNorthBelow", -2.2,   0.5,   4.1,    1.6,  1,    0.2,  0,   WALL,                0],
    ["WallNorthAbove", -2.2,   2.65,  4.1,    1.6,  0.7,  0.2,  0,   WALL,                0],
    ["Ceiling",         0,     3.1,   0,      8.4,  0.2,  8.4,  0,   WALL,                0],
    ["BaseboardNorth",  0,     0.06,  3.98,   8,    0.12, 0.04, 0,   BOARD,               0],
    ["BaseboardEast",   3.98,  0.06,  0,      0.04, 0.12, 8,    0,   BOARD,               0],
    ["BaseboardWest",  -3.98,  0.06,  0,      0.04, 0.12, 8,    0,   BOARD,               0],
    // The window: frame, mullion, and the sky behind the opening (Unity: a 9 x 5 quad at z 6.5).
    ["FrameLeft",      -3.0,   1.65,  4.0,    0.06, 1.36, 0.08, 0,   FRAME,               0],
    ["FrameRight",     -1.4,   1.65,  4.0,    0.06, 1.36, 0.08, 0,   FRAME,               0],
    ["FrameTop",       -2.2,   2.3,   4.0,    1.66, 0.06, 0.08, 0,   FRAME,               0],
    ["FrameBottom",    -2.2,   1.0,   4.0,    1.66, 0.06, 0.08, 0,   FRAME,               0],
    ["Mullion",        -2.2,   1.65,  4.0,    0.04, 1.3,  0.04, 0,   FRAME,               0],
    ["Sky",            -2.2,   1.7,   6.5,    9,    5,    0.02, 0,   [0.22, 0.33, 0.68],  1],
    // The Chat Screen on the east wall.
    ["ChatScreenBezel", 3.985, 1.65,  1.6,    0.03, 1.1,  1.9,  0,   FRAME,               0],
    ["ChatScreen",      3.96,  1.65,  1.6,    0.03, 1.0,  1.8,  0,   [0.10, 0.14, 0.22],  1],
    // The furniture (BoxLayout.SeatCenter/SeatSize and BoxLayout.Furniture).
    ["WindowSeat",     -2.2,   0.215, 3.725,  1.7,  0.43, 0.55, 0,   [0.45, 0.43, 0.47],  0],
    ["Desk",            0.4,   0.375, 3.65,   1.5,  0.75, 0.7,  180, [0.55, 0.42, 0.30],  0],
    ["Chair",           0.45,  0.45,  3.0,    0.45, 0.9,  0.45, 12,  [0.30, 0.45, 0.50],  0],
    ["FloorLamp",       1.6,   0.85,  3.7,    0.3,  1.7,  0.3,  0,   [0.95, 0.78, 0.50],  1],
    ["Bookshelf",       3.05,  1.0,   3.825,  0.9,  2.0,  0.35, 180, [0.40, 0.28, 0.20],  0],
    // Stand-ins for the props without a collider: the posters above the desk (size is a guess).
    ["Posters",         0.4,   1.95,  3.99,   1.2,  0.7,  0.02, 0,   [0.75, 0.71, 0.68],  0]
  ];
  var RUG = { x: 0.3, z: 0.5, r: 1.30, y: 0.012, color: [0.66, 0.70, 0.74] }; // Furniture "Rug"; colour a9b3bd

  // ---- the visitor robot (the shared contract, section 1) -------------------------------------------------------
  // Metres, origin on the floor under the wheel, +z forward. BODY is the robot's hue: HSV(hue, 0.65, 0.95).
  var BODY = [-1, -1, -1];                       // a marker: the shader puts the robot's own colour here
  var RDARK = [0.06, 0.06, 0.08], RLIGHT = [0.92, 0.96, 1.0];
  var WHEEL_PIVOT = 0.09, LEAN_PIVOT = 0.175, WHEEL_R = 0.09;
  var LEAN_MAX_DEG = 10, LEAN_TAU_S = 0.15, ROBOT_SPEED = 1.2;   // VisitorMotion.Speed in Unity
  var BADGE_Y = 0.70, BADGE_SIZE = 0.24, BADGE_MIN_PX = 13;

  // ---- Nel: a figure of a few dozen primitives in her own colours and proportions ------------------------------
  // Read from the installed model on 2026-12-05 (qa/reference-passes/character-look/2026-12-03: model-contract.md
  // "Metres at rest", and the still installed-standing-round5.png): height 1.6, head bone 1.386, eyes 1.449,
  // shoulders 1.287, hips 0.908, knees 0.515, ankles 0.101. Long pale lavender hair with blue tips and a blue
  // headband; a black top with cyan lines and bare shoulders; long black sleeves that end in blue; a dark belt with
  // a white clasp; a grey skirt with a black hem; dark grey tights; black boots. Shapes and flat colours only.
  var N = {
    hair: [0.88, 0.87, 0.95], tip: [0.27, 0.52, 0.95], skin: [0.98, 0.85, 0.79], black: [0.09, 0.10, 0.12],
    cyan: [0.35, 0.86, 0.96], skirt: [0.37, 0.38, 0.42], tights: [0.25, 0.26, 0.30], belt: [0.20, 0.21, 0.24],
    white: [0.92, 0.93, 0.95], band: [0.32, 0.58, 0.93], eye: [0.30, 0.45, 0.78], mouth: [0.86, 0.45, 0.50]
  };

  var EYE_HEIGHT = 0.41;          // the camera, metres above the floor (the robot's head centre)
  var TURN_DEG_PER_S = 120;       // at full stick
  var ROOM_HALF = 4, MAX_OTHERS = 20;
  var NEAR = 0.04, FAR = 40, FOG = [0.20, 0.19, 0.26];

  // ---- state ----------------------------------------------------------------------------------------------------
  var canvas = null, gl = null, prog = null, labelProg = null, quadBuf = null, labelTex = null;
  var mesh = {};                 // name -> {buf, count}
  var running = false, raf = 0, lastFrame = 0, frames = 0, glLost = false, frameMs = 0;
  var myN = 0, yaw = 0, haveYaw = false, stick = { x: 0, y: 0 };
  var me = null, nel = null, others = {};     // tracks: {fx,fz,fr, tx,tz,tr, t0,dur} (from, to, start, length)
  var lastStateAt = 0;

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function fin(v) { return typeof v === "number" && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function wrapDeg(d) { d = d % 360; return d < 0 ? d + 360 : d; }
  function angDiff(a, b) { var d = (b - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; }

  function hsv2rgb(h, s, v) {    // same as Unity's Color.HSVToRGB(h, s, v)
    h = h - Math.floor(h);
    var i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6);
    var p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
  }

  // A track moves from where the thing is shown now to the new target over one message interval.
  function trackNow(tr, t) {
    var k = tr.dur > 0 ? clamp((t - tr.t0) / tr.dur, 0, 1) : 1;
    return { x: tr.fx + (tr.tx - tr.fx) * k, z: tr.fz + (tr.tz - tr.fz) * k, r: tr.fr + angDiff(tr.fr, tr.tr) * k };
  }
  function trackTo(tr, x, z, r, t, dur) {
    if (!tr) return { fx: x, fz: z, fr: r, tx: x, tz: z, tr: r, t0: t, dur: 0 };
    var c = trackNow(tr, t);
    // A jump of more than 2 m is a respawn, not a walk: do not slide through the room.
    var jump = Math.abs(x - c.x) > 2 || Math.abs(z - c.z) > 2;
    return { fx: jump ? x : c.x, fz: jump ? z : c.z, fr: jump ? r : c.r, tx: x, tz: z, tr: r, t0: t, dur: dur };
  }

  // ---- messages -------------------------------------------------------------------------------------------------
  function readPoint(o, needYaw) {
    if (!o || typeof o !== "object" || !fin(o.x) || !fin(o.z)) return null;
    if (needYaw && !fin(o.ry)) return null;
    return { x: clamp(o.x, -ROOM_HALF, ROOM_HALF), z: clamp(o.z, -ROOM_HALF, ROOM_HALF), r: needYaw ? wrapDeg(o.ry) : 0 };
  }

  function onState(msg) {
    try {
      if (!msg || typeof msg !== "object" || msg.t !== "state") return false;
      var t = now();
      var dur = lastStateAt ? clamp(t - lastStateAt, 50, 250) : 100;
      lastStateAt = t;

      var m = readPoint(msg.me, false);
      if (m) me = trackTo(me, m.x, m.z, 0, t, dur);

      var n = readPoint(msg.nel, true);
      nel = n ? trackTo(nel, n.x, n.z, n.r, t, dur) : null;

      var next = {};
      if (Array.isArray(msg.others)) {
        var count = Math.min(msg.others.length, MAX_OTHERS);
        for (var i = 0; i < count; i++) {
          var o = msg.others[i], p = readPoint(o, false);
          if (!p) continue;
          var num = o.n;
          if (!fin(num) || num !== Math.floor(num) || num < 1 || num > MAX_OTHERS) continue;
          if (num === myN || next[num]) continue;
          var r = fin(o.ry) ? wrapDeg(o.ry) : 0;
          var old = others[num];
          var tr = trackTo(old, p.x, p.z, r, t, dur);
          tr.n = num;
          tr.rgb = hsv2rgb(fin(o.hue) ? clamp(o.hue, 0, 1) : 0, 0.65, 0.95);
          // The wheel and the lean live on across messages; a new robot starts upright with its wheel at 0.
          tr.wheel = old ? old.wheel : 0;
          tr.lean = old ? old.lean : 0;
          tr.lx = old ? old.lx : p.x;
          tr.lz = old ? old.lz : p.z;
          next[num] = tr;
        }
      }
      others = next;

      // The first view looks at Nel when she is there, else north (the way the stream's camera looks).
      if (!haveYaw && me) {
        haveYaw = true;
        if (nel && (Math.abs(nel.tx - me.tx) > 0.01 || Math.abs(nel.tz - me.tz) > 0.01))
          yaw = wrapDeg(Math.atan2(nel.tx - me.tx, nel.tz - me.tz) * 180 / Math.PI);
      }
      return !!m;
    } catch (e) {
      return false;
    }
  }

  function setMe(n, hue) {
    myN = (fin(n) && n === Math.floor(n) && n >= 1 && n <= MAX_OTHERS) ? n : 0;
    if (myN && others[myN]) delete others[myN];
    void hue; // the own robot is not drawn in first person; the page shows the hue on the knob
  }

  function worldStick() {
    var f = stick.y, a = yaw * Math.PI / 180;
    return { x: Math.sin(a) * f, y: Math.cos(a) * f };
  }
  function setStick(x, y) {
    x = fin(x) ? x : 0; y = fin(y) ? y : 0;
    stick = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
    return worldStick();
  }

  // The wheel turns with the distance rolled (angle = distance / 0.09 m) and the upper body leans forward with the
  // speed (10 degrees at full speed, smoothed over 0.15 s). dt in seconds; p is where the robot is drawn now.
  function animateRobot(o, p, dt) {
    var dx = p.x - o.lx, dz = p.z - o.lz;
    o.lx = p.x; o.lz = p.z;
    var d = Math.sqrt(dx * dx + dz * dz);
    if (d > 0.5 || !(dt > 0)) return;           // a respawn or the first frame: no roll
    var a = p.r * Math.PI / 180;
    var along = dx * Math.sin(a) + dz * Math.cos(a);
    o.wheel = (o.wheel + along / WHEEL_R) % (Math.PI * 2);
    var target = LEAN_MAX_DEG * Math.min(d / dt / ROBOT_SPEED, 1) * (along < 0 ? -1 : 1);
    o.lean += (target - o.lean) * (1 - Math.exp(-dt / LEAN_TAU_S));
  }

  // ---- geometry -------------------------------------------------------------------------------------------------
  // Vertices are [x,y,z, nx,ny,nz, r,g,b]; a normal of zero means "unlit" (drawn at its own colour).
  function vert(out, p, n, rgb, unlit) {
    out.push(p[0], p[1], p[2]);
    if (unlit) out.push(0, 0, 0); else out.push(n[0], n[1], n[2]);
    out.push(rgb[0], rgb[1], rgb[2]);
  }
  var FACES = [   // normal, then the four corners (signs) of the face
    [[0, 0, 1],  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    [[0, 0, -1], [1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
    [[1, 0, 0],  [1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
    [[-1, 0, 0], [-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
    [[0, 1, 0],  [-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
    [[0, -1, 0], [-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]
  ];
  function pushBox(out, cx, cy, cz, sx, sy, sz, yawDeg, rgb, unlit) {
    var a = yawDeg * Math.PI / 180, s = Math.sin(a), c = Math.cos(a), idx = [1, 2, 3, 1, 3, 4];
    for (var f = 0; f < 6; f++) {
      var nrm = FACES[f][0];
      var n = [nrm[0] * c + nrm[2] * s, nrm[1], -nrm[0] * s + nrm[2] * c];
      for (var k = 0; k < 6; k++) {
        var v = FACES[f][idx[k]];
        var lx = v[0] * sx / 2, ly = v[1] * sy / 2, lz = v[2] * sz / 2;
        vert(out, [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c], n, rgb, unlit);
      }
    }
  }
  // An ellipsoid: centre, full size on x, y, z.
  function pushEllipsoid(out, cx, cy, cz, sx, sy, sz, rgb, unlit, seg, rings) {
    seg = seg || 12; rings = rings || 8;
    var a = sx / 2, b = sy / 2, c = sz / 2;
    function pt(i, j) {
      var th = j / rings * Math.PI, ph = i / seg * Math.PI * 2;
      var ux = Math.sin(th) * Math.sin(ph), uy = Math.cos(th), uz = Math.sin(th) * Math.cos(ph);
      var n = [ux / a, uy / b, uz / c], l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
      return { p: [cx + ux * a, cy + uy * b, cz + uz * c], n: [n[0] / l, n[1] / l, n[2] / l] };
    }
    for (var j = 0; j < rings; j++) {
      for (var i = 0; i < seg; i++) {
        var p00 = pt(i, j), p10 = pt(i + 1, j), p01 = pt(i, j + 1), p11 = pt(i + 1, j + 1);
        if (j > 0) { vert(out, p00.p, p00.n, rgb, unlit); vert(out, p01.p, p01.n, rgb, unlit); vert(out, p10.p, p10.n, rgb, unlit); }
        if (j < rings - 1) { vert(out, p10.p, p10.n, rgb, unlit); vert(out, p01.p, p01.n, rgb, unlit); vert(out, p11.p, p11.n, rgb, unlit); }
      }
    }
  }
  // A tube (a cone frustum, closed at both ends) from point p0 with radius r0 to point p1 with radius r1.
  // A radius may be [across, depth] for a flattened tube (across = the x side when the tube is upright).
  function pushTube(out, p0, p1, r0, r1, rgb, unlit, seg) {
    seg = seg || 10;
    var ax = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    var len = Math.sqrt(ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2]) || 1;
    var w = [ax[0] / len, ax[1] / len, ax[2] / len];
    var ref = Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    var v = [w[1] * ref[2] - w[2] * ref[1], w[2] * ref[0] - w[0] * ref[2], w[0] * ref[1] - w[1] * ref[0]];
    var vl = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); v = [v[0] / vl, v[1] / vl, v[2] / vl];
    var u = [v[1] * w[2] - v[2] * w[1], v[2] * w[0] - v[0] * w[2], v[0] * w[1] - v[1] * w[0]];
    function rad(r) { return typeof r === "number" ? [r, r] : r; }
    var R0 = rad(r0), R1 = rad(r1);
    function ring(p, R, i) {
      var t = i / seg * Math.PI * 2, cu = Math.cos(t) * R[0], cv = Math.sin(t) * R[1];
      return [p[0] + u[0] * cu + v[0] * cv, p[1] + u[1] * cu + v[1] * cv, p[2] + u[2] * cu + v[2] * cv];
    }
    function nrm(i) {
      var t = i / seg * Math.PI * 2, nu = Math.cos(t) / ((R0[0] + R1[0]) / 2), nv = Math.sin(t) / ((R0[1] + R1[1]) / 2);
      var n = [u[0] * nu + v[0] * nv, u[1] * nu + v[1] * nv, u[2] * nu + v[2] * nv];
      var l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
      return [n[0] / l, n[1] / l, n[2] / l];
    }
    var back = [-w[0], -w[1], -w[2]];
    for (var i = 0; i < seg; i++) {
      var a0 = ring(p0, R0, i), a1 = ring(p0, R0, i + 1), b0 = ring(p1, R1, i), b1 = ring(p1, R1, i + 1);
      var n0 = nrm(i), n1 = nrm(i + 1);
      vert(out, a0, n0, rgb, unlit); vert(out, a1, n1, rgb, unlit); vert(out, b0, n0, rgb, unlit);
      vert(out, a1, n1, rgb, unlit); vert(out, b1, n1, rgb, unlit); vert(out, b0, n0, rgb, unlit);
      vert(out, p0, back, rgb, unlit); vert(out, a1, back, rgb, unlit); vert(out, a0, back, rgb, unlit);
      vert(out, p1, w, rgb, unlit); vert(out, b0, w, rgb, unlit); vert(out, b1, w, rgb, unlit);
    }
  }

  function buildRoom() {
    var out = [], i;
    for (i = 0; i < ROOM_BOXES.length; i++) {
      var b = ROOM_BOXES[i];
      pushBox(out, b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9]);
    }
    var seg = 24;  // the rug: a flat disc just above the floor
    for (i = 0; i < seg; i++) {
      var a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      var pts = [[0, 0], [Math.cos(a0), Math.sin(a0)], [Math.cos(a1), Math.sin(a1)]];
      for (var k = 0; k < 3; k++)
        out.push(RUG.x + pts[k][0] * RUG.r, RUG.y, RUG.z + pts[k][1] * RUG.r, 0, 1, 0, RUG.color[0], RUG.color[1], RUG.color[2]);
    }
    return out;
  }

  // The robot in three groups, each relative to the point it turns about. Rows follow the contract's table.
  function buildRobotWheel() {   // pivot (0, 0.09, 0); turns about x
    var out = [];
    pushEllipsoid(out, 0, 0, 0, 0.09, 0.18, 0.18, RDARK, 0, 14, 10);                    // 1 wheel
    for (var s = -1; s <= 1; s += 2) {
      pushTube(out, [s * 0.04, 0, 0], [s * 0.06, 0, 0], 0.05, 0.05, BODY, 0, 12);         // 2 hub
      pushBox(out, s * 0.062, 0, 0, 0.006, 0.13, 0.025, 0, RLIGHT, 1);                     // 3 spoke
    }
    return out;
  }
  function buildRobotHip() {     // fixed
    var out = [];
    pushBox(out, 0, 0.175, 0, 0.13, 0.05, 0.10, 0, RDARK, 0);                               // 4 hip
    return out;
  }
  function buildRobotUpper() {   // pivot (0, 0.175, 0); leans about x
    var out = [], y0 = LEAN_PIVOT;
    pushEllipsoid(out, 0, 0.27 - y0, 0, 0.22, 0.20, 0.19, BODY, 0, 16, 10);                      // 5 body
    pushEllipsoid(out, 0, 0.41 - y0, 0, 0.20, 0.14, 0.17, BODY, 0, 16, 10);                      // 6 head
    pushEllipsoid(out, 0, 0.41 - y0, 0.045, 0.16, 0.075, 0.10, RDARK, 0);                   // 7 visor
    pushEllipsoid(out, -0.036, 0.413 - y0, 0.088, 0.03, 0.03, 0.03, RLIGHT, 1, 8, 6);       // 8 eyes
    pushEllipsoid(out, 0.036, 0.413 - y0, 0.088, 0.03, 0.03, 0.03, RLIGHT, 1, 8, 6);
    pushTube(out, [0, 0.47 - y0, -0.02], [0, 0.53 - y0, -0.02], 0.006, 0.006, RDARK, 0, 6); // 9 antenna stem
    pushEllipsoid(out, 0, 0.54 - y0, -0.02, 0.035, 0.035, 0.035, BODY, 0, 8, 6);            // 10 antenna tip
    return out;
  }

  function buildNel() {
    var out = [], s;
    for (s = -1; s <= 1; s += 2) {
      var x = s * 0.085;
      pushEllipsoid(out, x, 0.055, 0.03, 0.095, 0.11, 0.18, N.black, 0);                    // boot foot
      pushTube(out, [x, 0.06, 0], [x, 0.30, 0], 0.052, 0.050, N.black, 0);                   // boot shaft
      pushTube(out, [x, 0.29, 0], [s * 0.09, 0.515, 0], 0.044, 0.052, N.tights, 0);          // lower leg
      pushTube(out, [s * 0.09, 0.515, 0], [s * 0.095, 0.86, 0], 0.054, 0.072, N.tights, 0);  // upper leg
    }
    pushTube(out, [0, 0.935, 0], [0, 0.66, 0], [0.15, 0.13], [0.25, 0.21], N.skirt, 0, 14); // skirt
    pushTube(out, [0, 0.665, 0], [0, 0.625, 0], [0.25, 0.21], [0.258, 0.218], N.black, 0, 14); // hem band
    pushTube(out, [0, 1.005, 0], [0, 0.925, 0], [0.13, 0.105], [0.15, 0.125], N.belt, 0, 14); // belt
    pushBox(out, 0, 0.965, 0.125, 0.075, 0.035, 0.012, 0, N.white, 1);                     // clasp
    pushEllipsoid(out, 0, 1.10, 0, 0.24, 0.30, 0.17, N.black, 0);                            // waist
    pushEllipsoid(out, 0, 1.215, 0.004, 0.29, 0.19, 0.19, N.black, 0);                       // chest
    pushBox(out, 0, 1.16, 0.088, 0.010, 0.17, 0.006, 0, N.cyan, 1);                          // cyan lines
    pushBox(out, -0.055, 1.255, 0.084, 0.09, 0.009, 0.006, -12, N.cyan, 1);
    pushBox(out, 0.055, 1.255, 0.084, 0.09, 0.009, 0.006, 12, N.cyan, 1);
    pushTube(out, [0, 1.29, 0], [0, 1.385, 0.005], 0.034, 0.032, N.skin, 0);                 // neck
    for (s = -1; s <= 1; s += 2) {
      pushEllipsoid(out, s * 0.165, 1.272, 0, 0.10, 0.075, 0.095, N.skin, 0);               // bare shoulder
      pushTube(out, [s * 0.195, 1.27, 0], [s * 0.212, 1.12, 0], 0.037, 0.035, N.skin, 0);   // upper arm
      pushTube(out, [s * 0.205, 1.16, 0], [s * 0.232, 0.86, 0.012], 0.045, 0.062, N.black, 0); // sleeve
      pushTube(out, [s * 0.232, 0.865, 0.012], [s * 0.238, 0.80, 0.012], 0.062, 0.068, N.tip, 1); // blue sleeve end
      pushEllipsoid(out, s * 0.236, 0.77, 0.018, 0.048, 0.08, 0.06, N.skin, 0);             // hand
    }
    pushEllipsoid(out, 0, 1.46, 0.004, 0.19, 0.22, 0.20, N.skin, 0, 14, 10);                 // head
    pushEllipsoid(out, -0.042, 1.452, 0.093, 0.046, 0.05, 0.02, N.eye, 0, 10, 6);           // eyes
    pushEllipsoid(out, 0.042, 1.452, 0.093, 0.046, 0.05, 0.02, N.eye, 0, 10, 6);
    pushEllipsoid(out, 0, 1.392, 0.098, 0.022, 0.012, 0.01, N.mouth, 0, 8, 4);              // mouth
    pushEllipsoid(out, 0, 1.505, -0.018, 0.226, 0.205, 0.226, N.hair, 0, 14, 10);           // hair cap
    pushEllipsoid(out, 0, 1.532, 0.074, 0.19, 0.075, 0.065, N.hair, 0, 12, 8);              // fringe
    pushTube(out, [0, 1.50, -0.06], [0, 0.93, -0.105], [0.125, 0.07], [0.175, 0.05], N.hair, 0, 14); // back hair
    pushTube(out, [0, 0.935, -0.105], [0, 0.85, -0.11], [0.175, 0.05], [0.16, 0.04], N.tip, 0, 14);   // blue tips
    for (s = -1; s <= 1; s += 2) {
      pushTube(out, [s * 0.10, 1.47, 0.04], [s * 0.128, 0.99, 0.045], [0.028, 0.02], [0.036, 0.02], N.hair, 0, 8); // side lock
      pushTube(out, [s * 0.128, 0.995, 0.045], [s * 0.132, 0.91, 0.045], [0.036, 0.02], [0.03, 0.018], N.tip, 0, 8);
      pushTube(out, [s * 0.112, 1.50, 0.0], [s * 0.07, 1.592, 0.0], 0.011, 0.011, N.band, 0, 6); // headband side
      pushEllipsoid(out, s * 0.117, 1.50, 0.0, 0.035, 0.035, 0.035, N.band, 0, 8, 6);      // ornament
    }
    pushTube(out, [-0.07, 1.592, 0.0], [0.07, 1.592, 0.0], 0.011, 0.011, N.band, 0, 6);    // headband top
    return out;
  }

  // ---- WebGL ----------------------------------------------------------------------------------------------------
  // The camera only yaws, so the view and the projection are written out in the shader: no view matrix.
  // Unity's frame is left-handed (x right, y up, z forward); view depth = distance along the forward vector.
  var VS_COMMON =
    "uniform vec3 uEye; uniform vec2 uCam; uniform vec4 uProj;\n" +   // uCam = (sin yaw, cos yaw)
    "vec4 project(vec3 w) {\n" +
    "  vec3 d = w - uEye;\n" +
    "  float xv = d.x * uCam.y - d.z * uCam.x;\n" +
    "  float zv = d.x * uCam.x + d.z * uCam.y;\n" +
    "  return vec4(xv * uProj.x, d.y * uProj.y, zv * uProj.z + uProj.w, zv);\n" +
    "}\n";
  var VS =
    "attribute vec3 aPos; attribute vec3 aNrm; attribute vec3 aCol;\n" +
    "uniform vec3 uPos; uniform mat3 uRot; uniform vec3 uBody;\n" +   // a model: a rotation, then a move
    VS_COMMON +
    "varying vec3 vCol; varying float vDist;\n" +
    "void main() {\n" +
    "  vec3 w = uPos + uRot * aPos;\n" +
    "  vec3 n = uRot * aNrm;\n" +
    "  vec3 c = aCol.r < 0.0 ? uBody : aCol;\n" +
    "  float lit = 1.0;\n" +
    "  if (dot(n, n) > 0.25) {\n" +
    "    float h = 0.5 + 0.5 * dot(normalize(n), normalize(vec3(0.35, 0.80, -0.50)));\n" +
    "    lit = 0.50 + 0.75 * h;\n" +
    "  }\n" +
    "  vCol = c * lit;\n" +
    "  vDist = length(w - uEye);\n" +
    "  gl_Position = project(w);\n" +
    "}\n";
  var FS =
    "precision mediump float;\n" +
    "uniform vec3 uFog; varying vec3 vCol; varying float vDist;\n" +
    "void main() {\n" +
    "  float f = clamp(vDist / 16.0, 0.0, 0.45);\n" +
    "  gl_FragColor = vec4(mix(vCol, uFog, f), 1.0);\n" +
    "}\n";
  // A badge faces the camera. Far away it keeps at least uMin metres per metre of distance (a minimum size on screen).
  var LABEL_VS =
    "attribute vec2 aCorner;\n" +
    "uniform vec3 uPos; uniform float uSize; uniform float uMin; uniform vec2 uCell;\n" +
    VS_COMMON +
    "varying vec2 vUv;\n" +
    "void main() {\n" +
    "  float s = max(uSize, length(uPos - uEye) * uMin);\n" +
    "  vec3 w = uPos + vec3(uCam.y, 0.0, -uCam.x) * (aCorner.x * s) + vec3(0.0, (aCorner.y - 0.5) * s, 0.0);\n" +
    "  vUv = (uCell + vec2(aCorner.x + 0.5, 1.0 - aCorner.y)) * vec2(0.125, 0.25);\n" +
    "  gl_Position = project(w);\n" +
    "}\n";
  var LABEL_FS =
    "precision mediump float;\n" +
    "uniform sampler2D uTex; varying vec2 vUv;\n" +
    "void main() {\n" +
    "  vec4 c = texture2D(uTex, vUv);\n" +
    "  if (c.a < 0.04) discard;\n" +
    "  gl_FragColor = c;\n" +
    "}\n";

  function compile(vs, fs) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("pov shader: " + gl.getShaderInfoLog(s));
      return s;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("pov link: " + gl.getProgramInfoLog(p));
    var info = { p: p, u: {}, a: {} };
    var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS), i;
    for (i = 0; i < n; i++) { var u = gl.getActiveUniform(p, i); info.u[u.name] = gl.getUniformLocation(p, u.name); }
    n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (i = 0; i < n; i++) { var a = gl.getActiveAttrib(p, i); info.a[a.name] = gl.getAttribLocation(p, a.name); }
    return info;
  }

  // The badges 1..20 on one 512 x 256 texture: 8 columns, 4 rows, 64 px cells; a round dark badge, white digits.
  function buildLabels() {
    var c = document.createElement("canvas");
    c.width = 512; c.height = 256;
    var g = c.getContext("2d");
    if (!g) return null;
    g.textAlign = "center"; g.textBaseline = "middle";
    for (var n = 1; n <= MAX_OTHERS; n++) {
      var x = ((n - 1) % 8) * 64 + 32, y = Math.floor((n - 1) / 8) * 64 + 32;
      g.beginPath(); g.arc(x, y, 29, 0, Math.PI * 2);
      g.fillStyle = "rgba(16,17,22,0.92)"; g.fill();
      g.lineWidth = 2.5; g.strokeStyle = "rgba(255,255,255,0.55)"; g.stroke();
      g.font = "bold " + (n < 10 ? 38 : 32) + "px system-ui, sans-serif";
      g.fillStyle = "#ffffff"; g.fillText(String(n), x, y + 2);
    }
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function upload(name, data) {
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    mesh[name] = { buf: buf, count: data.length / 9 };
  }

  function buildGl() {
    prog = compile(VS, FS);
    upload("room", buildRoom());
    upload("nel", buildNel());
    upload("wheel", buildRobotWheel());
    upload("hip", buildRobotHip());
    upload("upper", buildRobotUpper());
    // The badges are an extra: when they fail, the view still runs without numbers.
    labelProg = null; labelTex = null;
    if (SHOW_NUMBERS) {
      try {
        var lp = compile(LABEL_VS, LABEL_FS);
        quadBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 0, 0.5, 1, -0.5, 1]), gl.STATIC_DRAW);
        labelTex = buildLabels();
        if (labelTex) labelProg = lp;
      } catch (e) { labelProg = null; }
    }
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);     // both sides are drawn, so the winding does not matter
    gl.clearColor(FOG[0], FOG[1], FOG[2], 1);
  }

  function init(c) {
    try {
      if (!c || !c.getContext) return false;
      var opts = { alpha: false, antialias: true, powerPreference: "low-power" };
      var g = c.getContext("webgl", opts) || c.getContext("experimental-webgl", opts);
      if (!g) return false;
      canvas = c; gl = g; glLost = false;
      buildGl();
      c.addEventListener("webglcontextlost", function (e) { e.preventDefault(); glLost = true; }, false);
      c.addEventListener("webglcontextrestored", function () {
        try { buildGl(); glLost = false; } catch (e) { glLost = true; }
      }, false);
      return true;
    } catch (e) {
      gl = null; canvas = null;
      return false;
    }
  }

  // ---- drawing --------------------------------------------------------------------------------------------------
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    return gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight);
  }

  var proj = { fx: 1, fy: 1 };
  function setCamera(p, eye, sy, cy, aspect) {
    // 62 degrees up and down on a wide canvas; on a tall one keep 80 degrees left to right instead.
    var fy = 1 / Math.tan(62 * Math.PI / 360), fx = fy / aspect, minFx = 1 / Math.tan(80 * Math.PI / 360);
    if (fx > minFx) { fx = minFx; fy = fx * aspect; }
    proj.fx = fx; proj.fy = fy;
    gl.uniform3f(p.u.uEye, eye.x, EYE_HEIGHT, eye.z);
    gl.uniform2f(p.u.uCam, sy, cy);
    gl.uniform4f(p.u.uProj, fx, fy, (FAR + NEAR) / (FAR - NEAR), -2 * FAR * NEAR / (FAR - NEAR));
  }

  // The model rotation: the yaw (about y), then a pitch (about x, positive tips the top towards +z). Column-major.
  var rot = new Float32Array(9);
  function setModel(x, y, z, yawDeg, pitchRad) {
    var a = yawDeg * Math.PI / 180, sy = Math.sin(a), cy = Math.cos(a), sx = Math.sin(pitchRad), cx = Math.cos(pitchRad);
    rot[0] = cy;      rot[1] = 0;   rot[2] = -sy;
    rot[3] = sy * sx; rot[4] = cx;  rot[5] = cy * sx;
    rot[6] = sy * cx; rot[7] = -sx; rot[8] = cy * cx;
    gl.uniformMatrix3fv(prog.u.uRot, false, rot);
    gl.uniform3f(prog.u.uPos, x, y, z);
  }
  function bindMesh(m) {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
    gl.vertexAttribPointer(prog.a.aPos, 3, gl.FLOAT, false, 36, 0);
    gl.vertexAttribPointer(prog.a.aNrm, 3, gl.FLOAT, false, 36, 12);
    gl.vertexAttribPointer(prog.a.aCol, 3, gl.FLOAT, false, 36, 24);
  }

  function frame(t) {
    raf = 0;
    if (!running) return;
    raf = requestAnimationFrame(frame);
    var dt = lastFrame ? Math.min((t - lastFrame) / 1000, 0.1) : 0;
    lastFrame = t;
    yaw = wrapDeg(yaw + stick.x * TURN_DEG_PER_S * dt);
    var tn = now(), k, o, p;

    // The other robots roll and lean even when the picture cannot be drawn, so they never jump on a restore.
    var shown = [];
    for (k in others) {
      if (!Object.prototype.hasOwnProperty.call(others, k)) continue;
      o = others[k];
      p = trackNow(o, tn);
      animateRobot(o, p, dt);
      shown.push([p, o]);
    }
    if (glLost || !gl) return;

    var t0 = now();
    var eye = me ? trackNow(me, tn) : { x: 0.2, z: -3.4 };
    var a = yaw * Math.PI / 180, sy = Math.sin(a), cy = Math.cos(a);
    var aspect = resize();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(prog.p);
    setCamera(prog, eye, sy, cy, aspect);
    gl.uniform3f(prog.u.uFog, FOG[0], FOG[1], FOG[2]);
    gl.enableVertexAttribArray(prog.a.aPos);
    gl.enableVertexAttribArray(prog.a.aNrm);
    gl.enableVertexAttribArray(prog.a.aCol);

    bindMesh(mesh.room);       // one draw for the room
    setModel(0, 0, 0, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.room.count);

    if (nel) {                 // one draw for Nel
      p = trackNow(nel, tn);
      bindMesh(mesh.nel);
      setModel(p.x, 0, p.z, p.r, 0);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.nel.count);
    }

    // three draws per robot: the wheel group, the hip, the upper group
    var i, parts = [["wheel", WHEEL_PIVOT, 0], ["hip", 0, -1], ["upper", LEAN_PIVOT, 1]];
    for (var g = 0; g < parts.length; g++) {
      var m = mesh[parts[g][0]];
      bindMesh(m);
      for (i = 0; i < shown.length; i++) {
        p = shown[i][0]; o = shown[i][1];
        var pitch = parts[g][2] === 0 ? o.wheel : (parts[g][2] === 1 ? o.lean * Math.PI / 180 : 0);
        gl.uniform3f(prog.u.uBody, o.rgb[0], o.rgb[1], o.rgb[2]);
        setModel(p.x, parts[g][1], p.z, p.r, pitch);
        gl.drawArrays(gl.TRIANGLES, 0, m.count);
      }
    }

    // the number badges above the other robots
    if (labelProg && shown.length) {
      gl.disableVertexAttribArray(prog.a.aPos);
      gl.disableVertexAttribArray(prog.a.aNrm);
      gl.disableVertexAttribArray(prog.a.aCol);
      gl.useProgram(labelProg.p);
      setCamera(labelProg, eye, sy, cy, aspect);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(labelProg.a.aCorner);
      gl.vertexAttribPointer(labelProg.a.aCorner, 2, gl.FLOAT, false, 8, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, labelTex);
      gl.uniform1i(labelProg.u.uTex, 0);
      gl.uniform1f(labelProg.u.uSize, BADGE_SIZE);
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      gl.uniform1f(labelProg.u.uMin, 2 * BADGE_MIN_PX * dpr / (proj.fx * Math.max(1, gl.drawingBufferWidth)));
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (i = 0; i < shown.length; i++) {
        var n = shown[i][1].n - 1;
        gl.uniform3f(labelProg.u.uPos, shown[i][0].x, BADGE_Y, shown[i][0].z);
        gl.uniform2f(labelProg.u.uCell, n % 8, Math.floor(n / 8));
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.disable(gl.BLEND);
      gl.disableVertexAttribArray(labelProg.a.aCorner);
    }
    // the script's own cost of one frame, smoothed (the GPU's share is not in it)
    var ms = now() - t0;
    frameMs = frameMs ? frameMs * 0.95 + ms * 0.05 : ms;
    frames++;
  }

  function start() {
    if (!gl || running) return;
    running = true; lastFrame = 0;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    haveYaw = false;   // the next join (an idle rejoin, a Unity restart) looks at Nel again
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  function debug() {
    var p = me ? trackNow(me, now()) : null, count = 0, k, robots = [];
    for (k in others) if (Object.prototype.hasOwnProperty.call(others, k)) {
      count++;
      robots.push({ n: others[k].n, wheel: others[k].wheel, lean: others[k].lean });
    }
    return { running: running, frames: frames, x: p ? p.x : null, z: p ? p.z : null, yaw: yaw,
             others: count, nel: !!nel, glLost: glLost, frameMs: frameMs, robots: robots };
  }

  window.NelPov = { init: init, setMe: setMe, onState: onState, setStick: setStick, getStick: worldStick,
                    start: start, stop: stop, debug: debug, SHOW_NUMBERS: SHOW_NUMBERS };
})();
