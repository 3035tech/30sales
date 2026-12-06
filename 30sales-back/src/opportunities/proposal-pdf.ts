import PDFDocument from 'pdfkit';
import type { GenerateProposalDto } from './opportunities.dto';

export type ProposalContext = { opportunityName: string; companyName: string; contactName: string | null; contactEmail: string | null; businessLineId: string; businessLineName: string; businessLineDescription: string | null; issuerName: string | null; issuerRepresentative: string | null; issuerRepresentativeTaxId: string | null; issuerStateRegistration: string | null; issuerCityRegistration: string | null; issuerWebsite: string | null; issuerTaxId: string | null; issuerEmail: string | null; issuerPhone: string | null; issuerAddress: string | null; logoStorageKey: string | null; logoMimeType: string | null };

const FIELD_VALUES = (context: ProposalContext, values: GenerateProposalDto): Record<string, string> => ({
  'opportunity.name': context.opportunityName,
  'company.name': context.companyName,
  'contact.name': context.contactName ?? '',
  'contact.email': context.contactEmail ?? '',
  'business_line.name': context.businessLineName,
  'business_line.description': context.businessLineDescription ?? '',
  'business_line.issuer_name': context.issuerName ?? '',
  'business_line.issuer_legal_name': context.issuerName ?? '',
  'business_line.issuer_representative': context.issuerRepresentative ?? '',
  'business_line.issuer_representative_tax_id': context.issuerRepresentativeTaxId ?? '',
  'business_line.issuer_state_registration': context.issuerStateRegistration ?? '',
  'business_line.issuer_city_registration': context.issuerCityRegistration ?? '',
  'business_line.issuer_website': context.issuerWebsite ?? '',
  'business_line.issuer_tax_id': context.issuerTaxId ?? '',
  'business_line.issuer_email': context.issuerEmail ?? '',
  'business_line.issuer_phone': context.issuerPhone ?? '',
  'business_line.issuer_address': context.issuerAddress ?? '',
  'proposal.amount': `${values.currency} ${values.amount}`,
  'proposal.billing_term': (values.locale === 'pt-BR' ? { monthly: 'Mensal', quarterly: 'Trimestral', annual: 'Anual', one_time: 'Pagamento único' } : { monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annual', one_time: 'One-time payment' })[values.billingTerm],
  'proposal.date': new Intl.DateTimeFormat(values.locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date()),
});

type RichNode = GenerateProposalDto['document'] & { type: string; text?: string; attrs?: Record<string, string | number | boolean | null>; marks?: Array<{ type: string }> ; content?: RichNode[] };

function resolveText(value: string, fields: Record<string, string>): string {
  return value.replace(/\{\{([a-z_.]+)\}\}/g, (match, key: string) => fields[key] ?? match);
}

function plainText(node: RichNode, fields: Record<string, string>): string {
  if (node.type === 'text') return resolveText(node.text ?? '', fields);
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map((child) => plainText(child, fields)).join('');
}

export async function renderProposalPdf(context: ProposalContext, values: GenerateProposalDto, logo?: Buffer): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margin: 54, info: { Title: `Proposal - ${context.opportunityName}`, Author: context.businessLineName } });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const fields = FIELD_VALUES(context, values);

  if (logo) pdf.image(logo, 487, 40, { fit: [80, 48], align: 'right', valign: 'center' });
  pdf.font('Helvetica-Bold').fontSize(18).fillColor('#17345c').text(context.issuerName ?? context.businessLineName, { align: 'left', width: 390 });
  if (context.businessLineDescription) pdf.moveDown(0.25).font('Helvetica').fontSize(9).fillColor('#52647a').text(context.businessLineDescription, { width: 490 });
  const issuerDetails = [context.issuerRepresentative ? `Representante: ${context.issuerRepresentative}` : null, context.issuerTaxId ? `CNPJ: ${context.issuerTaxId}` : null, context.issuerRepresentativeTaxId ? `CPF: ${context.issuerRepresentativeTaxId}` : null, context.issuerStateRegistration ? `IE: ${context.issuerStateRegistration}` : null, context.issuerCityRegistration ? `IM: ${context.issuerCityRegistration}` : null, context.issuerAddress, context.issuerEmail, context.issuerPhone, context.issuerWebsite].filter((value): value is string => Boolean(value));
  if (issuerDetails.length > 0) pdf.moveDown(0.25).font('Helvetica').fontSize(8.5).fillColor('#52647a').text(issuerDetails.join(' · '), { width: 487, lineGap: 2 });
  pdf.moveDown(1.2).font('Helvetica-Bold').fontSize(22).fillColor('#172033').text(resolveText(context.opportunityName, fields));
  pdf.moveDown(0.4).font('Helvetica').fontSize(10).fillColor('#46566c').text(`${values.locale === 'pt-BR' ? 'Preparada para' : 'Prepared for'} ${context.companyName}`);
  if (context.contactName) pdf.text(context.contactName + (context.contactEmail ? ` · ${context.contactEmail}` : ''));
  pdf.moveDown(1.2).strokeColor('#dbe3ed').moveTo(54, pdf.y).lineTo(541, pdf.y).stroke().moveDown(1);

  const renderInline = (nodes: RichNode[], options: { width: number; align: 'left' | 'center' | 'right' | 'justify'; lineGap: number }, heading = false) => {
    const textNodes = nodes.filter((node) => node.type === 'text' || node.type === 'hardBreak');
    if (textNodes.length === 0) return;
    for (const node of textNodes) {
      const marks = node.marks?.map((mark) => mark.type) ?? [];
      const bold = heading || marks.includes('bold');
      const italic = marks.includes('italic');
      pdf.font(bold && italic ? 'Helvetica-BoldOblique' : bold ? 'Helvetica-Bold' : italic ? 'Helvetica-Oblique' : 'Helvetica');
      if (node.type === 'hardBreak') pdf.text('\n', { ...options, continued: true });
      else pdf.text(resolveText(node.text ?? '', fields), { ...options, continued: true, underline: marks.includes('underline') });
    }
    pdf.text('', { ...options, continued: false });
  };

  const renderNode = (node: RichNode, depth = 0, listPrefix = ''): void => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      const heading = node.type === 'heading';
      const level = Number(node.attrs?.level ?? 1);
      pdf.moveDown(heading ? 0.7 : 0.35);
      pdf.font(heading ? 'Helvetica-Bold' : 'Helvetica').fontSize(heading ? Math.max(13, 20 - level * 2) : 10.5).fillColor(heading ? '#17345c' : '#27364b');
      const align = String(node.attrs?.textAlign ?? 'left') as 'left' | 'center' | 'right' | 'justify';
      renderInline([{ type: 'text', text: listPrefix }, ...(node.content ?? [])], { width: 487 - depth * 18, align, lineGap: 3 }, heading);
      return;
    }
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      (node.content ?? []).forEach((item, index) => renderNode(item, depth + 1, `${node.type === 'bulletList' ? '•' : `${index + 1}.`} `));
      return;
    }
    if (node.type === 'table') {
      (node.content ?? []).forEach((row) => {
        const cells = (row.content ?? []).map((cell) => plainText(cell, fields));
        pdf.moveDown(0.35).font('Helvetica').fontSize(9).fillColor('#27364b').text(cells.join('     |     '), { width: 487, lineGap: 2 });
      });
      pdf.moveDown(0.4);
      return;
    }
    if (node.type === 'horizontalRule') { pdf.moveDown(0.5).strokeColor('#dbe3ed').moveTo(54, pdf.y).lineTo(541, pdf.y).stroke().moveDown(0.5); return; }
    (node.content ?? []).forEach((child) => renderNode(child, depth, listPrefix));
  };
  (values.document.content ?? []).forEach((node) => renderNode(node as RichNode));
  pdf.moveDown(1.2).strokeColor('#dbe3ed').moveTo(54, pdf.y).lineTo(541, pdf.y).stroke();
  pdf.moveDown(0.6).font('Helvetica-Bold').fontSize(11).fillColor('#17345c').text(`${values.locale === 'pt-BR' ? 'Investimento' : 'Investment'}: ${values.currency} ${values.amount}`);
  pdf.font('Helvetica').fontSize(10).fillColor('#46566c').text(`${values.locale === 'pt-BR' ? 'Cobrança' : 'Billing'}: ${(values.locale === 'pt-BR' ? { monthly: 'Mensal', quarterly: 'Trimestral', annual: 'Anual', one_time: 'Pagamento único' } : { monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annual', one_time: 'One-time payment' })[values.billingTerm]}`);
  pdf.end();
  return output;
}
