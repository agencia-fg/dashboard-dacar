// Cliente mínimo pro Vercel KV (Upstash Redis REST). Edge-safe (só usa fetch,
// sem módulos do Node) — pode ser importado tanto em rotas normais quanto no
// middleware.

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN

export async function kvCommand(command: unknown[]): Promise<unknown> {
  if (!KV_URL || !KV_TOKEN) throw new Error('KV não configurado (falta KV_REST_API_URL / KV_REST_API_TOKEN no Vercel)')
  const res = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  })
  if (!res.ok) throw new Error(`KV erro ${res.status}: ${await res.text()}`)
  const j = await res.json()
  return j.result
}

// Várias chamadas KV de uma vez (pipeline). Retorna os resultados na mesma ordem.
export async function kvPipeline(commands: unknown[][]): Promise<unknown[]> {
  if (!KV_URL || !KV_TOKEN) throw new Error('KV não configurado (falta KV_REST_API_URL / KV_REST_API_TOKEN no Vercel)')
  const res = await fetch(`${KV_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  })
  if (!res.ok) throw new Error(`KV erro ${res.status}: ${await res.text()}`)
  const j = await res.json()
  return (j as Array<{ result: unknown }>).map(r => r.result)
}

export const kvKey = (key: string) => `dash:${key}`
