import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.04, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.32)');
  grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.12)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function setupStudioEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean
): { shadowTex: THREE.CanvasTexture; contactShadowDisc: THREE.Mesh } {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  pmremGenerator.dispose();

  // Front, side & dorsal sculpting studio lighting rig
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x475569, 0.72);
  hemiLight.position.set(0, 8, 0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.58);
  keyLight.position.set(3.6, 5.4, 4.8);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 16;
  const d = 3.2;
  keyLight.shadow.camera.left = -d;
  keyLight.shadow.camera.right = d;
  keyLight.shadow.camera.top = d;
  keyLight.shadow.camera.bottom = -d;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.76);
  fillLight.position.set(-4.2, 2.4, 3.2);
  scene.add(fillLight);

  const sideLightRight = new THREE.DirectionalLight(0xf8fafc, 0.48);
  sideLightRight.position.set(5.5, 2.2, -0.4);
  scene.add(sideLightRight);

  const sideLightLeft = new THREE.DirectionalLight(0xf8fafc, 0.48);
  sideLightLeft.position.set(-5.5, 2.2, -0.4);
  scene.add(sideLightLeft);

  const rimLight = new THREE.DirectionalLight(0xfffaf0, 1.15);
  rimLight.position.set(-2.6, 4.4, -4.8);
  scene.add(rimLight);

  const backFillLight = new THREE.DirectionalLight(0xdbeafe, 0.56);
  backFillLight.position.set(3.4, 2.2, -4.2);
  scene.add(backFillLight);

  if (!isSoftwareGl) {
    RectAreaLightUniformsLib.init();
    const softbox = new THREE.RectAreaLight(0xffffff, 1.6, 3.2, 3.2);
    softbox.position.set(-3.5, 3.0, 3.0);
    softbox.lookAt(0, 0, 0);
    scene.add(softbox);
  }

  const shadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const contactShadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.8), shadowMat);
  contactShadowDisc.rotation.x = -Math.PI / 2;
  contactShadowDisc.position.set(0, -1.68, 0);
  scene.add(contactShadowDisc);

  return { shadowTex, contactShadowDisc };
}
