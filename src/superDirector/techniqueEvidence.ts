import { TECHNIQUES } from './knowledge';
import type { TraceField } from './traceComparison';
export interface TechniqueEvidenceMatch { field: TraceField; term: string }
export interface TechniqueOutputEvidence { techniqueId: string; injected: true; observed: boolean; assessable: boolean; matches: TechniqueEvidenceMatch[] }
const markers: Partial<Record<string, Partial<Record<TraceField, readonly string[]>>>> = {
  'information-reveal': {camera:['遮挡','显露','揭示','露出','逐步呈现'],action:['揭示','露出','显现'],transition:['遮挡','显露'],result:['显露','露出','看见']},
  'reaction-priority': {purpose:['反应','反应优先'],action:['反应','停顿','回望','愣住'],performance:['表情','注视','呼吸','回望']},
  'depth-layering': {camera:['前景','中景','背景','纵深','视差'],space:['前景','中景','背景','纵深','层次']},
  'negative-space': {camera:['留白','空域','空位','空旷'],space:['留白','空域','空位','空旷'],purpose:['疏离','等待','未知']},
  'light-motivation': {lighting:['光源','光线','阴影','明暗','逆光','窗光','灯笼','灯光']},
  'world-axis': {space:['轴线','地标','越轴','朝向'],direction:['朝向','画面左','画面右','视线','方向']},
  'occlusion-path': {camera:['遮挡','掠过','绕过','避开','路径'],space:['遮挡','绕过','路径'],transition:['遮挡','掠过']},
  'motion-geometry': {camera:['推镜','拉镜','横移','摇摄','跟拍','升降','环绕','变焦','跟焦','推进','后退','横向移动']},
  'focus-reveal': {camera:['焦点','对焦','虚化','清晰','焦平面','焦点转移']},
  'motivated-stillness': {camera:['固定机位','保持稳定','静止','不移动','稳定观察','固定镜头']},
  'performance-causality': {performance:['刺激','反应','重心','呼吸','眼神','手部','动作起势'],action:['反应','重心','呼吸','眼神','手部']},
  'eyeline': {direction:['看向','注视','目光','视线','望向'],performance:['眼神','看向','注视'],camera:['视线方向','画外目标']},
  'internal-rhythm': {purpose:['节奏','停留','起势','展开'],action:['停留','起势','展开','短暂停顿','缓慢','快速'],camera:['停留','缓慢','快速']},
  'match-transition': {transition:['匹配','衔接','切入','转场','遮挡','方向接续'],camera:['匹配构图','运动方向']},
  'causal-audio': {sound:['脚步声','环境声','对白','配乐','声源','呼吸声','碰撞声']},
  'music-anchor': {sound:['节拍','歌词','音乐','鼓点','旋律'],transition:['节拍','音乐','歌词']},
  'asset-lock': {subject:['保持','一致','同一','身份'],action:['保持','一致','连续'],result:['保持','一致','道具','服装']},
  'single-variable': {purpose:['仅调整','只修改','保留','不变'],action:['仅调整','只修改','保留','不变'],camera:['仅调整','只修改','其余不变']},
  'visual-thesis': {purpose:['距离','比例','遮挡','明暗','远离','靠近'],camera:['距离','比例','遮挡','明暗','远离','靠近'],result:['距离','比例','远离','靠近']},
  'camera-landing': {camera:['落幅','停止','停在','最终构图','最终画面','收束','停稳'],result:['落幅','停在','最终画面','停稳']},
  'foreground-wipe': {camera:['前景','掠过','遮挡','画面边缘'],transition:['前景','掠过','遮挡'],space:['前景','遮挡']},
  'lens-intention': {camera:['广角','长焦','焦距','透视','机位距离']},
  'reference-role': {subject:['参考图','参考素材','身份参考'],space:['场景参考','构图参考'],action:['动作参考']},
  'sound-bridge': {sound:['先声','尾声','声桥','声音延续','画外音'],transition:['先声','尾声','声桥','声音延续']},
  'attention-handoff': {direction:['视线','目光','方向'],transition:['接续','引导','视线','声音'],camera:['引导视线','注意目标']},
  'composition-motif': {camera:['重复','母题','形状','色彩','构图'],lighting:['色彩','明暗'],space:['形状','构图']},
  'continuity-ledger': {result:['镜尾','状态','延续','下一镜','保持'],transition:['状态','延续','下一镜','承接'],space:['状态承接','空间连续']},
};
export function assessTechniqueEvidence(ids: readonly string[], shots: readonly unknown[]): TechniqueOutputEvidence[] {
  return [...new Set(ids)].map(techniqueId => {
    const byField=markers[techniqueId],matches:TechniqueEvidenceMatch[]=[];
    if(byField) for(const [field,terms] of Object.entries(byField) as [TraceField,readonly string[]][]) {
      const values=shots.map(shot=>shot&&typeof shot==='object'?(shot as Record<string,unknown>)[field]:undefined);
      for(const term of terms) if(values.some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(term.toLocaleLowerCase()))) {
        matches.push({field,term});if(matches.length>=4)break;
      }
      if(matches.length>=4)break;
    }
    return {techniqueId,injected:true as const,observed:matches.length>0,assessable:Boolean(byField),matches};
  });
}
