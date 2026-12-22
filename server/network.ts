import { lookup } from 'node:dns/promises'
import { createServer, request } from 'node:http'
import { connect, type Socket } from 'node:net'
import ipaddr from 'ipaddr.js'

const invalid = 'Enter a public HTTP or HTTPS website.'

export function publicAddress(address: string) {
  if (!ipaddr.isValid(address)) return false
  const ip = ipaddr.process(address)
  return ip.range() === 'unicast' && address !== '100.100.100.200'
}

export function parseUrl(input: string) {
  const source = input.trim()
  if (!source || source.length > 2048) throw new Error(invalid)
  const url = new URL(/^[a-z]+:/i.test(source) ? source : `https://${source}`)
  const name = url.hostname.replace(/^\[|\]$|\.$/g, '')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      (ipaddr.isValid(name) ? !publicAddress(name) : !name.includes('.') || /\.(local|localhost|internal)$/i.test(name))) {
    throw new Error(invalid)
  }
  return url
}

export function addressBook() {
  const cache = new Map<string, Promise<string>>()
  return (url: URL) => {
    const name = url.hostname.replace(/^\[|\]$/g, '')
    if (!cache.has(name)) {
      cache.set(name, lookup(name, { all: true, order: 'ipv4first' }).then(records => {
        if (!records.length || records.some(r => !publicAddress(r.address))) throw new Error(invalid)
        return records[0].address
      }))
    }
    return cache.get(name)!
  }
}

// Pin the address checked by the policy for the lifetime of this capture, including redirects.
export async function localProxy(resolve: ReturnType<typeof addressBook>) {
  const sockets = new Set<Socket>()
  const server = createServer(async (incoming, response) => {
    try {
      const url = parseUrl(incoming.url!)
      if (url.protocol !== 'http:' || !['GET', 'HEAD'].includes(incoming.method!)) throw new Error(invalid)
      const outgoing = request({
        host: await resolve(url), port: 80, path: url.pathname + url.search,
        headers: { ...incoming.headers, host: url.host }, method: incoming.method, agent: false,
      }, result => {
        response.writeHead(result.statusCode!, result.headers)
        result.pipe(response)
      })
      outgoing.on('error', () => response.destroy())
      response.on('close', () => outgoing.destroy())
      incoming.pipe(outgoing)
    } catch { response.writeHead(403).end() }
  })
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('connect', async (req, client, head) => {
    try {
      if (!req.url?.endsWith(':443')) throw new Error(invalid)
      const host = await resolve(parseUrl(`https://${req.url}`))
      if (client.destroyed) return
      const upstream = connect(443, host, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        upstream.write(head)
        client.pipe(upstream).pipe(client)
      })
      upstream.on('error', () => client.destroy())
      client.on('error', () => upstream.destroy())
      client.on('close', () => upstream.destroy())
    } catch { client.destroy() }
  })
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', done)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Cannot start capture proxy.')
  return {
    url: `http://127.0.0.1:${address.port}`,
    close() {
      server.close()
      for (const socket of sockets) socket.destroy()
    },
  }
}
