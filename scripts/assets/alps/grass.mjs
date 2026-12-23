// 길가의 풀 띠 그림: Poly Haven 풀 포기 스캔(CC0)을 옆에서 본 모습으로 빽빽이 심어 찍는다(가로로 이어진다).
// 색은 제 평균으로 나눠 「둘레보다 얼마나 밝은가」만 남긴다 → 게임에서 그 자리 땅 색을 곱한다. public/assets/alps/grass.webp
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { CACHE, OUT, addCredit, download, ensureDir, polyHavenAuthors, polyHavenModel } from '../lib.mjs';
import { serve } from '../treeAtlas.mjs';
import { LIN } from './color.mjs';

const ID = 'grass_medium_01';
/** 띠의 화소와 실제 크기(m) — src/render/track/scenery/alpine/grass.ts의 STRIP과 같다. */
const W = 1024;
const H = 256;
const SIZE = { w: 0.8, h: 0.2 };

export async function grass() {
  const dir = await polyHavenModel(ID);
  const alpha = await download(`https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/${ID}/${ID}_alpha_1k.jpg`, join(dir, 'alpha.jpg'));
  addCredit({ key: `model-${ID}`, title: ID, authors: await polyHavenAuthors(ID), source: `https://polyhaven.com/a/${ID}`, license: 'CC0' });
  const server = await serve({ '/model/': dir });
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log('  [page error]', e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/blank`);
    const png = await page.evaluate(async ({ id, W, H, SIZE, alpha }) => {
      const T = await import('three');
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const r = new T.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
      r.setSize(W * 4, H * 4);
      r.setClearColor(0, 0);
      const scene = new T.Scene();
      const cam = new T.OrthographicCamera(-SIZE.w / 2, SIZE.w / 2, SIZE.h, 0, -5, 5);
      let seed = 11;
      const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const gltf = await new GLTFLoader().loadAsync(`/model/${id}.gltf`);
      const tufts = [];
      gltf.scene.traverse((o) => o.isMesh && tufts.push(o));
      const map = tufts[0].material.map;
      const cut = await new T.TextureLoader().loadAsync(`/model/${alpha}`);
      cut.flipY = false;
      const plant = (o, x, y, z, k, yaw, shade) => {
        const m = new T.Mesh(o.geometry, new T.MeshBasicMaterial({ map, alphaMap: cut, alphaTest: 0.6, side: T.DoubleSide, color: new T.Color().setScalar(shade) }));
        const b = o.geometry.boundingBox;
        const c = b.getCenter(new T.Vector3());
        m.position.set(-c.x, -b.min.y, -c.z);
        const g = new T.Group();
        g.add(m);
        g.scale.setScalar(k);
        g.rotation.y = yaw;
        g.position.set(x, y, z);
        scene.add(g);
      };
      for (const o of tufts) o.geometry.computeBoundingBox();
      for (let i = 0; i < 58; i++) {
        const o = tufts[Math.floor(rand() * tufts.length)];
        const tall = o.geometry.boundingBox.max.y - o.geometry.boundingBox.min.y;
        const depth = rand();
        // 뒤쪽 포기일수록 키가 크고 어둡다(겹친 풀의 그늘).
        const k = Math.min(2.2, (0.08 + 0.1 * (1 - depth) + rand() * 0.05) / Math.max(tall, 0.06));
        const at = [(rand() - 0.5) * SIZE.w, -0.012, depth * 3 - 1.5, k, rand() * 6.28, 0.4 + depth * 0.6 + rand() * 0.3];
        plant(o, ...at);
        if (Math.abs(at[0]) > SIZE.w / 2 - 0.25) plant(o, at[0] - Math.sign(at[0]) * SIZE.w, ...at.slice(1));
      }
      r.render(scene, cam);
      return r.domElement.toDataURL('image/png').split(',')[1];
    }, { id: ID, W, H, SIZE, alpha: alpha.split('/').pop() });
    const { data } = await sharp(Buffer.from(png, 'base64')).resize(W, H, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const mean = [0, 0, 0];
    let n = 0;
    for (let k = 0; k < W * H; k++) if (data[k * 4 + 3] > 127) {
      for (let c = 0; c < 3; c++) mean[c] += LIN[data[k * 4 + c]];
      n++;
    }
    const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const base = luma(...mean) / n;
    for (let k = 0; k < W * H; k++) {
      const rgb = [0, 1, 2].map((c) => LIN[data[k * 4 + c]]);
      const l = data[k * 4 + 3] > 8 ? luma(...rgb) / base : 1;
      // 밝고 어두움은 그대로, 색기는 조금만(마른 이삭이 보랏빛이 되지 않게).
      for (let c = 0; c < 3; c++) data[k * 4 + c] = Math.min(255, Math.round(100 * l * Math.min(1.6, (rgb[c] / ((mean[c] / n) * Math.max(l, 0.05))) ** 0.3 || 1)));
    }
    const out = await sharp(data, { raw: { width: W, height: H, channels: 4 } }).webp({ quality: 82, alphaQuality: 90, effort: 5 }).toFile(join(ensureDir(join(OUT, 'alps')), 'grass.webp'));
    console.log(`풀 띠 ${(out.size / 1024).toFixed(0)}KB · 덮인 화소 ${((n / (W * H)) * 100).toFixed(0)}%`);
  } finally {
    await browser.close();
    server.close();
  }
}
