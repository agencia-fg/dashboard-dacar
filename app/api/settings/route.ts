import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Armazenamento compartilhado via Vercel KV (Upstash Redis REST).
// Requer as variáveis KV_REST_API_URL e KV_REST_API_TOKEN (criadas ao conectar
// um KV/Upstash ao projeto no painel do Vercel).
// Aceita tanto o padrão Vercel KV quanto o Upstash Redis nativo
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN

async function kvCommand(command: unknown[]): Promise<unknown> {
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

const prefix = (key: string) => `dash:${key}`

// GET /api/settings?key=crm-templates → { data: <objeto> | null }
export async function GET(req: NextRequest) {
  const key = req.nextUrl.searchParams.get('key') ?? 'crm-templates'
  try {
    const raw = await kvCommand(['GET', prefix(key)])
    const data = typeof raw === 'string' && raw ? JSON.parse(raw) : null
    return NextResponse.json({ key, data })
  } catch (e) {
    return NextResponse.json({ key, data: null, error: String(e) })
  }
}

// PUT /api/settings  body: { key?, data: <objeto> } → salva (upsert)
export async function PUT(req: NextRequest) {
  try {
    const body = await req.json()
    const key: string = body.key ?? 'crm-templates'
    await kvCommand(['SET', prefix(key), JSON.stringify(body.data ?? {})])
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 })
  }
}
