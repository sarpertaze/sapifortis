export const archiveParts=['bookmarks','history','zoom','settings','tabs','notes','extensions','pdf','addresses','passwords'] as const;
export type Part=typeof archiveParts[number];
export function archivePassword(input:unknown):input is string {
  if (typeof input!=='string' || !input.trim() ||
      !/^[\p{L}\p{N}\p{P}\p{Sc}\p{Sm}\p{Sk} ]+$/u.test(input) ||
      /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(input)) return false;
  const count=Array.from(input).length;
  return count>=8 && count<=38;
}
export type ArchiveStatus={
  file?:string; drive?:{token:string;file:string;exists:boolean};
  layout?:Record<string,number>;pdfSaved?:boolean; zoomDefault?:number; saved?:number; folder?:string; auto?:number; trusted?:boolean; lastLocal?:number;
  parts:Part[]; error?:string; done?:string; busy?:boolean;
  versions?:{id:string;time:number}[];
  preview?:{token:string; mode:'sync'|'restore';time:number;items:{part:Part;here:number;there:number;removed:number;conflicts:number}[]};
  devices?:string[]; extensions?:string[];
};
