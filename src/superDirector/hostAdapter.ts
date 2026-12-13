import { buildDirectorContext } from './engine';
import { cameraPlanningRules } from './cameraPlanning';
import { DIRECTOR_CONTINUITY_PLANNING_RULE, DIRECTOR_CONTINUITY_REVIEW_RULE } from './continuity';
import type { DirectorTask } from './types';
import type { CameraTimelineEnglishDraft } from './cameraTimelineEnglish';

/** Existing director preset IDs are explicit opt-in. No inference from story text or preset name. */
const TASKS = {
  super_director_h3: 'storyboard',
  super_director_h3_longtake: 'longtake',
  super_director_h3_transition: 'transition',
  super_director_h3_mv: 'mv',
} as const satisfies Record<string, DirectorTask>;

export interface HostDirectorPlanningInput {
  targetPromptFormat?: 'h3' | 'seedance' | 'wan3' | 'happywan';
  directorStyleId?: string;
  requiredShotCount?: number;
  hasReferences?: boolean;
  /** Explicit independent opt-in; existing presets remain compatible. */
  superDirectorEnabled?: boolean;
}

export function buildHostDirectorPlanningRules(input: HostDirectorPlanningInput, onSelected?: (context: ReturnType<typeof buildDirectorContext>) => void): string {
  if (input.targetPromptFormat !== 'h3') return '';
  const selected = input.directorStyleId && Object.prototype.hasOwnProperty.call(TASKS, input.directorStyleId)
    ? TASKS[input.directorStyleId as keyof typeof TASKS]
    : input.superDirectorEnabled === true ? 'storyboard' : undefined;
  if (!selected) return '';
  const singleTake = input.requiredShotCount === 1;
  const task = selected === 'storyboard' && singleTake ? 'longtake' : selected;
  const context = buildDirectorContext({ enabled: true, depth: 'director', optionalCharacterBudget: 1600 }, {
    task, singleTake, hasReferences: input.hasReferences,
  });
  onSelected?.(context);
  const taskRule = task === 'longtake'
    ? '连续摄影设计：若用户明确一镜，则保持一个真实连续镜头；否则长镜头风格只是偏好。镜头数量及时间合同优先。先确定结尾构图，再安排可达路径和注意目标。'
    : task === 'transition'
      ? '转场设计：先区分真实换场与同一连续镜头中的有意变化，再确定共同空间锚点、构图与动作衔接；仅改变剧情授权的元素。'
      : task === 'mv'
        ? '音乐影像：优先沿已知音乐时间轴和情绪递进设计，音乐资料缺失时不猜节拍或编造歌词。'
        : '智能分镜：比较至少两种可能的观察安排，选择叙事信息与画面表现兼顾且足够简单的方案；只交付采用稿，不输出备选过程。';
  return ['【超级导演：仅供本次新分镜规划】', taskRule, context.ruleText, cameraPlanningRules(task), DIRECTOR_CONTINUITY_PLANNING_RULE,
    '技法是条件性参考，不是镜头清单；不改变已确定的剧情、镜数、时长、身份、对白、资产或输出字段。'].join('\n');
}

export const SUPER_DIRECTOR_REVIEW_RULE = ['超级导演已参与初稿。仅在现有审核授权范围内检查目的、起止构图、摄影机实际路径、可见性和空间/动作承接；保留有效摄影以及明确的机位、方向、幅度和速度，不因技法列表或诊断类别擅自更改已采用的摄影意图；不得借审核新增镜头、事件、台词或自动请求。', DIRECTOR_CONTINUITY_REVIEW_RULE].join('\n');

export interface HostCameraPlanningInput {
  cameraTerms?: readonly string[];
  extraRequirement?: string;
  generationMode?: 'text' | 'first' | 'first_last' | 'reference' | 'unknown';
}
export interface HostCameraPlanningContext {
  rules: string;
  englishDraft?: CameraTimelineEnglishDraft;
}
export const DIRECTOR_CAMERA_DRAFT_RULE = 'directorCameraEnglishDraft是从本次用户明确的完整摄影指令推导的辅助摄影动作句，时间数字保持原坐标，需结合本次时间合同理解；它不是已确认镜头或H3交付协议。以原始摄影要求、剧情、镜数和时间为准，保留已确定的物理运动、方向、幅度、速度、景别和相对顺序，framingCode 是明确景别，CU 是特写、MCU 是中近景，不能互换；用自然语言写入现有camera字段；未确认目标和参数保持未指定。审阅只在原有权限内核对保真，不以草稿覆盖有效镜头。不要将草稿字段、内部指令、实验编号或诊断复制到交付正文。';

/** Only the opted-in H3 planning path loads the registry. No extra model request. */
export async function buildHostCameraPlanningContext(input: HostCameraPlanningInput): Promise<HostCameraPlanningContext> {
  const { explicitCameraDsl, routeCameraKnowledge, routeCameraPreferences, parseCameraDsl } = await import('./cameraDsl');
  const mode = { text:'T2VA', first:'I2VA', first_last:'FL2VA', reference:'REF2VA', unknown:undefined }[input.generationMode ?? 'unknown'];
  const source = explicitCameraDsl(input.cameraTerms, input.extraRequirement);
  const explicit = routeCameraKnowledge(source,mode);
  const preference = routeCameraPreferences(input.cameraTerms ?? [],explicit.ids);
  const rules = [explicit.ruleText,preference].filter(Boolean).join('\n');
  const parsed = source ? parseCameraDsl(source) : undefined;
  const englishDraft = parsed?.complete ? (await import('./cameraTimelineEnglish')).compileCameraTimelineEnglish(parsed) : undefined;
  return { rules, ...(englishDraft ? { englishDraft } : {}) };
}

export async function buildHostCameraKnowledgeRules(input: HostCameraPlanningInput): Promise<string> {
  return (await buildHostCameraPlanningContext(input)).rules;
}
