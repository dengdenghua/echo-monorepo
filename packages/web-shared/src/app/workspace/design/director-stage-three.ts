import * as THREE from "three";

import type { ModelEntity, Pose, PropEntity } from "./director-stage-types";

export function makeMannequin(): THREE.Group {
  const root = new THREE.Group();
  root.name = "角色A";
  const material = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    roughness: 0.48,
    metalness: 0.05,
  });
  const jointMaterial = new THREE.MeshStandardMaterial({ color: 0x2563eb });
  const mesh = (
    geometry: THREE.BufferGeometry,
    y: number,
    materialRef = material,
  ) => {
    const item = new THREE.Mesh(geometry, materialRef);
    item.position.y = y;
    item.castShadow = true;
    root.add(item);
    return item;
  };
  mesh(new THREE.SphereGeometry(0.18, 24, 16), 1.72, jointMaterial).name =
    "head";
  mesh(new THREE.CapsuleGeometry(0.23, 0.55, 8, 16), 1.15).name = "body";
  const armGeometry = new THREE.CapsuleGeometry(0.07, 0.58, 6, 12);
  const legGeometry = new THREE.CapsuleGeometry(0.09, 0.68, 6, 12);
  for (const [name, x] of [
    ["leftArm", -0.33],
    ["rightArm", 0.33],
  ] as const) {
    const arm = mesh(armGeometry, 1.25);
    arm.name = name;
    arm.position.x = x;
  }
  for (const [name, x] of [
    ["leftLeg", -0.13],
    ["rightLeg", 0.13],
  ] as const) {
    const leg = mesh(legGeometry, 0.42);
    leg.name = name;
    leg.position.x = x;
  }
  return root;
}

export function applyPose(root: THREE.Group, pose: Pose): void {
  const leftArm = root.getObjectByName("leftArm");
  const rightArm = root.getObjectByName("rightArm");
  const leftLeg = root.getObjectByName("leftLeg");
  const rightLeg = root.getObjectByName("rightLeg");
  [leftArm, rightArm, leftLeg, rightLeg].forEach((part) =>
    part?.rotation.set(0, 0, 0),
  );
  root.rotation.x = 0;
  if (pose === "tpose") {
    if (leftArm) leftArm.rotation.z = Math.PI / 2;
    if (rightArm) rightArm.rotation.z = -Math.PI / 2;
  } else if (pose === "walk" || pose === "run") {
    const amount = pose === "run" ? 0.92 : 0.55;
    if (leftArm) leftArm.rotation.x = amount;
    if (rightArm) rightArm.rotation.x = -amount;
    if (leftLeg) leftLeg.rotation.x = -amount * 0.78;
    if (rightLeg) rightLeg.rotation.x = amount * 0.78;
    root.rotation.x = pose === "run" ? 0.22 : 0;
  } else if (pose === "wave") {
    if (rightArm) rightArm.rotation.z = -2.2;
  } else if (pose === "sit" || pose === "drive") {
    root.rotation.x = -0.08;
    if (leftLeg) leftLeg.rotation.x = -1.35;
    if (rightLeg) rightLeg.rotation.x = -1.35;
    if (pose === "drive") {
      if (leftArm) leftArm.rotation.x = -1.1;
      if (rightArm) rightArm.rotation.x = -1.1;
    }
  } else if (pose === "jump" || pose === "hands_up" || pose === "spell") {
    if (leftArm) leftArm.rotation.z = 2.45;
    if (rightArm) rightArm.rotation.z = -2.45;
    if (pose === "jump") {
      if (leftLeg) leftLeg.rotation.x = -0.45;
      if (rightLeg) rightLeg.rotation.x = 0.45;
    }
  } else if (pose === "squat" || pose === "kneel") {
    root.rotation.x = 0.18;
    if (leftLeg) leftLeg.rotation.x = -1.05;
    if (rightLeg) rightLeg.rotation.x = pose === "kneel" ? -1.55 : -1.05;
  } else if (pose === "lie") {
    root.rotation.x = Math.PI / 2;
  } else if (pose === "bow") {
    root.rotation.x = 0.72;
  } else if (pose === "akimbo") {
    if (leftArm) leftArm.rotation.z = 0.9;
    if (rightArm) rightArm.rotation.z = -0.9;
  } else if (pose === "think") {
    if (rightArm) rightArm.rotation.z = -2.15;
    if (rightArm) rightArm.rotation.x = -0.7;
  } else if (pose === "fight") {
    if (leftArm) leftArm.rotation.x = -1.25;
    if (rightArm) rightArm.rotation.x = -0.8;
    if (leftLeg) leftLeg.rotation.x = 0.35;
  } else if (pose === "aim" || pose === "sword") {
    if (leftArm) leftArm.rotation.x = -1.45;
    if (rightArm) rightArm.rotation.x = -1.45;
  }
}

export function makeDeclarativeModel(model: ModelEntity): THREE.Group {
  const root = new THREE.Group();
  root.name = model.name;
  root.userData.entityId = model.id;
  for (const part of model.parts) {
    const [width = 1, height = 1, depth = 1] = part.size;
    let geometry: THREE.BufferGeometry;
    if (part.shape === "sphere") {
      geometry = new THREE.SphereGeometry(
        Math.max(width, height, depth) / 2,
        28,
        18,
      );
    } else if (part.shape === "cylinder") {
      geometry = new THREE.CylinderGeometry(
        Math.max(width, depth) / 2,
        Math.max(width, depth) / 2,
        height,
        28,
      );
    } else if (part.shape === "cone") {
      geometry = new THREE.ConeGeometry(Math.max(width, depth) / 2, height, 28);
    } else {
      geometry = new THREE.BoxGeometry(width, height, depth);
    }
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(part.color),
      metalness: part.metalness ?? 0,
      roughness: part.roughness ?? 0.55,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = part.name;
    mesh.position.fromArray(part.position);
    mesh.rotation.set(
      THREE.MathUtils.degToRad(part.rotation[0] ?? 0),
      THREE.MathUtils.degToRad(part.rotation[1] ?? 0),
      THREE.MathUtils.degToRad(part.rotation[2] ?? 0),
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  root.position.fromArray(model.position ?? [0, 0, 0]);
  const rotation = model.rotation ?? [0, 0, 0];
  root.rotation.set(
    THREE.MathUtils.degToRad(rotation[0] ?? 0),
    THREE.MathUtils.degToRad(rotation[1] ?? 0),
    THREE.MathUtils.degToRad(rotation[2] ?? 0),
  );
  root.scale.fromArray(model.scale ?? [1, 1, 1]);
  root.userData.basePosition = root.position.toArray();
  root.userData.baseRotationY = root.rotation.y;
  return root;
}

export function makeProp(prop: PropEntity): THREE.Group {
  const root = new THREE.Group();
  root.name = prop.name;
  root.userData.entityId = prop.id;
  const [width = 1, height = 1, depth = 1] = prop.size;
  let geometry: THREE.BufferGeometry;
  if (prop.shape === "sphere") {
    geometry = new THREE.SphereGeometry(0.5, 24, 16);
  } else if (prop.shape === "cylinder") {
    geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
  } else if (prop.shape === "cone") {
    geometry = new THREE.ConeGeometry(0.5, 1, 24);
  } else {
    geometry = new THREE.BoxGeometry(1, 1, 1);
  }
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(prop.color),
      roughness: 0.62,
      metalness:
        prop.assetId === "car" || prop.assetId === "barrel" ? 0.2 : 0.02,
    }),
  );
  mesh.scale.set(width, height, depth);
  mesh.position.y = height / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);
  root.position.fromArray(prop.position ?? [0, 0, 0]);
  const rotation = prop.rotation ?? [0, 0, 0];
  root.rotation.set(
    THREE.MathUtils.degToRad(rotation[0] ?? 0),
    THREE.MathUtils.degToRad(rotation[1] ?? 0),
    THREE.MathUtils.degToRad(rotation[2] ?? 0),
  );
  root.scale.fromArray(prop.scale ?? [1, 1, 1]);
  root.userData.basePosition = root.position.toArray();
  root.userData.baseRotationY = root.rotation.y;
  return root;
}
