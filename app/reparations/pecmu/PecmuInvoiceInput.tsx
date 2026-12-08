'use client';

import { X } from 'lucide-react';
import { fieldClass } from './WorkflowForm';
import { draftInvoices, newInvoiceSlot, type CareDraft } from './pecmuCareDraft';

export default function PecmuInvoiceInput({ draft, onEdit }: { draft: CareDraft; onEdit?: () => void }) {
  const invoices = draftInvoices(draft);
  return <div className="md:col-span-2">
    <label className="block text-sm font-medium">
      Factures de la prise en charge
      <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg" className={fieldClass} onChange={event => {
        const files = Array.from(event.currentTarget.files || []);
        if (!files.length) return;
        onEdit?.();
        files.forEach((file, index) => { void draft.setFile(newInvoiceSlot(index), file); });
        event.currentTarget.value = '';
      }} />
    </label>
    {invoices.length > 0 && <ul className="mt-1 text-sm text-slate-600">
      {invoices.map(([slot, file]) => <li key={slot} className="flex items-center gap-2">
        <span className="min-w-0 break-all">{file.name}</span>
        <button type="button" className="rounded p-1 text-slate-500 hover:text-red-600"
          aria-label={`Retirer la facture ${file.name}`} onClick={() => { void draft.setFile(slot, null); }}><X size={16} /></button>
      </li>)}
    </ul>}
  </div>;
}
