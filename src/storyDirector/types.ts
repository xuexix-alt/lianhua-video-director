export interface StorySourceRef {
  sourceDocumentId: string;
  contentHash: string;
}

export interface StoryEvidence {
  quote: string;
  sourceStart?: number;
  sourceEnd?: number;
}

export interface StoryEvent {
  id: string;
  sourceDocumentId: string;
  title: string;
  detail: string;
  evidence: StoryEvidence;
  edited?: boolean;
}

export interface StoryExtraction {
  id: string;
  createdAt: number;
  sources: StorySourceRef[];
  events: StoryEvent[];
}

export const storyFindingLabels = {
  premise: '故事核', motivation: '人物动机', causality: '因果', arc: '人物弧光',
  knowledge: '信息差', payoff: '伏笔与兑现', continuity: '连戏与矛盾',
} as const;

export interface StoryFinding {
  id: string;
  category: keyof typeof storyFindingLabels;
  origin: 'source_fact' | 'inference';
  title: string;
  detail: string;
  eventIds: string[];
}

export const storyDecisionLabels = {
  preserve: '保留', condense: '压缩', merge: '合并', reorder: '重排',
  remove: '删减', new_proposal: '新增建议', unresolved: '待解决',
} as const;

export interface StoryDecision {
  id: string;
  action: keyof typeof storyDecisionLabels;
  title: string;
  rationale: string;
  impact: string;
  eventIds: string[];
  status: 'pending' | 'accepted' | 'rejected';
}

export interface StoryDiagnosis {
  id: string;
  createdAt: number;
  sourceRevisionId: string;
  brief: string;
  findings: StoryFinding[];
  decisions: StoryDecision[];
}

export interface StoryRewrite {
  id: string;
  chapterId: string;
  createdAt: number;
  before: string;
  text: string;
  changes: string[];
  brief: string;
  instructions: string;
  sourceId?: string;
  diagnosisId?: string;
}

export interface StoryDevelopmentWorkspace {
  version: 1;
  chapterIds: string[];
  brief: string;
  extractions: StoryExtraction[];
  diagnoses: StoryDiagnosis[];
  rewrites?: StoryRewrite[];
}

export interface StoryDiscussionMessage {
  question: string;
  answer: string;
}
