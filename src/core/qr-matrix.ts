/**
 * QR 码矩阵封装：统一使用 qrcode 库生成模块矩阵，
 * Canvas 渲染、SVG 导出、Node 校验（jsqr 回读）共用同一份数据。
 */
import QRCode from 'qrcode';
import type { QrEcLevel } from './types';

export interface QrMatrix {
  /** 每边模块数（不含静区） */
  size: number;
  /** row-major，1 = 深色模块 */
  dark: Uint8Array;
}

const cache = new Map<string, QrMatrix>();

export function qrMatrix(data: string, ecLevel: QrEcLevel = 'M'): QrMatrix {
  const key = `${ecLevel}::${data}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const qr = QRCode.create(data, { errorCorrectionLevel: ecLevel });
  const modules = qr.modules;
  const size = modules.size;
  const dark = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      dark[r * size + c] = modules.get(r, c) ? 1 : 0;
    }
  }
  const m: QrMatrix = { size, dark };
  cache.set(key, m);
  return m;
}

export function qrMatrixSize(data: string, ecLevel: QrEcLevel = 'M'): number {
  return qrMatrix(data, ecLevel).size;
}
