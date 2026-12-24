// chalets.mjs가 헤드리스 크로미움에서 부르는 찍기: 집 스캔을 바로 세우고 면마다 정면에서(직교 투영) 색만 찍는다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
const scene = new THREE.Scene();
let root = null;

/** 스캔을 읽고 바로 세운다. tilt·yaw는 도, 배율은 원본 단위 → m, origin은 원본 좌표. */
window.loadScan = async (url, { drop, tilt = [0, 0], yaw, scale, origin }) => {
  root?.removeFromParent();
  const { scene: model } = await new GLTFLoader().loadAsync(url);
  const gone = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (drop && new RegExp(drop, 'i').test(`${o.name} ${o.material.name}`)) gone.push(o);
    const { map } = o.material;
    o.material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
    if (map) map.anisotropy = 16;
  });
  for (const o of gone) o.removeFromParent();
  root = new THREE.Group();
  root.add(model);
  root.matrixAutoUpdate = false;
  const rad = Math.PI / 180;
  const next = new THREE.Matrix4();
  root.matrix.makeRotationX(tilt[0] * rad).multiply(next.makeRotationZ(tilt[1] * rad)).multiply(next.makeRotationY(yaw * rad)).multiply(next.makeScale(scale, scale, scale)).multiply(next.makeTranslation(-origin[0], -origin[1], -origin[2]));
  root.matrixWorldNeedsUpdate = true;
  scene.add(root);
  scene.updateMatrixWorld(true);
};

/** 틀(frameOf)대로 한 장. 면에서 front m 앞부터 behind m 뒤까지만 보인다(앞을 가리는 처마·덤불을 자른다). 빈 곳은 알파 0. */
window.shootFace = ({ n, u, v, rect, depth }, front, behind, w, h) => {
  renderer.setSize(w, h, false);
  renderer.setClearColor(0x000000, 0);
  const cam = new THREE.OrthographicCamera(rect[0], rect[1], rect[3], rect[2], 0, front + behind);
  cam.matrixAutoUpdate = false;
  cam.matrix.makeBasis(new THREE.Vector3(...u), new THREE.Vector3(...v), new THREE.Vector3(...n)).setPosition(new THREE.Vector3(...n).multiplyScalar(depth + front));
  cam.matrixWorldNeedsUpdate = true;
  cam.updateMatrixWorld(true);
  renderer.render(scene, cam);
  return renderer.domElement.toDataURL('image/png');
};
window.scanReady = true;
