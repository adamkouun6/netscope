// Export the MMDB tree as sorted 16-byte start addresses and 2-byte ISO codes.
const { Reader } = require('mmdb-lib')
const fs = require('node:fs'), zlib = require('node:zlib'), path = require('node:path')
const reader = new Reader(fs.readFileSync(path.join(__dirname,'../../data/dbip-city-lite.mmdb')))
const {nodeCount, nodeByteSize, databaseType, buildEpoch} = reader.metadata
if (databaseType !== 'DBIP-City-Lite') throw Error('Expected DB-IP City Lite')
const countries = new Map(), address = Buffer.alloc(16), out = Buffer.alloc(64 * 1024 * 1024)
let pos = 0, last
function visit(node, depth) {
    // IPv4 is at ::/96. Skip alternate mapped aliases.
    if (node === reader.ipv4StartNodeNumber && depth !== 96) node = nodeCount
    if (node >= nodeCount) {
        let code = countries.get(node)
        if (!code) {
            code = node === nodeCount ? '--' : reader.resolveDataPointer(node)?.country?.iso_code || '--'
            countries.set(node,code)
        }
        if (code !== last) {
            if (pos+18 > out.length || !/^([A-Z]{2}|--)$/.test(code)) throw Error('Invalid table')
            address.copy(out,pos)
            out.write(code,pos+16,2,'ascii')
            last = code
            pos += 18
        }
        return
    }
    if (depth >= 128) throw Error('Invalid MMDB node')
    const i = depth >> 3, bit = 128 >> (depth % 8)
    visit(reader.walker.left(node*nodeByteSize),depth+1)
    address[i] |= bit
    visit(reader.walker.right(node*nodeByteSize),depth+1)
    address[i] &= ~bit
}
visit(0,0)
const dir = path.join(__dirname,'../app/src/main/assets')
const date = buildEpoch.toISOString().slice(0,10)
const length = Buffer.alloc(4)
length.writeUInt32BE(pos)
const compressed = zlib.gzipSync(Buffer.concat([length,out.subarray(0,pos)]),{level:6})
fs.writeFileSync(path.join(dir,'countries.bin'),compressed)
fs.writeFileSync(path.join(dir,'licenses/db-ip.txt'),[
    'IP Geolocation by DB-IP https://db-ip.com/',
    'DB-IP City Lite '+date+' https://db-ip.com/db/download/ip-to-city-lite',
    'CC BY 4.0 https://creativecommons.org/licenses/by/4.0/',
    'Modified: country codes only, merged ranges, alternative binary format.'
].join('\n')+'\n')
console.log({date,ranges:pos/18,size:compressed.length})
