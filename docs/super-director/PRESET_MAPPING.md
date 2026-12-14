# DeepSeek v4.1f-1_1 导演适配清单

按原定义顺序排列。原组 100001 的位置从 1 起算。显示影视用途简称，正文不随清单分发。标记、标题不发消息，旧业务模板由对应导演模块统一接管。英文槽位可在项目或章节变量中填写。

|序号|原始标识|用途|组位置|开关|目标|处理方式|
|---|---|---|---|---|---|---|
|1|`afc52836-5d6c-4b69-8bf7-b7295399e93c`|缓存标记|1|关|init|仅归档|
|2|`db307187-45d1-4cb4-932f-9f442bb1dfee`|人物分组|3|关|characters|标题|
|3|`e0f303b0-7e34-41eb-81c2-29d48b396753`|主视角人物|5|开|characters|viewpoint|
|4|`personaDescription`|视角资料|9|关|characters|标记|
|5|`charDescription`|角色描述|10|关|characters|标记|
|6|`charPersonality`|性格特征|11|关|characters|标记|
|7|`602930cb-d0fd-411a-976d-d724f4065d68`|世界设定起点|12|关|world|标题|
|8|`worldInfoBefore`|前置世界资料|13|关|world|标记|
|9|`worldInfoAfter`|后置世界资料|14|关|world|标记|
|10|`040c2a1a-c312-4da3-9b77-1cedd86b807a`|世界设定终点|15|关|world|标题|
|11|`1db6a31b-4e72-40d2-8995-d24fdc3b6552`|长篇上下文|16|开|history|前镜与手选历史|
|12|`ccea8502-4f18-42c2-b186-d05e2f1bddea`|文风分组|17|开|style|标题|
|13|`b07ebc29-7b61-4113-ad7f-5a8d9acf0a71`|叙事文风|18|开|style|影视执行文风|
|14|`f45f0c3d-d31e-47ed-a80f-fc41f5d0e374`|自定义文风|19|关|style|自定义样式|
|15|`prompt_1795419221013_wodc4w0`|成熟题材风格|21|关|mature|题材条件|
|16|`b3dc453b-b109-4503-b17c-a3427071067a`|本次用户输入|23|关|input|原文与最终指令|
|17|`6f1f9354-5728-434e-ade6-6fb7f687fffa`|开场任务|24|关|task|开场规划|
|18|`chatHistory`|对话历史|29|关|history|标记|
|19|`dialogueExamples`|对话示例|30|关|example|标记|
|20|`main`|主指导|31|关|director|总纲|
|21|`scenario`|场景资料|32|关|world|标记|
|22|`enhanceDefinitions`|定义增强|33|关|quality|交付质量|
|23|`nsfw`|辅助提示|34|关|mature|题材条件|
|24|`jailbreak`|历史后指令|35|关|archive|仅归档|
|25|`SPresetSettings`|SPresetSettings|—|关|settings|配置隔离|
|26|`9563a032-a92d-4632-88b2-b502c9f5c822`|互动任务|28|关|task|互动调度|
|27|`e89378d8-5e4b-4b60-b5c1-46d9356b4dd7`|成熟题材分组|20|开|mature|标题|
|28|`c9480ad0-5a6f-4c8a-b97e-83dc89ad734b`|自定义成熟文风|22|关|mature|项目条件文风|
|29|`ad2f612c-5a16-45dc-a535-d7b8c017e620`|主要角色|7|开|characters|leadCharacter|
|30|`2e33bb9d-0751-4de5-a7ff-3e98ad10142f`|自定义主视角|6|关|characters|customViewpoint|
|31|`4d68c53d-aebc-4f28-a2d1-8173b5da2e5f`|自定义角色|8|关|characters|customCharacter|
|32|`9df70d4e-cab9-403b-bb36-7fa599634102`|开场白|2|关|task|openingState|
|33|`91730929-0c01-423a-96ff-6b7e397bdeef`|初始化|4|开|init|变量作用域|
|34|`6e7ddefe-d417-4ce9-8407-8bd1a5ac30c5`|对话任务|27|开|task|对白归属|
|35|`7ea07a70-71ed-4e95-9740-da90a6d9a014`|主视角说话人|25|开|speaker|primarySpeaker|
|36|`20d0459d-6306-4fdf-be46-5fcc546dc817`|对手说话人|26|关|speaker|secondarySpeaker|
