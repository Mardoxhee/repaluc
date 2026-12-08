'use client';

import React, { useState } from 'react';
import { careLocationFields, type CarePartnerLocation } from './careLocationFields';
import { outcomeDetailLabels, outcomeLabels, type MedicalCare } from '../services/pecmuWorkflowApi';
import { WorkflowForm, fieldClass, type WorkflowField } from './WorkflowForm';
import PecmuInvoiceInput from './PecmuInvoiceInput';
import { type CareDraft } from './pecmuCareDraft';
import YesNoToggle from './YesNoToggle';
import styles from './PecmuCareForm.module.css';

const careSectionStarts: Record<string, string> = {
  supervisorName: 'Organisation des soins',
  careProvince: 'Structure et équipe soignante',
  complaints: 'Situation clinique',
  appointmentDate1: 'Rendez-vous de suivi',
  bilanParaclinique: 'Bilan et observations',
};

export default function PecmuEvolutionForm({ care, draft, onDraftChange, supportsOutcomeDetail, hasClosureForm, allowClosure = true, busy, onSave, careFields = [], carePartners = [], initial, submitLabel = 'Enregistrer l’évolution', modalFormId }: {
  care: MedicalCare;
  draft: CareDraft;
  onDraftChange?: (patch: Record<string, any>) => void;
  supportsOutcomeDetail?: boolean;
  hasClosureForm: boolean;
  allowClosure?: boolean;
  busy: boolean;
  careFields?: WorkflowField[];
  carePartners?: CarePartnerLocation[];
  initial?: Record<string, any>;
  submitLabel?: string;
  modalFormId?: string;
  onSave: (values: Record<string, any>, files: Record<string, File>, closeCase: boolean) => Promise<boolean>;
}) {
  const patchDraft = onDraftChange ?? draft.patch;
  const closeCase = draft.values.closeCase === true;
  const [error, setError] = useState('');
  const canClose = (outcome: string) => ['STABILIZED_OR_CURED', 'DECEASED'].includes(outcome);
  const documents = (outcome: string) => !outcome ? [] : outcome === 'TRANSFERRED'
    ? [{ type: 'TRANSFER_NOTE', label: 'Note de transfert' }]
    : [
      { type: 'MEDICAL_REPORT', label: 'Rapport médical' },
      ...(outcome === 'DECEASED' ? [{ type: 'DEATH_CERTIFICATE', label: 'Acte de décès' }] : []),
      ...(canClose(outcome) && closeCase ? [{ type: 'CLOSURE_FORM', label: 'Formulaire de clôture' }] : []),
    ];
  const exists = (type: string) => draft.values['uploaded:' + type] === true ||
    (type === 'CLOSURE_FORM' ? hasClosureForm : care.documents?.some(file => (file.type || file.documentType) === type));
  const requiresDocument = (outcome: string, type: string) =>
    !exists(type) && (!care.id || outcome !== care.outcome || (allowClosure && closeCase));
  const selectedFile = (type: string) => {
    const file = draft.files[type];
    return Array.isArray(file) ? undefined : file;
  };
  const fileInput = (type: string, label: string, outcome: string) => <label key={type} className="block text-sm font-medium md:col-span-2">
    {label}{exists(type) ? ' — déjà chargé' : requiresDocument(outcome, type) ? ' *' : ''}
    <input type="file" required={requiresDocument(outcome, type) && !selectedFile(type)} accept=".pdf,.png,.jpg,.jpeg" className={fieldClass} onChange={event => {
      const file = event.target.files?.[0];
      if (file) {
        patchDraft({ ['uploaded:' + type]: false });
        void draft.setFile(type, file);
      }
    }} />
    {selectedFile(type) && <span className="mt-1 block break-all text-sm font-normal text-slate-600">{selectedFile(type)?.name}</span>}
  </label>;
  const groupedCareFields = modalFormId ? careFields.flatMap(field => {
    const section = careSectionStarts[field.key];
    return section ? [{ key: field.key + 'Heading', label: section, type: 'heading' as const }, field] : [field];
  }) : careFields;
  if (!draft.ready) return <p role="status" className="text-sm text-slate-600">Chargement du formulaire…</p>;
  return <WorkflowForm allowClearing={Boolean(care.id)} externalFormId={modalFormId} className={modalFormId ? styles.form : undefined} busy={busy} initial={initial ?? care} restoredValues={draft.values} onFieldsChange={patchDraft} submitLabel={submitLabel} fields={[
    ...groupedCareFields,
    ...(careFields.length ? [{ key: 'evolutionHeading', label: modalFormId ? 'Évolution du dossier' : 'Évolution', type: 'heading' as const }] : []),
    { key: 'outcome', label: 'Évolution', type: 'select', options: outcomeLabels, required: !careFields.length, resetOnChange: ['outcomeDetail'] },
    { key: 'outcomeDetail', label: 'Préciser l’évolution', type: 'select', options: outcomeDetailLabels, when: values => supportsOutcomeDetail === true && values.outcome === 'STABILIZED_OR_CURED' },
    ...(care.id ? [{ key: 'outcomeDate', label: 'Date de l’évolution', type: 'date' as const, when: (values: Record<string, any>) => Boolean(values.outcome) }] : []),
    ...careLocationFields('transfer', carePartners).map(field => ({ ...field, when: (values: Record<string, any>) => values.outcome === 'TRANSFERRED' })),
    { key: 'transferNotes', label: 'Motif de transfert', type: 'textarea', when: values => values.outcome === 'TRANSFERRED' },
  ]} onSubmit={async values => {
    setError('');
    const requiredDocuments = documents(values.outcome);
    const files: Record<string, File> = {};
    for (const { type } of requiredDocuments) {
      const file = selectedFile(type);
      if (file) files[type] = file;
      else if (requiresDocument(values.outcome, type)) { setError('Chargez les documents requis pour cette évolution.'); return false; }
    }
    const today = new Date();
    const outcomeDate = values.outcomeDate || (!care.id && draft.values.submittedOutcome === values.outcome && draft.values.submittedOutcomeDate) || (values.outcome === care.outcome && care.outcomeDate
      ? care.outcomeDate.slice(0, 10)
      : `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`);
    return onSave({ ...values, ...(values.outcome ? { outcomeDate } : {}) }, files, allowClosure && canClose(values.outcome) && closeCase);
  }}>{values => <>
    {modalFormId && <h3>Pièces jointes</h3>}
    <PecmuInvoiceInput draft={draft} onEdit={onDraftChange ? () => onDraftChange({}) : undefined} />
    {documents(values.outcome).filter(doc => doc.type !== 'CLOSURE_FORM').map(doc => fileInput(doc.type, doc.label, values.outcome))}
    {allowClosure && canClose(values.outcome) && <div className="md:col-span-2"><YesNoToggle label="Dossier clôturé ?" checked={closeCase} onChange={checked => patchDraft({ closeCase: checked })} /></div>}
    {allowClosure && canClose(values.outcome) && closeCase && fileInput('CLOSURE_FORM', 'Formulaire de clôture', values.outcome)}
    {values.outcome === 'TRANSFERRED' && <p className="text-sm text-slate-500 md:col-span-2">Le dossier reste ouvert pour la prise en charge dans la structure receveuse.</p>}
    {values.outcome === 'LOST_TO_FOLLOW_UP' && <p className="text-sm text-slate-500 md:col-span-2">Le dossier reste ouvert pour poursuivre le suivi.</p>}
    {error && <p role="alert" className="text-sm text-red-600 md:col-span-2">{error}</p>}
    {draft.warning && <p role="alert" className="text-sm text-amber-700 md:col-span-2">{draft.warning}</p>}
  </>}</WorkflowForm>;
}
