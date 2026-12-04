/**
 * 铭牌蚀刻工艺预览系统 —— 领域模型类型
 * 所有几何尺寸单位均为毫米 (mm)，时间为秒 (s)，温度为摄氏度 (°C)。
 */

export type MaterialGrade = '304' | '316';
export type SurfaceFinish = 'brushed' | 'mirror';
/**
 * 蚀刻极性：
 * - recess 凹刻（阴刻/填漆字）：版面图形 = 被蚀刻的凹槽，侧蚀使成品槽口比菲林宽；
 * - raised 凸刻（阳刻/保留线条）：版面图形 = 菲林保护的金属线条，侧蚀使成品线条比菲林窄。
 */
export type Polarity = 'recess' | 'raised';
export type PaintGloss = 'matte' | 'satin' | 'gloss';
export type QrEcLevel = 'L' | 'M' | 'Q' | 'H';
export type TextFontKind = 'sans' | 'serif' | 'mono' | 'bold';
export type LogoMark =
  | 'gear'
  | 'drop'
  | 'cross'
  | 'triangle'
  | 'star'
  | 'wave'
  | 'bolt'
  | 'shield'
  | 'flame'
  | 'cube';

export interface PlateSpec {
  /** 板面宽 X（mm） */
  widthMm: number;
  /** 板面高 Y（mm） */
  heightMm: number;
  material: MaterialGrade;
  /** 板厚 mm */
  thicknessMm: number;
  finish: SurfaceFinish;
  /** 拉丝纹理方向角（度，0 = 沿板宽 X 方向） */
  brushAngleDeg: number;
}

export interface ProcessParams {
  /** 蚀刻深度目标 d（mm） */
  depthMm: number;
  /** 三氯化铁药液浓度（波美度 °Bé） */
  concentrationBe: number;
  /** 药液温度 °C */
  temperatureC: number;
  /** 蚀刻时间 s */
  timeSec: number;
  polarity: Polarity;
  /** 显微镜标定的系统线宽偏差（mm，成品相对模型的固定偏移，用于校准） */
  calibBiasMm: number;
  /** 车间要求的最小可靠成品线宽（mm），低于此值标红 */
  minFinishedMm: number;
  /** 填漆颜色 hex */
  paintColor: string;
  paintGloss: PaintGloss;
  /** 主光方位角（度） */
  lightAzimuthDeg: number;
  /** 主光仰角（度） */
  lightElevationDeg: number;
  /** 环境反射强度 0..2 */
  envIntensity: number;
}

interface BaseObject {
  id: string;
  name?: string;
}

export interface TextObject extends BaseObject {
  type: 'text';
  /** 锚点 X（mm），对齐方式决定它是左/中/右边界 */
  x: number;
  /** 文本顶部 Y（mm） */
  y: number;
  text: string;
  /** 字号（mm，em 高度） */
  fontMm: number;
  font: TextFontKind;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  /** 设计稿墨色（默认近黑） */
  color?: string;
  /** 可选：人工指定的等效目标笔画线宽（mm）；缺省按字号/字重估算 */
  targetStrokeMm?: number;
  /** 字间距（mm） */
  letterSpacingMm?: number;
}

export interface LogoObject extends BaseObject {
  type: 'logo';
  x: number;
  y: number;
  /** 外接方形边长（mm） */
  sizeMm: number;
  mark: LogoMark;
  color?: string;
}

export interface QrObject extends BaseObject {
  type: 'qr';
  x: number;
  y: number;
  /** 含静区在内的外接方形边长（mm） */
  sizeMm: number;
  data: string;
  ecLevel?: QrEcLevel;
}

export interface ScaleObject extends BaseObject {
  type: 'scale';
  /** 基线起点（mm） */
  x: number;
  y: number;
  /** 基线长度（mm） */
  lengthMm: number;
  orientation: 'h' | 'v';
  /** 主格数量 */
  majorCount: number;
  /** 每个主格细分数 */
  ticksPerMajor: number;
  /** 细分刻度线宽（目标成品线宽，mm） */
  tickWidthMm: number;
  /** 主刻度线宽（mm）；缺省 = tickWidthMm * 1.5 */
  majorTickWidthMm?: number;
  /** 基线线宽（mm）；缺省 = tickWidthMm */
  baselineWidthMm?: number;
  /** 标签字号（mm） */
  labelFontMm?: number;
  /** 主刻度标签（长度应为 majorCount+1） */
  labels?: string[];
  showLabels?: boolean;
  tickLenMajorMm?: number;
  tickLenMinorMm?: number;
}

export interface LineObject extends BaseObject {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 目标成品线宽（mm） */
  widthMm: number;
  color?: string;
}

export type DesignObject = TextObject | LogoObject | QrObject | ScaleObject | LineObject;

export interface DesignScene {
  objects: DesignObject[];
}

export type ReworkReason =
  | '细线断裂'
  | '字迹发虚'
  | '补偿不足'
  | '补偿过量'
  | '二维码不清'
  | '蚀刻过深'
  | '表面划伤'
  | '填漆溢出';

export const REWORK_REASONS: ReworkReason[] = [
  '细线断裂',
  '字迹发虚',
  '补偿不足',
  '补偿过量',
  '二维码不清',
  '蚀刻过深',
  '表面划伤',
  '填漆溢出',
];

export type OrderStatus = 'draft' | 'designing' | 'ready' | 'in_production' | 'completed' | 'rework';

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: '草稿',
  designing: '设计中',
  ready: '待生产',
  in_production: '生产中',
  completed: '已完成',
  rework: '返工中',
};

export interface ReworkRecord {
  id: string;
  /** ISO 日期 yyyy-mm-dd */
  date: string;
  reason: ReworkReason;
  note?: string;
  operator?: string;
}

export type FeatureRisk = 'ok' | 'thin' | 'coarse' | 'infeasible';

export interface FeatureComp {
  /** 对应场景对象 id（聚合刻度时为 scale id） */
  featureId: string;
  label: string;
  kind: 'line' | 'scale-tick-major' | 'scale-tick-minor' | 'scale-baseline' | 'text' | 'logo' | 'qr-module';
  /** 目标成品线宽 Wt（mm） */
  targetMm: number;
  /** 自动补偿后的出片（菲林）线宽 Wf*（mm） */
  filmMm: number;
  /** 用补偿后菲林代入前向模型得到的预测成品线宽 Wp（mm） */
  predictedMm: number;
  /** 预测误差 Wp - Wt（mm） */
  errorMm: number;
  /** 不做补偿、直接按设计宽度出片时的预测成品宽度（mm） */
  uncompensatedMm: number;
  risk: FeatureRisk;
  message: string;
}

export interface CompensationPlan {
  applied: boolean;
  appliedAt: string;
  /** 作用于设计轮廓的单边偏移 c（mm，带符号：recess 为负=收缩，raised 为正=扩张） */
  offsetMm: number;
  /** 单边侧蚀量 u = R·d（mm） */
  undercutMm: number;
  /** 侧蚀比 R（侧蚀量/蚀刻深度） */
  sideRatio: number;
  /** 参与计算的实际蚀刻深度（由速率×时间预测） */
  depthUsedMm: number;
  /** 预测蚀刻速率 mm/s */
  rateMmS: number;
  /** 目标深度与实际预测深度偏差 mm */
  depthDeviationMm: number;
  results: FeatureComp[];
  /** 全部特征 |误差| 的最大值（mm）—— 核心验收指标 */
  maxErrorMm: number;
  /** 是否满足 0.02mm 精度且全部可行 */
  passed: boolean;
}

export interface WorkOrder {
  id: string;
  /** 工单号，如 MP-2026-0001 */
  code: string;
  title: string;
  customer: string;
  productModel: string;
  createdAt: string;
  dueDate: string;
  status: OrderStatus;
  plate: PlateSpec;
  process: ProcessParams;
  scene: DesignScene;
  reworks: ReworkRecord[];
  compensation?: CompensationPlan;
  note?: string;
}

/**
 * 工艺模型完整上下文：工艺参数 + 板材材质。
 * 材质登记在 PlateSpec 上，但蚀刻速率/侧蚀模型需要它，故模型函数统一接收此结构。
 */
export type ProcessContext = ProcessParams & { material: MaterialGrade };

/** 由工单构造模型上下文 */
export function processContext(order: WorkOrder): ProcessContext {
  return { ...order.process, material: order.plate.material };
}
