import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import TextAlign from '@tiptap/extension-text-align'
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import Placeholder from '@tiptap/extension-placeholder'
import { AlignCenter, AlignLeft, AlignRight, Bold, Heading1, Heading2, Italic, List, ListOrdered, Plus, Strikethrough, Table2, Underline as UnderlineIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, SelectField } from '../components/ui/FormControls'
import type { ProposalEditorNode } from '../lib/api/contracts'

const PROPOSAL_FIELDS = ['company.name', 'contact.name', 'contact.email', 'opportunity.name', 'business_line.name', 'business_line.description', 'business_line.issuer_legal_name', 'business_line.issuer_representative', 'business_line.issuer_representative_tax_id', 'business_line.issuer_tax_id', 'business_line.issuer_state_registration', 'business_line.issuer_city_registration', 'business_line.issuer_address', 'business_line.issuer_email', 'business_line.issuer_phone', 'business_line.issuer_website', 'proposal.amount', 'proposal.billing_term', 'proposal.date'] as const

export function ProposalRichEditor({ initialContent, onChange }: { initialContent: ProposalEditorNode; onChange: (document: ProposalEditorNode) => void }) {
  const { t } = useTranslation()
  const editor = useEditor({
    extensions: [StarterKit, Underline, TextAlign.configure({ types: ['heading', 'paragraph'] }), Table.configure({ resizable: false }), TableRow, TableHeader, TableCell, Placeholder.configure({ placeholder: t('proposalEditorPlaceholder') })],
    content: initialContent,
    editorProps: { attributes: { class: 'proposal-rich-editor-content', 'aria-label': t('proposalEditorLabel') } },
    onUpdate: ({ editor: current }) => onChange(current.getJSON() as ProposalEditorNode),
  })
  if (!editor) return null
  const action = (label: string, icon: React.ReactNode, run: () => void, active = false) => <Button key={label} type="button" className={`proposal-editor-tool${active ? ' is-active' : ''}`} aria-label={label} title={label} onClick={run}>{icon}</Button>
  const insertField = (field: string) => { editor.chain().focus().insertContent(`{{${field}}}`).run() }
  return <div className="proposal-rich-editor">
    <div className="proposal-editor-toolbar" role="toolbar" aria-label={t('proposalEditorToolbar')}>
      {action(t('proposalEditorBold'), <Bold size={16} />, () => editor.chain().focus().toggleBold().run(), editor.isActive('bold'))}
      {action(t('proposalEditorItalic'), <Italic size={16} />, () => editor.chain().focus().toggleItalic().run(), editor.isActive('italic'))}
      {action(t('proposalEditorUnderline'), <UnderlineIcon size={16} />, () => editor.chain().focus().toggleUnderline().run(), editor.isActive('underline'))}
      {action(t('proposalEditorStrike'), <Strikethrough size={16} />, () => editor.chain().focus().toggleStrike().run(), editor.isActive('strike'))}
      {action(t('proposalEditorHeading1'), <Heading1 size={16} />, () => editor.chain().focus().toggleHeading({ level: 1 }).run(), editor.isActive('heading', { level: 1 }))}
      {action(t('proposalEditorHeading2'), <Heading2 size={16} />, () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive('heading', { level: 2 }))}
      {action(t('proposalEditorBulletList'), <List size={16} />, () => editor.chain().focus().toggleBulletList().run(), editor.isActive('bulletList'))}
      {action(t('proposalEditorOrderedList'), <ListOrdered size={16} />, () => editor.chain().focus().toggleOrderedList().run(), editor.isActive('orderedList'))}
      {action(t('proposalEditorAlignLeft'), <AlignLeft size={16} />, () => editor.chain().focus().setTextAlign('left').run())}
      {action(t('proposalEditorAlignCenter'), <AlignCenter size={16} />, () => editor.chain().focus().setTextAlign('center').run())}
      {action(t('proposalEditorAlignRight'), <AlignRight size={16} />, () => editor.chain().focus().setTextAlign('right').run())}
      {action(t('proposalEditorInsertTable'), <Table2 size={16} />, () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
      <SelectField aria-label={t('proposalEditorInsertField')} className="proposal-editor-field-picker" value="" onChange={(event) => { if (event.target.value) insertField(event.target.value); event.target.value = '' }}>
        <option value="">{t('proposalEditorInsertField')}</option>
        {PROPOSAL_FIELDS.map((field) => <option key={field} value={field}>{t(`proposalEditor.fields.${field}`)}</option>)}
      </SelectField>
      {action(t('proposalEditorUndo'), <span aria-hidden="true">↶</span>, () => editor.chain().focus().undo().run())}
      {action(t('proposalEditorRedo'), <span aria-hidden="true">↷</span>, () => editor.chain().focus().redo().run())}
    </div>
    <div className="proposal-editor-paper"><EditorContent editor={editor} /></div>
    <p className="proposal-editor-help"><Plus size={14} aria-hidden="true" />{t('proposalEditorHelp')}</p>
  </div>
}
