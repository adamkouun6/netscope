export const regions=['UA','PL','DE','US'] as const;
export const geoTtl=16*60;
export type Region=typeof regions[number];
export type GeoFailure='timeout'|'pending'|'resolver'|'internal'|'target'|'offline'|'missing'|'unknown';
export type RegionResult={cc:Region;code:number|null;ms:number|null;state:'ok'|'redirect'|'limited'|'error'|'unknown'|'missing';
 reason?:GeoFailure; retry?:{at:number;first:GeoFailure}};
export type GeoAvailability={host:string;path?:string;method?:'HEAD'|'GET';at:number;rows:RegionResult[]};
export type GeoSnapshot={
 started:number; next:number; phase:'pending'|'checking'|'ready'|'quota'|'failed';
 results:Record<string,GeoAvailability>;
};

export function availabilitySummary(rows:RegionResult[]){
 const errors=rows.filter(r=>r.state==='error').length;
 const success=rows.filter(r=>r.state==='ok').length;
 if(errors>=3)return 'widespread';
 if(errors&&success)return 'mixed';
 if(rows.some(r=>r.state==='redirect'))return 'redirect';
 if(success===regions.length)return 'all';
 return 'partial';
}
