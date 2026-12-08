import data from './data/cameraEvidence.json';

export type H3Mode = 'T2VA' | 'I2VA' | 'FL2VA' | 'L2VA' | 'REF2VA';
export type CameraCommand = (typeof data.commands)[number];
export type EvidenceRow = (typeof data.rows)[number];
export const cameraSource = data.source;
export const cameraCommands: readonly CameraCommand[] = data.commands;
export const h3EvidenceRows: readonly EvidenceRow[] = data.rows;
export const h3GenerationProfiles = data.profiles;

/** Exact canonical ID lookup; not a DSL parser and not a natural-language guesser. */
export function getCameraCommand(id: string): CameraCommand | undefined {
  const key = id.trim().replace(/^\//, '').toUpperCase();
  return cameraCommands.find(command => command.id === key);
}

export interface EvidenceQuery {
  mode?: H3Mode;
  profile?: string;
  input?: string;
  dsl: string;
  /** The actual executed prompt identity, not a hash guessed from camera words. */
  promptSha?: string;
  /** Explicit attestation of the same fixture/assets, generation and validation configuration. */
  fixtureMatched?: boolean;
  coreSnapshot?: string;
  wrapperSnapshot?: string;
}

export interface EvidenceResult {
  status: 'EXACT_REPRODUCTION' | 'RELATED_ONLY' | 'UNVERIFIED';
  /** Reported upstream records, not an estimated probability for this user. */
  rows: readonly EvidenceRow[];
}

/** Do not normalize DSL beyond outer whitespace; speed, framing and command order matter.
 * Historical rows or unknown fixture/profile/prompt cannot confer a grade on a new shot.
 * A new creative scene normally remains RELATED_ONLY, even when the camera motion matches. */
export function queryCameraEvidence(query: EvidenceQuery): EvidenceResult {
  const dsl = query.dsl.trim();
  if (!dsl) return {status:'UNVERIFIED',rows:[]};
  const related = h3EvidenceRows.filter(row => row.dsl === dsl
    && (!query.mode || row.mode === query.mode)
    && (!query.profile || row.profile === query.profile)
    && (!query.input || row.input === query.input));
  const exact = related.filter(row => query.fixtureMatched === true
    && !!query.mode && !!query.profile && !!query.input && !!query.promptSha
    && !!query.coreSnapshot && !!query.wrapperSnapshot
    && row.promptSha === query.promptSha && row.coreSnapshot === query.coreSnapshot
    && row.wrapperSnapshot === query.wrapperSnapshot
    && row.compatibility === 'CURRENT_CORE_EXACT_MATCH');
  if (exact.length) return {status:'EXACT_REPRODUCTION',rows:exact};
  return {status: related.length ? 'RELATED_ONLY' : 'UNVERIFIED',rows:related};
}

/** Compact H3 planning guidance. Host cannot attest the actual workflow internals
 * or exact generated prompt, so production evidence grades are deliberately omitted.
 * Keep natural-language host fields; no slash commands in final video prompt. */
export function cameraPlanningRules(task: 'storyboard' | 'longtake' | 'transition' | 'mv'): string {
  const common = [
    '摄影语义：PAN/TILT 是机位固定时水平/垂直转动视向；TRUCK/PEDESTAL 是机身横移/垂直升降；DOLLYIN/OUT 是机位向主体接近/远离；ZOOMIN/OUT 只改变取景范围，RACKFOCUS 只转移焦平面。不要混写成同一物理动作。',
    '以真实可见的机位起点、结束构图、主运动类型、方向、幅度和速度表达；区分画面方向、人物自身方向及固定地标。运镜只有在空间与叙事需要时采用，动作可见性优先。',
    '当前连接的模型、采样、参考素材及实测片段未获完整匹配，不给当前镜头套用第三方成功率或等级；可提出参考图或简化方案，但不擅自替换用户选定的模式、机位或资产。',
  ];
  const specific = task === 'longtake'
    ? '长镜头：优先写可通行连续轨迹、目标保持和运动落幅。区分 FOLLOW 跟随、LEAD 前置退拍、TRACKSIDE 侧向跟拍、ORBIT 围绕主体改变观察方向；不把环绕、平移、摇摄无因堆叠。'
    : task === 'transition'
      ? '转场：先明确真实切镜或连续变换；利用可见遮挡、构图及动作方向承接。相机不因空间替换而瞬移，未知空间不伪造。'
      : task === 'mv'
        ? '音乐镜头：光学、焦点与运动仅在音乐或情绪有变化时承担相应职责，已有节拍未知不捏造。'
        : '分镜：景别是主体在画面中的占比，镜头焦距是光学属性；固定机位也可以通过人物调度或焦点变化揭示信息。';
  return [...common,specific,'以上术语只是导演内部摄影语言，交付使用宿主自然语言字段，H3 正文遵循原有协议，不输出 DSL 或证据元数据。'].join('\n');
}
