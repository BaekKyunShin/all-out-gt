import {
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  PMREMGenerator,
  Scene,
  TextureLoader,
  Vector3,
  type Camera,
  type Material,
  type Mesh,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { askAgain } from '../../core/askAgain';
import { assetUrl } from '../../core/assetUrl';
import { SKY_META, type Conditions, type Rgb, type SkyKey } from '../../data/conditions';
import { DEG } from '../../core/math';
import { GLOBAL_UNIFORMS } from '../core/materialPatch';
import type { RenderPipeline } from '../core/pipeline';
import type { QualitySettings } from '../core/quality';
import { Sky } from './sky';
import { SKY_REFLECTION, SKY_REFLECTION_SIZE } from './skyReflection';
import { SkyPhotoUpload, configureSkyPhoto, decodeSkyPhoto } from './skyPhoto';
import { WarmQueue } from './warmQueue';

const tmp = new Vector3();
const tmpColor = new Color();
/** 반사맵을 굽는 위치(차·카메라 눈높이). 원점(y=0)에서 구우면 바닥 원판이 눈높이와 겹쳐 안 찍힌다. */
const BAKE_EYE = new Vector3(0, 2, 0);
/** 밤 창문 불빛 평균색(반사맵 속 먼 건물). */
const WINDOW_GLOW = new Color(1, 0.82, 0.6);
/** 밤 가로등 아래 노면 빛 색. */
const LAMP_GLOW = new Color(1, 0.8, 0.58);
/** 미리 받아 둘 하늘 사진 차례(레이스 설정에서 처음 넘겨 볼 만한 것부터). */
const SKY_WARM_ORDER: readonly SkyKey[] = ['night', 'overcast', 'day', 'sunset', 'snow'];
/** 하늘 사진 한 장을 다 올린 뒤 다음 장을 올리기 시작하기까지 쉬는 시간(초). */
const SKY_WARM_GAP = 0.4;
const lightSpace = new Matrix4();
const lightSpaceInv = new Matrix4();

function rgb(c: Rgb, out = new Color()): Color {
  return out.setRGB(c[0], c[1], c[2]);
}

/** 태양 고도·방위(도) → 하늘 쪽을 가리키는 단위 벡터. */
export function sunDirection(elevationDeg: number, azimuthDeg: number, out = new Vector3()): Vector3 {
  const e = elevationDeg * DEG;
  const a = azimuthDeg * DEG;
  return out.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
}

export interface ApplyOptions {
  /** 반사맵에 같이 구울 주변 실루엣(도시 건물 고리 등). 원점 기준. */
  bakeProps?: Object3D;
}

/**
 * 하늘·태양(달)·하늘빛·안개·반사맵을 한곳에서 관리한다.
 * 광원 수는 고정(태양 1 + 반구광 1)이고 조건이 바뀌면 값만 바꾼다.
 */
export class Environment {
  readonly sky = new Sky();
  readonly sun = new DirectionalLight(0xffffff, 3);
  readonly hemi = new HemisphereLight(0xffffff, 0x444444, 0.5);
  readonly fog = new FogExp2(0xffffff, 0.001);
  readonly sunDir = new Vector3(0, 1, 0);
  conditions?: Conditions;
  private readonly scene: Scene;
  private readonly renderer: WebGLRenderer;
  private envTarget?: WebGLRenderTarget;
  /** 하늘만 구운 반사맵(SKY_REFLECTION — 수면용). */
  private skyTarget?: WebGLRenderTarget;
  private shadowHalf = 85;
  private lightningTimer = 3;
  private readonly photoSkies = new Map<SkyKey, Promise<Texture | null>>();
  private readonly loadedSkies = new Map<SkyKey, Texture>();
  /** 하늘이 자리 잡은 조건: 사진을 끼웠거나 못 받아 계산 하늘로 정해졌다. */
  private skyFinalFor?: Conditions;
  /** 지금 조건의 하늘이 자리 잡으면 풀린다. 조건이 바뀌면 새 약속이 된다. */
  skyReady: Promise<void> = Promise.resolve();
  /** 지금 쓰거나 곧 쓸 하늘: 미리 받기 줄에서 이것부터 올린다. */
  private skyAsked?: SkyKey;
  /** 미리 디코드해 둔 하늘 사진을 GPU에 올릴 차례. */
  private readonly skyWarm = new WarmQueue<SkyKey>(SKY_WARM_GAP);
  /** 디코드가 끝나 GPU에 올리는 중인(또는 차례를 기다리는) 하늘 사진과, 다 올렸을 때 알릴 곳. */
  private readonly skyUploads = new Map<SkyKey, { upload: SkyPhotoUpload; done: (t: Texture | null) => void }>();
  /** 지금 띠를 올리고 있는 하늘. */
  private skyJob?: SkyKey;
  /** 미리 받기 중 디코드가 아직 안 끝난 하늘 수. */
  private skyDecoding = 0;
  /** 미리 받을 차례를 기다리는 하늘(한 장씩). 고른 하늘(skyAsked)이 있으면 그것이 먼저다. */
  private readonly skyTurns: { key: SkyKey; begin: () => void }[] = [];
  /** 메뉴 프레임이 띠를 올려 주는 동안(prewarmSkies ~ releaseSkies)인가. 아니면 다 온 하늘을 한꺼번에 올린다. */
  private skyFrames = false;
  private bakeProps?: Object3D;
  private flashLevel = 0;
  private flashDecay = 0;
  /** 번개의 세기(0~1). 「움직임 줄이기」를 켠 사람에게는 약하게 친다. */
  lightning = 1;
  /** 반사맵 굽기용 주변 재질: 도시 평균 반사율(외벽·바닥)로 햇빛·하늘빛을 받아 그늘을 채울 되튐 빛이 된다. */
  private readonly bakeFacade = new MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  private readonly bakeGround = new MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  private pipeline?: RenderPipeline;

  constructor(scene: Scene, renderer: WebGLRenderer, quality: QualitySettings) {
    this.scene = scene;
    this.renderer = renderer;
    scene.add(this.sky.mesh, this.sun, this.sun.target, this.hemi);
    scene.fog = this.fog;
    const s = this.sun.shadow;
    this.sun.castShadow = true;
    s.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    s.radius = quality.shadowRadius;
    s.bias = -0.0003;
    s.normalBias = 0.035;
    const cam = s.camera;
    cam.near = 1;
    cam.far = 700;
    this.setShadowExtent(this.shadowHalf);
  }

  setShadowExtent(half: number): void {
    this.shadowHalf = half;
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
  }

  /** 현재 번개 밝기(0~1). */
  get flash(): number {
    return this.flashLevel * this.lightning;
  }

  apply(c: Conditions, pipeline?: RenderPipeline, opts: ApplyOptions = {}): void {
    this.conditions = c;
    sunDirection(c.sunElevationDeg, c.sunAzimuthDeg, this.sunDir);
    const night = c.time === 'night';

    rgb(c.sunColor, this.sun.color);
    this.sun.intensity = c.sunIntensity;
    rgb(c.hemiSky, this.hemi.color);
    rgb(c.hemiGround, this.hemi.groundColor);
    this.hemi.intensity = c.hemiIntensity;
    rgb(c.fogColor, this.fog.color);
    this.fog.density = c.fogDensity;
    rgb(c.fogSunColor, GLOBAL_UNIFORMS.uFogSunColor.value);
    GLOBAL_UNIFORMS.uWetness.value = c.wetness;
    GLOBAL_UNIFORMS.uSnow.value = c.snowCover;
    GLOBAL_UNIFORMS.uWindowLights.value = c.windowLights;
    GLOBAL_UNIFORMS.uStreetLights.value = c.streetLights;
    GLOBAL_UNIFORMS.uTailLight.value = c.tailLight;

    const clear = 1 - c.cloudCover;
    const horizon = rgb(c.skyHorizon);
    const fog = rgb(c.fogColor);
    // 지평선 가까운 하늘을 안개색에 맞춰 먼 건물과 하늘 사이에 띠가 생기지 않게 한다.
    horizon.lerp(fog, 0.55);
    const zenith = rgb(c.skyZenith);
    const lit = rgb(c.sunColor).multiplyScalar(night ? 0.08 : 0.55 + 0.6 * clear).add(tmpColor.copy(horizon).multiplyScalar(0.6));
    const shade = zenith.clone().lerp(horizon, 0.5).multiplyScalar(night ? 0.6 : 0.62);
    this.sky.set({
      zenith,
      horizon,
      ground: horizon.clone().multiplyScalar(0.45),
      sunDir: this.sunDir,
      sunColor: rgb(c.sunColor),
      sunDisk: night ? 0 : (c.time === 'sunset' ? 30 : 60) * clear,
      sunGlow: night ? 0.2 : (c.sunIntensity / 3.3) * (c.time === 'sunset' ? 1.6 : 0.8),
      haze: night ? 0 : c.time === 'sunset' ? 0.75 * clear + 0.1 : 0.12,
      moon: night,
      cloudCover: c.cloudCover,
      cloudLit: lit,
      cloudShade: shade,
      stars: c.stars * clear,
    });

    if (pipeline) {
      this.pipeline = pipeline;
      pipeline.setExposure(c.exposure, c.autoExposure);
      pipeline.setGrade(c);
      pipeline.setBloom({ intensity: c.bloomIntensity, threshold: c.bloomThreshold, radius: c.bloomRadius });
      pipeline.setAo({ radius: c.aoRadius, intensity: c.aoIntensity, falloff: c.aoFalloff });
      if (pipeline.speed) pipeline.speed.lineLight = c.speedLines;
    }
    this.bakeProps = opts.bakeProps;
    this.applyPhotoSky(c);
    this.bake(c, opts.bakeProps);
  }

  /**
   * 이 조건의 하늘 사진을 받아 GPU에 올려 두기만 한다(끼우지 않는다). 끝난 뒤 apply하면 계산 하늘을 거치지 않는다. 받지 못해도 끝난다.
   * 미리 받기(prewarmSkies) 중이면 프레임마다 warmSkies가 이 하늘부터 올린다.
   */
  async prepare(c: Conditions): Promise<void> {
    this.skyAsked = c.skyMap;
    if (!this.loadedSkies.has(c.skyMap)) await this.loadPhotoSky(c.skyMap);
  }

  /** 실사 하늘 사진을 적용한다. 아직 안 받았으면 받는 동안 계산 하늘을 쓰고, 도착하면 바꿔 끼우고 반사맵을 다시 굽는다. */
  private applyPhotoSky(c: Conditions): void {
    const meta = SKY_META[c.skyMap];
    const tex = this.loadedSkies.get(c.skyMap);
    this.skyAsked = c.skyMap;
    const fog = rgb(c.fogColor);
    const tint = rgb(c.skyTint);
    const tintTop = rgb(c.skyZenithTint);
    const fogBlend = Math.min(0.85, Math.abs(c.fogDensity) / 0.006);
    this.sky.setPhoto(tex ?? null, meta.scale * c.skyIntensity, tint, tintTop, c.skyFlatten, c.skyRotationDeg * DEG, fog, fogBlend, c.skyGrey);
    if (tex) {
      this.skyFinalFor = c;
      this.skyReady = Promise.resolve();
      return;
    }
    this.skyReady = this.loadPhotoSky(c.skyMap).then((loaded) => {
      if (this.conditions !== c) return;
      this.skyFinalFor = c;
      if (!loaded) return;
      this.sky.setPhoto(loaded, meta.scale * c.skyIntensity, tint, tintTop, c.skyFlatten, c.skyRotationDeg * DEG, fog, fogBlend, c.skyGrey);
      this.bake(c, this.bakeProps);
    });
  }

  private skyUrl(key: SkyKey): string {
    return assetUrl(`assets/sky/${key}.webp`);
  }

  private skyAnisotropy(): number {
    return Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
  }

  private loadPhotoSky(key: SkyKey): Promise<Texture | null> {
    let p = this.photoSkies.get(key);
    if (!p) {
      const mine: Promise<Texture | null> = askAgain(() => new TextureLoader().loadAsync(this.skyUrl(key)))
        .then((t) => {
          this.loadedSkies.set(key, configureSkyPhoto(t, this.skyAnisotropy()));
          return t;
        })
        .catch(() => {
          // 담아 두지 않는다: 다음에 쓸 때 다시 받는다.
          if (this.photoSkies.get(key) === mine) this.photoSkies.delete(key);
          return null;
        });
      this.photoSkies.set(key, (p = mine));
    }
    return p;
  }

  /**
   * 아직 안 받은 하늘 사진을 미리 받아 다른 스레드에서 디코드해 둔다(메뉴에 들어올 때).
   * 레이스 설정에서 시간대·날씨를 처음 넘겨 볼 때 사진을 디코드·올리느라 130~160ms 멈추던 것을 없앤다.
   * GPU에 올리는 일은 warmSkies가 프레임마다 띠 하나씩 나눠 한다. 메뉴를 떠날 때 releaseSkies로 내놓는다(장당 GPU 89MB).
   */
  prewarmSkies(): void {
    if (typeof createImageBitmap !== 'function') return;
    this.skyFrames = true;
    // 한 장씩 차례로 디코드한다(한꺼번에 하면 디코드 메모리가 겹친다). 다음 장은 앞 장의 디코드가 끝나면 시작한다(올리기까지 기다리지는 않는다).
    const resting = this.skyDecoding === 0;
    for (const key of SKY_WARM_ORDER) {
      if (this.photoSkies.has(key)) continue;
      const decoded = new Promise<void>((begin) => this.skyTurns.push({ key, begin })).then(() => askAgain(() => decodeSkyPhoto(this.skyUrl(key))));
      this.skyDecoding++;
      const p: Promise<Texture | null> = decoded
        .then((parts) => {
          // 디코드하는 사이 메뉴를 떠났으면(releaseSkies가 이 요청을 지웠으면) 버린다.
          if (this.photoSkies.get(key) !== p) {
            for (const b of parts.strips) b.close();
            return null;
          }
          const upload = new SkyPhotoUpload(parts, this.skyAnisotropy());
          // 쓸 하늘을 디코드하는 사이 메뉴를 떠났다: 띠를 올려 줄 메뉴 프레임이 없다.
          if (!this.skyFrames) {
            upload.finish(this.renderer);
            this.loadedSkies.set(key, upload.texture);
            return upload.texture;
          }
          this.skyWarm.add(key);
          // 다 올라간 뒤에야 쓸 수 있다.
          return new Promise<Texture | null>((done) => this.skyUploads.set(key, { upload, done }));
        })
        .catch(() => {
          // 디코드를 못 하면 기존 방식(<img>)으로 받는다.
          if (this.photoSkies.get(key) !== p) return null;
          this.photoSkies.delete(key);
          return this.loadPhotoSky(key);
        });
      this.photoSkies.set(key, p);
      // 디코드가 끝나면(위에서 올릴 차례에 넣은 뒤) 센다.
      const decodedOne = (): void => {
        this.skyDecoding--;
        this.nextSkyTurn();
      };
      void decoded.then(decodedOne, decodedOne);
    }
    if (resting) this.nextSkyTurn();
  }

  private nextSkyTurn(): void {
    const asked = this.skyTurns.findIndex((t) => t.key === this.skyAsked);
    this.skyTurns.splice(Math.max(0, asked), 1)[0]?.begin();
  }

  /**
   * 메뉴 프레임마다: 디코드가 끝난 하늘 사진을 프레임마다 띠 하나씩(5ms쯤) GPU에 올린다.
   * 쉬는 프레임(idle: 화면 전환·미리보기 적용 중이 아님)에만 한다. 다만 지금 고른 하늘(prepare·apply)이 아직 안 올라갔으면 그것부터 쉬지 않고 올린다.
   * 이번 프레임에 띠를 올렸는지 돌려준다(그 프레임엔 다른 무거운 일 — 반투명한 차 되살리기 — 이 쉰다).
   */
  warmSkies(dt: number, idle: boolean): boolean {
    const wanted = this.skyAsked;
    const urgent = wanted !== undefined && this.skyUploads.has(wanted);
    if (urgent) this.skyJob = wanted;
    else if (this.skyJob === undefined || !this.skyUploads.has(this.skyJob)) this.skyJob = this.nextSkyJob(dt, idle);
    const key = this.skyJob;
    if (key === undefined || !(idle || urgent)) return false;
    const job = this.skyUploads.get(key)!;
    if (job.upload.step(this.renderer)) this.finishSky(key);
    return true;
  }

  /** 다음에 올릴 하늘(차례·간격은 WarmQueue). 이미 처리된 것은 건너뛴다. */
  private nextSkyJob(dt: number, idle: boolean): SkyKey | undefined {
    const key = this.skyWarm.next(dt, idle);
    return key !== undefined && this.skyUploads.has(key) ? key : undefined;
  }

  /** 다 올린 하늘 사진을 쓸 수 있게 내놓는다(기다리던 적용이 있으면 이어진다). */
  private finishSky(key: SkyKey): void {
    const job = this.skyUploads.get(key);
    if (!job) return;
    this.skyUploads.delete(key);
    if (this.skyJob === key) this.skyJob = undefined;
    this.loadedSkies.set(key, job.upload.texture);
    job.done(job.upload.texture);
  }

  /**
   * 지금 쓰는 하늘 사진만 남기고 나머지의 GPU·디코드 메모리를 내놓는다(메뉴에서 레이스로 넘어갈 때).
   * 레이스 중 시간대·날씨를 바꾸면(개발 키) 그때 다시 받는다.
   */
  releaseSkies(): void {
    const keep = this.conditions?.skyMap;
    this.skyFrames = false;
    this.skyWarm.clear();
    this.skyJob = undefined;
    for (const [key, job] of this.skyUploads) {
      if (key === keep) {
        // 지금 쓸 하늘이 올라가는 중이면 남은 띠를 마저 올린다.
        job.upload.finish(this.renderer);
        this.finishSky(key);
        continue;
      }
      job.upload.dispose();
      job.done(null);
    }
    this.skyUploads.clear();
    for (const [key, t] of this.loadedSkies) {
      if (key === keep) continue;
      t.dispose();
      this.loadedSkies.delete(key);
    }
    for (const key of [...this.photoSkies.keys()]) if (key !== keep) this.photoSkies.delete(key);
  }

  /** 하늘 사진을 미리 받는 중인지(디코드 또는 GPU에 올리기가 남았다): 띠 올리기는 프레임이 길어 메뉴 성능 표본에서 뺀다. */
  get warmingSkies(): boolean {
    return this.skyDecoding > 0 || this.skyUploads.size > 0;
  }

  /** 지금 조건의 하늘이 자리 잡았는지: 사진을 받아 끼웠거나, 못 받아 계산 하늘로 정해졌다(받는 중이면 거짓). */
  get skySettled(): boolean {
    return this.conditions !== undefined && this.skyFinalFor === this.conditions;
  }

  /** 지금 GPU에 올라가 있어 바로 쓸 수 있는 하늘 사진(시험·디버그용). */
  get heldSkies(): SkyKey[] {
    return [...this.loadedSkies.keys()];
  }

  /** 배경이 늦게 바뀌었다(알프스의 땅·산 도착, 시간대 빛 교체): 지금 조건으로 반사맵만 다시 굽는다. */
  rebake(): void {
    if (this.conditions) this.bake(this.conditions, this.bakeProps);
  }

  /**
   * 하늘 + 주변 실루엣을 PMREM 반사맵으로 굽는다(조건이 바뀔 때만).
   * 주변(건물 고리·바닥)은 도시 평균 반사율 재질로 바꿔 구워, 그늘진 벽·차·창이 하늘빛과 함께
   * 햇빛 받은 건물·노면에서 튀는 빛을 받게 한다(밤에는 창문·가로등 불빛).
   */
  private bake(c: Conditions, props?: Object3D): void {
    const envScene = new Scene();
    envScene.fog = new FogExp2(this.fog.color.getHex(), this.fog.density * 0.6);
    const skyClone = this.sky.cloneForBake(1500);
    envScene.add(skyClone);
    const sun = new DirectionalLight(this.sun.color, this.sun.intensity);
    sun.position.copy(this.sunDir).multiplyScalar(100);
    envScene.add(sun, new HemisphereLight(this.hemi.color, this.hemi.groundColor, this.hemi.intensity));
    const pmrem = new PMREMGenerator(this.renderer);
    // 하늘만(수면 반사용): 주변 실루엣을 넣기 전에 굽는다.
    const skyTarget = pmrem.fromScene(envScene, 0, 0.5, 3000, { size: SKY_REFLECTION_SIZE, position: BAKE_EYE });
    this.skyTarget?.dispose();
    this.skyTarget = skyTarget;
    SKY_REFLECTION.texture = skyTarget.texture;
    SKY_REFLECTION.intensity = c.envIntensity;
    const swapped: [Mesh, Material | Material[]][] = [];
    // 실제 땅·산을 넣는 배경(알프스)은 재질을 그대로 쓰고, 눈높이도 그 땅 위로 옮긴다(원점은 땅속이다).
    const keep = props?.userData['keep'] === true;
    const eye = props?.userData['eye'] as [number, number, number] | undefined;
    const at = eye ? new Vector3(...eye) : BAKE_EYE;
    if (props && keep) {
      sun.position.add(at);
      sun.target.position.copy(at);
      envScene.add(sun.target, props);
      skyClone.position.copy(at);
      skyClone.scale.multiplyScalar(6);
    } else if (props) {
      rgb(c.facadeAlbedo, this.bakeFacade.color);
      this.bakeFacade.emissive.copy(WINDOW_GLOW).multiplyScalar(c.windowLights * 0.09);
      rgb(c.groundAlbedo, this.bakeGround.color);
      this.bakeGround.emissive.copy(LAMP_GLOW).multiplyScalar(c.groundGlow * c.streetLights);
      props.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        const box = m.geometry.boundingBox!;
        swapped.push([m, m.material]);
        m.material = box.max.y - box.min.y < 1 ? this.bakeGround : this.bakeFacade;
      });
      envScene.add(props);
    }
    // 등은 곁의 땅만 밝힌다: 굽는 자리가 투광등 밑이면 서킷 전체가 그 바닥에서 튄 빛에 물든다(어두운 사막의 길과 바위까지).
    const lamps = GLOBAL_UNIFORMS.uStreetLights.value;
    if (props?.userData['lampsOff'] === true) GLOBAL_UNIFORMS.uStreetLights.value = 0;
    const target = pmrem.fromScene(envScene, 0, 0.5, keep ? 12000 : 3000, { size: 512, position: at });
    GLOBAL_UNIFORMS.uStreetLights.value = lamps;
    pmrem.dispose();
    // 하늘 복제본의 구는 굽기마다 새로 만든다: 버리지 않으면 조건·트랙을 바꿀 때마다 GPU에 쌓인다(재질은 본 하늘 것).
    skyClone.geometry.dispose();
    for (const [m, mat] of swapped) m.material = mat;
    if (props) envScene.remove(props);
    this.envTarget?.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture;
    this.scene.environmentIntensity = c.envIntensity;
  }

  /**
   * 매 프레임: 하늘을 카메라에 붙이고, 그림자 범위를 차 앞쪽으로 옮기고(텍셀 단위로 고정해 떨림 방지),
   * 번개를 친다.
   */
  update(dt: number, focus: Vector3, camera: Camera): void {
    const c = this.conditions;
    const cp = camera.position;
    this.updateLightning(dt, c);
    // 번개처럼 짧게 번쩍이는 빛에는 눈 적응이 반응하지 않게 붙잡는다.
    this.pipeline?.holdExposure(this.flash > 0.01);
    this.sky.update(dt, cp.x, cp.y, cp.z, this.flash);
    GLOBAL_UNIFORMS.uTime.value += dt;
    GLOBAL_UNIFORMS.uFogSunDirView.value.copy(this.sunDir).transformDirection(camera.matrixWorldInverse);

    camera.getWorldDirection(tmp);
    tmp.y = 0;
    if (tmp.lengthSq() > 1e-6) tmp.normalize();
    const cx = focus.x + tmp.x * this.shadowHalf * 0.45;
    const cy = focus.y;
    const cz = focus.z + tmp.z * this.shadowHalf * 0.45;
    // 빛 공간에서 텍셀 크기 단위로 반올림.
    lightSpace.lookAt(new Vector3(0, 0, 0), tmp.copy(this.sunDir).negate(), new Vector3(0, 1, 0));
    lightSpaceInv.copy(lightSpace).invert();
    const p = new Vector3(cx, cy, cz).applyMatrix4(lightSpaceInv);
    const texel = (this.shadowHalf * 2) / this.sun.shadow.mapSize.x;
    p.x = Math.round(p.x / texel) * texel;
    p.y = Math.round(p.y / texel) * texel;
    p.applyMatrix4(lightSpace);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(this.sunDir, 350);
    this.sun.target.updateMatrixWorld();
  }

  private updateLightning(dt: number, c: Conditions | undefined): void {
    if (!c?.lightning) {
      this.flashLevel = 0;
      return;
    }
    this.lightningTimer -= dt;
    if (this.lightningTimer <= 0) {
      this.flashLevel = 1;
      this.flashDecay = 5 + Math.random() * 6;
      this.lightningTimer = 6 + Math.random() * 12;
    }
    // 한두 번 깜빡이며 사그라든다.
    this.flashLevel = Math.max(0, this.flashLevel - dt * this.flashDecay);
    const flicker = this.flashLevel > 0.3 && Math.random() < 0.15 ? 0.4 : 0;
    this.hemi.intensity = c.hemiIntensity * (1 + (this.flashLevel + flicker) * this.lightning * 6);
  }
}
