"use client";

// Particle orb for the Command view. Loaded only on wide screens (see
// orb-slot.tsx), so phones never download three.js.
//
// Kept light on CPU: all motion runs in the vertex shader, the frame
// rate is capped, the loop stops while the tab is hidden, and with
// prefers-reduced-motion it draws a still frame only when state changes.

import { useEffect, useRef } from "react";
import * as THREE from "three";

export type OrbState = "idle" | "listening" | "working" | "speaking";

type Motion = { spin: number; amp: number; freq: number; bright: number };

const MOTION: Record<OrbState, Motion> = {
  idle: { spin: 0.05, amp: 0.02, freq: 0.7, bright: 1 },
  listening: { spin: 0.09, amp: 0.045, freq: 1.6, bright: 1.2 },
  working: { spin: 0.4, amp: 0.06, freq: 3.4, bright: 1.5 },
  speaking: { spin: 0.12, amp: 0.1, freq: 2.4, bright: 1.3 },
};

const POINTS = 2400;
const LINK_POOL = 520;
const FRAME_MS = 1000 / 30;
const FALLBACK_RGB: [number, number, number] = [0.55, 0.36, 0.96];

const SHARED_GLSL = /* glsl */ `
  uniform float uTime;
  uniform float uAmp;
  attribute float aPhase;
  vec3 displace(vec3 p) {
    float w = sin(uTime + aPhase * 6.2831 + length(p) * 4.0);
    return p * (1.0 + uAmp * w);
  }
`;

const POINT_VERTEX = /* glsl */ `
  ${SHARED_GLSL}
  uniform float uPixel;
  attribute float aSize;
  varying float vDepth;
  void main() {
    vec4 mv = modelViewMatrix * vec4(displace(position), 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPixel * (3.2 / -mv.z);
    vDepth = clamp((3.6 + mv.z) * 0.6 + 0.5, 0.15, 1.0);
  }
`;

const POINT_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBright;
  varying float vDepth;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(uColor * uBright, a * vDepth);
  }
`;

const LINE_VERTEX = /* glsl */ `
  ${SHARED_GLSL}
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displace(position), 1.0);
  }
`;

const LINE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBright;
  void main() {
    gl_FragColor = vec4(uColor, 0.16 * uBright);
  }
`;

// Reads --hud-accent from the page so the orb follows the theme. Canvas
// does the colour conversion, since the variable is written in oklch.
function readAccent(): [number, number, number] {
  const css = getComputedStyle(document.documentElement).getPropertyValue("--hud-accent").trim();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!css || !ctx) return FALLBACK_RGB;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

function buildGeometry() {
  const positions = new Float32Array(POINTS * 3);
  const phases = new Float32Array(POINTS);
  const sizes = new Float32Array(POINTS);

  for (let i = 0; i < POINTS; i++) {
    // Denser towards the core, with a looser shell.
    const r = Math.pow(Math.random(), 0.8);
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    phases[i] = Math.random();
    sizes[i] = Math.random() < 0.06 ? 3 + Math.random() * 2 : 1.1 + Math.random() * 1.4;
  }

  const points = new THREE.BufferGeometry();
  points.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  points.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  points.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));

  // Link a pool of points to their nearest neighbour for the network look.
  // Done once at start-up. Each line end carries its point's phase, so the
  // lines move with the points.
  const linePos: number[] = [];
  const linePhase: number[] = [];
  const pool = Math.min(LINK_POOL, POINTS);
  for (let i = 0; i < pool; i++) {
    let best = -1;
    let bestDist = Infinity;
    for (let j = 0; j < pool; j++) {
      if (i === j) continue;
      const dx = positions[i * 3] - positions[j * 3];
      const dy = positions[i * 3 + 1] - positions[j * 3 + 1];
      const dz = positions[i * 3 + 2] - positions[j * 3 + 2];
      const dist = dx * dx + dy * dy + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        best = j;
      }
    }
    if (best < 0 || bestDist > 0.09) continue;
    for (const k of [i, best]) {
      linePos.push(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);
      linePhase.push(phases[k]);
    }
  }

  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.Float32BufferAttribute(linePos, 3));
  lines.setAttribute("aPhase", new THREE.Float32BufferAttribute(linePhase, 1));

  return { points, lines };
}

export default function Orb({ state }: { state: OrbState }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<Motion>(MOTION[state]);
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    targetRef.current = MOTION[state];
    redrawRef.current();
  }, [state]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "low-power" });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
    camera.position.set(0, 0, 3.6);

    const color = new THREE.Color(...readAccent());
    const uniforms = {
      uTime: { value: 0 },
      uAmp: { value: targetRef.current.amp },
      uBright: { value: targetRef.current.bright },
      uColor: { value: color },
      uPixel: { value: pixelRatio * 2.2 },
    };

    const { points, lines } = buildGeometry();
    const pointMaterial = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: POINT_VERTEX,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const lineMaterial = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: LINE_VERTEX,
      fragmentShader: LINE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const group = new THREE.Group();
    group.rotation.x = 0.35;
    group.add(new THREE.Points(points, pointMaterial));
    group.add(new THREE.LineSegments(lines, lineMaterial));
    scene.add(group);

    const current: Motion = { ...targetRef.current };

    function resize() {
      const { clientWidth: w, clientHeight: h } = host!;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h;
      // Keep the whole orb in view on tall, narrow panels.
      camera.position.z = w < h ? 3.6 * (h / w) * 0.85 : 3.6;
      camera.updateProjectionMatrix();
      drawStill();
    }

    function draw() {
      renderer.render(scene, camera);
    }

    // Reduced motion: jump straight to the target look and draw once.
    function drawStill() {
      if (!reduced.matches) return;
      Object.assign(current, targetRef.current);
      uniforms.uAmp.value = current.amp;
      uniforms.uBright.value = current.bright;
      draw();
    }

    let frame = 0;
    let last = 0;

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      const elapsed = now - last;
      if (elapsed < FRAME_MS) return;
      const dt = Math.min(elapsed, 100) / 1000;
      last = now;

      // Ease towards the target state so changes never snap.
      const target = targetRef.current;
      const k = Math.min(1, dt * 3);
      current.spin += (target.spin - current.spin) * k;
      current.amp += (target.amp - current.amp) * k;
      current.freq += (target.freq - current.freq) * k;
      current.bright += (target.bright - current.bright) * k;

      group.rotation.y += current.spin * dt;
      uniforms.uTime.value += current.freq * dt;
      uniforms.uAmp.value = current.amp;
      uniforms.uBright.value = current.bright;
      draw();
    }

    function start() {
      if (frame || reduced.matches || document.hidden) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }

    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    }

    function onVisibility() {
      if (document.hidden) stop();
      else start();
    }

    function onReducedChange() {
      if (reduced.matches) {
        stop();
        drawStill();
      } else {
        start();
      }
    }

    // Follow the light and dark theme.
    const themeObserver = new MutationObserver(() => {
      color.setRGB(...readAccent());
      if (!frame) draw();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);
    resize();

    redrawRef.current = drawStill;
    document.addEventListener("visibilitychange", onVisibility);
    reduced.addEventListener("change", onReducedChange);
    if (reduced.matches) drawStill();
    else start();

    return () => {
      stop();
      redrawRef.current = () => {};
      document.removeEventListener("visibilitychange", onVisibility);
      reduced.removeEventListener("change", onReducedChange);
      themeObserver.disconnect();
      resizeObserver.disconnect();
      points.dispose();
      lines.dispose();
      pointMaterial.dispose();
      lineMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={hostRef} className="absolute inset-0" aria-hidden="true" />;
}
