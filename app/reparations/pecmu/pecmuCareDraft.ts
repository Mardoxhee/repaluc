import type { PecmuFetcher } from '../services/pecmuApi';
import { uploadPecmuFile } from '../services/pecmuWorkflowApi';
import type { usePecmuFormDraft } from './usePecmuFormDraft';

export type CareDraft = ReturnType<typeof usePecmuFormDraft>;
const invoicePrefix = 'invoice:';

export function newInvoiceSlot(index = 0) {
  // IDB returns file slots in key order. Keep the original selection order
  // through a reopen and use the UUID suffix as the stable upload key.
  return `${invoicePrefix}${Date.now()}-${String(index).padStart(5, '0')}:${crypto.randomUUID()}`;
}

export function draftInvoices(draft: CareDraft): [string, File][] {
  return Object.entries(draft.files).filter((item): item is [string, File] =>
    item[0].startsWith(invoicePrefix) && !Array.isArray(item[1]));
}

export async function sendCareDraftFiles(fetcher: PecmuFetcher, ficheId: number, episodeId: number, draft: CareDraft, documents: Record<string, File> = {}) {
  for (const [type, file] of Object.entries(documents)) {
    const receipt = 'uploaded:' + type;
    if (draft.values[receipt]) continue;
    const path = type === 'CLOSURE_FORM' ? `/fiche-pecmu/${ficheId}/documents/CLOSURE_FORM` : `/acte-medical-pecmu/${episodeId}/documents/${type}`;
    await uploadPecmuFile(fetcher, path, file);
    await draft.patch({ [receipt]: true });
  }
  for (const [slot, file] of draftInvoices(draft)) {
    try {
      await uploadPecmuFile(fetcher, `/acte-medical-pecmu/${episodeId}/documents/INVOICE`, file, slot.slice(slot.lastIndexOf(':') + 1));
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Envoi impossible.';
      throw new Error(`Facture « ${file.name} » de la prise en charge #${episodeId} : ${reason}`);
    }
    await draft.setFile(slot, null);
  }
}
