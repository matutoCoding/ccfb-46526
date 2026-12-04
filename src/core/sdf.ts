/**
 * 有符号距离场（SDF）与形态学补偿管线。
 * - 二值版面遮罩 → 精确欧氏距离变换（Felzenszwalb 一维平方距离变换 + 二维两遍）
 * - 有符号 SDF 单位 mm：图形内部为正、外部为负
 * - 补偿偏移 c：菲林轮廓 = { sdf + c >= 0 }（c<0 收缩 / c>0 扩张），
 *   与 model.ts 的线宽补偿代数完全一致（线宽变化 = 2c）。
 * - SDF 打包为 RGBA8 16bit（R 高字节 G 低字节）供 WebGL2 着色器采样。
 */

export const SDF_RANGE_MM = 1.5;

const INF = 1e18;

/** 一维平方距离变换（f 为输入代价，源点代价为 0） */
function dt1d(f: Float64Array, n: number): Float64Array {
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dq = q - v[k];
    d[q] = dq * dq + f[v[k]];
  }
  return d;
}

/**
 * 每个像素到最近 target 像素（mask[i] === target）的欧氏距离（像素）。
 */
export function distanceToTarget(mask: Uint8Array, w: number, h: number, target: 0 | 1): Float32Array {
  const tmp = new Float64Array(w * h);
  const row = new Float64Array(w);
  // 沿 X 方向逐行变换
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x] = mask[y * w + x] === target ? 0 : INF;
    const d = dt1d(row, w);
    for (let x = 0; x < w; x++) tmp[y * w + x] = d[x];
  }
  // 沿 Y 方向逐列变换
  const col = new Float64Array(h);
  const out = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = tmp[y * w + x];
    const d = dt1d(col, h);
    for (let y = 0; y < h; y++) out[y * w + x] = Math.sqrt(d[y]);
  }
  return out;
}

/**
 * 计算版面遮罩的有符号 SDF（mm，内部为正）。
 * @param ppm 每毫米像素数
 */
export function computeSignedSdf(mask: Uint8Array, w: number, h: number, ppm: number): Float32Array {
  const dToFeature = distanceToTarget(mask, w, h, 1);
  const dToBg = distanceToTarget(mask, w, h, 0);
  const sdf = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    sdf[i] = (mask[i] === 1 ? dToBg[i] : -dToFeature[i]) / ppm;
  }
  return sdf;
}

/** 把 SDF 打包成 RGBA8 纹理数据（16bit 定点，范围 ±rangeMm） */
export function encodeSdfRGBA(sdf: Float32Array, rangeMm: number = SDF_RANGE_MM): Uint8Array {
  const out = new Uint8Array(sdf.length * 4);
  for (let i = 0; i < sdf.length; i++) {
    const v = Math.min(1, Math.max(0, (sdf[i] + rangeMm) / (2 * rangeMm)));
    const packed = Math.round(v * 65535);
    out[i * 4] = (packed >> 8) & 0xff;
    out[i * 4 + 1] = packed & 0xff;
    out[i * 4 + 2] = 0;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** 从打包纹理解码 SDF（mm），主要用于自检 */
export function decodeSdfFromRGBA(r: number, g: number, rangeMm: number = SDF_RANGE_MM): number {
  const packed = (r << 8) | g;
  return (packed / 65535) * 2 * rangeMm - rangeMm;
}

/**
 * 由设计 SDF 与补偿偏移 c 生成菲林黑白画布（白底黑图，边缘抗锯齿）。
 * 覆盖度 cov = clamp(0.5 + (sdf + c) / mmPerPx, 0, 1)。
 */
export function renderFilmCanvas(
  sdf: Float32Array,
  w: number,
  h: number,
  ppm: number,
  cMm: number,
  background: 'white' | 'transparent' = 'white',
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const mmPerPx = 1 / ppm;
  for (let i = 0; i < w * h; i++) {
    const cov = Math.min(1, Math.max(0, 0.5 + (sdf[i] + cMm) / mmPerPx));
    const o = i * 4;
    if (background === 'white') {
      // 白底 + 黑色菲林：按覆盖度混合
      img.data[o] = Math.round(255 * (1 - cov));
      img.data[o + 1] = Math.round(255 * (1 - cov));
      img.data[o + 2] = Math.round(255 * (1 - cov));
      img.data[o + 3] = 255;
    } else {
      img.data[o] = 0;
      img.data[o + 1] = 0;
      img.data[o + 2] = 0;
      img.data[o + 3] = Math.round(cov * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
