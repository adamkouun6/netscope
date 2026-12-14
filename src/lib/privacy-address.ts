import ipaddr from 'ipaddr.js';

export function addressKind(address:string,known:(string|null)[]):'masked'|'unknown'|'local'|'same'|'other'{
  if(/\.local\.?$/i.test(address))return 'masked';
  if(!ipaddr.isValid(address))return 'unknown';
  const ip=ipaddr.process(address);
  if(ip.range()!=='unicast')return 'local';
  return known.some(value=>value && ipaddr.isValid(value) && ipaddr.process(value).toString()===ip.toString())?'same':'other';
}

