import { parseSet, serializeSet, type CommandSet } from '../../src/domain/commandSet'

export interface SetDoc {
  set: CommandSet | null
  errors: string[]
  text: string
}

export interface SetSession {
  readonly value: SetDoc
  readonly readOnly: boolean
  change(next: SetDoc): void
  flush(): Promise<void>
  onReplace(handler: (value: SetDoc) => void): { dispose(): void }
  dispose(): void
}

export function decodeDoc(text: string): SetDoc {
  if (text.trim() === '') return { set: null, errors: ['빈 파일이다. 「새 Renew 명령 세트」 로 만들거나 세트 JSON 을 붙여 넣는다.'], text }
  const r = parseSet(text)
  return r.ok ? { set: r.set, errors: [], text } : { set: null, errors: r.errors, text }
}

export async function startSync(): Promise<SetSession> {
  const document = orca.document
  if (!document) throw new Error('이 파일은 custom editor 로만 돈다')
  return (await document.session<SetDoc>({
    decode: (content) => decodeDoc(content.kind === 'text' ? content.text : ''),
    encode: (doc) => ({ kind: 'text', text: doc.text })
  })) as unknown as SetSession
}

export function editSet(doc: SetSession, fn: (set: CommandSet) => CommandSet): void {
  const current = doc.value.set
  if (!current || doc.readOnly) return
  const set = fn(current)
  doc.change({ set, errors: [], text: serializeSet(set) })
}
