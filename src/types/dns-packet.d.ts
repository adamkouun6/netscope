declare module 'dns-packet' {
  type Record = { name: string; type: string; data?: unknown; options?: { code: number; data?: Buffer }[] };
  export function encode(packet: { type: 'query'; flags: number; questions: { name: string; type: string }[]; additionals: { type: 'OPT'; name: '.'; udpPayloadSize: number; flags: number; options: [] }[] }): Buffer;
  export function decode(packet: Buffer): { flag_ad: boolean; rcode: string; answers: Record[]; authorities: Record[]; additionals: Record[] };
}
