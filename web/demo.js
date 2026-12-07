import {Globe, clamp} from "./globe.js";
import {GlitchTiming, Interference} from "./interference.js";

const canvas = document.querySelector("#eye");
const ctx = canvas.getContext("2d", {alpha: false, willReadFrequently: true});
const W = canvas.width, H = canvas.height;
const blinkButton = document.querySelector("#blink");
const glitchButton = document.querySelector("#glitch");
const pauseButton = document.querySelector("#pause");
const status = document.querySelector("#status");

function image(name) {
  const img = new Image();
  img.src = new URL("./textures/" + name, import.meta.url);
  return img.decode().then(() => img);
}

async function data(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load " + url);
  return response.json();
}

function boundary(points, closure, gaze) {
  const path = new Path2D();
  for (let i = 0; i < points.length; i++) {
    const [x, top, bottom] = points[i];
    const depth = bottom - top, seam = top + depth*(.55 + .08*x/W);
    const rest = top + depth*.055*Math.max(0, gaze);
    const y = rest + (seam-rest)*closure;
    if (i === 0) path.moveTo(x,y);
    else path.lineTo(x,y);
  }
  for (let i = points.length-1; i >= 0; i--) {
    const [x, top, bottom] = points[i];
    const depth = bottom - top, seam = top + depth*(.55 + .08*x/W);
    const rest = bottom - depth*.025*Math.max(0,-gaze);
    path.lineTo(x, rest + (seam-rest)*closure);
  }
  path.closePath();
  return path;
}

function sampleTrack(track, time) {
  const t = time % track[track.length-1][0];
  let i = 1;
  while (track[i][0] < t) i++;
  const a = track[i-1], b = track[i], f = (t-a[0]) / (b[0]-a[0]);
  return [1,2,3,4].map(k => a[k] + f*(b[k]-a[k]));
}

async function start() {
  const [material, glyphs, rim, closed, drift, shadows, points, track] = await Promise.all([
    image("globe.png"), image("glyphs.png"), image("rim.webp?v=2"), image("closed.webp?v=2"),
    image("drift.webp?v=2"), image("shadows.webp"),
    data("web/textures/aperture.json"), data("assets/reference-motion.json")
  ]);
  const globe = new Globe(material);
  const interference = new Interference(drift, rim, document.documentElement.dataset.eye === "blue");
  const timing = new GlitchTiming();
  const upperPlate = new Path2D();
  upperPlate.moveTo(0,0);
  upperPlate.lineTo(0,points[0][1]);
  for (const [x,top,bottom] of points) upperPlate.lineTo(x,top+(bottom-top)*(.55+.08*x/W));
  upperPlate.lineTo(W,points[points.length-1][2]);
  upperPlate.lineTo(W,0);
  upperPlate.closePath();
  let time = 0, last = 0, raf = 0;
  let x = -.16, y = -.05, targetX = x, targetY = y;
  let lastInput = -Infinity, lastBlink = -Infinity;
  let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let contact = null;

  function render(dt) {
    const [idleX,idleY,pupil,recordedBlink] = sampleTrack(track,time);
    const attention = Math.exp(-2.6*Math.max(0,time-lastInput-2.5));
    const smooth = -Math.expm1(-dt*(9+13*attention));
    const previousX = x, previousY = y;
    x += (idleX+(targetX-idleX)*attention-x)*smooth;
    y += (idleY+(targetY-idleY)*attention-y)*smooth;
    const speed = dt > 0 ? Math.hypot(x-previousX, y-previousY)/dt : 0;
    const age = time-lastBlink;
    const blink = clamp(Math.min(age/.085,(.32-age)/.20),0,1);
    const closure = Math.max(.012+.038*Math.max(0,y), recordedBlink,
                             blink*blink*(3-2*blink));
    const gap = boundary(points,closure,y);
    const openness = 1-closure;
    ctx.drawImage(closed,0,0);
    ctx.drawImage(closed,0,152*openness);
    ctx.save();
    ctx.clip(upperPlate);
    ctx.drawImage(closed,0,-216*openness);
    ctx.restore();
    ctx.globalAlpha = 1-closure*closure*(3-2*closure);
    ctx.drawImage(rim,0,0);
    ctx.globalAlpha = 1;

    if (openness > .002) {
      ctx.save();
      ctx.clip(gap);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(globe.render(x,y,clamp(pupil-.075*attention,.35,1.26)),0,0,W,H);
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(glyphs,0,0);
      ctx.restore();
      ctx.save();
      ctx.lineJoin = "round";
      for (const [width,alpha] of [[40,.12],[28,.23],[17,.38],[8,.58]]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = "rgba(3,1,4," + alpha*Math.min(1,openness*3) + ")";
        ctx.stroke(gap);
      }
      ctx.restore();
    }

    interference.apply(ctx, time, timing.strength(time, speed));
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(shadows, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.textAlign = "right";
    ctx.font = '17px "Arial", sans-serif';
    ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.strokeStyle = "#161616";
    ctx.strokeText("noah.tech",W-18,32);
    ctx.fillStyle = "#c3c3c3"; ctx.fillText("noah.tech",W-18,32);
    ctx.restore();
  }

  function frame(now) {
    const dt = last ? Math.min(.08,(now-last)/1000) : 0;
    if (!last || now-last >= 1000/60 - 1) {
      time += dt;
      render(dt);
      last = now;
    }
    raf = requestAnimationFrame(frame);
  }
  function playback() {
    cancelAnimationFrame(raf);
    last = 0;
    pauseButton.textContent = paused ? "Resume" : "Pause";
    pauseButton.setAttribute("aria-pressed", String(paused));
    blinkButton.disabled = glitchButton.disabled = paused;
    if (!paused && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function look(event) {
    if (paused) return;
    const r = canvas.getBoundingClientRect();
    targetX = clamp((event.clientX-r.left)/r.width*2-1,-1,1);
    targetY = clamp((event.clientY-r.top)/r.height*2-1,-1,1);
    lastInput = time;
  }
  function blink() { if (!paused) lastBlink = time; }
  function glitch() { if (!paused) timing.trigger(time); }
  function togglePause() { paused = !paused; playback(); }
  canvas.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    look(event);
    canvas.focus({preventScroll:true});
    if (event.pointerType === "mouse") blink();
    else {
      contact = {id:event.pointerId,x:event.clientX,y:event.clientY,dragged:false};
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener("pointermove", event => {
    if (!event.isPrimary) return;
    if (contact && Math.hypot(event.clientX-contact.x,event.clientY-contact.y)>9) contact.dragged = true;
    look(event);
  });
  canvas.addEventListener("pointerup", event => {
    if (contact?.id === event.pointerId) {
      if (!contact.dragged) blink();
      contact = null;
    }
  });
  canvas.addEventListener("pointercancel", () => { contact = null; });
  canvas.addEventListener("keydown", event => {
    const offsets = {ArrowLeft:[-.28,0],ArrowRight:[.28,0],ArrowUp:[0,-.28],ArrowDown:[0,.28]};
    if (offsets[event.key]) {
      event.preventDefault();
      if (paused) return;
      const [dx,dy] = offsets[event.key];
      targetX = clamp((time-lastInput>2.5 ? x : targetX)+dx,-1,1);
      targetY = clamp((time-lastInput>2.5 ? y : targetY)+dy,-1,1);
      lastInput = time;
    }
  });
  document.addEventListener("keydown", event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
    const key = event.key.toLowerCase();
    if (key === " " && !event.target.closest("button,a")) { event.preventDefault(); togglePause(); }
    if (key === "g") glitch();
    if (key === "b") blink();
  });
  blinkButton.addEventListener("click",blink);
  glitchButton.addEventListener("click",glitch);
  pauseButton.addEventListener("click",togglePause);
  document.addEventListener("visibilitychange",playback);
  render(0);
  status.hidden = true;
  pauseButton.disabled = false;
  playback();
}

start().catch(error => {
  console.error(error);
  status.textContent = "The eye could not load. Refresh the page to try again.";
});
