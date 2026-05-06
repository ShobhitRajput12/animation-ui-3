"use client";

import { Canvas, extend, useFrame, useThree } from "@react-three/fiber";
import { shaderMaterial } from "@react-three/drei";
import {
  AdditiveBlending,
  Color,
  MathUtils,
  Vector2
} from "three";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Fog, PerspectiveCamera, Points } from "three";

const SURFACE_PARTICLE_COUNT = 90000;
const ORBIT_PARTICLE_COUNT = 8000;
const SCENE_SCALE = 0.88;
const SCENE_Y_OFFSET = -0.18;
const FIT_RADIUS = 1.65;
const FIT_MARGIN = 1.08;

const CoreParticleMaterial = shaderMaterial(
  {
    uTime: 0,
    uPointer: new Vector2(0, 0),
    uPulse: 0,
    uOpacity: 1
  },
  /* glsl */ `
    uniform float uTime;
    uniform vec2 uPointer;
    uniform float uPulse;

    attribute vec3 aSeed;
    attribute float aRadius;

    varying float vStrength;
    varying float vDepth;

    float hash(vec3 p) {
      p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }

    float noise(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);

      float n000 = hash(i + vec3(0.0, 0.0, 0.0));
      float n100 = hash(i + vec3(1.0, 0.0, 0.0));
      float n010 = hash(i + vec3(0.0, 1.0, 0.0));
      float n110 = hash(i + vec3(1.0, 1.0, 0.0));
      float n001 = hash(i + vec3(0.0, 0.0, 1.0));
      float n101 = hash(i + vec3(1.0, 0.0, 1.0));
      float n011 = hash(i + vec3(0.0, 1.0, 1.0));
      float n111 = hash(i + vec3(1.0, 1.0, 1.0));

      float nx00 = mix(n000, n100, f.x);
      float nx10 = mix(n010, n110, f.x);
      float nx01 = mix(n001, n101, f.x);
      float nx11 = mix(n011, n111, f.x);
      float nxy0 = mix(nx00, nx10, f.y);
      float nxy1 = mix(nx01, nx11, f.y);

      return mix(nxy0, nxy1, f.z);
    }

    float fbm(vec3 p) {
      float total = 0.0;
      float amplitude = 0.5;
      for (int i = 0; i < 5; i++) {
        total += noise(p) * amplitude;
        p *= 2.03;
        amplitude *= 0.5;
      }
      return total;
    }

    mat2 rot(float a) {
      float s = sin(a);
      float c = cos(a);
      return mat2(c, -s, s, c);
    }

    void main() {
      vec3 dir = normalize(position);
      vec3 samplePos = dir * 2.4;
      float t = uTime * 0.18;

      float n1 = fbm(samplePos + vec3(0.0, 0.0, t * 1.8));
      float n2 = fbm(samplePos.yzx * 1.4 - vec3(t * 1.2, 0.0, 0.0));
      float ripple = sin((dir.y * 16.0 + dir.x * 10.0) + uTime * 1.6 + aSeed.x * 6.2831) * 0.035;
      float breathing = sin(uTime * 0.9) * 0.08 + uPulse * 0.06;
      float displacement = (n1 - 0.5) * 0.48 + (n2 - 0.5) * 0.24 + ripple + breathing;

      vec3 displaced = dir * (aRadius + displacement);

      float vortexMask = smoothstep(0.0, 0.95, 1.0 - dot(dir, vec3(0.0, 0.0, -1.0)));
      float vortexDepth = pow(vortexMask, 2.8);
      displaced += dir * (-0.95 * vortexDepth);
      displaced.xy *= 1.0 - vortexDepth * 0.42;
      displaced.xy += uPointer * (0.08 + vortexDepth * 0.14);
      displaced.xz *= rot(uTime * 0.05 + n2 * 0.2);

      vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
      gl_Position = projectionMatrix * mvPosition;

      float pointScale = 5.0 + n1 * 4.0 + vortexDepth * 9.0;
      gl_PointSize = pointScale * (220.0 / -mvPosition.z);

      vStrength = n1 * 0.85 + n2 * 0.45 + vortexDepth * 1.2 + 0.2;
      vDepth = vortexDepth;
    }
  `,
  /* glsl */ `
    uniform float uOpacity;

    varying float vStrength;
    varying float vDepth;

    void main() {
      vec2 uv = gl_PointCoord - 0.5;
      float d = length(uv);
      float core = smoothstep(0.5, 0.0, d);
      float halo = smoothstep(0.85, 0.1, d);
      float alpha = pow(core, 2.0) * 0.8 + halo * 0.28;

      vec3 inner = vec3(1.0, 0.25, 0.65);
      vec3 outer = vec3(1.0, 0.03, 0.42);
      vec3 color = mix(outer, inner, clamp(vStrength * 0.55, 0.0, 1.0));
      color += vec3(0.4, 0.02, 0.16) * vDepth;

      gl_FragColor = vec4(color, alpha * uOpacity);
    }
  `
);

const OrbitParticleMaterial = shaderMaterial(
  {
    uTime: 0,
    uPointer: new Vector2(0, 0)
  },
  /* glsl */ `
    uniform float uTime;
    uniform vec2 uPointer;

    attribute vec3 aSeed;
    attribute float aDrift;

    varying float vAlpha;

    mat2 rot(float a) {
      float s = sin(a);
      float c = cos(a);
      return mat2(c, -s, s, c);
    }

    void main() {
      vec3 p = position;
      float t = uTime * (0.2 + aSeed.z * 0.3);

      p.xz *= rot(t + aSeed.x * 6.2831);
      p.xy *= rot(t * 0.6 + aSeed.y * 3.1415);
      p += normalize(p + 0.0001) * sin(t * 3.0 + aSeed.y * 12.0) * aDrift;
      p.xy += uPointer * (0.18 + aSeed.x * 0.12);

      vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mvPosition;

      gl_PointSize = (2.0 + aSeed.z * 3.5) * (120.0 / -mvPosition.z);
      vAlpha = 0.25 + aSeed.x * 0.75;
    }
  `,
  /* glsl */ `
    varying float vAlpha;

    void main() {
      vec2 uv = gl_PointCoord - 0.5;
      float d = length(uv);
      float alpha = smoothstep(0.5, 0.0, d) * vAlpha;
      gl_FragColor = vec4(vec3(1.0, 0.18, 0.45), alpha * 0.8);
    }
  `
);

extend({ CoreParticleMaterial, OrbitParticleMaterial });

declare module "@react-three/fiber" {
  interface ThreeElements {
    coreParticleMaterial: any;
    orbitParticleMaterial: any;
  }
}

function useSurfaceGeometry() {
  return useMemo(() => {
    const positions = new Float32Array(SURFACE_PARTICLE_COUNT * 3);
    const seeds = new Float32Array(SURFACE_PARTICLE_COUNT * 3);
    const radii = new Float32Array(SURFACE_PARTICLE_COUNT);

    for (let i = 0; i < SURFACE_PARTICLE_COUNT; i++) {
      const stride = i * 3;
      const u = Math.random();
      const v = Math.random();
      const theta = Math.acos(2 * u - 1);
      const phi = Math.PI * 2 * v;
      const sinTheta = Math.sin(theta);
      const radius = 1.65 + (Math.random() - 0.5) * 0.1;

      positions[stride] = sinTheta * Math.cos(phi);
      positions[stride + 1] = sinTheta * Math.sin(phi);
      positions[stride + 2] = Math.cos(theta);

      seeds[stride] = Math.random();
      seeds[stride + 1] = Math.random();
      seeds[stride + 2] = Math.random();
      radii[i] = radius;
    }

    return { positions, seeds, radii };
  }, []);
}

function useOrbitGeometry() {
  return useMemo(() => {
    const positions = new Float32Array(ORBIT_PARTICLE_COUNT * 3);
    const seeds = new Float32Array(ORBIT_PARTICLE_COUNT * 3);
    const drifts = new Float32Array(ORBIT_PARTICLE_COUNT);

    for (let i = 0; i < ORBIT_PARTICLE_COUNT; i++) {
      const stride = i * 3;
      const radius = 1.45 + Math.random() * 1.2;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(MathUtils.randFloatSpread(2));
      const sinPhi = Math.sin(phi);

      positions[stride] = radius * sinPhi * Math.cos(theta);
      positions[stride + 1] = radius * sinPhi * Math.sin(theta);
      positions[stride + 2] = radius * Math.cos(phi) * MathUtils.randFloat(0.45, 1.0);

      seeds[stride] = Math.random();
      seeds[stride + 1] = Math.random();
      seeds[stride + 2] = Math.random();
      drifts[i] = MathUtils.randFloat(0.03, 0.12);
    }

    return { positions, seeds, drifts };
  }, []);
}

function CoreSphere() {
  const pointsRef = useRef<Points>(null);
  const materialRef = useRef<any>(null);
  const { positions, seeds, radii } = useSurfaceGeometry();

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const pulse = (Math.sin(t * 1.1) + 1) * 0.5;
    if (materialRef.current) {
      materialRef.current.uTime = t;
      materialRef.current.uPulse = pulse;
      materialRef.current.uPointer.lerp(state.pointer, 0.04);
    }
    if (pointsRef.current) {
      pointsRef.current.rotation.y = t * 0.08;
      pointsRef.current.rotation.x = Math.sin(t * 0.2) * 0.12;
      pointsRef.current.position.y = Math.sin(t * 0.35) * 0.08;
    }
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          args={[positions, 3]}
        />
        <bufferAttribute
          attach="attributes-aSeed"
          args={[seeds, 3]}
        />
        <bufferAttribute
          attach="attributes-aRadius"
          args={[radii, 1]}
        />
      </bufferGeometry>
      <coreParticleMaterial
        ref={materialRef}
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
      />
    </points>
  );
}

function OrbitField() {
  const pointsRef = useRef<Points>(null);
  const materialRef = useRef<any>(null);
  const { positions, seeds, drifts } = useOrbitGeometry();

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (materialRef.current) {
      materialRef.current.uTime = t;
      materialRef.current.uPointer.lerp(state.pointer, 0.03);
    }
    if (pointsRef.current) {
      pointsRef.current.rotation.y = -t * 0.04;
      pointsRef.current.rotation.z = Math.sin(t * 0.12) * 0.08;
    }
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          args={[positions, 3]}
        />
        <bufferAttribute
          attach="attributes-aSeed"
          args={[seeds, 3]}
        />
        <bufferAttribute
          attach="attributes-aDrift"
          args={[drifts, 1]}
        />
      </bufferGeometry>
      <orbitParticleMaterial
        ref={materialRef}
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
      />
    </points>
  );
}

function BackgroundGlow() {
  const colorA = useMemo(() => new Color("#23000a"), []);
  const colorB = useMemo(() => new Color("#000000"), []);

  return (
    <mesh position={[0, 0, -7]}>
      <planeGeometry args={[24, 24, 1, 1]} />
      <meshBasicMaterial color={colorA.lerp(colorB, 0.18)} transparent opacity={0.92} />
    </mesh>
  );
}

function HaloShell() {
  return (
    <mesh scale={2.35}>
      <sphereGeometry args={[1, 48, 48]} />
      <meshBasicMaterial
        color="#ff1e72"
        transparent
        opacity={0.08}
        depthWrite={false}
        blending={AdditiveBlending}
      />
    </mesh>
  );
}

function Atmosphere() {
  const { scene } = useThree();

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const fog = scene.fog as Fog;
    fog.color.setRGB(0.02, 0.0, 0.005);
    fog.near = 4.5 + Math.sin(t * 0.2) * 0.2;
    fog.far = 10;
  });

  return (
    <>
      <color attach="background" args={["#000000"]} />
      <fog attach="fog" args={["#090003", 4.5, 10]} />
    </>
  );
}

function CameraMotion() {
  const { camera, gl, pointer, size } = useThree();
  const perspectiveCamera = camera as PerspectiveCamera;
  const aspect = size.width / Math.max(size.height, 1);
  const fitMinZoom =
    (FIT_RADIUS * FIT_MARGIN) /
    (Math.tan(MathUtils.degToRad(perspectiveCamera.fov * 0.5)) * Math.min(1, aspect));
  const targetZoomRef = useRef(fitMinZoom);
  const minZoom = fitMinZoom;
  const maxZoom = 6.15;

  useEffect(() => {
    targetZoomRef.current = Math.max(targetZoomRef.current, fitMinZoom);
  }, [fitMinZoom]);

  useEffect(() => {
    const element = gl.domElement;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();

      const nextZoom = targetZoomRef.current + event.deltaY * 0.0018;
      targetZoomRef.current = MathUtils.clamp(nextZoom, minZoom, maxZoom);
    };

    element.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      element.removeEventListener("wheel", handleWheel);
    };
  }, [gl]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const zoomPulse = Math.max(
      targetZoomRef.current + Math.sin(t * 0.32) * 0.05,
      fitMinZoom
    );
    camera.position.x = MathUtils.lerp(
      camera.position.x,
      pointer.x * 0.04 + Math.sin(t * 0.14) * 0.02,
      0.03
    );
    camera.position.y = MathUtils.lerp(
      camera.position.y,
      pointer.y * 0.03 + Math.cos(t * 0.16) * 0.02,
      0.03
    );
    camera.position.z = MathUtils.lerp(camera.position.z, zoomPulse, 0.02);
    camera.lookAt(0, 0, -0.2);
  });

  return null;
}

function canCreateWebGLContext() {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", {
        antialias: false,
        alpha: false,
        powerPreference: "low-power",
        stencil: false
      }) ||
      canvas.getContext("webgl", {
        antialias: false,
        alpha: false,
        powerPreference: "low-power",
        stencil: false
      }) ||
      canvas.getContext("experimental-webgl");

    if (
      !gl ||
      !("getExtension" in gl) ||
      typeof gl.getExtension !== "function"
    ) {
      return false;
    }

    const loseContext = gl.getExtension("WEBGL_lose_context");
    loseContext?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function FallbackCore() {
  return (
    <div className="fallback-core absolute inset-0 h-full w-full overflow-hidden bg-black">
      <div className="fallback-vignette absolute inset-0" />
      <div className="fallback-atmosphere absolute inset-0" />
      <div className="fallback-orbit fallback-orbit-a absolute left-1/2 top-1/2" />
      <div className="fallback-orbit fallback-orbit-b absolute left-1/2 top-1/2" />
      <div className="fallback-orbit fallback-orbit-c absolute left-1/2 top-1/2" />
      <div className="fallback-core-anchor absolute left-1/2 top-1/2">
        <div className="fallback-core-shell">
          <div className="fallback-core-inner absolute inset-0" />
          <div className="fallback-core-vortex absolute left-1/2 top-1/2" />
          <div className="fallback-core-ripple absolute inset-0" />
        </div>
      </div>
    </div>
  );
}

export function ParticleCoreScene() {
  const [webglReady, setWebglReady] = useState<boolean | null>(null);

  useEffect(() => {
    setWebglReady(canCreateWebGLContext());
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <FallbackCore />
      {webglReady === true ? (
        <div className="absolute inset-0">
          <Canvas
            dpr={1}
            camera={{ position: [0, 0, 8.1], fov: 34, near: 0.1, far: 20 }}
            gl={{
              antialias: false,
              alpha: true,
              powerPreference: "low-power",
              stencil: false,
              depth: true
            }}
            onCreated={({ gl }) => {
              gl.setClearColor("#000000", 0);
            }}
          >
            <Atmosphere />
            <CameraMotion />
            <BackgroundGlow />
            <group position={[0, SCENE_Y_OFFSET, 0]} scale={SCENE_SCALE}>
              <HaloShell />
              <CoreSphere />
              <OrbitField />
            </group>
          </Canvas>
        </div>
      ) : null}
    </div>
  );
}
