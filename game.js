const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const $ = id => document.getElementById(id);
const video = $('video'), fx = $('fx'), ctx = fx.getContext('2d');

const WEAPONS = {
  gun:     { color: 0xffcc33, ammo: 12, delay: 220, spread: [0], radius: 14, freq: 220 },
  laser:   { color: 0x33eeff, ammo: 30, delay: 100, spread: [0], radius: 8,  freq: 900 },
  shotgun: { color: 0xff5577, ammo: 6,  delay: 600, spread: [-.18, -.09, 0, .09, .18], radius: 14, freq: 90 }
};

let THREE, renderer, scene, camera, gun, detector, audio, audioReady = false;
let weapon = null, ammo = 0, score = 0, combo = 0, lastShot = 0, triggered = false, flash = 0;
let aim = null, drones = [], sparks = [], beams = [];

function ensureAudio() {
  if (!audio) { audio = new AudioContext(); }
  if (audio.state === 'suspended') { audio.resume(); }
  audioReady = true;
}

function sound(freq, time = .18, type = 'sawtooth') {
  if (!audioReady) return;
  const osc = audio.createOscillator(), vol = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq * 2, audio.currentTime);
  osc.frequency.exponentialRampToValueAtTime(freq / 3, audio.currentTime + time);
  vol.gain.setValueAtTime(.25, audio.currentTime);
  vol.gain.exponentialRampToValueAtTime(.001, audio.currentTime + time);
  osc.connect(vol).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + time);
}
function noiseSound(time = .05, gain = .15) {
  if (!audioReady) return;
  const buf = audio.createBuffer(1, audio.sampleRate * time, audio.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * gain;
  const n = audio.createBufferSource(), v = audio.createGain();
  n.buffer = buf; n.connect(v).connect(audio.destination); v.gain.setValueAtTime(1, audio.currentTime);
  n.start(); n.stop(audio.currentTime + time);
}

function buildGun(color) {
  if (gun) scene.remove(gun);
  gun = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x55586a, metalness: .6, roughness: .35 });
  const glow = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .7 });
  const add = (geo, mat, x, y, rz = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, 0);
    mesh.rotation.z = rz;
    gun.add(mesh);
  };
  add(new THREE.BoxGeometry(100, 34, 30), dark, 30, 20);
  add(new THREE.BoxGeometry(26, 55, 24), dark, 0, -16, -.25);
  add(new THREE.CylinderGeometry(11, 11, 75, 20), dark, 110, 24, Math.PI / 2);
  add(new THREE.CylinderGeometry(14, 14, 9, 20), glow, 145, 24, Math.PI / 2);
  add(new THREE.BoxGeometry(70, 7, 33), glow, 35, 22);
  add(new THREE.BoxGeometry(30, 9, 10), glow, 45, 43);
  scene.add(gun);
}

function equip(name) {
  weapon = name;
  ammo = WEAPONS[name].ammo;
  buildGun(WEAPONS[name].color);
  if (audioReady) sound(400, .25, 'square');
}

function command(word) {
  if (WEAPONS[word]) equip(word);
  else if (word === 'reload' && weapon) { equip(weapon); if (audioReady) { sound(300, .1, 'square'); sound(500, .1, 'square'); } }
  else if (word === 'hide') { weapon = null; gun && (gun.visible = false); }
}

function listen() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $('mic');
  if (!Speech) {
    if (mic) mic.textContent = 'মাইক সমর্থিত নয় (শুধু Chrome/Edge-এ কাজ করবে)';
    return;
  }
  let rec;
  try { rec = new Speech(); } catch (e) {
    if (mic) mic.textContent = 'মাইক শুরু হয়নি: ' + e.message;
    return;
  }
  const done = {};
  let stopped = false;
  rec.continuous = rec.interimResults = true;
  rec.lang = 'en-US';
  rec.onresult = e => {
    if (mic) mic.textContent = 'মাইক শোনা চলছে…';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const words = e.results[i][0].transcript.toLowerCase().match(/shotgun|gun|laser|reload|hide/g) || [];
      words.slice(done[i] || 0).forEach(command);
      done[i] = Math.max(done[i] || 0, words.length);
    }
  };
  rec.onerror = e => {
    if (mic) mic.textContent = 'মাইক এরর: ' + e.error;
    if (e.error === 'not-allowed') stopped = true;
  };
  rec.onend = () => {
    for (const k in done) delete done[k];
    if (!stopped) { try { rec.start(); } catch (e) {} }
  };
  try {
    rec.start();
    if (mic) mic.textContent = 'মাইক চালু আছে – বলুন: gun / laser / shotgun / reload / hide';
  } catch (e) {
    if (mic) mic.textContent = 'মাইক চালু হয়নি: ' + e.message;
  }
}

function shoot(now) {
  if (!weapon || !aim) return;
  const w = WEAPONS[weapon];
  if (now - lastShot < w.delay) return;
  lastShot = now;
  if (ammo <= 0) { if (audioReady) sound(60, .08, 'square'); return; }
  ammo--;
  if (audioReady) { sound(w.freq); noiseSound(.06, .2); }
  flash = 1;
  let hit = false;
  for (const off of w.spread) {
    const a = aim.angle + off, dx = Math.cos(a), dy = Math.sin(a);
    let end = 2000;
    drones = drones.filter(d => {
      const rx = d.x - aim.x, ry = d.y - aim.y, along = rx * dx + ry * dy;
      if (along < 0 || Math.abs(rx * dy - ry * dx) > d.r + w.radius) return true;
      hit = true;
      score += 10 * ++combo;
      end = along;
      for (let i = 0; i < 45; i++) sparks.push({ x: d.x, y: d.y, vx: Math.random() * 20 - 10, vy: Math.random() * 20 - 10, life: 1.2 });
      if (audioReady) sound(120, .35);
      return false;
    });
    beams.push({ x: aim.x, y: aim.y, ex: aim.x + dx * end, ey: aim.y + dy * end, color: '#' + w.color.toString(16).padStart(6, '0'), life: 1 });
  }
  if (!hit) combo = 0;
}

function track(now) {
  const hand = detector.detectForVideo(video, now).landmarks[0];
  if (!hand) { aim = null; if (gun) gun.visible = false; return; }
  const p = hand.map(q => ({ x: (1 - q.x) * fx.width, y: q.y * fx.height }));
  const d = (a, b) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y);
  const palm = d(0, 9);
  const angle = Math.atan2(p[8].y - p[5].y, p[8].x - p[5].x);
  if (!weapon) { aim = null; return; }

  const size = palm / 90;
  const flip = Math.cos(angle) < 0 ? -1 : 1;
  gun.visible = true;
  gun.position.set(p[5].x, fx.height - p[5].y - 15 * size, 0);
  gun.rotation.set(.35, 0, -angle);
  gun.scale.set(size, size * flip, size);
  aim = { angle, x: p[5].x + Math.cos(angle) * 150 * size, y: p[5].y + Math.sin(angle) * 150 * size - 8 * size };

  const thumb = d(4, 5) / palm;
  if (thumb < .35 && !triggered) { triggered = true; shoot(now); }
  if (thumb > .5) triggered = false;
  if (triggered && weapon === 'laser') shoot(now);
}

let lastTime = -1;
function loop(now) {
  if (video.currentTime !== lastTime) { lastTime = video.currentTime; track(now); }
  ctx.clearRect(0, 0, fx.width, fx.height);

  if (drones.length < 3 && Math.random() < .03)
    drones.push({ x: 60 + Math.random() * (fx.width - 120), y: 60 + Math.random() * fx.height * .5, r: 32, v: Math.random() < .5 ? -2.5 : 2.5 });
  for (const d of drones) {
    d.x += d.v;
    if (d.x < d.r || d.x > fx.width - d.r) d.v *= -1;
    ctx.strokeStyle = '#b48cff';
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.stroke();
    ctx.fillStyle = '#ff3355';
    ctx.beginPath(); ctx.arc(d.x, d.y, 10, 0, 7); ctx.fill();
  }
  for (const b of beams) {
    ctx.globalAlpha = Math.max(b.life, 0);
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 8 * b.life;
    ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.ex, b.ey); ctx.stroke();
    b.life -= .12;
  }
  for (const s of sparks) {
    s.x += s.vx; s.y += s.vy; s.life -= .03;
    ctx.globalAlpha = Math.max(s.life, 0);
    ctx.fillStyle = '#ffaa33';
    ctx.fillRect(s.x, s.y, 6, 6);
  }
  if (flash > 0 && aim) {
    ctx.globalAlpha = flash;
    ctx.fillStyle = '#fff4b0';
    ctx.beginPath(); ctx.arc(aim.x, aim.y, 35 * flash, 0, 7); ctx.fill();
  }
  flash -= .2;
  ctx.globalAlpha = 1;
  beams = beams.filter(b => b.life > 0);
  sparks = sparks.filter(s => s.life > 0);

  renderer.render(scene, camera);
  $('hud').innerHTML = `অস্ত্র: ${weapon || 'বলুন "গান"'}<br>গুলি: ${weapon ? ammo : 0}<br>স্কোর: ${score}<br>কম্বো: ${combo}`;
  requestAnimationFrame(loop);
}

addEventListener('keydown', e => {
  if (!detector || !$('start').hidden) return;
  const name = { 1: 'gun', 2: 'laser', 3: 'shotgun', r: 'reload', h: 'hide' }[e.key.toLowerCase()];
  if (name) { ensureAudio(); command(name); }
  if (e.code === 'Space') { e.preventDefault(); ensureAudio(); shoot(performance.now()); }
});

$('go').onclick = async () => {
  ensureAudio();
  $('go').disabled = true;
  $('msg').textContent = 'লোড হচ্ছে…';
  try {
    THREE = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js');
    const { HandLandmarker, FilesetResolver } = await import(CDN + '/vision_bundle.mjs');
    detector = await HandLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(CDN + '/wasm'),
      { baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 1 });
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: true });
    } catch (e) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
        if ($('mic')) $('mic').textContent = 'ক্যামেরা ওপেন হলো, মাইক নেই (ভয়েস কমান্ড কাজ করবে না)';
      } catch (e2) {
        $('msg').textContent = 'ক্যামেরা পারমিশন ডিনায়েড। লক আইকনে ক্যামেরা এনাবল করুন।';
        $('go').disabled = false;
        return;
      }
    }
    video.srcObject = stream;
    await video.play();
    const W = video.videoWidth, H = video.videoHeight;
    fx.width = W; fx.height = H;
    renderer = new THREE.WebGLRenderer({ canvas: $('three'), alpha: true, antialias: true });
    renderer.setSize(W, H, false);
    scene = new THREE.Scene();
    camera = new THREE.OrthographicCamera(0, W, H, 0, -1000, 1000);
    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.position.set(1, 2, 3);
    scene.add(sun, new THREE.AmbientLight(0xffffff, 1.2));
    $('start').hidden = true;
    try { listen(); } catch (e) { if ($('mic')) $('mic').textContent = 'মাইক ফেইলড: ' + e.message; }
    requestAnimationFrame(loop);
  } catch (err) {
    $('msg').textContent = 'শুরু হয়নি: ' + err.message;
    $('go').disabled = false;
  }
};

// Touch controls for mobile
document.querySelectorAll('.btn').forEach(btn => {
  btn.addEventListener('click', () => {
    ensureAudio();
    const weapon = btn.dataset.weapon;
    const action = btn.dataset.action;
    if (weapon) command(weapon);
    else if (action === 'reload') command('reload');
    else if (action === 'hide') command('hide');
  });
});

// Touch fire on canvas
fx.addEventListener('pointerdown', e => {
  if (!detector || !$('start').hidden || !weapon) return;
  ensureAudio();
  shoot(performance.now());
});
