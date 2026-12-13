import type {Project,Scene,ReferenceAsset} from './types';
import type {RemixPlan} from './videoRemixModel';
import type {VideoGenerationDraft} from './videoGenerationTypes';
import {assetReferenceEntityOwners} from './assetCharacterBinding';
import {isNsfwPrivateProfileAsset} from './nsfwPrivateAssets';
import {hasUsableStoryboardReferencePixels} from './storyboardImages';

export function sceneBindings(project:Project,scenes:Scene[]){
  const ids={
    character:new Set(scenes.flatMap(s=>s.characterIds||[])),
    location:new Set(scenes.flatMap(s=>[...(s.locationIds||[]),s.locationId])),
    prop:new Set(scenes.flatMap(s=>s.propIds||[]))
  };
  return project.assets.filter(a=>{
    if(!hasUsableStoryboardReferencePixels(a)||isNsfwPrivateProfileAsset(a))return false;
    if(['first-frame','last-frame'].includes(a.type)||['first-frame','last-frame','storyboard-frame','snapshot','grid'].includes(a.imageVariant||''))return false;
    if(a.referenceEntityBinding===undefined&&(a.storyReferenceSubjects?.length||a.sourceStoryboardId))return false;
    const owners=assetReferenceEntityOwners(project,a);
    return owners.length===1&&ids[owners[0].kind].has(owners[0].entity.id);
  }).map(a=>a.id);
}
export function purpose(a?:ReferenceAsset){
  if(!a||isNsfwPrivateProfileAsset(a))return '';
  const kind=a.referenceEntityBinding?.kind||a.referenceRole||a.role;
  const usage=kind==='location'||kind==='scene'?'spatial layout and lighting':kind==='prop'?'object shape, material and color':
    kind==='character'?'facial features, hairstyle and wardrobe':'composition and visual style';
  return a.h3Use||[usage,a.visualAnchor?.split(/[\r\n]/)[0].slice(0,90)].filter(Boolean).join(' — ');
}
export function castBindings(project:Project,cast:RemixPlan['cast']){
  const ids=[...new Set(cast.map(c=>c.imageId).filter(Boolean))];
  const keys=ids.map(id=>{
    const row=cast.find(c=>c.imageId===id)!;
    const a=project.assets.find(a=>a.id===id);
    const b=a?.referenceEntityBinding;
    const owner=b?.kind==='character'?b.entityId:b===undefined?a?.characterReferenceId:undefined;
    return row.identity!=='separate'&&owner&&project.characters?.some(c=>c.id===owner&&!c.dossier?.archivedIntoCharacterId)?'character:'+owner:'image:'+id;
  });
  ids.forEach((id,i)=>{
    const match=ids.indexOf(cast.find(c=>c.imageId===id)?.identity||'');
    if(match>=0&&match<i)keys[i]=keys[match];
  });
  const groups=[...new Set(keys)];
  const label=(id:string)=>'<Subject '+(groups.indexOf(keys[ids.indexOf(id)])+1)+'>';
  const rows=groups.map((key,n)=>{
    const pictures=ids.filter((_,i)=>keys[i]===key);
    const role=cast.find(c=>c.imageId===pictures[0])!;
    const parts=pictures.map((id,j)=>{
      const row=cast.find(c=>c.imageId===id)!;
      const a=project.assets.find(a=>a.id===id);
      const use=row.use?.trim()||a?.h3Use||(/正面|正脸/.test(row.source)?'front facial features and proportions':j?'additional view of the same face and hairstyle':a?.visualAnchor?.slice(0,80)||'face, hairstyle, proportions and wardrobe');
      return '<Picture '+(ids.indexOf(id)+1)+'> for '+use;
    });
    return {source:role.source,label:label(pictures[0]),definition:'<Subject '+(n+1)+'> is one person. Use '+parts.join('; ')+'. Preserve this identity throughout every window.'};
  });
  return {ids,rows,label};
}
export function telaDuration(d:VideoGenerationDraft,p:Project,explicit?:number){
  const board=p.storyboards.find(b=>b.id===d.source?.storyboardId);
  const values=[explicit,board?.durationSec,d.sourceDurationSec,d.parameters.duration,d.parameters.seconds];
  return values.map(Number).find(v=>Number.isFinite(v)&&v>0&&v<=3600)??6;
}
