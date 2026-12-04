/**
 * 内置测试数据：十个设备铭牌（版面各异，覆盖文字 / Logo / 二维码 / 刻度 / 直线，
 * 304/316、拉丝/镜面、凹刻/凸刻、细刻度等工艺边界），以及 2026 年返工历史。
 * 首次启动写入 IndexedDB；`npm run verify` 直接用本数据做补偿精度闸门。
 */
import type {
  DesignObject,
  OrderStatus,
  PlateSpec,
  ProcessParams,
  ReworkRecord,
  WorkOrder,
} from './types';
import { etchRateMmS, planCompensation } from './model';

interface SeedCfg {
  id: string;
  code: string;
  title: string;
  customer: string;
  productModel: string;
  createdAt: string;
  dueDate: string;
  status: OrderStatus;
  plate: PlateSpec;
  processOver?: Partial<ProcessParams>;
  objects: DesignObject[];
  reworks?: ReworkRecord[];
  note?: string;
}

function makeOrder(cfg: SeedCfg): WorkOrder {
  const process: ProcessParams = {
    depthMm: 0.1,
    concentrationBe: 38,
    temperatureC: 40,
    timeSec: 90,
    polarity: 'recess',
    calibBiasMm: 0,
    minFinishedMm: 0.12,
    paintColor: '#15171c',
    paintGloss: 'satin',
    lightAzimuthDeg: 35,
    lightElevationDeg: 52,
    envIntensity: 1.05,
    ...cfg.processOver,
  };
  // 时间与目标深度按动力学联动（秒级取整），保证实际深度≈目标深度
  process.timeSec = Math.max(15, Math.round(process.depthMm / etchRateMmS({ ...process, material: cfg.plate.material })));

  const order: WorkOrder = {
    id: cfg.id,
    code: cfg.code,
    title: cfg.title,
    customer: cfg.customer,
    productModel: cfg.productModel,
    createdAt: cfg.createdAt,
    dueDate: cfg.dueDate,
    status: cfg.status,
    plate: cfg.plate,
    process,
    scene: { objects: cfg.objects },
    reworks: cfg.reworks ?? [],
    note: cfg.note,
  };
  order.compensation = planCompensation(order);
  return order;
}

const qrUrl = (code: string, extra = '') => `https://plate.etched.local/mp/${code}${extra}`;

export function buildSeedOrders(): WorkOrder[] {
  return [
    // ───────────────────────── 01 数控车床主铭牌 ─────────────────────────
    makeOrder({
      id: 'wo-001',
      code: 'MP-2026-0001',
      title: 'CK6140 数控车床铭牌',
      customer: '华中重工机械有限公司',
      productModel: 'CK6140',
      createdAt: '2026-02-25',
      dueDate: '2026-03-10',
      status: 'completed',
      plate: { widthMm: 140, heightMm: 90, material: '304', thicknessMm: 0.8, finish: 'brushed', brushAngleDeg: 0 },
      processOver: { depthMm: 0.1, concentrationBe: 38, temperatureC: 40, paintColor: '#14161b' },
      reworks: [
        { id: 'rw-001-1', date: '2026-03-12', reason: '字迹发虚', note: '首批按未补偿稿深蚀 0.18mm，小字槽口偏粗', operator: '李师傅' },
        { id: 'rw-001-2', date: '2026-05-08', reason: '补偿不足', note: '刻度线补偿凭经验偏小，显微测量差 0.03mm', operator: '王师傅' },
      ],
      objects: [
        { id: 'o1-logo', type: 'logo', x: 8, y: 8, sizeMm: 16, mark: 'gear' },
        { id: 'o1-brand', type: 'text', x: 28, y: 9, text: '华中重工 · HUAZHONG', fontMm: 4.4, font: 'bold', bold: true },
        { id: 'o1-line1', type: 'line', x1: 8, y1: 27, x2: 132, y2: 27, widthMm: 0.2 },
        { id: 'o1-title', type: 'text', x: 8, y: 31, text: 'CK6140 数控车床', fontMm: 9, font: 'bold', bold: true },
        { id: 'o1-sub', type: 'text', x: 8, y: 43, text: 'NUMERICAL CONTROL LATHE', fontMm: 2.8, font: 'mono' },
        { id: 'o1-spec1', type: 'text', x: 8, y: 52, text: '主轴通孔 Φ52mm    最大回转直径 Φ400mm', fontMm: 3.1, font: 'sans' },
        { id: 'o1-spec2', type: 'text', x: 8, y: 58.5, text: '加工长度 1000mm    数控系统 HNC-848', fontMm: 3.1, font: 'sans' },
        { id: 'o1-scale', type: 'scale', x: 8, y: 76, lengthMm: 80, orientation: 'h', majorCount: 8, ticksPerMajor: 5,
          tickWidthMm: 0.18, majorTickWidthMm: 0.26, baselineWidthMm: 0.2, labelFontMm: 2.6,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70', '80'] },
        { id: 'o1-qr', type: 'qr', x: 112, y: 55, sizeMm: 22, data: qrUrl('MP-2026-0001'), ecLevel: 'M' },
        { id: 'o1-serial', type: 'text', x: 132, y: 83, text: 'NO. CK6140-2026-018', fontMm: 2.6, font: 'mono', align: 'right' },
      ],
    }),

    // ───────────────────────── 02 电动机铭牌 ─────────────────────────
    makeOrder({
      id: 'wo-002',
      code: 'MP-2026-0002',
      title: 'YE3-160M-4 电动机铭牌',
      customer: '远东电机制造有限公司',
      productModel: 'YE3-160M-4',
      createdAt: '2026-02-10',
      dueDate: '2026-02-24',
      status: 'completed',
      plate: { widthMm: 120, heightMm: 80, material: '304', thicknessMm: 1.0, finish: 'mirror', brushAngleDeg: 0 },
      processOver: { depthMm: 0.08, concentrationBe: 40, temperatureC: 42, paintColor: '#101216', paintGloss: 'gloss' },
      reworks: [
        { id: 'rw-002-1', date: '2026-02-20', reason: '细线断裂', note: '2.9mm 密排参数表小字，旧工艺时间过长导致笔画断', operator: '赵师傅' },
      ],
      objects: [
        { id: 'o2-logo', type: 'logo', x: 7, y: 7, sizeMm: 13, mark: 'bolt' },
        { id: 'o2-brand', type: 'text', x: 24, y: 9, text: '远东电机 FAR EAST MOTOR', fontMm: 3.8, font: 'bold', bold: true },
        { id: 'o2-line1', type: 'line', x1: 7, y1: 37, x2: 113, y2: 37, widthMm: 0.18 },
        { id: 'o2-title', type: 'text', x: 7, y: 21, text: 'YE3-160M-4', fontMm: 7.5, font: 'bold', bold: true },
        { id: 'o2-sub', type: 'text', x: 7, y: 30.5, text: '三相异步电动机', fontMm: 3.6, font: 'sans' },
        { id: 'o2-r1', type: 'text', x: 7, y: 40, text: '功率 11kW   电压 380V   电流 22.6A', fontMm: 2.9, font: 'mono' },
        { id: 'o2-r2', type: 'text', x: 7, y: 45.5, text: '转速 1460r/min  频率 50Hz   接法 △', fontMm: 2.9, font: 'mono' },
        { id: 'o2-r3', type: 'text', x: 7, y: 51, text: '绝缘等级 F   防护 IP55   重量 125kg', fontMm: 2.9, font: 'mono' },
        { id: 'o2-r4', type: 'text', x: 7, y: 56.5, text: '标准 GB/T 28575   日期 2026-02', fontMm: 2.9, font: 'mono' },
        { id: 'o2-qr', type: 'qr', x: 98, y: 55, sizeMm: 18, data: qrUrl('MP-2026-0002'), ecLevel: 'M' },
        { id: 'o2-serial', type: 'text', x: 7, y: 70, text: '编号 FD26021407', fontMm: 2.6, font: 'mono' },
      ],
    }),

    // ───────────────────────── 03 阀门铭牌（316） ─────────────────────────
    makeOrder({
      id: 'wo-003',
      code: 'MP-2026-0003',
      title: 'DN50 PN16 闸阀铭牌',
      customer: '中阀科技股份有限公司',
      productModel: 'Z41H-16C',
      createdAt: '2026-04-02',
      dueDate: '2026-04-16',
      status: 'completed',
      plate: { widthMm: 100, heightMm: 70, material: '316', thicknessMm: 1.5, finish: 'brushed', brushAngleDeg: 90 },
      processOver: { depthMm: 0.12, concentrationBe: 36, temperatureC: 35, paintColor: '#16181d' },
      reworks: [
        { id: 'rw-003-1', date: '2026-04-11', reason: '蚀刻过深', note: '316 板时间给到 200s，字口发糊', operator: '王师傅' },
        { id: 'rw-003-2', date: '2026-04-12', reason: '补偿不足', note: '侧蚀比沿用 304 经验值，316 成品线宽偏细', operator: '李师傅' },
      ],
      objects: [
        { id: 'o3-logo', type: 'logo', x: 8, y: 8, sizeMm: 15, mark: 'shield' },
        { id: 'o3-brand', type: 'text', x: 27, y: 10, text: '中阀科技 ZHONGVALVE', fontMm: 4, font: 'bold', bold: true },
        { id: 'o3-title', type: 'text', x: 8, y: 25, text: 'Z41H-16C', fontMm: 8, font: 'bold', bold: true },
        { id: 'o3-spec', type: 'text', x: 8, y: 36.5, text: 'DN50   PN16', fontMm: 5, font: 'bold', bold: true },
        { id: 'o3-r1', type: 'text', x: 8, y: 46, text: '公称通径 DN50   公称压力 1.6MPa', fontMm: 3, font: 'sans' },
        { id: 'o3-r2', type: 'text', x: 8, y: 51.5, text: '阀体 WCB   内件 304   ≤425°C', fontMm: 3, font: 'sans' },
        { id: 'o3-scale', type: 'scale', x: 8, y: 62, lengthMm: 52, orientation: 'h', majorCount: 5, ticksPerMajor: 4,
          tickWidthMm: 0.2, majorTickWidthMm: 0.3, baselineWidthMm: 0.22, labelFontMm: 2.4,
          labels: ['0', '10', '20', '30', '40', '50'] },
        { id: 'o3-qr', type: 'qr', x: 74, y: 44, sizeMm: 18, data: qrUrl('MP-2026-0003'), ecLevel: 'M' },
        { id: 'o3-serial', type: 'text', x: 74, y: 64, text: 'ZV-2026-0331', fontMm: 2.4, font: 'mono' },
      ],
    }),

    // ───────────────────────── 04 控制柜铭牌（密排小字 + 严格线宽） ─────────────────────────
    makeOrder({
      id: 'wo-004',
      code: 'MP-2026-0004',
      title: 'MCC-07 低压控制柜铭牌',
      customer: '安控电气成套有限公司',
      productModel: 'MCC-07',
      createdAt: '2026-06-01',
      dueDate: '2026-06-20',
      status: 'ready',
      plate: { widthMm: 150, heightMm: 100, material: '304', thicknessMm: 0.5, finish: 'brushed', brushAngleDeg: 0 },
      processOver: { depthMm: 0.06, concentrationBe: 38, temperatureC: 40, minFinishedMm: 0.15, paintColor: '#121419' },
      reworks: [
        { id: 'rw-004-1', date: '2026-06-18', reason: '填漆溢出', note: '刮漆力度不均，警告标区域漆层外溢', operator: '孙师傅' },
      ],
      objects: [
        { id: 'o4-logo', type: 'logo', x: 8, y: 8, sizeMm: 16, mark: 'triangle' },
        { id: 'o4-brand', type: 'text', x: 28, y: 10, text: '安控电气 ANKONG ELECTRIC', fontMm: 4.2, font: 'bold', bold: true },
        { id: 'o4-title', type: 'text', x: 8, y: 27, text: 'MCC-07', fontMm: 10, font: 'bold', bold: true },
        { id: 'o4-sub', type: 'text', x: 8, y: 40, text: '低压成套控制柜', fontMm: 4, font: 'sans' },
        { id: 'o4-warn', type: 'text', x: 8, y: 48, text: '当心触电 · DANGER HIGH VOLTAGE', fontMm: 3.4, font: 'bold', bold: true, color: '#b42318' },
        { id: 'o4-r1', type: 'text', x: 8, y: 56, text: '额定电压 380V   额定电流 630A   频率 50Hz', fontMm: 2.4, font: 'mono' },
        { id: 'o4-r2', type: 'text', x: 8, y: 60.5, text: '防护等级 IP40   母线 1250A   外壳冷轧钢板', fontMm: 2.4, font: 'mono' },
        { id: 'o4-r3', type: 'text', x: 8, y: 65, text: '回路编号 1-07   柜体 2200×800×600mm', fontMm: 2.4, font: 'mono' },
        { id: 'o4-r4', type: 'text', x: 8, y: 69.5, text: '执行标准 GB 7251.1   出厂日期 2026-06', fontMm: 2.4, font: 'mono' },
        { id: 'o4-r5', type: 'text', x: 8, y: 74, text: '检验员 QA-03   合格证 AK-MCC07-2606', fontMm: 2.4, font: 'mono' },
        { id: 'o4-scale', type: 'scale', x: 8, y: 88, lengthMm: 100, orientation: 'h', majorCount: 10, ticksPerMajor: 5,
          tickWidthMm: 0.12, majorTickWidthMm: 0.2, baselineWidthMm: 0.14, labelFontMm: 2.4,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70', '80', '90', '100'] },
        { id: 'o4-qr', type: 'qr', x: 120, y: 56, sizeMm: 24, data: qrUrl('MP-2026-0004', '?cab=MCC-07'), ecLevel: 'M' },
      ],
    }),

    // ───────────────────────── 05 离心泵铭牌（316 镜面） ─────────────────────────
    makeOrder({
      id: 'wo-005',
      code: 'MP-2026-0005',
      title: 'ISG65-160 离心泵铭牌',
      customer: '流体泵业有限公司',
      productModel: 'ISG65-160',
      createdAt: '2026-06-20',
      dueDate: '2026-07-05',
      status: 'completed',
      plate: { widthMm: 130, heightMm: 85, material: '316', thicknessMm: 0.8, finish: 'mirror', brushAngleDeg: 0 },
      processOver: { depthMm: 0.1, concentrationBe: 42, temperatureC: 45, paintColor: '#13151a', paintGloss: 'gloss' },
      reworks: [
        { id: 'rw-005-1', date: '2026-07-02', reason: '二维码不清', note: 'QR 尺寸偏小且未按模块线宽补偿，扫码枪识别失败', operator: '周师傅' },
      ],
      objects: [
        { id: 'o5-logo', type: 'logo', x: 8, y: 8, sizeMm: 16, mark: 'drop' },
        { id: 'o5-brand', type: 'text', x: 28, y: 10, text: '流体泵业 FLUID PUMP', fontMm: 4, font: 'bold', bold: true },
        { id: 'o5-title', type: 'text', x: 8, y: 27, text: 'ISG65-160', fontMm: 9, font: 'bold', bold: true },
        { id: 'o5-sub', type: 'text', x: 8, y: 39, text: '立式管道离心泵', fontMm: 3.8, font: 'sans' },
        { id: 'o5-r1', type: 'text', x: 8, y: 49, text: '流量 25m³/h   扬程 32m   转速 2900r/min', fontMm: 3, font: 'sans' },
        { id: 'o5-r2', type: 'text', x: 8, y: 55, text: '口径 DN65   功率 7.5kW   效率 72%', fontMm: 3, font: 'sans' },
        { id: 'o5-r3', type: 'text', x: 8, y: 61, text: '介质 清水   温度 ≤120°C   编号 ISG-0516', fontMm: 3, font: 'sans' },
        { id: 'o5-scale', type: 'scale', x: 8, y: 75, lengthMm: 90, orientation: 'h', majorCount: 9, ticksPerMajor: 5,
          tickWidthMm: 0.2, majorTickWidthMm: 0.28, baselineWidthMm: 0.2, labelFontMm: 2.5,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70', '80', '90'] },
        { id: 'o5-qr', type: 'qr', x: 104, y: 47, sizeMm: 22, data: qrUrl('MP-2026-0005'), ecLevel: 'M' },
      ],
    }),

    // ───────────────────────── 06 压力表刻度牌（阳刻/凸刻演示） ─────────────────────────
    makeOrder({
      id: 'wo-006',
      code: 'MP-2026-0006',
      title: 'Y-100 压力表刻度牌',
      customer: '精工仪表厂',
      productModel: 'Y-100 0–1.6MPa',
      createdAt: '2026-08-01',
      dueDate: '2026-08-20',
      status: 'completed',
      plate: { widthMm: 110, heightMm: 110, material: '304', thicknessMm: 1.0, finish: 'mirror', brushAngleDeg: 0 },
      processOver: {
        depthMm: 0.12, concentrationBe: 38, temperatureC: 40, polarity: 'raised', minFinishedMm: 0.1,
        paintColor: '#0d0f13', paintGloss: 'gloss', envIntensity: 1.2,
      },
      reworks: [
        { id: 'rw-006-1', date: '2026-08-15', reason: '细线断裂', note: '0.1mm 刻度按阳刻出片未加宽，侧蚀后断线', operator: '李师傅' },
        { id: 'rw-006-2', date: '2026-08-16', reason: '补偿不足', note: '补偿量凭经验取 0.04mm，实测仍偏细 0.03mm', operator: '李师傅' },
      ],
      objects: [
        { id: 'o6-border-t', type: 'line', x1: 4, y1: 4, x2: 106, y2: 4, widthMm: 0.2 },
        { id: 'o6-border-b', type: 'line', x1: 4, y1: 106, x2: 106, y2: 106, widthMm: 0.2 },
        { id: 'o6-border-l', type: 'line', x1: 4, y1: 4, x2: 4, y2: 106, widthMm: 0.2 },
        { id: 'o6-border-r', type: 'line', x1: 106, y1: 4, x2: 106, y2: 106, widthMm: 0.2 },
        { id: 'o6-title', type: 'text', x: 55, y: 11, text: 'Y-100', fontMm: 7, font: 'bold', bold: true, align: 'center' },
        { id: 'o6-range', type: 'text', x: 55, y: 21, text: '0 – 1.6 MPa', fontMm: 4.2, font: 'bold', bold: true, align: 'center' },
        { id: 'o6-scale', type: 'scale', x: 10, y: 50, lengthMm: 90, orientation: 'h', majorCount: 8, ticksPerMajor: 4,
          tickWidthMm: 0.1, majorTickWidthMm: 0.18, baselineWidthMm: 0.16, labelFontMm: 3.2,
          tickLenMajorMm: 6, tickLenMinorMm: 3.2,
          labels: ['0', '0.2', '0.4', '0.6', '0.8', '1.0', '1.2', '1.4', '1.6'] },
        { id: 'o6-unit', type: 'text', x: 55, y: 72, text: 'RADIAL PRESSURE GAUGE', fontMm: 2.6, font: 'mono', align: 'center' },
        { id: 'o6-meta', type: 'text', x: 55, y: 80, text: '精度 1.6 级    编号 Y100-2606-06', fontMm: 2.8, font: 'sans', align: 'center' },
        { id: 'o6-logo', type: 'logo', x: 47, y: 89, sizeMm: 16, mark: 'gear' },
      ],
    }),

    // ───────────────────────── 07 叉车铭牌 ─────────────────────────
    makeOrder({
      id: 'wo-007',
      code: 'MP-2026-0007',
      title: 'CPCD30 叉车铭牌',
      customer: '鼎力叉车制造有限公司',
      productModel: 'CPCD30',
      createdAt: '2026-01-08',
      dueDate: '2026-01-22',
      status: 'completed',
      plate: { widthMm: 160, heightMm: 100, material: '304', thicknessMm: 1.2, finish: 'brushed', brushAngleDeg: 0 },
      processOver: { depthMm: 0.12, concentrationBe: 38, temperatureC: 40, paintColor: '#17191f' },
      reworks: [
        { id: 'rw-007-1', date: '2026-01-19', reason: '表面划伤', note: '拉丝面周转中与其他铭牌摩擦划伤', operator: '王师傅' },
      ],
      objects: [
        { id: 'o7-logo', type: 'logo', x: 8, y: 8, sizeMm: 18, mark: 'bolt' },
        { id: 'o7-brand', type: 'text', x: 30, y: 11, text: '鼎力叉车 DINGLI FORKLIFT', fontMm: 4.6, font: 'bold', bold: true },
        { id: 'o7-title', type: 'text', x: 8, y: 30, text: 'CPCD30', fontMm: 12, font: 'bold', bold: true },
        { id: 'o7-sub', type: 'text', x: 8, y: 45, text: '3.0t 内燃平衡重式叉车', fontMm: 4, font: 'sans' },
        { id: 'o7-r1', type: 'text', x: 8, y: 57, text: '额定起重量 3000kg   起升高度 3000mm', fontMm: 3.2, font: 'sans' },
        { id: 'o7-r2', type: 'text', x: 8, y: 63, text: '发动机 490BPG   功率 37kW   燃料 柴油', fontMm: 3.2, font: 'sans' },
        { id: 'o7-r3', type: 'text', x: 8, y: 69, text: '自重 4200kg   编号 DL-CPCD30-2607', fontMm: 3.2, font: 'sans' },
        { id: 'o7-scale', type: 'scale', x: 8, y: 88, lengthMm: 110, orientation: 'h', majorCount: 11, ticksPerMajor: 5,
          tickWidthMm: 0.2, majorTickWidthMm: 0.28, baselineWidthMm: 0.2, labelFontMm: 2.5,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70', '80', '90', '100', '110'] },
        { id: 'o7-qr', type: 'qr', x: 132, y: 52, sizeMm: 24, data: qrUrl('MP-2026-0007'), ecLevel: 'M' },
      ],
    }),

    // ───────────────────────── 08 医疗监护仪铭牌（无返工） ─────────────────────────
    makeOrder({
      id: 'wo-008',
      code: 'MP-2026-0008',
      title: 'RK-M900 监护仪铭牌',
      customer: '瑞康医疗设备有限公司',
      productModel: 'RK-M900',
      createdAt: '2026-08-25',
      dueDate: '2026-09-08',
      status: 'completed',
      plate: { widthMm: 95, heightMm: 65, material: '316', thicknessMm: 0.6, finish: 'mirror', brushAngleDeg: 0 },
      processOver: { depthMm: 0.07, concentrationBe: 35, temperatureC: 38, paintColor: '#0f1620', paintGloss: 'gloss' },
      objects: [
        { id: 'o8-logo', type: 'logo', x: 7, y: 7, sizeMm: 14, mark: 'cross' },
        { id: 'o8-brand', type: 'text', x: 25, y: 9, text: '瑞康医疗 RUIKANG MEDICAL', fontMm: 3.6, font: 'bold', bold: true },
        { id: 'o8-line1', type: 'line', x1: 7, y1: 20, x2: 88, y2: 20, widthMm: 0.16 },
        { id: 'o8-title', type: 'text', x: 7, y: 24, text: 'RK-M900', fontMm: 7, font: 'bold', bold: true },
        { id: 'o8-sub', type: 'text', x: 7, y: 33, text: '多参数监护仪', fontMm: 3.4, font: 'sans' },
        { id: 'o8-r1', type: 'text', x: 7, y: 42, text: '电源 100–240V~ 50/60Hz   60VA', fontMm: 2.7, font: 'mono' },
        { id: 'o8-r2', type: 'text', x: 7, y: 47, text: '序列号 RK900-2608-042', fontMm: 2.7, font: 'mono' },
        { id: 'o8-r3', type: 'text', x: 7, y: 52, text: '注册证 国械注准 2026-0812', fontMm: 2.7, font: 'mono' },
        { id: 'o8-qr', type: 'qr', x: 70, y: 40, sizeMm: 18, data: qrUrl('MP-2026-0008'), ecLevel: 'Q' },
      ],
    }),

    // ───────────────────────── 09 食品机械铭牌（返工中） ─────────────────────────
    makeOrder({
      id: 'wo-009',
      code: 'MP-2026-0009',
      title: 'FM-304 拌料机铭牌',
      customer: '鲜丰食品机械有限公司',
      productModel: 'FM-304',
      createdAt: '2026-08-28',
      dueDate: '2026-09-12',
      status: 'rework',
      plate: { widthMm: 120, heightMm: 80, material: '304', thicknessMm: 1.0, finish: 'brushed', brushAngleDeg: 0 },
      processOver: { depthMm: 0.1, concentrationBe: 30, temperatureC: 30, paintColor: '#14161a' },
      reworks: [
        { id: 'rw-009-1', date: '2026-09-02', reason: '补偿过量', note: '收窄补偿取了 0.12mm，笔画偏细，客户验收提出', operator: '周师傅' },
        { id: 'rw-009-2', date: '2026-09-05', reason: '字迹发虚', note: '换班后补偿参数未交接，两批铭牌线宽不一致', operator: '周师傅' },
      ],
      objects: [
        { id: 'o9-logo', type: 'logo', x: 8, y: 8, sizeMm: 15, mark: 'flame' },
        { id: 'o9-brand', type: 'text', x: 27, y: 10, text: '鲜丰食品机械 XIANFENG', fontMm: 4, font: 'bold', bold: true },
        { id: 'o9-title', type: 'text', x: 8, y: 26, text: 'FM-304', fontMm: 10, font: 'bold', bold: true },
        { id: 'o9-sub', type: 'text', x: 8, y: 38, text: '不锈钢食品拌料机', fontMm: 3.8, font: 'sans' },
        { id: 'o9-r1', type: 'text', x: 8, y: 48, text: '料桶容积 200L   功率 4kW   转速 48r/min', fontMm: 3, font: 'sans' },
        { id: 'o9-r2', type: 'text', x: 8, y: 53.5, text: '接触材料 SUS304   符合 GB 4806.9', fontMm: 3, font: 'sans' },
        { id: 'o9-r3', type: 'text', x: 8, y: 59, text: '编号 XF-FM304-2609   日期 2026-09', fontMm: 3, font: 'sans' },
        { id: 'o9-scale', type: 'scale', x: 8, y: 71, lengthMm: 84, orientation: 'h', majorCount: 7, ticksPerMajor: 5,
          tickWidthMm: 0.16, majorTickWidthMm: 0.24, baselineWidthMm: 0.18, labelFontMm: 2.5,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70'] },
        { id: 'o9-qr', type: 'qr', x: 96, y: 47, sizeMm: 20, data: qrUrl('MP-2026-0009'), ecLevel: 'M' },
      ],
    }),

    // ───────────────────────── 10 航空装备序列号铭牌（316L 厚板镜面） ─────────────────────────
    makeOrder({
      id: 'wo-010',
      code: 'MP-2026-0010',
      title: 'AERO-X7 机载设备铭牌',
      customer: '苍穹航空装备有限公司',
      productModel: 'AERO-X7',
      createdAt: '2026-11-01',
      dueDate: '2026-11-28',
      status: 'in_production',
      plate: { widthMm: 180, heightMm: 110, material: '316', thicknessMm: 2.0, finish: 'mirror', brushAngleDeg: 0 },
      processOver: { depthMm: 0.09, concentrationBe: 34, temperatureC: 32, paintColor: '#11141a', paintGloss: 'gloss', envIntensity: 1.15 },
      reworks: [
        { id: 'rw-010-1', date: '2026-11-10', reason: '补偿不足', note: '深蚀批次细线补偿按旧表，显微误差超 0.02mm', operator: '李师傅' },
        { id: 'rw-010-2', date: '2026-11-18', reason: '二维码不清', note: 'QR 模块蚀刻后粘连，扫码不稳定', operator: '王师傅' },
        { id: 'rw-010-3', date: '2026-11-22', reason: '字迹发虚', note: '夜班换人参数靠口头交接，补偿量不一致', operator: '赵师傅' },
      ],
      objects: [
        { id: 'o10-border-t', type: 'line', x1: 5, y1: 5, x2: 175, y2: 5, widthMm: 0.18 },
        { id: 'o10-border-b', type: 'line', x1: 5, y1: 105, x2: 175, y2: 105, widthMm: 0.18 },
        { id: 'o10-border-l', type: 'line', x1: 5, y1: 5, x2: 5, y2: 105, widthMm: 0.18 },
        { id: 'o10-border-r', type: 'line', x1: 175, y1: 5, x2: 175, y2: 105, widthMm: 0.18 },
        { id: 'o10-logo', type: 'logo', x: 10, y: 10, sizeMm: 18, mark: 'cube' },
        { id: 'o10-brand', type: 'text', x: 32, y: 12, text: '苍穹航空装备 AERO AVIATION', fontMm: 4.6, font: 'bold', bold: true },
        { id: 'o10-title', type: 'text', x: 10, y: 32, text: 'AERO-X7', fontMm: 13, font: 'bold', bold: true },
        { id: 'o10-sub', type: 'text', x: 10, y: 47, text: '机载通用控制单元 · AIRBORNE CONTROL UNIT', fontMm: 3.4, font: 'mono' },
        { id: 'o10-l1', type: 'text', x: 10, y: 58, text: '序列号 SN-AX7-2612-0042', fontMm: 2.8, font: 'mono' },
        { id: 'o10-l2', type: 'text', x: 10, y: 64, text: '材料 316L   厚度 2.0mm', fontMm: 2.8, font: 'mono' },
        { id: 'o10-l3', type: 'text', x: 10, y: 70, text: '重量 1.86kg   防护 IP67', fontMm: 2.8, font: 'mono' },
        { id: 'o10-r1', type: 'text', x: 96, y: 58, text: '技术条件 Q/AX 07-2026', fontMm: 2.8, font: 'mono' },
        { id: 'o10-r2', type: 'text', x: 96, y: 64, text: '生产日期 2026-11-20', fontMm: 2.8, font: 'mono' },
        { id: 'o10-r3', type: 'text', x: 96, y: 70, text: '检验章 QA-07 / 01', fontMm: 2.8, font: 'mono' },
        { id: 'o10-qr', type: 'qr', x: 150, y: 56, sizeMm: 22, data: qrUrl('MP-2026-0010', '?sn=AX7-2612-0042'), ecLevel: 'M' },
        { id: 'o10-scale', type: 'scale', x: 10, y: 90, lengthMm: 120, orientation: 'h', majorCount: 12, ticksPerMajor: 5,
          tickWidthMm: 0.16, majorTickWidthMm: 0.24, baselineWidthMm: 0.2, labelFontMm: 2.4,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70', '80', '90', '100', '110', '120'] },
        { id: 'o10-foot', type: 'text', x: 90, y: 101.5, text: '本铭牌为受控文件，未经许可不得复制', fontMm: 2.3, font: 'sans', align: 'center' },
      ],
    }),
  ];
}
