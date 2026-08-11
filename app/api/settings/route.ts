import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const ACCOUNT = process.env.VTEX_ACCOUNT!
const APP_KEY = process.env.VTEX_APP_KEY!
const APP_TOKEN = process.env.VTEX_APP_TOKEN!
const headers = {
  'X-VTEX-API-AppKey': APP_KEY,
  'X-VTEX-API-AppToken': APP_TOKEN,
  'Content-Type': 'application/json',
}

// Configurações do dashboard salvas na VTEX Master Data (entidade "DS").
// Documento único identificado por key. Campo "data" (não indexado) guarda JSON.
const ENTITY = 'DS'
const SCHEMA = 'v1'
const base = `https://${ACCOUNT}.vtexcommercestable.com.br/api/dataentities/${ENTITY}`

// Garante que o schema existe (idempotente). key é indexado; data é texto livre.
async function ensureSchema() {
  const r = await fetch(`${base}/schemas/${SCHEMA}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      properties: { key: { type: 'string' }, data: { type: 'string' } },
      'v-indexed': ['key'],
      'v-default-fields': ['key', 'data'],
      'v-cache': false,
    }),
  })
  if (!r.ok) throw new Error(`Criar schema falhou: ${r.status} ${await r.text()}`)
}

async function findDoc(key: string): Promise<{ id: string; data: string } | null> {
  const res = await fetch(`${base}/search?_schema=${SCHEMA}&_fields=id,data&key=${encodeURIComponent(key)}`, {
    headers: { ...headers, 'REST-Range': 'resources=0-0' },
  })
  if (!res.ok) return null
  const arr = await res.json()
  return arr?.[0] ?? null
}

// GET /api/settings?key=crm-templates → { data: <objeto> | null }
export async function GET(req: NextRequest) {
  const key = req.nextUrl.searchParams.get('key') ?? 'crm-templates'
  try {
    const doc = await findDoc(key)
    const data = doc?.data ? JSON.parse(doc.data) : null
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
    const dataStr = JSON.stringify(body.data ?? {})

    await ensureSchema()
    const existing = await findDoc(key)

    if (existing?.id) {
      const r = await fetch(`${base}/documents/${existing.id}`, {
        method: 'PATCH', headers,
        body: JSON.stringify({ key, data: dataStr }),
      })
      if (!r.ok) throw new Error(`Falha ao atualizar: ${r.status} ${await r.text()}`)
    } else {
      const r = await fetch(`${base}/documents`, {
        method: 'POST', headers,
        body: JSON.stringify({ key, data: dataStr }),
      })
      if (!r.ok) throw new Error(`Falha ao salvar: ${r.status} ${await r.text()}`)
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 })
  }
}
