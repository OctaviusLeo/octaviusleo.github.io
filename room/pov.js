/* pov.js: the first-person view of a visitor robot in Nel's room (test build, 2026-12-05).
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
 *   debug()         -> {running, frames, x, z, yaw, others, nel, glLost} for tests.
 *
 * World frame, as in Unity: metres, y up, the room is x -4..4 and z -4..4 and 3 m high. A yaw is in degrees,
 * 0 = facing +z, positive = clockwise seen from above, so forward = (sin yaw, cos yaw).
 */
(function () {
  "use strict";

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

  // Nel's stand-in, about 1.55 m tall: boxes in her own frame (front = +z). centre x,y,z, size x,y,z, colour.
  var NEL_PARTS = [
    [0, 0.375, 0,     0.26, 0.75, 0.16, [0.36, 0.38, 0.62]],   // legs
    [0, 1.00,  0,     0.34, 0.50, 0.20, [0.96, 0.72, 0.80]],   // torso
    [0, 1.37,  0,     0.21, 0.24, 0.21, [0.98, 0.86, 0.78]],   // head
    [0, 1.42, -0.04,  0.25, 0.26, 0.21, [0.62, 0.46, 0.78]]    // hair, set back so her face shows where she looks
  ];
  // A visitor robot, as unity/Assets/AIBox/Scripts/Visitors/VisitorRobot.cs builds it (lane wt/visitors-unity,
  // read 2026-12-05; the eyes are boxes here). The last column: 1 = the robot's hue, 0 = dark.
  var ROBOT_PARTS = [
    [-0.06, 0.025, 0,     0.07, 0.05, 0.10, 0],
    [0.06,  0.025, 0,     0.07, 0.05, 0.10, 0],
    [0,     0.16,  0,     0.22, 0.22, 0.18, 1],
    [0,     0.34,  0,     0.17, 0.13, 0.15, 1],
    [-0.04, 0.35,  0.075, 0.035, 0.035, 0.02, 0],
    [0.04,  0.35,  0.075, 0.035, 0.035, 0.02, 0],
    [0,     0.44,  0,     0.015, 0.07, 0.015, 0]
  ];
  var DARK = [0.10, 0.11, 0.14];

  var EYE_HEIGHT = 0.36;          // the camera, metres above the floor (inside the robot's head)
  var TURN_DEG_PER_S = 120;       // at full stick
  var ROOM_HALF = 4, MAX_OTHERS = 20;
  var NEAR = 0.04, FAR = 40, FOG = [0.20, 0.19, 0.26];

  // ---- state ----------------------------------------------------------------------------------------------------
  var canvas = null, gl = null, prog = null, labelProg = null, roomBuf = null, roomCount = 0, cubeBuf = null;
  var quadBuf = null, labelTex = null, running = false, raf = 0, lastFrame = 0, frames = 0, glLost = false;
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
          var tr = trackTo(others[num], p.x, p.z, r, t, dur);
          tr.n = num;
          tr.rgb = hsv2rgb(fin(o.hue) ? clamp(o.hue, 0, 1) : 0, 0.65, 0.95);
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
    void hue; // the own robot is not drawn in first person; the page shows the hue as its swatch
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

  // ---- geometry -------------------------------------------------------------------------------------------------
  // One box as 36 vertices of [x,y,z, nx,ny,nz, r,g,b]; a normal of zero means "unlit".
  var FACES = [   // normal, then the four corners (signs) of the face
    [[0, 0, 1],  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    [[0, 0, -1], [1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
    [[1, 0, 0],  [1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
    [[-1, 0, 0], [-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
    [[0, 1, 0],  [-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
    [[0, -1, 0], [-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]
  ];
  function pushBox(out, cx, cy, cz, sx, sy, sz, yawDeg, rgb, unlit) {
    var a = yawDeg * Math.PI / 180, s = Math.sin(a), c = Math.cos(a);
    for (var f = 0; f < 6; f++) {
      var nrm = FACES[f][0], idx = [1, 2, 3, 1, 3, 4];
      for (var k = 0; k < 6; k++) {
        var v = FACES[f][idx[k]];
        var lx = v[0] * sx / 2, ly = v[1] * sy / 2, lz = v[2] * sz / 2;
        out.push(cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c);
        if (unlit) out.push(0, 0, 0);
        else out.push(nrm[0] * c + nrm[2] * s, nrm[1], -nrm[0] * s + nrm[2] * c);
        out.push(rgb[0], rgb[1], rgb[2]);
      }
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
    return new Float32Array(out);
  }
  function buildCube() {   // a unit cube with normals; its colour comes from a constant attribute
    var out = [];
    pushBox(out, 0, 0, 0, 1, 1, 1, 0, [1, 1, 1], 0);
    return new Float32Array(out);
  }

  // ---- WebGL ----------------------------------------------------------------------------------------------------
  // The camera only yaws, so the view and the projection are written out in the shader: no matrices.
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
    "uniform vec3 uPos; uniform vec2 uRot; uniform vec3 uScale;\n" +   // uRot = (sin, cos) of the model's yaw
    VS_COMMON +
    "varying vec3 vCol; varying float vDist;\n" +
    "void main() {\n" +
    "  vec3 l = aPos * uScale;\n" +
    "  vec3 w = uPos + vec3(l.x * uRot.y + l.z * uRot.x, l.y, -l.x * uRot.x + l.z * uRot.y);\n" +
    "  vec3 n = vec3(aNrm.x * uRot.y + aNrm.z * uRot.x, aNrm.y, -aNrm.x * uRot.x + aNrm.z * uRot.y);\n" +
    "  float lit = 1.0;\n" +
    "  if (dot(n, n) > 0.25) {\n" +
    "    float h = 0.5 + 0.5 * dot(normalize(n), normalize(vec3(0.35, 0.80, -0.50)));\n" +
    "    lit = 0.50 + 0.75 * h;\n" +
    "  }\n" +
    "  vCol = aCol * lit;\n" +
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
  var LABEL_VS =
    "attribute vec2 aCorner;\n" +
    "uniform vec3 uPos; uniform float uSize; uniform vec2 uCell;\n" +
    VS_COMMON +
    "varying vec2 vUv;\n" +
    "void main() {\n" +
    "  vec3 w = uPos + vec3(uCam.y, 0.0, -uCam.x) * (aCorner.x * uSize) + vec3(0.0, aCorner.y * uSize, 0.0);\n" +
    "  vUv = (uCell + vec2(aCorner.x + 0.5, 1.0 - aCorner.y)) * vec2(0.125, 0.25);\n" +
    "  gl_Position = project(w);\n" +
    "}\n";
  var LABEL_FS =
    "precision mediump float;\n" +
    "uniform sampler2D uTex; varying vec2 vUv;\n" +
    "void main() {\n" +
    "  vec4 c = texture2D(uTex, vUv);\n" +
    "  if (c.a < 0.5) discard;\n" +
    "  gl_FragColor = vec4(c.rgb, 1.0);\n" +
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

  // The numbers 1..20 on one 512 x 256 texture: 8 columns, 4 rows, 64 px cells.
  function buildLabels() {
    var c = document.createElement("canvas");
    c.width = 512; c.height = 256;
    var g = c.getContext("2d");
    if (!g) return null;
    g.font = "bold 44px system-ui, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    for (var n = 1; n <= MAX_OTHERS; n++) {
      var x = ((n - 1) % 8) * 64 + 32, y = Math.floor((n - 1) / 8) * 64 + 34;
      g.lineWidth = 9; g.strokeStyle = "#14161c"; g.strokeText(String(n), x, y);
      g.fillStyle = "#ffffff"; g.fillText(String(n), x, y);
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

  function buildGl() {
    prog = compile(VS, FS);
    var room = buildRoom();
    roomCount = room.length / 9;
    roomBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, roomBuf);
    gl.bufferData(gl.ARRAY_BUFFER, room, gl.STATIC_DRAW);
    cubeBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, buildCube(), gl.STATIC_DRAW);
    // The labels are an extra: when they fail, the view still runs without numbers.
    labelProg = null; labelTex = null;
    try {
      var lp = compile(LABEL_VS, LABEL_FS);
      quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 0, 0.5, 1, -0.5, 1]), gl.STATIC_DRAW);
      labelTex = buildLabels();
      if (labelTex) labelProg = lp;
    } catch (e) { labelProg = null; }
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);     // few boxes: both sides are drawn, so the winding does not matter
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

  function setCamera(p, eye, sy, cy, aspect) {
    // 62 degrees up and down on a wide canvas; on a tall one keep 80 degrees left to right instead.
    var fy = 1 / Math.tan(62 * Math.PI / 360), fx = fy / aspect, minFx = 1 / Math.tan(80 * Math.PI / 360);
    if (fx > minFx) { fx = minFx; fy = fx * aspect; }
    gl.uniform3f(p.u.uEye, eye.x, EYE_HEIGHT, eye.z);
    gl.uniform2f(p.u.uCam, sy, cy);
    gl.uniform4f(p.u.uProj, fx, fy, (FAR + NEAR) / (FAR - NEAR), -2 * FAR * NEAR / (FAR - NEAR));
  }

  function drawBox(x, z, rotDeg, part, rgb) {
    var a = rotDeg * Math.PI / 180, s = Math.sin(a), c = Math.cos(a);
    gl.uniform3f(prog.u.uPos, x + part[0] * c + part[2] * s, part[1], z - part[0] * s + part[2] * c);
    gl.uniform2f(prog.u.uRot, s, c);
    gl.uniform3f(prog.u.uScale, part[3], part[4], part[5]);
    gl.vertexAttrib3f(prog.a.aCol, rgb[0], rgb[1], rgb[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 36);
  }

  function frame(t) {
    raf = 0;
    if (!running) return;
    raf = requestAnimationFrame(frame);
    var dt = lastFrame ? Math.min((t - lastFrame) / 1000, 0.1) : 0;
    lastFrame = t;
    yaw = wrapDeg(yaw + stick.x * TURN_DEG_PER_S * dt);
    if (glLost || !gl) return;

    var tn = now(), eye = me ? trackNow(me, tn) : { x: 0.2, z: -3.4 };
    var a = yaw * Math.PI / 180, sy = Math.sin(a), cy = Math.cos(a);
    var aspect = resize();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(prog.p);
    setCamera(prog, eye, sy, cy, aspect);
    gl.uniform3f(prog.u.uFog, FOG[0], FOG[1], FOG[2]);

    // the room: one buffer with its colours baked in
    gl.bindBuffer(gl.ARRAY_BUFFER, roomBuf);
    gl.enableVertexAttribArray(prog.a.aPos);
    gl.enableVertexAttribArray(prog.a.aNrm);
    gl.enableVertexAttribArray(prog.a.aCol);
    gl.vertexAttribPointer(prog.a.aPos, 3, gl.FLOAT, false, 36, 0);
    gl.vertexAttribPointer(prog.a.aNrm, 3, gl.FLOAT, false, 36, 12);
    gl.vertexAttribPointer(prog.a.aCol, 3, gl.FLOAT, false, 36, 24);
    gl.uniform3f(prog.u.uPos, 0, 0, 0);
    gl.uniform2f(prog.u.uRot, 0, 1);
    gl.uniform3f(prog.u.uScale, 1, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, roomCount);

    // Nel and the other robots: the unit cube, one draw per box
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuf);
    gl.vertexAttribPointer(prog.a.aPos, 3, gl.FLOAT, false, 36, 0);
    gl.vertexAttribPointer(prog.a.aNrm, 3, gl.FLOAT, false, 36, 12);
    gl.disableVertexAttribArray(prog.a.aCol);
    var i, k, p;
    if (nel) {
      p = trackNow(nel, tn);
      for (i = 0; i < NEL_PARTS.length; i++) drawBox(p.x, p.z, p.r, NEL_PARTS[i], NEL_PARTS[i][6]);
    }
    var shown = [];
    for (k in others) {
      if (!Object.prototype.hasOwnProperty.call(others, k)) continue;
      var o = others[k];
      p = trackNow(o, tn);
      for (i = 0; i < ROBOT_PARTS.length; i++) drawBox(p.x, p.z, p.r, ROBOT_PARTS[i], ROBOT_PARTS[i][6] ? o.rgb : DARK);
      shown.push([p.x, p.z, o.n]);
    }

    // the numbers above the other robots
    if (labelProg && shown.length) {
      gl.useProgram(labelProg.p);
      setCamera(labelProg, eye, sy, cy, aspect);
      gl.disableVertexAttribArray(prog.a.aPos);
      gl.disableVertexAttribArray(prog.a.aNrm);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(labelProg.a.aCorner);
      gl.vertexAttribPointer(labelProg.a.aCorner, 2, gl.FLOAT, false, 8, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, labelTex);
      gl.uniform1i(labelProg.u.uTex, 0);
      gl.uniform1f(labelProg.u.uSize, 0.2);
      for (i = 0; i < shown.length; i++) {
        var n = shown[i][2] - 1;
        gl.uniform3f(labelProg.u.uPos, shown[i][0], 0.52, shown[i][1]);
        gl.uniform2f(labelProg.u.uCell, n % 8, Math.floor(n / 8));
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.disableVertexAttribArray(labelProg.a.aCorner);
    }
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
    var p = me ? trackNow(me, now()) : null, count = 0, k;
    for (k in others) if (Object.prototype.hasOwnProperty.call(others, k)) count++;
    return { running: running, frames: frames, x: p ? p.x : null, z: p ? p.z : null, yaw: yaw,
             others: count, nel: !!nel, glLost: glLost };
  }

  window.NelPov = { init: init, setMe: setMe, onState: onState, setStick: setStick, getStick: worldStick,
                    start: start, stop: stop, debug: debug };
})();
