/**
 * EtchRenderer —— 自写 WebGL2 蚀刻预览渲染器。
 *
 * 管线：版面矢量 → Canvas2D 二值遮罩 → CPU 精确 SDF（mm）→ RGBA16 纹理；
 * 片元着色器内完成：
 *   - 用 SDF + 补偿偏移 c + 侧蚀量 u + 深度 d 重建沟槽高度场与法线（侧蚀/坡口几何）；
 *   - 程序化影棚环境反射 + 方向光 Blinn 高光 + Fresnel；
 *   - 304/316 金属底色、拉丝各向异性条纹 / 镜面低粗糙度；
 *   - 填漆颜色、哑光/半光/亮光漆面；
 *   - 凹刻（凹槽填漆）与凸刻（金属保留、蚀场填漆）两种极性。
 * 不依赖任何 3D 库。
 */
import { lookAt, multiply, perspective, hexToLinearRgb, type Vec3 } from './math';
import type { PlateSpec, ProcessParams } from '../core/types';
import { deriveProcess } from '../core/model';

const VERT_SRC = `#version 300 es
precision highp float;
in vec3 aPos;
in vec3 aNormal;
in vec2 aUv;
uniform mat4 uViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vWorld = aPos;
  vNormal = aNormal;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSdf;
uniform float uRange;
uniform vec2 uTexel;
uniform vec2 uPlate;
uniform float uC;
uniform float uU;
uniform float uD;
uniform int uFace;
uniform int uPolarity;
uniform int uFinish;
uniform vec3 uPaint;
uniform float uPaintRough;
uniform vec3 uMetal;
uniform float uBrushAngle;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform float uEnv;
uniform vec3 uCamPos;
uniform float uTime;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float decodeSdf(vec2 uv) {
  vec4 t = texture(uSdf, uv);
  float hi = floor(t.r * 255.0 + 0.5);
  float lo = floor(t.g * 255.0 + 0.5);
  float packed = hi * 256.0 + lo;
  return (packed / 65535.0) * 2.0 * uRange - uRange;
}

vec3 envMap(vec3 R) {
  float y = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = mix(vec3(0.10, 0.11, 0.14), vec3(0.82, 0.87, 0.95), smoothstep(0.10, 0.92, y));
  float k1 = pow(max(dot(R, normalize(vec3(-0.45, 0.78, 0.42))), 0.0), 26.0);
  col += vec3(1.0, 0.97, 0.92) * k1 * 1.7;
  float k2 = pow(max(dot(R, normalize(vec3(0.82, 0.38, -0.42))), 0.0), 16.0);
  col += vec3(0.72, 0.84, 1.0) * k2 * 0.75;
  float k3 = pow(max(dot(R, normalize(vec3(0.05, 0.28, -1.0))), 0.0), 34.0);
  col += vec3(1.0) * k3 * 0.8;
  float strip = pow(max(dot(R, normalize(vec3(0.0, 0.96, 0.18))), 0.0), 60.0);
  col += vec3(1.0, 0.99, 0.96) * strip * 1.2;
  return col;
}

vec3 tonemap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  if (uFace == 1) {
    vec3 N = normalize(vNormal);
    float ndl = max(dot(N, L), 0.0);
    vec3 R = reflect(-V, N);
    vec3 env = envMap(R);
    vec3 col = uMetal * 0.55 * (0.25 + 0.75 * ndl) + env * uMetal * 0.5 * uEnv;
    float spec = pow(max(dot(N, H), 0.0), 60.0);
    col += uLightColor * spec * 0.5;
    col = tonemap(col * 1.05);
    outColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // ── 顶面：SDF 重建侧蚀沟槽 ──
  float sC = decodeSdf(vUv);
  float sR = decodeSdf(vUv + vec2(uTexel.x, 0.0));
  float sL = decodeSdf(vUv - vec2(uTexel.x, 0.0));
  float sU = decodeSdf(vUv + vec2(0.0, uTexel.y));
  float sD = decodeSdf(vUv - vec2(0.0, uTexel.y));
  float dsdx = (sR - sL) / (2.0 * uTexel.x) / uPlate.x;
  float dsduvY = (sU - sD) / (2.0 * uTexel.y);
  float dsdz = -dsduvY / uPlate.y;

  float sf = sC + uC;
  float h;
  float hp;
  float depthK;
  float paintCov;
  if (uPolarity == 0) {
    // 凹刻填漆：E = dilate(F, u)，r = sf + u；r=0 为槽口轮廓（表面），r=u 到达槽底
    float r = sf + uU;
    float t = clamp(r / max(uU, 1e-4), 0.0, 1.0);
    float k = t * t * (3.0 - 2.0 * t);
    h = -uD * k;
    hp = -uD * 6.0 * t * (1.0 - t) / max(uU, 1e-4);
    depthK = k;
    paintCov = smoothstep(0.12 * uU - 0.01, 0.34 * uU + 0.01, r);
  } else {
    // 凸刻：金属保护线保留，蚀场下沉；金属顶边界 sf = u（= erode(F,u)）
    float t = clamp((uU - sf) / max(uU, 1e-4), 0.0, 1.0);
    float k = t * t * (3.0 - 2.0 * t);
    h = -uD * k;
    hp = uD * 6.0 * t * (1.0 - t) / max(uU, 1e-4);
    depthK = k;
    paintCov = 1.0 - smoothstep(uU - 0.015, uU + 0.015, sf);
  }

  float dhdx = hp * dsdx;
  float dhdz = hp * dsdz;
  vec3 Ncarve = normalize(vec3(-dhdx, 1.0, -dhdz));

  // 拉丝条纹 / 镜面微结构
  vec2 bd = vec2(cos(uBrushAngle), sin(uBrushAngle));
  vec2 bp = vec2(-bd.y, bd.x);
  float across = dot(vWorld.xz, bp);
  float lineId = floor(across * 22.0);
  float streakN = hash11(lineId);
  float fine = 0.5 + 0.5 * sin(across * 240.0 + streakN * 37.0);
  float brushed = (uFinish == 0) ? 1.0 : 0.0;
  float metalRough = mix(0.07, 0.30, brushed * (0.35 + 0.65 * streakN)) + depthK * 0.22;

  vec3 N = normalize(mix(Ncarve, vec3(0.0, 1.0, 0.0), paintCov * 0.8));
  N = normalize(N + vec3(bp.x, 0.0, bp.y) * (streakN - 0.5) * 0.10 * brushed * (1.0 - paintCov));

  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float ndh = max(dot(N, H), 0.0);

  // 金属（304/316）
  vec3 metalAlbedo = uMetal * mix(1.0, 0.52, depthK * (1.0 - paintCov * 0.6));
  vec3 Rr = reflect(-V, N);
  float roughBlur = clamp(metalRough, 0.05, 0.9);
  vec3 envM = envMap(normalize(mix(Rr, N, roughBlur * 0.75)));
  vec3 Fmetal = metalAlbedo + (1.0 - metalAlbedo) * pow(1.0 - ndv, 5.0);
  vec3 metalCol = metalAlbedo * (0.10 + 0.30 * ndl) + envM * Fmetal * uEnv * 1.15;
  float shinM = mix(260.0, 22.0, roughBlur);
  metalCol += uLightColor * pow(ndh, shinM) * ndl * mix(vec3(1.0), metalAlbedo, 0.55) * 1.6;
  metalCol += uLightColor * pow(ndh, 40.0) * brushed * fine * 0.10 * ndl;

  // 填漆
  float paintR = uPaintRough;
  float shinP = mix(200.0, 16.0, paintR);
  vec3 envP = envMap(reflect(-V, N));
  float Fp = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 paintCol = uPaint * (0.32 + 0.68 * ndl) * uLightColor * 0.9;
  paintCol += uLightColor * pow(ndh, shinP) * Fp * (0.5 + 0.5 * ndl) * 1.4;
  paintCol += envP * Fp * uEnv * (0.25 + 0.5 * (1.0 - paintR));
  paintCol *= 1.0 + (hash11(dot(vWorld.xz, vec2(91.7, 47.3))) - 0.5) * 0.03 * paintR;

  vec3 col = mix(metalCol, paintCol, clamp(paintCov, 0.0, 1.0));
  col *= mix(1.0, 0.58, depthK * 0.55); // 沟槽 AO
  col = tonemap(col * 1.15);
  outColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
}`;

const PAINT_ROUGH: Record<ProcessParams['paintGloss'], number> = {
  matte: 0.82,
  satin: 0.42,
  gloss: 0.13,
};

const METAL_TINT: Record<PlateSpec['material'], string> = {
  '304': '#c9ced6',
  '316': '#bcc5d1',
};

interface CameraState {
  yaw: number;
  pitch: number;
  dist: number;
}

export class EtchRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private sdfTex: WebGLTexture;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private vertexCount = 0;
  private rafId = 0;
  private running = false;
  private cleanupFns: Array<() => void> = [];
  private cam: CameraState;
  private dragging = false;
  private lastPointer = { x: 0, y: 0 };

  plate: PlateSpec;
  params: ProcessParams;
  viewMode: 'comp' | 'raw' = 'comp';
  /** 侧蚀视觉放大倍率（仅预览夸张，不参与线宽计算） */
  exaggerate = 1;
  autoRotate = false;
  private sdfRange = 1.5;

  constructor(canvas: HTMLCanvasElement, plate: PlateSpec, params: ProcessParams) {
    this.canvas = canvas;
    this.plate = plate;
    this.params = params;
    const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;

    this.program = this.buildProgram(VERT_SRC, FRAG_SRC);
    const names = [
      'uViewProj', 'uSdf', 'uRange', 'uTexel', 'uPlate', 'uC', 'uU', 'uD', 'uFace', 'uPolarity',
      'uFinish', 'uPaint', 'uPaintRough', 'uMetal', 'uBrushAngle', 'uLightDir', 'uLightColor',
      'uEnv', 'uCamPos', 'uTime',
    ];
    for (const n of names) this.loc[n] = gl.getUniformLocation(this.program, n);

    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const tex = gl.createTexture();
    if (!vao || !buffer || !tex) throw new Error('WebGL 资源创建失败');
    this.vao = vao;
    this.buffer = buffer;
    this.sdfTex = tex;

    this.cam = { yaw: 0.55, pitch: 0.92, dist: Math.max(plate.widthMm, plate.heightMm) * 1.35 };
    this.buildMesh();
    this.bindPointer();
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type);
    if (!sh) throw new Error('着色器创建失败');
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) ?? '未知着色器错误';
      gl.deleteShader(sh);
      throw new Error(`着色器编译失败: ${log}`);
    }
    return sh;
  }

  private buildProgram(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const p = gl.createProgram();
    if (!p) throw new Error('程序创建失败');
    gl.attachShader(p, this.compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this.compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`程序链接失败: ${gl.getProgramInfoLog(p)}`);
    }
    return p;
  }

  /** 构建铭牌板体网格：顶面 + 四个侧面 + 底面（非索引三角形，交错属性） */
  private buildMesh(): void {
    const { widthMm: W, heightMm: H, thicknessMm: T } = this.plate;
    const data: number[] = [];
    const push = (p: Vec3, n: Vec3, uv: [number, number]) => data.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1]);
    const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3, uvA: [number, number] = [0, 0], uvB: [number, number] = [1, 0], uvC: [number, number] = [1, 1], uvD: [number, number] = [0, 1]) => {
      push(a, n, uvA); push(b, n, uvB); push(c, n, uvC);
      push(a, n, uvA); push(c, n, uvC); push(d, n, uvD);
    };
    // 顶面（UV 与带 UNPACK_FLIP 的 SDF 纹理对齐：板顶 y=0 ↔ v=1）
    const topN: Vec3 = [0, 1, 0];
    quad(
      [-W / 2, 0, -H / 2], [W / 2, 0, -H / 2], [W / 2, 0, H / 2], [-W / 2, 0, H / 2],
      topN, [0, 1], [1, 1], [1, 0], [0, 0],
    );
    // 侧面
    quad([W / 2, 0, -H / 2], [W / 2, 0, H / 2], [W / 2, -T, H / 2], [W / 2, -T, -H / 2], [1, 0, 0]);
    quad([-W / 2, 0, H / 2], [-W / 2, 0, -H / 2], [-W / 2, -T, -H / 2], [-W / 2, -T, H / 2], [-1, 0, 0]);
    quad([-W / 2, 0, H / 2], [W / 2, 0, H / 2], [W / 2, -T, H / 2], [-W / 2, -T, H / 2], [0, 0, 1]);
    quad([W / 2, 0, -H / 2], [-W / 2, 0, -H / 2], [-W / 2, -T, -H / 2], [W / 2, -T, -H / 2], [0, 0, -1]);
    // 底面
    quad([-W / 2, -T, -H / 2], [W / 2, -T, -H / 2], [W / 2, -T, H / 2], [-W / 2, -T, H / 2], [0, -1, 0]);

    this.vertexCount = data.length / 8;
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    const stride = 8 * 4;
    const locPos = gl.getAttribLocation(this.program, 'aPos');
    const locN = gl.getAttribLocation(this.program, 'aNormal');
    const locUv = gl.getAttribLocation(this.program, 'aUv');
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locN);
    gl.vertexAttribPointer(locN, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(locUv);
    gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, stride, 6 * 4);
    gl.bindVertexArray(null);
  }

  /** 上传 SDF RGBA16 打包纹理 */
  setSdf(rgba: Uint8Array, w: number, h: number, rangeMm = 1.5): void {
    this.sdfRange = rangeMm;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sdfTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    this.sdfW = w;
    this.sdfH = h;
  }
  private sdfW = 1;
  private sdfH = 1;

  updatePlate(plate: PlateSpec): void {
    const dimsChanged = plate.widthMm !== this.plate.widthMm || plate.heightMm !== this.plate.heightMm || plate.thicknessMm !== this.plate.thicknessMm;
    this.plate = plate;
    if (dimsChanged) {
      this.cam.dist = Math.max(plate.widthMm, plate.heightMm) * 1.35;
      this.buildMesh();
    }
  }

  private bindPointer(): void {
    const c = this.canvas;
    const down = (e: PointerEvent) => {
      this.dragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      c.setPointerCapture(e.pointerId);
      c.classList.add('gl-grabbing');
    };
    const move = (e: PointerEvent) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.cam.yaw -= dx * 0.008;
      this.cam.pitch = Math.min(1.5, Math.max(0.18, this.cam.pitch - dy * 0.006));
    };
    const up = (e: PointerEvent) => {
      this.dragging = false;
      c.classList.remove('gl-grabbing');
      try {
        c.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const maxDim = Math.max(this.plate.widthMm, this.plate.heightMm);
      this.cam.dist = Math.min(maxDim * 4, Math.max(maxDim * 0.55, this.cam.dist * Math.exp(e.deltaY * 0.0012)));
    };
    const dbl = () => {
      this.cam = { yaw: 0.55, pitch: 0.92, dist: Math.max(this.plate.widthMm, this.plate.heightMm) * 1.35 };
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('dblclick', dbl);
    this.cleanupFns.push(() => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
      c.removeEventListener('wheel', wheel);
      c.removeEventListener('dblclick', dbl);
    });
  }

  private resizeIfNeeded(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private setU(name: string, fn: (loc: WebGLUniformLocation) => void): void {
    const loc = this.loc[name];
    if (loc) fn(loc);
  }

  render(timeMs: number): void {
    const gl = this.gl;
    this.resizeIfNeeded();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.905, 0.92, 0.945, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const p = this.params;
    const d = deriveProcess({ ...p, material: this.plate.material });
    const cOff = this.viewMode === 'comp' ? d.offsetMm : 0;
    const uVis = d.undercutMm * this.exaggerate;

    const az = (p.lightAzimuthDeg * Math.PI) / 180;
    const el = (p.lightElevationDeg * Math.PI) / 180;
    const lightDir: Vec3 = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];

    const targetY = -this.plate.thicknessMm * 0.25;
    const cp = Math.cos(this.cam.pitch);
    const sp = Math.sin(this.cam.pitch);
    const eye: Vec3 = [
      this.cam.dist * cp * Math.sin(this.cam.yaw),
      targetY + this.cam.dist * sp,
      this.cam.dist * cp * Math.cos(this.cam.yaw),
    ];
    const aspect = this.canvas.width / this.canvas.height;
    const proj = perspective((42 * Math.PI) / 180, aspect, 1, 8000);
    const view = lookAt(eye, [0, targetY, 0], [0, 1, 0]);
    const vp = multiply(proj, view);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sdfTex);

    this.setU('uViewProj', (l) => gl.uniformMatrix4fv(l, false, vp));
    this.setU('uSdf', (l) => gl.uniform1i(l, 0));
    this.setU('uRange', (l) => gl.uniform1f(l, this.sdfRange));
    this.setU('uTexel', (l) => gl.uniform2f(l, 1 / this.sdfW, 1 / this.sdfH));
    this.setU('uPlate', (l) => gl.uniform2f(l, this.plate.widthMm, this.plate.heightMm));
    this.setU('uC', (l) => gl.uniform1f(l, cOff));
    this.setU('uU', (l) => gl.uniform1f(l, Math.max(uVis, 0.004)));
    this.setU('uD', (l) => gl.uniform1f(l, Math.max(d.depthActualMm, 0.01)));
    this.setU('uPolarity', (l) => gl.uniform1i(l, p.polarity === 'recess' ? 0 : 1));
    this.setU('uFinish', (l) => gl.uniform1i(l, this.plate.finish === 'brushed' ? 0 : 1));
    this.setU('uPaint', (l) => gl.uniform3fv(l, hexToLinearRgb(p.paintColor)));
    this.setU('uPaintRough', (l) => gl.uniform1f(l, PAINT_ROUGH[p.paintGloss]));
    this.setU('uMetal', (l) => gl.uniform3fv(l, hexToLinearRgb(METAL_TINT[this.plate.material])));
    this.setU('uBrushAngle', (l) => gl.uniform1f(l, (this.plate.brushAngleDeg * Math.PI) / 180));
    this.setU('uLightDir', (l) => gl.uniform3fv(l, lightDir));
    this.setU('uLightColor', (l) => gl.uniform3f(l, 1.0, 0.97, 0.92));
    this.setU('uEnv', (l) => gl.uniform1f(l, p.envIntensity));
    this.setU('uCamPos', (l) => gl.uniform3fv(l, eye));
    this.setU('uTime', (l) => gl.uniform1f(l, timeMs / 1000));

    // 顶面（uFace=0）与侧面（uFace=1）：同一网格，按绘制范围区分——
    // 顶点顺序：前 6 个顶点 = 顶面；其余为侧面/底面。
    this.setU('uFace', (l) => gl.uniform1i(l, 0));
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    this.setU('uFace', (l) => gl.uniform1i(l, 1));
    gl.drawArrays(gl.TRIANGLES, 6, this.vertexCount - 6);

    gl.bindVertexArray(null);
  }

  resetCamera(): void {
    this.cam = { yaw: 0.55, pitch: 0.92, dist: Math.max(this.plate.widthMm, this.plate.heightMm) * 1.35 };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = (t: number) => {
      if (!this.running) return;
      if (this.autoRotate && !this.dragging) this.cam.yaw += 0.0032;
      this.render(t);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  async captureBlob(): Promise<Blob> {
    this.render(performance.now());
    return new Promise((resolve, reject) => {
      this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('预览图导出失败'))), 'image/png');
    });
  }

  dispose(): void {
    this.stop();
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];
    const gl = this.gl;
    gl.deleteTexture(this.sdfTex);
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
