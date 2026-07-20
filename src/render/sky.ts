/**
 * Sky gradient — no horizon. Pale blue / gold, Voy-ward brightening.
 * Full-screen shader as a scene background via Three.js ShaderMaterial on a sky sphere,
 * or as scene.background with a CanvasTexture. Phase 0 uses a large inverted sphere.
 */

import * as THREE from 'three';

const skyVertex = /* glsl */ `
varying vec3 vWorldPosition;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPosition = worldPos.xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const skyFragment = /* glsl */ `
uniform vec3 topColor;     // pale gold / bright (Voy-ward / "up" in view)
uniform vec3 midColor;     // soft blue
uniform vec3 bottomColor;  // deeper cool blue
uniform float offset;
uniform float exponent;
varying vec3 vWorldPosition;

void main() {
  // Use world Y for a gentle vertical gradient, plus a radial brightening
  // toward +X (Out / Voy-away) so the sky never feels like a flat ground plane.
  vec3 dir = normalize(vWorldPosition);
  float h = dir.y * 0.5 + 0.5;
  float radial = dir.x * 0.5 + 0.5; // Out = brighter

  vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.55, h));
  col = mix(col, topColor, pow(max(h + offset, 0.0), exponent) * 0.65);
  col = mix(col, topColor * 1.05, radial * 0.25);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createSky(): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(2000, 32, 16);
  const material = new THREE.ShaderMaterial({
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    uniforms: {
      topColor: { value: new THREE.Color(0xf0d9a0) }, // warm gold
      midColor: { value: new THREE.Color(0xa8c8e8) }, // pale blue
      bottomColor: { value: new THREE.Color(0x5a7fa8) }, // deeper blue
      offset: { value: 0.15 },
      exponent: { value: 0.8 },
    },
    side: THREE.BackSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  return mesh;
}

/** Fog color matching mid sky so distant objects dissolve. */
export const SKY_FOG_COLOR = 0xa8c8e8;
