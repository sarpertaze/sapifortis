export const v1Languages = ['en','tr','sv','fr','es'] as const;
export const laterLanguages = ['de','pt-BR','ru','ar','zh-Hans'] as const;
export const languages = [...v1Languages,...laterLanguages] as const;
export const inV1 = (code:unknown):code is typeof v1Languages[number] => v1Languages.some(l=>l===code);
export const translationCode = (code:Language) => code==='zh-Hans'?'zh':code==='pt-BR'?'pt':code;
export type Language = typeof languages[number];
export type Settings = { enabled:boolean; input:Language; output:Language; agentAccess:boolean };
export type Status = Settings & { modelReady:boolean; version:string; installed:string[]; chooseLanguage?:boolean };
export type Target = { id:string; title:string; url:string };
export type SourceRef = { id:string; title:string };
export type Answer = {status:'help_answer'; text:string; sources:SourceRef[]};
export type Reply = {
  status:'preview_only'; requestId:string; action:string; targets:Target[]; kept:Target[]; expires:number; group?:string;
} | {
  status:'clarify'|'unsupported'|'no_change'|'busy'; reason:string;
} | {
  requestId:string; status:'success'|'partial'|'no_change'|'failed'|'unknown'|'expired'|'canceled';
  changed:number; kept:number; requested:number;
} | Answer;
