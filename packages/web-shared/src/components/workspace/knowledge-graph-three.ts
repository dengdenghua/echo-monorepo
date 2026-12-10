import * as THREE from "three";

import {
  clamp,
  neighborIds,
  nodeVisualSize,
  sceneColors,
  seededUnit,
  type GraphDisplaySettings,
  type RenderedGraph,
} from "./knowledge-graph-layout";

export function makeGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, "rgba(255,255,255,0.95)");
    gradient.addColorStop(0.28, "rgba(255,255,255,0.38)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function makeLabelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font =
      '500 28px Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    const metrics = ctx.measureText(text);
    const width = clamp(metrics.width + 42, 96, 500);
    const x = (canvas.width - width) / 2;
    ctx.fillStyle = "rgba(23, 26, 31, 0.86)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, 38, width, 48, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(238, 241, 244, 0.92)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 62, 444);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function makeStarField(count: number): THREE.Points {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const radius = 900 + seededUnit(`star:${i}:r`) * 1400;
    const theta = seededUnit(`star:${i}:theta`) * Math.PI * 2;
    const phi = Math.acos(2 * seededUnit(`star:${i}:phi`) - 1);
    positions[i * 3] = Math.sin(phi) * Math.cos(theta) * radius;
    positions[i * 3 + 1] = Math.cos(phi) * radius * 0.8;
    positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * radius;
    color.setHSL(0.57, 0.08, 0.42 + seededUnit(`star:${i}:h`) * 0.24);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    size: 2.2,
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  return new THREE.Points(geometry, material);
}

function canDispose(value: unknown): value is { dispose(): void } {
  return value !== null && typeof value === "object" && "dispose" in value && typeof value.dispose === "function";
}

export function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if ("geometry" in child && canDispose(child.geometry)) child.geometry.dispose();
    if (!("material" in child)) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (!canDispose(material)) continue;
      if ("map" in material && canDispose(material.map)) material.map.dispose();
      material.dispose();
    }
  });
}

function createLinkSegments(
  positions: number[],
  color: string,
  opacity: number,
): THREE.LineSegments {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  return new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
}

export function populateGraphGroup({
  group,
  container,
  renderedGraph,
  displaySettings,
  hoverId,
  selectedId,
  glowTexture,
}: {
  group: THREE.Group;
  container: Element | null;
  renderedGraph: RenderedGraph;
  displaySettings: GraphDisplaySettings;
  hoverId: string | null;
  selectedId: string | null;
  glowTexture: THREE.CanvasTexture;
}): Map<string, THREE.Object3D> {
  const nodeMeshes = new Map<string, THREE.Object3D>();
  const colors = sceneColors(container);
  const activeNodeId = hoverId ?? selectedId;
  const activeNeighbors = activeNodeId
    ? neighborIds(renderedGraph.edges, activeNodeId)
    : new Set<string>();
  if (activeNodeId) activeNeighbors.add(activeNodeId);

  if (displaySettings.showLinks && renderedGraph.edges.length) {
    const regularPositions: number[] = [];
    const activePositions: number[] = [];
    for (const edge of renderedGraph.edges) {
      const target =
        activeNodeId &&
        (edge.source === activeNodeId || edge.target === activeNodeId)
          ? activePositions
          : regularPositions;
      target.push(
        edge.sourceNode.position.x,
        edge.sourceNode.position.y,
        edge.sourceNode.position.z,
        edge.targetNode.position.x,
        edge.targetNode.position.y,
        edge.targetNode.position.z,
      );
    }
    if (regularPositions.length) {
      group.add(
        createLinkSegments(
          regularPositions,
          colors.link,
          activeNodeId ? 0.12 : 0.42 * displaySettings.linkScale,
        ),
      );
    }
    if (activePositions.length) {
      group.add(createLinkSegments(activePositions, colors.activeLink, 0.96));
    }
  }

  const sphereDetail = renderedGraph.nodes.length > 160 ? 14 : 22;
  for (const node of renderedGraph.nodes) {
    const active = activeNeighbors.has(node.id);
    const isSelected = selectedId === node.id;
    const isHovered = hoverId === node.id;
    const size =
      nodeVisualSize(node.degree, displaySettings) *
      (isSelected || isHovered ? 1.28 : 1);
    const color = new THREE.Color(
      activeNodeId && !active ? colors.dim : node.color,
    );
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(
        size,
        sphereDetail,
        Math.max(10, sphereDetail - 4),
      ),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: activeNodeId ? (active ? 1.1 : 0.2) : 0.6,
        roughness: 0.42,
        metalness: 0.08,
        transparent: true,
        opacity: activeNodeId ? (active ? 1 : 0.38) : 0.96,
      }),
    );
    mesh.position.copy(node.position);
    mesh.userData.nodeId = node.id;

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color,
        transparent: true,
        opacity: activeNodeId ? (active ? 0.42 : 0.08) : 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.scale.setScalar(size * (active ? 6.4 : 4.2));
    glow.position.copy(node.position);

    group.add(glow, mesh);
    nodeMeshes.set(node.id, mesh);

    const showLabel =
      displaySettings.showLabels &&
      (isSelected ||
        isHovered ||
        node.matched ||
        node.degree >= 3 ||
        size > 16);
    if (showLabel) {
      const labelTexture = makeLabelTexture(node.label);
      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: labelTexture,
          transparent: true,
          opacity: activeNodeId ? (active ? 0.96 : 0.28) : 0.82,
          depthWrite: false,
        }),
      );
      label.position.copy(node.position);
      label.position.y += size + 30;
      label.scale.set(210, 53, 1);
      group.add(label);
    }
  }

  return nodeMeshes;
}
