import { NextRequest, NextResponse } from 'next/server'
import { kvCommand, kvKey as prefix } from '@/lib/kv'
import { getCurrentUser } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// Só estas chaves podem ser lidas/gravadas por aqui — o resto do KV
// (usuários, sessões) nunca passa por esta rota.
const ALLOWED_KEYS = ['crm-templates', 'churn-templates']

// GET /api/settings?key=crm-templates → { data: <objeto> | null }
export async function GET(req: NextRequest) {
  const key = req.nextUrl.searchParams.get('key') ?? 'crm-templates'
  if (!ALLOWED_KEYS.includes(key)) return NextResponse.json({ error: 'Chave inválida' }, { status: 400 })
  try {
    const raw = await kvCommand(['GET', prefix(key)])
    const data = typeof raw === 'string' && raw ? JSON.parse(raw) : null
    return NextResponse.json({ key, data })
  } catch {
    return NextResponse.json({ key, data: null, error: 'Erro ao ler configuração' })
  }
}

// PUT /api/settings  body: { key?, data: <objeto> } → salva (upsert). Viewer não grava.
export async function PUT(req: NextRequest) {
  const user = await getCurrentUser(req)
  if (!user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (user.role === 'viewer') return NextResponse.json({ ok: false, error: 'Seu acesso é somente leitura' }, { status: 403 })
  try {
    const body = await req.json()
    const key: string = body.key ?? 'crm-templates'
    if (!ALLOWED_KEYS.includes(key)) return NextResponse.json({ ok: false, error: 'Chave inválida' }, { status: 400 })
    await kvCommand(['SET', prefix(key), JSON.stringify(body.data ?? {})])
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false, error: 'Erro ao salvar configuração' }, { status: 500 })
  }
}
