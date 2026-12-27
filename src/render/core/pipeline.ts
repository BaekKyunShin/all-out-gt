import { N8AOPostPass } from 'n8ao';
import { BlendFunction, BloomEffect, EffectComposer, EffectPass, RenderPass } from 'postprocessing';
import { HalfFloatType, NoToneMapping, PCFShadowMap, SRGBColorSpace, WebGLRenderer, type Camera, type PerspectiveCamera, type Scene, type WebGLRenderTarget } from 'three';
import type { AutoExposureSettings } from './autoExposure';
import { AutoExposurePass } from './autoExposurePass';
import { steadyCutouts } from './cutout';
import { FinishEffect, type ToneMode } from './finishEffect';
import { FocusBlur } from './focusBlur';
import type { MotionBlur } from './motionBlur';
import { renderLadder, type QualitySettings, type RenderRung } from './quality';
import { SpeedEffect } from './speedEffect';
import { RoadReflections } from './ssr';

type Rgb3 = readonly [number, number, number];

/** 색 보정(시간대별). 대비는 로그 공간 기울기, 색조는 밝기 1로 맞춘 배수. */
export interface GradeSettings {
  contrast: number;
  saturation: number;
  temperature: number;
  shadowTint: Rgb3;
  highlightTint: Rgb3;
}

/** 블룸: threshold는 기본 노출을 곱한 화면 기준 밝기(1 = 흰 종이). 눈 적응 보정은 빼고 본다(빛 번짐은 장면 빛의 세기를 따른다). */
export interface BloomSettings {
  intensity: number;
  threshold: number;
  radius: number;
}

/** AO: 반경(m)·세기(거듭제곱)·깊이 차 감쇠(반경 배수). */
export interface AoSettings {
  radius: number;
  intensity: number;
  falloff: number;
}

export interface PipelineOptions {
  /** 낮은 품질이나 비교 테스트에서 속도 효과를 아예 빼고 만든다. */
  speedEffect?: boolean;
  /** 카메라 모션 블러(깊이 버퍼 필요). 기본: 품질 낮음이 아니면 켠다. */
  motionBlur?: boolean;
  toneMode?: ToneMode;
  /** 젖은 노면 화면 공간 반사(ssr.ts). 기본: 품질 낮음이 아니면 켠다(마른 날은 패스가 스스로 쉰다). */
  reflections?: boolean;
  /** 메뉴 배경 얕은 피사계 심도(focusBlur.ts). 기본: 품질 낮음이 아니면 넣는다(setFocus로 켜기 전에는 꺼져 있다). */
  focus?: boolean;
  /** 픽셀 읽기(테스트·스크린샷)용. */
  preserveDrawingBuffer?: boolean;
}

/**
 * 마지막 효과 패스(속도·블룸·마무리). 메뉴 배경 피사계 심도가 켜져 있으면 장면 버퍼 대신 그 결과를 입력으로 읽는다:
 * 피사계 심도 패스가 합성기의 MSAA 버퍼에 전체 화면을 한 번 더 쓰지 않아도 된다.
 */
class FinalPass extends EffectPass {
  focus?: FocusBlur;

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget, outputBuffer: WebGLRenderTarget, deltaTime?: number, stencilTest?: boolean): void {
    const f = this.focus;
    super.render(renderer, f?.enabled ? f.output : inputBuffer, outputBuffer, deltaTime, stencilTest);
  }
}

/**
 * 렌더러 + 후처리 합성기. 효과 목록은 만들 때 고정하고 세기만 바꾼다(셰이더 재컴파일 방지).
 * 순서: 장면(HDR, MSAA) → AO → 눈 적응(측광·적응, 화면은 읽기만) → [속도 블러(+카메라 모션 블러) → 블룸 → 마무리(노출·톤매핑·색 보정)] 한 패스.
 * 전체 화면 패스를 하나 더 두면 MSAA 버퍼 쓰기·해상이 늘어 비싸므로 모션 블러도 효과 패스 안에서 모은다.
 * 메뉴 배경 피사계 심도 패스만 따로인데, 메뉴에서만 켜고 레이스에서는 합성기가 건너뛴다(패스 목록은 그대로, 셰이더 재컴파일 없음).
 */
export class RenderPipeline {
  readonly renderer: WebGLRenderer;
  readonly composer: EffectComposer;
  readonly speed?: SpeedEffect;
  readonly bloom: BloomEffect;
  readonly finish: FinishEffect;
  /** 앰비언트 오클루전(품질 낮음에서는 없음). */
  readonly ao?: N8AOPostPass;
  /** 카메라 모션 블러(품질 낮음에서는 없음). 세기 0이면 화면이 바뀌지 않는다. */
  readonly motionBlur?: MotionBlur;
  /** 젖은 노면 반사(품질 낮음에서는 없음). */
  readonly reflections?: RoadReflections;
  /** 눈 적응(GPU 자동 노출, 실수형 렌더 타깃을 못 쓰면 없음). setExposure에 설정을 주면 켜진다. */
  readonly autoExposure?: AutoExposurePass;
  /** 메뉴 배경 얕은 피사계 심도(품질 낮음에서는 없음). setFocus로 세기를 주면 켜지고 0이면 꺼진다. */
  readonly focus?: FocusBlur;
  private baseExposure = 1;
  /** 블룸 문턱(기본 노출을 곱한 화면 기준 밝기). */
  private bloomThreshold = 1.4;
  private readonly renderPass: RenderPass;
  private quality: QualitySettings;
  /** 해상도 자동 조절 단계(비싼 것 → 싼 것)와 지금 단계. setSize가 화면 배율로 다시 만든다. */
  private rungs: RenderRung[];
  private level = 0;
  private cssWidth = 1;
  private cssHeight = 1;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, scene: Scene, camera: Camera, quality: QualitySettings, opts: PipelineOptions = {}) {
    this.quality = quality;
    this.rungs = renderLadder(quality, 1);
    const renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
    });
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    // 합성기가 한 프레임에 여러 번 그리므로 통계는 프레임 단위로 직접 초기화한다.
    renderer.info.autoReset = false;
    steadyCutouts(renderer);
    this.renderer = renderer;

    this.composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType, multisampling: quality.msaa });
    this.renderPass = new RenderPass(scene, camera);
    // 블룸은 더하기(빛 번짐은 빛을 보탠다). 기본 SCREEN은 HDR 값(>1)에서 밝은 광원 둘레를 오히려 깎는다.
    this.bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: this.bloomThreshold,
      luminanceSmoothing: this.bloomThreshold * 0.6,
      intensity: 0.3,
      radius: 0.72,
      levels: quality.bloomLevels,
    });
    // AgX: 밝은 색 불빛이 색이 틀어지지 않고 흰색으로 부드럽게 넘어가며(하이라이트 롤오프), 그늘 끝이 덜 뭉개진다.
    this.finish = new FinishEffect(opts.toneMode ?? 'agx');
    const effects = [this.bloom, this.finish];
    // 모션 블러는 깊이 버퍼가 필요하다(블룸·톤매핑 전 선형 HDR에서 번져야 밝은 불빛이 자연스럽게 끌린다).
    const perspective = (camera as PerspectiveCamera).isPerspectiveCamera === true;
    const motionBlur = (opts.motionBlur ?? quality.level !== 'low') && perspective;
    if (opts.speedEffect !== false) {
      this.speed = new SpeedEffect(motionBlur ? (camera as PerspectiveCamera) : undefined);
      this.motionBlur = this.speed.motion;
      effects.unshift(this.speed as never);
    }
    this.composer.addPass(this.renderPass);
    if (quality.ao) {
      // 물체가 맞닿는 곳(벽 밑, 차 밑, 건물 사이)의 은은한 그늘. 톤매핑 전 선형 값에 곱한다.
      const ao = new N8AOPostPass(scene, camera, 1, 1);
      ao.configuration.aoRadius = 1.2;
      ao.configuration.distanceFalloff = 1;
      ao.configuration.intensity = 1.7;
      ao.configuration.gammaCorrection = false;
      ao.configuration.halfRes = quality.aoHalfRes;
      ao.setQualityMode(quality.level === 'high' ? 'Medium' : 'Low');
      // 투명 물체(유리·빗방울·연기)를 AO 계산용으로 장면째 두 번 더 그리지 않는다(그때마다 그림자맵도 다시 그려진다).
      // 그 위의 AO가 뒤 불투명 면 기준이 되는 차이는 화면에서 구분되지 않는다(비 오는 밤 평균 차이 0.05/255).
      ao.configuration.transparencyAware = false;
      ao.autoDetectTransparency = false;
      this.composer.addPass(ao);
      this.ao = ao;
    }
    // 젖은 노면 반사: AO 뒤(반사된 장면에 AO가 들어가고 반사가 AO로 어두워지지 않게), 블러·블룸 앞(같이 번지고 빛나게).
    if ((opts.reflections ?? quality.level !== 'low') && perspective) {
      this.reflections = new RoadReflections(camera as PerspectiveCamera);
      this.composer.addPass(this.reflections);
    }
    // 눈 적응: 톤매핑 전 화면(AO 뒤)을 측광해 GPU 안에서 노출 보정까지 끝낸다(CPU로 읽지 않아 GPU 대기 끊김이 없다).
    // 화면 버퍼는 읽기만 한다. 그리기: 적응 매 프레임 1회 + 측광 2프레임에 1회.
    if (AutoExposurePass.supported(renderer)) {
      const ae = new AutoExposurePass();
      ae.enabled = false;
      ae.output = this.finish.aeMapUniform;
      this.composer.addPass(ae);
      this.autoExposure = ae;
    }
    // 메뉴 배경 얕은 피사계 심도: 톤매핑 전 선형 HDR에서 흐린다. 켜기 전에는(레이스 내내) 합성기가 건너뛴다.
    if ((opts.focus ?? quality.level !== 'low') && perspective) {
      this.focus = new FocusBlur(camera as PerspectiveCamera);
      this.composer.addPass(this.focus);
    }
    const last = new FinalPass(camera, ...effects);
    last.focus = this.focus;
    this.composer.addPass(last);
  }

  /**
   * 메뉴 배경 얕은 피사계 심도: 카메라 축 거리 start(m)까지 또렷하고 그 뒤 range(m)에 걸쳐 흐려진다.
   * strength 0이면 끈다(레이스 중 비용 0). 품질 낮음에서는 패스가 없어 무시한다.
   */
  setFocus(start: number, range: number, strength: number): void {
    this.focus?.set(start, range, strength);
  }

  /** 피사계 심도를 끄고 그 버퍼 메모리도 내놓는다(메뉴에서 레이스로 넘어갈 때). */
  clearFocus(): void {
    const f = this.focus;
    if (!f) return;
    f.set(1, 1, 0);
    f.release();
  }

  /**
   * 노출: base = 시간대 기본 노출. ae를 주면 측광값에 따라 눈 적응으로 보정하고(다음 측정에서 바로 맞춘 뒤 서서히 따라감),
   * 없으면 base로 고정한다.
   */
  setExposure(base: number, ae?: AutoExposureSettings): void {
    const pass = this.autoExposure;
    const on = ae !== undefined && pass !== undefined;
    if (pass) {
      pass.enabled = on;
      if (ae) pass.configure(base, ae);
    }
    this.baseExposure = base;
    this.finish.exposure = base;
    this.finish.autoExposure = on;
    this.updateBloomThreshold();
  }

  /** 번개처럼 짧게 번쩍이는 동안 눈 적응을 멈춘다. */
  holdExposure(hold: boolean): void {
    if (this.autoExposure) this.autoExposure.state.hold = hold;
  }

  /**
   * 시험·디버그용: 지금 화면 노출(기본 × 2^보정)과 측광값(log2)을 GPU에서 읽는다. GPU를 기다리므로 매 프레임 쓰지 말 것.
   * 자동 노출이 꺼져 있으면 기본 노출만.
   */
  readExposure(): { exposure: number; ev: number; metered?: number } {
    const pass = this.autoExposure;
    if (!pass?.enabled) return { exposure: this.baseExposure, ev: 0 };
    return pass.read(this.renderer);
  }

  setGrade(g: GradeSettings): void {
    const f = this.finish;
    f.contrast = g.contrast;
    f.saturation = g.saturation;
    f.temperature = g.temperature;
    f.setShadowTint(g.shadowTint[0], g.shadowTint[1], g.shadowTint[2]);
    f.setHighlightTint(g.highlightTint[0], g.highlightTint[1], g.highlightTint[2]);
  }

  setBloom(b: BloomSettings): void {
    this.bloom.intensity = b.intensity;
    this.bloom.mipmapBlurPass.radius = b.radius;
    this.bloomThreshold = b.threshold;
    this.updateBloomThreshold();
  }

  /** AO 반경·세기(품질 낮음에서는 AO가 없어 무시). */
  setAo(a: AoSettings): void {
    const ao = this.ao;
    if (!ao) return;
    ao.configuration.aoRadius = a.radius;
    ao.configuration.intensity = a.intensity;
    ao.configuration.distanceFalloff = a.falloff;
  }

  /** 블룸 문턱을 장면 값으로: 화면 기준 문턱 ÷ 기본 노출(빛 번짐은 장면 빛의 세기를 따른다, 눈 적응과 무관). */
  private updateBloomThreshold(): void {
    const t = this.bloomThreshold / Math.max(1e-3, this.baseExposure);
    const m = this.bloom.luminanceMaterial;
    m.threshold = t;
    m.smoothing = t * 0.6;
  }

  /**
   * 화면(CSS 픽셀) 크기. 화면 배율로 해상도 자동 조절 단계 표를 다시 만들고, 고른 단계(번호)는 지킨다.
   * devicePixelRatio는 시험용으로 줄 수 있다.
   */
  setSize(width: number, height: number, devicePixelRatio = window.devicePixelRatio || 1): void {
    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = devicePixelRatio;
    this.rungs = renderLadder(this.quality, devicePixelRatio);
    this.level = Math.min(this.level, this.rungs.length - 1);
    this.applyRung();
  }

  /** 해상도 자동 조절 단계(0 = 원래 화질, 뒤로 갈수록 싸다). */
  get ladder(): readonly RenderRung[] {
    return this.rungs;
  }

  get renderLevel(): number {
    return this.level;
  }

  /** 지금 그리는 픽셀 비율·MSAA. */
  get renderRung(): RenderRung {
    return this.rungs[this.level]!;
  }

  /**
   * 해상도 자동 조절 단계를 바꾼다(범위 밖은 끝 단계). 캔버스·합성기 버퍼·모든 패스(AO·반사·블룸)가
   * 새 크기로 맞춰진다. 단계가 그대로면 아무것도 하지 않는다. 바뀌었으면 true.
   */
  setRenderLevel(level: number): boolean {
    const next = Math.min(this.rungs.length - 1, Math.max(0, Math.round(level)));
    if (next === this.level) return false;
    this.level = next;
    this.applyRung();
    return true;
  }

  private applyRung(): void {
    const r = this.rungs[this.level]!;
    this.composer.multisampling = r.msaa;
    this.renderer.setPixelRatio(r.pixelRatio);
    this.composer.setSize(this.cssWidth, this.cssHeight, false);
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.setSize(this.cssWidth, this.cssHeight, this.dpr);
  }

  render(dt: number): void {
    this.renderer.info.reset();
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
    this.renderer.dispose();
  }
}
