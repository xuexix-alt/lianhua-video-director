export type DirectorTask = 'shot' | 'storyboard' | 'longtake' | 'transition' | 'mv' | 'repair';
export type DirectorModule = 'narrative' | 'aesthetics' | 'blocking' | 'camera' | 'performance' | 'editing' | 'sound' | 'continuity';
export type DirectorDepth = 'fast' | 'director' | 'production';
export interface DirectorTechnique {
  readonly id: string;
  readonly module: DirectorModule;
  readonly tasks: readonly DirectorTask[];
  readonly rule: string;
}
export interface DirectorSettings {
  readonly enabled: boolean;
  readonly depth?: DirectorDepth;
  readonly optionalCharacterBudget?: number;
}
export interface DirectorIntent {
  readonly task: DirectorTask;
  readonly hasPeople?: boolean;
  readonly hasMusic?: boolean;
  readonly singleTake?: boolean;
  readonly hasReferences?: boolean;
}
export interface DirectorContext {
  readonly version: 1;
  readonly ruleText: string;
  readonly techniqueIds: readonly string[];
}
