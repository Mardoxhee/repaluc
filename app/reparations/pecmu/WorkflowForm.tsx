'use client';
import React, { useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import YesNoToggle from './YesNoToggle';

export const fieldClass = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-primary focus:ring-1 focus:ring-primary';
export const buttonClass = 'rounded-md border border-primary bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40';
export type WorkflowField = { key: string; label: string; type?: 'text' | 'textarea' | 'date' | 'number' | 'select' | 'boolean' | 'list' | 'heading'; itemLabel?: string; addLabel?: string; options?: Record<string, string> | ((values: Record<string, any>) => Record<string, string>); resetOnChange?: string[]; required?: boolean; when?: (values: Record<string, any>) => boolean };
export function WorkflowForm({ fields, initial = {}, restoredValues, onFieldsChange, submitLabel, busy, onSubmit, children, externalFormId, className, allowClearing = false }: {
  fields: WorkflowField[]; initial?: Record<string, any>; submitLabel: string; busy: boolean;
  restoredValues?: Record<string, any>; onFieldsChange?: (patch: Record<string, any>) => void;
  externalFormId?: string; className?: string; allowClearing?: boolean;
  onSubmit: (values: Record<string, any>) => Promise<boolean>; children?: React.ReactNode | ((values: Record<string, any>) => React.ReactNode);
}) {
  const [values, setValues] = useState<Record<string, any>>(() => {
    const startingValues = { ...initial, ...restoredValues };
    return Object.fromEntries(fields.map(field => {
      const value = startingValues[field.key];
      if (field.type === 'list') {
        const lines = Array.isArray(value) ? value.filter((item: unknown) => typeof item === 'string')
          : typeof value === 'string' && value ? value.split(/\r?\n/) : [''];
        return [field.key, lines];
      }
      if (field.type === 'date' && typeof value === 'string') return [field.key, value.slice(0, 10)];
      return [field.key, value ?? (field.type === 'boolean' ? false : '')];
    }));
  });
  const [error, setError] = useState('');
  function changeField(field: WorkflowField, value: string | string[] | boolean) {
    const patch: Record<string, any> = { [field.key]: value };
    if (field.type === 'select') {
      for (const key of field.resetOnChange ?? []) patch[key] = '';
    }
    setValues(previous => ({ ...previous, ...patch }));
    onFieldsChange?.(patch);
  }
  const isRequired = (field: WorkflowField) => {
    if (!field.required || !allowClearing) return field.required;
    if (initial[field.key] != null && initial[field.key] !== '') return true;
    // A partial correction may leave a legacy value missing. Newly selected
    // modes, provinces and zones still require their dependent fields.
    if (field.when && !field.when(initial)) return true;
    return fields.some(parent => parent.resetOnChange?.includes(field.key) && (values[parent.key] ?? '') !== (initial[parent.key] ?? ''));
  };
  return <form id={externalFormId} className={className} onSubmit={async event => {
    event.preventDefault(); setError('');
    const payload: Record<string, any> = {};
    for (const field of fields) {
      if (field.type === 'heading') continue;
      if (field.when && !field.when(values)) continue;
      const raw = values[field.key];
      if (field.type === 'list') {
        const entries = (raw as string[]).map(value => value.trim()).filter(Boolean);
        if (isRequired(field) && !entries.length) { setError(`Renseignez « ${field.label} ».`); return; }
        payload[field.key] = entries.join('\n');
        continue;
      }
      const value = typeof raw === 'string' ? raw.trim() : raw;
      if (isRequired(field) && (value === '' || value === undefined)) { setError(`Renseignez « ${field.label} ».`); return; }
      if (value !== '' && value !== undefined) payload[field.key] = field.type === 'number' ? Number(value) : value;
      else if (allowClearing && initial[field.key] != null && initial[field.key] !== '') payload[field.key] = null;
    }
    if (payload.hospitalizationStartDate && payload.hospitalizationEndDate && payload.hospitalizationEndDate < payload.hospitalizationStartDate) { setError('La fin d’hospitalisation ne peut pas précéder le début.'); return; }
    await onSubmit(payload);
  }}>
    <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
      {fields.filter(field => !field.when || field.when(values)).map(field => field.type === 'heading'
        ? <h3 key={field.key} className="mt-4 border-t border-slate-200 pt-5 text-lg font-semibold md:col-span-2">{field.label}</h3>
        : field.type === 'list'
        ? <div key={field.key} className="space-y-2 md:col-span-2">
          <p className="text-sm font-medium">{field.label}{isRequired(field) ? ' *' : ''}</p>
          {(values[field.key] as string[]).map((value, index) => <div key={index} className="flex items-center gap-2">
            <input type="text" aria-label={`${field.itemLabel || field.label} ${index + 1}`} placeholder={`${field.itemLabel || field.label} ${index + 1}`} className={fieldClass} value={value} onChange={event => changeField(field, (values[field.key] as string[]).map((entry, i) => i === index ? event.target.value : entry))} />
            <button type="button" title="Retirer cette ligne" aria-label={`Retirer : ${field.itemLabel || field.label} ${index + 1}`} className="rounded-md p-2 text-red-600 hover:bg-red-50" onClick={() => changeField(field, (values[field.key] as string[]).filter((_, i) => i !== index))}><Trash2 size={18} aria-hidden="true" /></button>
          </div>)}
          <button type="button" className="inline-flex items-center gap-2 rounded-md border border-primary/30 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/5" onClick={() => changeField(field, [...values[field.key], ''])}><Plus size={17} aria-hidden="true" />{field.addLabel || 'Ajouter une ligne'}</button>
        </div>
        : field.type === 'boolean'
        ? <YesNoToggle key={field.key} label={field.label} checked={Boolean(values[field.key])} onChange={checked => changeField(field, checked)} />
        : <label key={field.key} data-field={externalFormId ? field.key : undefined} className={`block text-sm font-medium ${field.type === 'textarea' ? 'md:col-span-2' : ''}`}>{field.label}{isRequired(field) && <span className={externalFormId ? 'text-red-600' : undefined}> *</span>}
          {field.type === 'select' ? <span className={externalFormId ? 'relative block' : 'contents'}><select required={isRequired(field)} className={fieldClass} value={values[field.key]} onChange={event => changeField(field, event.target.value)}><option value="">Sélectionner</option>{Object.entries(typeof field.options === 'function' ? field.options(values) : field.options || {}).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{externalFormId && <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />}</span>
            : field.type === 'textarea' ? <textarea required={isRequired(field)} className={`${fieldClass} min-h-24`} value={values[field.key]} onChange={event => changeField(field, event.target.value)} />
            : <input required={isRequired(field)} type={field.type || 'text'} min={field.key === 'hospitalizationEndDate' ? values.hospitalizationStartDate || undefined : field.type === 'number' ? 0 : undefined} step={field.type === 'number' ? '0.01' : undefined} className={fieldClass} value={values[field.key]} onChange={event => changeField(field, event.target.value)} />}
        </label>)}
      {typeof children === 'function' ? children(values) : children}
      {error && <p role="alert" className="text-sm text-red-600 md:col-span-2">{error}</p>}
      {!externalFormId && <div className="md:col-span-2"><button type="submit" className={buttonClass}>{busy ? 'Enregistrement…' : submitLabel}</button></div>}
    </fieldset>
  </form>;
}
