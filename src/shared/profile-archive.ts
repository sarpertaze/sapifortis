export const archiveParts=['bookmarks','history','settings','tabs','notes','extensions','addresses','passwords'] as const;
export type Part=typeof archiveParts[number];
export function archivePassword(input:unknown):input is string {
  if (typeof input!=='string' || !input.trim() ||
      !/^[\p{L}\p{N}\p{P}\p{Sc}\p{Sm}\p{Sk} ]+$/u.test(input) ||
      /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(input)) return false;
  const count=Array.from(input).length;
  return count>=8 && count<=38;
}
export const profileActions=['create','update','delete','upload','download'] as const;
export type ProfileAction=typeof profileActions[number];
export type ArchiveStatus={
  file?:string; saved?:number; trusted?:boolean; drive?:string; error?:string; done?:string;
  prompt?:'password'|'delete'|'overwrite'|'restore'|'selectDrive'; token?:string; target?:string;
  zoomDefault?:number;layout?:Record<string,number>; protectedData?:boolean;
};
