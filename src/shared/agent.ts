export interface AgentState {
  enabled:boolean;
  connected:boolean;
  paused:boolean;
  client:string;
  operation:string;
  origin:string;
  error:string;
  grants:string[];
  rules?:Array<{id:string;scope:string;origin:string;client:string;duration:'session'|'remember'}>;
  activity:string[];
  request?:{id:string;scope:string;origin:string;client:string;detail:string;remember:boolean};
}
