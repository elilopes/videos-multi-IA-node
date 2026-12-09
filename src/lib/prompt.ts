import type { CameraStyle, LightingStyle, VideoStyle } from './types';

export type PromptOptions={title:string;style:VideoStyle;aspectRatio:string;durationSeconds:number;cameraStyle?:CameraStyle;lightingStyle?:LightingStyle;description?:string};

const lightingDescription:Record<Exclude<LightingStyle,''>,string>={
 contraste:'iluminação de alto contraste, pretos profundos e realces definidos',
 'hora do dia':'iluminação natural coerente com a hora do dia descrita na cena',
 neon:'iluminação neon com reflexos coloridos e fontes luminosas visíveis',
 'soft light':'soft light difusa, sombras suaves e transições graduais',
 'neon cyberpunk':'neon cyberpunk, letreiros luminosos, reflexos magenta e ciano e atmosfera urbana noturna',
 'luz dourada baixa do amanhecer':'luz dourada baixa do sol da manhã, sombras suaves e atmosfera de amanhecer'
};
function cameraFields(camera?:CameraStyle){
 switch(camera){case 'dolly':return {shot:'plano médio',movement:'dolly lento aproximando-se do sujeito',focus:'sujeito nítido com profundidade de campo cinematográfica'};case 'close-up':return {shot:'close-up',movement:'câmera estável com micro movimento natural',focus:'foco preciso nos olhos e detalhes da expressão'};case 'plano aberto':return {shot:'plano aberto',movement:'movimento panorâmico suave revelando o ambiente',focus:'profundidade de campo ampla para manter cenário e sujeito legíveis'};case 'orbit':return {shot:'plano médio aberto',movement:'orbit suave ao redor do sujeito',focus:'sujeito centralizado e foco contínuo durante a órbita'};default:return {shot:'plano médio',movement:'câmera estável',focus:'foco natural no sujeito'};}
}
function inferScene(description:string){const match=description.match(/(?:em|no|na|dentro de|sobre)\\s+([^,.!?;]+)/i);return match?.[1]?.trim()||'local descrito no prompt';}
function inferAction(description:string){const match=description.match(/\\b([a-zá-ú]+(?:a|e|i|ando|endo|indo))\\b[^,.!?;]*/i);return match?.[0]?.trim()||'executa a ação descrita no prompt';}
export function buildStructuredVideoPrompt(options:PromptOptions){
 const description=options.description?.trim()||'Descreva o sujeito, sua aparência e a ação principal.';
 const camera=cameraFields(options.cameraStyle);
 return {title:options.title||'Vídeo sem título',style:options.style+', 24fps, granulação sutil de filme',aspect_ratio:options.aspectRatio,duration_seconds:options.durationSeconds,scene:{location:inferScene(description),lighting:options.lightingStyle?lightingDescription[options.lightingStyle]:'iluminação coerente com a cena',mood:'atmosfera coerente com a narrativa descrita'},subject:{description,action:inferAction(description)},camera,audio:{sound_effects:'sons ambientes coerentes com a cena',music:'trilha sonora adequada ao estilo visual',dialogue:null}};
}
export function transformFreeTextToStructuredPrompt(text:string,options:PromptOptions){
 const normalized=text.replace(/\\s+/g,' ').trim();
 const prompt=buildStructuredVideoPrompt({...options,description:normalized});
 prompt.subject.description=normalized;
 return prompt;
}
