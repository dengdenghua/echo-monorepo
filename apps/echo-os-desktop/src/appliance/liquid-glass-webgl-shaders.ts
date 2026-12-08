import { MAX_LIQUID_GLASS_SURFACES } from "@/appliance/liquid-glass-surfaces";

export const MAX_LENSES = MAX_LIQUID_GLASS_SURFACES;

export const VERTEX_SHADER = `#version 300 es
in vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/**
 * Separable Gaussian used to build the wallpaper's mip chain.
 *
 * `generateMipmap` produces a box-filtered chain, and sampling it with
 * textureLod for frost gives axis-aligned blocking plus visible level
 * transitions — a box kernel keeps far too much high frequency, then aliases
 * it. Frosted glass scatter is isotropic, so each level is instead built with
 * a real Gaussian. This runs once per wallpaper, so the render loop keeps
 * paying for exactly three texture samples.
 */
export const BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_source;
uniform vec2 u_targetSize;
uniform vec2 u_direction;

out vec4 outColor;

const float WEIGHTS[5] = float[5](
  0.2270270270,
  0.1945945946,
  0.1216216216,
  0.0540540541,
  0.0162162162
);

void main() {
  vec2 uv = gl_FragCoord.xy / u_targetSize;
  vec2 texelStep = u_direction / u_targetSize;
  vec4 sum = texture(u_source, uv) * WEIGHTS[0];
  for (int i = 1; i < 5; i += 1) {
    vec2 offset = texelStep * float(i);
    sum += texture(u_source, uv + offset) * WEIGHTS[i];
    sum += texture(u_source, uv - offset) * WEIGHTS[i];
  }
  outColor = sum;
}
`;

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

const int MAX_LENSES = ${MAX_LENSES};

uniform vec2 u_resolution;
uniform vec2 u_textureSize;
uniform vec2 u_pointer;
uniform float u_time;
uniform float u_motion;
uniform float u_intensity;
uniform float u_ior;
uniform float u_thickness;
uniform float u_roughness;
uniform float u_dispersion;
uniform float u_absorption;
uniform float u_softMaterial;
uniform float u_opacity;
uniform float u_colourSaturation;
uniform vec3 u_tint;
uniform int u_lensCount;
uniform vec4 u_lenses[MAX_LENSES];
uniform vec4 u_lensParams[MAX_LENSES];
uniform sampler2D u_wallpaper;

out vec4 outColor;

float roundedSquircleSdf(vec2 point, vec4 rect, float radius) {
  vec2 halfSize = rect.zw * 0.5;
  vec2 centre = rect.xy + halfSize;
  vec2 q = abs(point - centre) - halfSize + radius;
  vec2 outside = max(q, 0.0);
  float continuousCorner = pow(
    pow(outside.x, 4.0) + pow(outside.y, 4.0),
    0.25
  );
  return min(max(q.x, q.y), 0.0) + continuousCorner - radius;
}

vec2 coverUv(vec2 screenPoint) {
  float scale = max(
    u_resolution.x / u_textureSize.x,
    u_resolution.y / u_textureSize.y
  );
  vec2 drawnSize = u_textureSize * scale;
  vec2 crop = (drawnSize - u_resolution) * 0.5;
  return (screenPoint + crop) / drawnSize;
}

vec3 wallpaperAt(vec2 screenPoint, float lod) {
  return textureLod(u_wallpaper, coverUv(screenPoint), lod).rgb;
}

vec2 slabOffset(
  vec3 incident,
  vec3 surfaceNormal,
  float ior,
  float opticalThickness
) {
  vec3 transmitted = refract(
    incident,
    surfaceNormal,
    1.0 / max(1.001, ior)
  );
  vec2 incomingSlope = incident.xy / max(0.18, -incident.z);
  vec2 transmittedSlope = transmitted.xy / max(0.18, -transmitted.z);
  return (transmittedSlope - incomingSlope) * opticalThickness;
}

void main() {
  vec2 point = gl_FragCoord.xy;
  vec4 lens = vec4(0.0);
  vec4 params = vec4(0.0);
  float distanceToEdge = 1.0;
  bool inside = false;

  for (int i = 0; i < MAX_LENSES; i += 1) {
    if (i >= u_lensCount) break;
    float candidate = roundedSquircleSdf(
      point,
      u_lenses[i],
      u_lensParams[i].x
    );
    if (candidate <= 0.0) {
      lens = u_lenses[i];
      params = u_lensParams[i];
      distanceToEdge = candidate;
      inside = true;
      break;
    }
  }

  if (!inside) {
    outColor = vec4(0.0);
    return;
  }

  float edgeWidth = max(1.0, params.y);
  float edge = 1.0 - smoothstep(0.0, edgeWidth, -distanceToEdge);
  float broadBevel = 1.0 - smoothstep(
    0.0,
    edgeWidth * 3.2,
    -distanceToEdge
  );

  float dx = roundedSquircleSdf(point + vec2(0.8, 0.0), lens, params.x) -
    roundedSquircleSdf(point - vec2(0.8, 0.0), lens, params.x);
  float dy = roundedSquircleSdf(point + vec2(0.0, 0.8), lens, params.x) -
    roundedSquircleSdf(point - vec2(0.0, 0.8), lens, params.x);
  vec2 outward = normalize(vec2(dx, dy) + vec2(0.00001));

  vec2 lensCentre = lens.xy + lens.zw * 0.5;
  vec2 local = (point - lensCentre) / max(lens.zw, vec2(1.0));
  float dome = clamp(1.0 - dot(local * 1.42, local * 1.42), 0.0, 1.0);
  float wavePhase = point.x * 0.011 + point.y * 0.008 + u_time * 0.42;
  vec2 microSlope = vec2(sin(wavePhase), cos(wavePhase * 0.83)) *
    u_roughness * 0.035 * dome * u_motion;
  // Refraction belongs to the bevel. A strong whole-surface dome term turns the
  // panel into a magnifier and warps the content behind its centre, so the
  // curvature is kept just high enough to avoid a dead-flat middle.
  vec2 surfaceSlope = outward * broadBevel * mix(0.74, 0.52, u_softMaterial) +
    local * dome * 0.04 + microSlope;
  float slopeSquared = min(dot(surfaceSlope, surfaceSlope), 0.88);
  vec3 surfaceNormal = normalize(vec3(
    -surfaceSlope,
    sqrt(max(0.12, 1.0 - slopeSquared))
  ));
  vec3 incident = normalize(vec3(local * 0.12, -1.0));

  float materialScale = params.z;
  float opticalThickness = u_thickness * materialScale *
    mix(0.78, 1.3, broadBevel) * u_intensity *
    mix(1.0, 0.86, u_softMaterial);
  float halfDispersion = u_dispersion * 0.5;
  vec2 offsetR = slabOffset(
    incident,
    surfaceNormal,
    u_ior - halfDispersion,
    opticalThickness
  );
  vec2 offsetG = slabOffset(
    incident,
    surfaceNormal,
    u_ior,
    opticalThickness
  );
  vec2 offsetB = slabOffset(
    incident,
    surfaceNormal,
    u_ior + halfDispersion,
    opticalThickness
  );

  float effectiveRoughness = mix(
    u_roughness,
    max(u_roughness, 0.44),
    u_softMaterial
  );
  float lod = clamp(pow(effectiveRoughness, 1.25) * 6.0, 0.0, 6.0);
  vec3 redSample = wallpaperAt(point + offsetR, lod);
  vec3 greenSample = wallpaperAt(point + offsetG, lod);
  vec3 blueSample = wallpaperAt(point + offsetB, lod);
  vec3 colour = vec3(redSample.r, greenSample.g, blueSample.b);

  float cosTheta = clamp(dot(-incident, surfaceNormal), 0.0, 1.0);
  float f0 = pow((u_ior - 1.0) / (u_ior + 1.0), 2.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);

  vec3 absorptionCoefficient = (vec3(1.0) - u_tint) *
    u_absorption * 1.35;
  float opticalPath = (u_thickness / 12.0) / max(0.24, cosTheta);
  colour *= exp(-absorptionCoefficient * opticalPath);
  float luminance = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(vec3(luminance), colour, u_colourSaturation);

  vec2 pointerVector = point - u_pointer;
  float pointerDistance = length(pointerVector);
  vec2 lightDirection = normalize(pointerVector + vec2(0.0001));
  float facing = max(dot(outward, lightDirection), 0.0);
  float pointerReach = exp(-pointerDistance * pointerDistance /
    max(900.0, lens.z * lens.z * 0.24));
  float localSpecular = pow(facing, 10.0) * edge *
    (0.08 + pointerReach * 0.54) * u_intensity;
  float reflection = clamp(
    fresnel * mix(0.82, 0.58, u_softMaterial) + localSpecular,
    0.0,
    0.38
  );
  // Reflect a two-band procedural environment instead of a flat white. A real
  // bevel shows sky on the upward-facing rim and ground on the downward one;
  // mixing toward a single constant is what makes a rim read as a painted
  // outline rather than a reflective surface. The flat centre keeps
  // broadBevel ~ 0, so it settles on the neutral mid-tone.
  float horizon = clamp(outward.y * broadBevel * 0.5 + 0.5, 0.0, 1.0);
  vec3 envColour = mix(
    vec3(0.52),
    vec3(0.94),
    smoothstep(0.18, 0.82, horizon)
  );
  colour = mix(colour, envColour, reflection);

  // Thick glass pipes trapped light to the cut edge by total internal
  // reflection, which reads as a thin bright line exactly at the rim.
  float rimBand = exp(-pow(-distanceToEdge / 1.7, 2.0));
  float tir = rimBand * clamp(u_thickness / 12.0, 0.0, 1.6) * 0.055 *
    u_intensity;
  colour += vec3(0.95) * tir;

  float causticWave = 0.5 + 0.5 * sin(
    local.x * 22.0 - local.y * 15.0 + u_time * 0.7
  );
  float caustic = pointerReach * dome *
    (0.012 + causticWave * 0.018 * u_motion) * u_intensity;
  colour += vec3(0.92) * caustic;
  colour *= 1.0 - edge * (1.0 - facing) * 0.035;

  float alpha = clamp(
    (params.w + edge * 0.06) * u_opacity + fresnel * 0.12,
    0.0,
    0.88
  );
  outColor = vec4(colour * alpha, alpha);
}
`;
