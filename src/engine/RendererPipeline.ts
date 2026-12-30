import * as THREE from 'three/webgpu';
import {
  add,
  float,
  int,
  mix,
  mrt,
  normalView,
  output,
  pass,
  uniform,
  vec4,
  velocity,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js';
import type {
  GraphicsQuality,
  GraphicsSettings,
  RendererBackendKind,
} from './types';

function resolvePixelRatio(quality: GraphicsQuality): number {
  const dpr =
    typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
      ? window.devicePixelRatio
      : 1;
  switch (quality) {
    case 'ultra':
      return Math.min(dpr, 2);
    case 'high':
      return Math.min(dpr, 1.5);
    case 'medium':
      return Math.min(dpr, 1.25);
    case 'low':
      return 1;
  }
}

interface BackendProbe {
  readonly isWebGPUBackend?: boolean;
}

/**
 * Imperative Three.js WebGPU + TSL RenderPipeline manager with automatic WebGL2
 * backend fallback, real-time GTAO + Denoise, camera-velocity Motion Blur,
 * soft architectural Bloom, AgX tone mapping, procedural PMREM environment
 * reflections, and graceful direct-render degradation on constrained GPUs.
 */
export class RendererPipeline {
  private renderer: THREE.WebGPURenderer | null = null;
  private renderPipeline: THREE.RenderPipeline | null = null;
  private pipelineDisposables: Array<() => void> = [];
  private envRenderTarget: THREE.RenderTarget | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;

  private settings: GraphicsSettings;
  private backend: RendererBackendKind = 'webgl2';
  private degradedPipeline = false;
  private loggedDegradation = false;
  private disposed = false;

  // Dynamic TSL uniform driven each frame by CameraRig velocity
  private readonly motionBlurScaleUniform = uniform(0);

  constructor(initialSettings: GraphicsSettings) {
    this.settings = { ...initialSettings };
  }

  get domElement(): HTMLCanvasElement | null {
    return this.renderer?.domElement ?? null;
  }

  get activeBackend(): RendererBackendKind {
    return this.backend;
  }

  get isDegraded(): boolean {
    return this.degradedPipeline;
  }

  get drawCalls(): number {
    return this.renderer?.info.render.drawCalls ?? 0;
  }

  async init(
    container: HTMLElement,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ): Promise<void> {
    this.scene = scene;
    this.camera = camera;

    let renderer: THREE.WebGPURenderer;
    try {
      renderer = new THREE.WebGPURenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
      await renderer.init();
    } catch {
      renderer = new THREE.WebGPURenderer({
        antialias: true,
        forceWebGL: true,
      });
      await renderer.init();
    }

    if (this.disposed) {
      renderer.dispose();
      return;
    }

    this.renderer = renderer;
    const backendProbe = renderer.backend as unknown as BackendProbe;
    this.backend = backendProbe?.isWebGPUBackend === true ? 'webgpu' : 'webgl2';

    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = this.settings.quality !== 'low';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(resolvePixelRatio(this.settings.quality));

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);

    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    // Set PMREM IBL and build the active RenderPipeline ONCE before Frame 1 so
    // materials never undergo double shader compilation across Frames 1 and 2
    this.applyProceduralEnvironment(renderer, scene);
    this.rebuildPipeline();
  }

  private applyProceduralEnvironment(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
  ): void {
    let pmrem: THREE.PMREMGenerator | null = null;
    let probeScene: THREE.Scene | null = null;
    try {
      pmrem = new THREE.PMREMGenerator(renderer);
      probeScene = new THREE.Scene();
      probeScene.background = new THREE.Color('#141720');

      const warmCeilingPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(18, 18),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#ffe2b8').multiplyScalar(1.8),
          side: THREE.DoubleSide,
        }),
      );
      warmCeilingPanel.position.set(0, 9, 0);
      warmCeilingPanel.rotation.x = Math.PI / 2;
      probeScene.add(warmCeilingPanel);

      const stageWashPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 7),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#ffd394').multiplyScalar(2.1),
          side: THREE.DoubleSide,
        }),
      );
      stageWashPanel.position.set(0, 2, -10);
      probeScene.add(stageWashPanel);

      const coolRimPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(16, 8),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#7ca3d8').multiplyScalar(0.95),
          side: THREE.DoubleSide,
        }),
      );
      coolRimPanel.position.set(0, 4, 10);
      coolRimPanel.rotation.y = Math.PI;
      probeScene.add(coolRimPanel);

      const sideWarmL = new THREE.Mesh(
        new THREE.PlaneGeometry(10, 6),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#d89c60').multiplyScalar(1.1),
          side: THREE.DoubleSide,
        }),
      );
      sideWarmL.position.set(-10, 2, 0);
      sideWarmL.rotation.y = Math.PI / 2;
      probeScene.add(sideWarmL);

      const sideWarmR = sideWarmL.clone();
      sideWarmR.position.set(10, 2, 0);
      sideWarmR.rotation.y = -Math.PI / 2;
      probeScene.add(sideWarmR);

      if (this.envRenderTarget) {
        this.envRenderTarget.dispose();
        this.envRenderTarget = null;
      }
      this.envRenderTarget = pmrem.fromScene(probeScene, 0.04);
      scene.environment = this.envRenderTarget.texture;
      scene.environmentIntensity = 0.72;
    } catch {
      // Optional specular IBL enhancement; continue cleanly if PMREM fails
    } finally {
      if (probeScene) {
        probeScene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
              for (const m of obj.material) m.dispose();
            } else {
              obj.material.dispose();
            }
          }
        });
      }
      pmrem?.dispose();
    }
  }

  private disposePipelineOnly(): void {
    if (this.renderPipeline) {
      try {
        this.renderPipeline.dispose();
      } catch {
        // Ignore teardown issues on degraded backend
      }
      this.renderPipeline = null;
    }

    for (let i = this.pipelineDisposables.length - 1; i >= 0; i -= 1) {
      const fn = this.pipelineDisposables[i];
      if (!fn) continue;
      try {
        fn();
      } catch {
        // Ignore teardown issues on degraded backend
      }
    }
    this.pipelineDisposables = [];
  }

  private rebuildPipeline(): void {
    this.disposePipelineOnly();

    if (!this.renderer || !this.scene || !this.camera) {
      return;
    }

    const useAO = this.settings.enableAO && this.settings.quality !== 'low';
    const useMotionBlur =
      this.settings.enableMotionBlur &&
      !this.settings.reducedMotion &&
      this.settings.quality !== 'low';
    const useBloom = this.settings.enableBloom;

    // Zero post-processing requested: render straight to screen without FBO cost
    if (!useAO && !useMotionBlur && !useBloom) {
      this.degradedPipeline = false;
      return;
    }

    try {
      const scenePass = pass(this.scene, this.camera);
      this.pipelineDisposables.push(() => scenePass.dispose());

      if (useAO || useMotionBlur) {
        const mrtOutputs: Record<string, THREE.Node> = {
          output,
        };
        if (useAO) {
          mrtOutputs.normal = normalView;
        }
        if (useMotionBlur) {
          mrtOutputs.velocity = velocity;
        }
        scenePass.setMRT(mrt(mrtOutputs));
      }

      const scenePassColor = scenePass.getTextureNode('output');

      // Apply camera-velocity Motion Blur directly on TextureNode (requires .sample)
      let composed: THREE.Node<'vec4'> = scenePassColor;
      if (useMotionBlur) {
        const scenePassVelocity = scenePass.getTextureNode('velocity');
        const blurSamples = this.settings.quality === 'ultra' ? 12 : 8;
        const scaledVelocity = scenePassVelocity.xy.mul(
          this.motionBlurScaleUniform,
        );
        composed = motionBlur(
          scenePassColor,
          scaledVelocity,
          int(blurSamples),
        );
      }

      // Apply half-res GTAO + spatial edge-aware Denoise
      if (useAO) {
        const scenePassDepth = scenePass.getTextureNode('depth');
        const scenePassNormal = scenePass.getTextureNode('normal');
        const aoPass = ao(scenePassDepth, scenePassNormal, this.camera);
        this.pipelineDisposables.push(() => aoPass.dispose());
        aoPass.resolutionScale =
          this.settings.quality === 'ultra' ? 0.75 : 0.5;
        aoPass.radius.value = 0.48;
        aoPass.scale.value = 0.85;
        aoPass.thickness.value = 1.0;
        aoPass.samples.value =
          this.settings.quality === 'ultra'
            ? 14
            : this.settings.quality === 'high'
              ? 10
              : 8;

        const useDenoise =
          this.settings.quality === 'high' || this.settings.quality === 'ultra';
        let aoRawNode: THREE.Node = aoPass.getTextureNode();
        if (useDenoise) {
          const denoisePass = denoise(
            aoPass.getTextureNode(),
            scenePassDepth,
            scenePassNormal,
            this.camera,
          );
          this.pipelineDisposables.push(() => {
            const noiseTex = (
              denoisePass as unknown as {
                noiseNode?: { value?: { dispose?: () => void } };
              }
            ).noiseNode?.value;
            noiseTex?.dispose?.();
          });
          aoRawNode = denoisePass;
        }
        const aoSignal = vec4(aoRawNode);

        const aoFactor = mix(float(1.0), aoSignal.r, float(0.42));
        composed = vec4(composed.rgb.mul(aoFactor), composed.a);
      }

      // Selective warm cinema Bloom on true emissive fixtures (footlights, LEDs, beacons)
      // Sample scenePassColor directly so BloomNode does not re-evaluate AO/MotionBlur twice
      if (useBloom) {
        const bloomStrength = this.settings.quality === 'low' ? 0.16 : 0.22;
        const bloomRadius = 0.42;
        const bloomThreshold = 1.18;
        const bloomPass = bloom(
          scenePassColor,
          bloomStrength,
          bloomRadius,
          bloomThreshold,
        );
        this.pipelineDisposables.push(() => bloomPass.dispose());
        composed = vec4(add(composed, bloomPass));
      }

      this.renderPipeline = new THREE.RenderPipeline(this.renderer, composed);
      this.degradedPipeline = false;
    } catch (err) {
      this.degradeToDirectRender(err);
    }
  }

  private degradeToDirectRender(error: unknown): void {
    this.disposePipelineOnly();
    this.degradedPipeline = true;
    if (!this.loggedDegradation) {
      this.loggedDegradation = true;
      console.warn(
        '[RendererPipeline] TSL RenderPipeline unavailable on active GPU/backend; degrading cleanly to direct renderer.render().',
        error,
      );
    }
  }

  updateSettings(next: GraphicsSettings): void {
    const prev = this.settings;
    this.settings = { ...next };

    if (this.renderer) {
      this.renderer.setPixelRatio(resolvePixelRatio(next.quality));
      this.renderer.shadowMap.enabled = next.quality !== 'low';
    }

    const graphChanged =
      prev.quality !== next.quality ||
      prev.enableAO !== next.enableAO ||
      prev.enableMotionBlur !== next.enableMotionBlur ||
      prev.enableBloom !== next.enableBloom ||
      prev.reducedMotion !== next.reducedMotion;

    if (graphChanged) {
      this.rebuildPipeline();
    }
  }

  /**
   * Scales velocity motion blur strength dynamically (0 when stationary or
   * reducedMotion active, ramping up smoothly during fly-to-seat flights).
   */
  setCameraMotionIntensity(intensity01: number): void {
    if (!this.settings.enableMotionBlur || this.settings.reducedMotion) {
      this.motionBlurScaleUniform.value = 0;
      return;
    }
    const clamped = Math.max(0, Math.min(1, intensity01));
    this.motionBlurScaleUniform.value = clamped * 0.58;
  }

  resize(width: number, height: number): void {
    if (!this.renderer || !this.camera) {
      return;
    }
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  render(): void {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) {
      return;
    }

    if (this.renderPipeline && !this.degradedPipeline) {
      const debugObj = this.renderer.debug as unknown as {
        onShaderError?: ((...args: unknown[]) => void) | null;
      };
      const prevOnShaderError = debugObj?.onShaderError ?? null;
      let shaderErrorReason: unknown = null;

      if (debugObj) {
        debugObj.onShaderError = (...args: unknown[]) => {
          shaderErrorReason = args[0] ?? new Error('WebGL2/WebGPU shader compilation failed');
        };
      }

      try {
        this.renderPipeline.render();
      } catch (err) {
        shaderErrorReason = err;
      } finally {
        if (debugObj) {
          debugObj.onShaderError = prevOnShaderError;
        }
      }

      if (!shaderErrorReason) {
        return;
      }

      this.degradeToDirectRender(shaderErrorReason);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.disposePipelineOnly();

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    if (this.scene) {
      this.scene.environment = null;
    }

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      if (canvas.parentElement) {
        canvas.parentElement.removeChild(canvas);
      }
      try {
        this.renderer.dispose();
      } catch {
        // Ignore teardown errors when GPU context was already lost
      }
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
  }
}
