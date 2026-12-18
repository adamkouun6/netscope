export function capabilities(env,host){
  const local=host==='127.0.0.1'&&env.TRUST_PRIVATE_EDGE!=='1'&&env.LOCAL_LAB!=='0';
  const requested=env.NET_SCOPE_MODE??'admin';
  const mode=local&&['local','admin'].includes(requested)?requested:'public';
  return {
    mode,
    lab: mode !== 'public',
    admin: mode === 'admin',
    diagnostics: !!env.DIAGNOSTIC_HOSTS?.trim(),
    radar: !!env.CLOUDFLARE_RADAR_TOKEN?.trim(),
    dnsProbe: !!(env.REDIS_URL && env.DNS_PROBE_ZONE?.trim()),
    internetdb: env.INTERNETDB !== '0',
  };
}
