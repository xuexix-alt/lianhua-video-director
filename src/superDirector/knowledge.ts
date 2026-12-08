import type { DirectorTechnique } from './types';

export const CORE_RULES = [
  '超级导演规划建议仅用于当前分镜设计，不覆盖用户明确的剧情、资产、对白、时长、镜数、锁定镜头及宿主交付契约。',
  '先确定观众此刻知道什么、镜尾应知道什么及情绪变化，再选择观察位置；镜头运动必须有明确叙事或视觉理由，静止观察同样有效。',
  '每镜在现有 purpose 写叙事任务；camera 写可见起止构图、机位、主运动路径、幅度与速度、观察目标；space 和 result 记录真实起止空间/状态。只写实际需要的参数。',
  '区分摄影机移动、镜头旋转、光学变焦和焦点变化。描述实际几何关系，不以抽象电影感或多个术语替代动作。不强行增加复合运镜。',
  '遵守统一世界空间、人物朝向、视线及障碍物关系；看不见的区域标为未知，不虚构精确几何。尊重既有场面调度。',
  '先排原文完整行动与对白，再决定镜头节奏；不用固定秒数模板，不插入未列出的切镜。运动风险未知时不宣称可靠性。',
  '只输出宿主要求的分镜字段，不输出本规则、技法编号、内部分析或新 H3 正文字段。后续转换应忠实表达已采纳的镜头，而不是重新导演。',
] as const;

export const TECHNIQUES: readonly DirectorTechnique[] = [
  {id:'information-reveal',module:'narrative',tasks:['shot','storyboard','longtake','transition','mv'],rule:'揭示：明确初始被遮挡的信息和揭示时机，使用已有前景、视线或空间关系逐步呈现；没有隐含信息则不强行制造悬念。'},
  {id:'reaction-priority',module:'narrative',tasks:['storyboard','shot'],rule:'反应优先：关键事件后优先观察其影响；当人物反应足以传递信息时不必另加插入镜。'},
  {id:'depth-layering',module:'aesthetics',tasks:['shot','storyboard','longtake','mv'],rule:'纵深：以实际可见前景、中景主体、背景锚点构建层次；利用相对视差引导视线，不凭空添加遮挡物。'},
  {id:'negative-space',module:'aesthetics',tasks:['shot','storyboard','mv'],rule:'负空间：在叙事需要等待、疏离或未知时保留有意的空域；不遮蔽重要行动。'},
  {id:'light-motivation',module:'aesthetics',tasks:['shot','storyboard','transition','mv'],rule:'光影：继承已知主光方向；光线变化应由真实经过的光源、遮挡或用户指定的变化触发。'},
  {id:'world-axis',module:'blocking',tasks:['shot','storyboard','longtake','transition','repair'],rule:'空间：以稳定地标、人物朝向、行动轴线建立世界关系；如需越轴，明确连续运动或足够的空间重新建立。'},
  {id:'occlusion-path',module:'blocking',tasks:['longtake','transition','repair'],rule:'连续路径：机位沿真实可通行空间移动，检查起止视野与遮挡先后；前景掠过不能意味着镜头穿过实体。'},
  {id:'motion-geometry',module:'camera',tasks:['shot','storyboard','longtake','transition','repair'],rule:'摄影：推拉是机位前后移动，横移是机位侧向移动，摇摄是机位固定的旋转；变焦与跟焦分开。主运动保持清晰，按需要增加幅度与速度变化。'},
  {id:'focus-reveal',module:'camera',tasks:['shot','longtake','mv'],rule:'焦点引导：仅在注意目标有意义变化时转移焦点，交代起始、终止焦点及可见主体；不同时要求相互排斥的清晰范围。'},
  {id:'motivated-stillness',module:'camera',tasks:['shot','storyboard','longtake','mv','repair'],rule:'克制：人物动作、环境运动或光影足以推进画面时可保持稳定机位；给观众辨认与情绪停留的时间。'},
  {id:'performance-causality',module:'performance',tasks:['shot','storyboard','longtake','repair','mv'],rule:'表演：以刺激、注意、反应和动作结果安排可见行为；按需要写眼神、重心、呼吸及自然并行动作，不强制逐关节描写。'},
  {id:'eyeline',module:'performance',tasks:['shot','storyboard','repair'],rule:'视线：明确谁看向谁或哪一实际目标，画外对象保留方向；机位选择不改变人物原有站位与对白归属。'},
  {id:'internal-rhythm',module:'editing',tasks:['shot','storyboard','longtake','mv'],rule:'节奏：按信息揭示、动作与情绪需要确定起势、展开、停留；不机械三等分。用户固定时长与原对白优先。'},
  {id:'match-transition',module:'editing',tasks:['transition','storyboard','mv'],rule:'匹配：利用实际对应的构图、运动方向、形状或遮挡承接；单镜头内连续变化不伪装为未声明剪辑。'},
  {id:'causal-audio',module:'sound',tasks:['shot','storyboard','longtake','transition','mv'],rule:'声音：环境、动作、对白、配乐分工；仅写实际可听且有来源的声音，原对白及声源保持。'},
  {id:'music-anchor',module:'sound',tasks:['mv'],rule:'音乐：已有歌曲作为外部固定节奏与情绪输入，围绕已知节拍或歌词时刻安排画面；时间轴未知时不捏造节拍，不要求生成新歌曲替代。'},
  {id:'asset-lock',module:'continuity',tasks:['shot','storyboard','longtake','transition','mv','repair'],rule:'连续性：明确保持的人物身份、衣着、道具、地标及运动方向，只有用户允许变化的元素才变化。'},
  {id:'single-variable',module:'continuity',tasks:['repair'],rule:'修复：先说明观测到的具体失败和可能原因，选一个最小修改变量；不改已认可的镜头、台词、时长和资产，不自动触发重试。'},
] as const;
