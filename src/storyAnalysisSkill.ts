// Editorial approach adapted from drama-skills' chapter extraction, script craft
// and continuity guides. The generated fields follow Lianhua's existing schema.
import { buildDirectorInstruction } from './directorInstructions';

export const STORY_ANALYSIS_SKILL = [
  buildDirectorInstruction({ task: 'story-analysis' }).text,
  '【从原文梳理事件】先按阅读顺序列出行动、原话、信息揭示、选择及其结果。用原文证据串起铺垫和兑现，保留高光对白及其前因。人物所知、观众在此时所知、人物猜测分开处理；同一事件从不同视角提及，保留视角差异而不重复发生。',
  '【分场与戏剧推进】判断每场戏的入场处境、人物想达成的事、阻力、实际行动和局面变化。时间或地点明确切换、当前事件收束后开启另一段行动时再分场。同一段连续行动中的视角、说话人或情绪变化通常留在同一场。观察、等待、余波和留白有独立作用时也保留，避免凭空加对手或冲突。原文有回忆、插叙或揭示时，保留它在叙事中的位置和返回当前时间的节点。',
  '【写清场景与摘要】scenes.content 按发生顺序写入场时的人物与环境状态、动作和对应原话、事件结果以及会带到后文的变化。已有动作、声音和物件可帮助读者理解人物意图；只有内心或传闻依据时，保留它的来源与不确定性。summary 用一句话交代本场的具体因果及局面如何改变，勿用气氛或泛泛主题代替事件。',
  '【跨场接力与资料】把上一场的结尾状态带到下一场，包括谁在场、谁知情、伤势、持物归属、道具开合或损坏，以及会影响下一场的天气与光线。变化须有原文动作或时间过渡支撑。持续不变的身份与场所特征写进共用资料，一次性变化写进本场正文或道具 stateRules，资料缺失时遵守既有字段的取证规则。',
  '【交付前核对】检查每个有因果作用的事件有没有落到场次，原话和说话人是否准确，铺垫是否有相应兑现，场尾状态与后文是否衔接。以上步骤在本次分析内部完成，仅返回现有 JSON 字段。',
].join('\n');
