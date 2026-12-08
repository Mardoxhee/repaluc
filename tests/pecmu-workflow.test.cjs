const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const api = require('../app/reparations/services/pecmuWorkflowApi.ts');
const ficheApi = require('../app/reparations/services/pecmuApi.ts');

test('generic alert creation never sends protected workflow fields', () => {
  const payload = ficheApi.mapF2ValuesToFichePecmuPayload({ nomVictime: 'Test', certificationIncident: 'Oui', decisionPecmu: 'Cas éligible', identificationVictime: 'Oui', typeViolation: 'Valeur personnalisée', 'plainte_Forte fièvre': 'Non' });
  for (const key of ['incidentCertification', 'consentement', 'certificationNote', 'pecmuDecision']) assert.equal(key in payload, false);
  assert.equal(payload.victimIdentification, true);
  assert.equal(payload.violationType, 'Valeur personnalisée');
  assert.equal(payload.highFever, false);
});
test('saving F2 changes preserves other stages, legacy values and the identity of a linked victim', async () => {
  const fiche = { id: 35, status: 'SOUMIS', victimName: 'A', lucNumber: 'L-12', otherComplaints: 'Observation',
    certificationFile: 'cert.pdf', incidentPeriod: 'Saison sèche', highFever: false };
  const values = ficheApi.mapFichePecmuToF2Values(fiche);
  assert.equal(values.lucNumber, 'L-12');
  const before = ficheApi.mapF2ValuesToFichePecmuPayload(values, true);
  const after = ficheApi.mapF2ValuesToFichePecmuPayload({ ...values, nomVictime: 'B', lucNumber: 'L-13', autresPlaintes: '' }, true);
  assert.deepEqual(ficheApi.changedF2Fields(before, after, false), { victimName: 'B', lucNumber: 'L-13', otherComplaints: '' });
  const changes = ficheApi.changedF2Fields(before, after, true);
  await ficheApi.updateFichePecmu(async (path, options) => {
    assert.equal(path, '/fiche-pecmu/35');
    assert.equal(options.method, 'PUT');
    assert.deepEqual(JSON.parse(options.body), { lucNumber: 'L-13', otherComplaints: '' });
    return { ...fiche, ...changes };
  }, fiche.id, changes, true);
});
test('general updates reject protected fields before making requests', async () => {
  for (const field of ['incidentCertification', 'consentement', 'certificationNote', 'pecmuDecision']) {
    await assert.rejects(ficheApi.updateFichePecmu(async () => { throw Error('Must not request'); }, 1, { [field]: 'value' }), /actions dédiées/);
  }
});
test('submitting a PECMU draft only patches its status to SOUMIS', async () => {
  await ficheApi.submitFichePecmu(async (path, options) => {
    assert.equal(path, '/fiche-pecmu/42');
    assert.equal(options.method, 'PATCH');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), { status: 'SOUMIS' });
    return undefined;
  }, 42);
});
test('an existing fiche without an administrative status can resume F2 independently of its care step', () => {
  for (const status of [undefined, null, '', '  ', '-']) {
    const fiche = { id: 42, status, workflowStatus: 'IN_CARE' };
    assert.equal(api.getPecmuFicheEditMode(fiche), 'unclassified');
    assert.equal(api.pecmuStatusPresentation(status, fiche.workflowStatus).code, 'IN_CARE');
  }
  for (const status of ['BROUILLON', 'Brouillon', ' draft ']) {
    assert.equal(api.getPecmuFicheEditMode({ status }), 'draft');
  }
  for (const status of ['SOUMIS', 'SUBMITTED', 'CLOSED', 'STATUT_INCONNU']) {
    assert.equal(api.getPecmuFicheEditMode({ status }), null);
  }
  assert.equal(api.getPecmuFicheEditMode(undefined), null);
});
test('PECMU status badges distinguish a draft, the current care step and a submitted file without a step', () => {
  const label = (status, step, medical) => api.pecmuStatusPresentation(status, step, medical).label;
  assert.equal(label('BROUILLON', 'CERTIFICATION_PENDING'), 'Brouillon');
  assert.equal(label('SOUMIS', 'IN_CARE', 'Traitement en cours'), 'En cours de soins');
  assert.equal(label('SOUMIS', 'CLOSED'), 'Clôturé');
  assert.equal(label('SOUMIS', undefined), 'Soumis');
  assert.equal(label(undefined, undefined, 'Était déjà traité'), 'Était déjà traité');
  assert.equal(label(undefined, 'Étape pilote'), 'Étape pilote');
  assert.equal(label(null, null, null), 'Statut non renseigné');
});
test('workflow GET orders any number of transferred episodes and preserves server actions', async () => {
  const state = await api.loadPecmuWorkflow(async path => {
    assert.equal(path, '/fiche-pecmu/42/workflow');
    return { fiche: { id: 42 }, currentStatus: 'TRANSFERRED', nextActions: ['UPLOAD_TRANSFER_NOTE'], medicalCare: [{ id: 3, sequenceNumber: 3 }, { id: 1, sequenceNumber: 1 }, { id: 2, sequenceNumber: 2 }] };
  }, 42);
  assert.deepEqual(state.medicalCare.map(c => c.id), [1, 2, 3]);
  assert.deepEqual(state.nextActions, ['UPLOAD_TRANSFER_NOTE']);
  assert.equal(api.canPerform(state, 'OPEN_TRANSFERRED_MEDICAL_CARE', null), false);
});
test('read-only PECMU dossiers expose the saved workflow without enabling mutations', async () => {
  const reader = { canRead: true, canEdit: false };
  const snapshot = { fiche: { id: 42, status: 'BROUILLON' }, currentStatus: 'IN_CARE', nextActions: ['OPEN_MEDICAL_CARE'] };
  const load = values => api.loadPecmuWorkflow(async () => ({ ...snapshot, ...values }), 42);
  assert.equal(api.canEditPecmuWorkflow(await load({ access: reader })), false);
  assert.equal(api.canEditPecmuWorkflow(await load({ fiche: { ...snapshot.fiche, access: reader } })), false);
  assert.equal(api.canEditPecmuWorkflow(await load({ access: { canRead: true, canEdit: true } })), true);
  assert.equal(api.canEditPecmuWorkflow(await load({})), true);
  await assert.rejects(load({ access: { canRead: false, canEdit: false } }), error => error.statusCode === 403);
  const history = await ficheApi.listFichesPecmuByVictim(async () => [
    { id: 42, access: reader }, { id: 43, access: { canRead: false, canEdit: false } },
  ], 8);
  assert.deepEqual(history, [{ id: 42, access: reader }]);
});
test('actions require both server transition and explicit SSO permission when provided', () => {
  const state = { nextActions: ['RECORD_MEDICAL_DECISION'] };
  assert.equal(api.canPerform(state, 'RECORD_MEDICAL_DECISION', []), false);
  assert.equal(api.canPerform(state, 'RECORD_MEDICAL_DECISION', ['fiche-pecmu:update']), false);
  assert.equal(api.canPerform(state, 'RECORD_MEDICAL_DECISION', ['fiche-pecmu:medical-decision']), true);
  assert.equal(api.canPerform(state, 'CLOSE_CASE', ['fiche-pecmu:update']), false);
});
test('stepper distinguishes pending closure, explicit lost-to-follow-up closure and closed orientations', () => {
  assert.equal(api.activeWorkflowTab('CERTIFICATION_PENDING'), 'certification');
  assert.equal(api.activeWorkflowTab('NOT_ELIGIBLE'), 'decision');
  assert.equal(api.activeWorkflowTab('CONSENT_REFUSED'), 'consents');
  assert.equal(api.activeWorkflowTab('TRANSFERRED'), 'care');
  assert.equal(api.activeWorkflowTab('CLOSURE_PENDING'), 'closure');
  assert.equal(api.activeWorkflowTab('LOST_TO_FOLLOW_UP'), 'closure');
  assert.equal(api.activeWorkflowTab('CLOSED'), 'orientations');
});
test('uploads send a real multipart file without forcing Content-Type', async () => {
  const file = new File(['%PDF-1.4 test'], 'consent.pdf', { type: 'application/pdf' });
  await api.uploadPecmuFile(async (path, options) => {
    assert.equal(path, '/acte-consentement-pecmu/9/file');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers, undefined);
    assert.equal(options.body.get('file').name, 'consent.pdf');
    assert.equal(await options.body.get('file').text(), '%PDF-1.4 test');
  }, '/acte-consentement-pecmu/9/file', file);
  assert.throws(() => api.validatePecmuFile(new File([], 'empty.pdf')), /vide/);
  assert.throws(() => api.validatePecmuFile(new File(['x'], 'file.webp')), /PDF/);
});
test('private documents request a fresh signed URL for every view', async () => {
  let count = 0;
  const fetcher = async path => { assert.equal(path, '/acte-consentement-pecmu/9/file/download-url'); return { url: `https://storage.example/file?signature=${++count}` }; };
  const first = await api.getPecmuDocumentUrl(fetcher, '/acte-consentement-pecmu/9/file/download-url');
  const second = await api.getPecmuDocumentUrl(fetcher, '/acte-consentement-pecmu/9/file/download-url');
  assert.notEqual(first, second);
  await assert.rejects(api.getPecmuDocumentUrl(async () => ({ url: 'javascript:alert(1)' }), '/file'), /indisponible/);
});
test('pagination uses top-level API metadata', () => {
  const meta = ficheApi.normalizePecmuMeta({ data: [], page: 3, limit: 10, total: 37, totalPages: 4 }, { page: 1, limit: 20 }, 10);
  assert.equal(meta.page, 3); assert.equal(meta.limit, 10); assert.equal(meta.totalPages, 4); assert.equal(meta.hasNextPage, true);
});
test('HTTP client preserves business errors and handles empty deletion responses', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => new Response(JSON.stringify({ code: 'TRANSFER_NOTE_REQUIRED', message: 'Note obligatoire' }), { status: 400 });
    await assert.rejects(api.pecmuRequest('/fiche-pecmu/1/close'), error => error instanceof api.PecmuApiError && error.statusCode === 400 && error.code === 'TRANSFER_NOTE_REQUIRED' && error.message === 'Note obligatoire');
    global.fetch = async () => new Response(null, { status: 204 });
    await assert.doesNotReject(ficheApi.deleteConsentementPecmu(api.pecmuRequest, 9));
  } finally { global.fetch = originalFetch; }
});
test('malformed workflow is not accepted as successful local state', async () => {
  await assert.rejects(api.loadPecmuWorkflow(async () => null, 1), /incomplet/);
  await assert.rejects(api.loadPecmuWorkflow(async () => ({ fiche: { id: 1 } }), 1), /incomplet/);
});
test('certification uploads to MinIO and submits exactly the returned reference and certified', async () => {
  const calls = [];
  const fetcher = async (path, options) => {
    calls.push({ path, options });
    if (path === '/minio/files/upload') return { filename: 'stored-note-certif.pdf', url: 'https://storage.example/fonarev/stored-note-certif.pdf?X-Amz-Signature=temporary' };
    return {};
  };
  const reference = await api.uploadCertificationNote(fetcher, new File(['%PDF-1.4'], 'local-name.pdf'));
  await api.certifyPecmuAlert(fetcher, 42, true, reference);
  assert.equal(calls[0].options.body.get('file').name, 'local-name.pdf');
  assert.equal(calls[1].path, '/fiche-pecmu/42/certification');
  assert.deepEqual(JSON.parse(calls[1].options.body), { certified: true, certificationFile: 'stored-note-certif.pdf' });
});
test('certification rejects missing MinIO references and does not send a successful certification without a file', async () => {
  await assert.rejects(api.uploadCertificationNote(async () => ({}), new File(['%PDF'], 'note.pdf')), /référence/);
  await assert.rejects(api.uploadCertificationNote(async () => ({ originalName: 'local.pdf' }), new File(['%PDF'], 'local.pdf')), /référence/);
  let requests = 0;
  await assert.rejects(api.certifyPecmuAlert(async () => { requests++; }, 42, true), /note de certification/);
  assert.equal(requests, 0);
});
test('editing a certification reuses its stored note and a refusal omits the archived file', async () => {
  const fiche = { id: 42, documents: [{ type: 'CERTIFICATION_NOTE', filename: 'archive.pdf' }] };
  const state = { fiche, currentStatus: 'IN_CARE', certification: { certified: true, certificationFile: 'current.pdf' } };
  const saved = api.readPecmuCertification(state);
  assert.deepEqual(saved, { certified: true, reference: 'current.pdf' });
  const payloads = [];
  const fetcher = async (path, options) => {
    assert.equal(path, '/fiche-pecmu/42/certification');
    assert.equal(options.method, 'POST');
    payloads.push(JSON.parse(options.body));
  };
  await api.certifyPecmuAlert(fetcher, 42, true, saved.reference);
  await api.certifyPecmuAlert(fetcher, 42, false, saved.reference);
  assert.deepEqual(payloads, [{ certified: true, certificationFile: 'current.pdf' }, { certified: false }]);
  const refused = { certified: false, reference: undefined };
  assert.deepEqual(api.readPecmuCertification({ ...state, certification: refused }, saved), refused);
  assert.deepEqual(api.readPecmuCertification({ fiche, currentStatus: 'NOT_CERTIFIED' }, saved), refused);
  assert.deepEqual(api.readPecmuCertification({ fiche, currentStatus: 'IN_CARE' }, refused), refused);
  assert.equal(api.readPecmuCertification({ fiche, currentStatus: 'IN_CARE' }).reference, 'archive.pdf');
  assert.equal(api.readPecmuCertification({ fiche: { id: 42 }, currentStatus: 'CERTIFICATION_PENDING' }).certified, null);
});
test('certification with a filename-only upload resolves the URL on consultation', async () => {
  const requests = [];
  const signedUrl = 'https://storage.example/bucket/server.pdf?X-Amz-Signature=fresh';
  const fetcher = async (path, options = {}) => {
    requests.push([options.method || 'GET', path]);
    if (path === '/minio/files/upload') return { filename: 'server.pdf', originalName: 'local.pdf' };
    if (path === '/fiche-pecmu/42/certification') {
      assert.deepEqual(JSON.parse(options.body), { certified: true, certificationFile: 'server.pdf' });
      return;
    }
    assert.equal(path, '/minio/files/server.pdf');
    return { filename: 'server.pdf', url: signedUrl };
  };
  const reference = await api.uploadCertificationNote(fetcher, new File(['%PDF'], 'local.pdf'));
  await api.certifyPecmuAlert(fetcher, 42, true, reference);
  assert.deepEqual(requests, [['POST', '/minio/files/upload'], ['POST', '/fiche-pecmu/42/certification']]);
  assert.equal(await api.getCertificationFileUrl(fetcher, reference), signedUrl);
  assert.deepEqual(requests.slice(2), [['GET', '/minio/files/server.pdf']]);
});
test('certification preview resolves stored MinIO keys through data.src', async () => {
  const url = await api.getCertificationFileUrl(async path => {
    assert.equal(path, '/minio/files/notes/note%20certif.pdf');
    return { url: 'https://storage.example/upload-only', data: { src: 'https://storage.example/note.pdf?signature=fresh' } };
  }, 'notes/note certif.pdf');
  assert.equal(url, 'https://storage.example/note.pdf?signature=fresh');
  assert.equal(await api.getCertificationFileUrl(async () => { throw Error('Unexpected request'); }, 'https://storage.example/file.pdf'), 'https://storage.example/file.pdf');
  await assert.rejects(api.getCertificationFileUrl(async () => ({ data: { src: 'javascript:alert(1)' } }), 'note.pdf'), /indisponible/);
});
test('certification preview accepts the MinIO filename and url response', async () => {
  const url = 'https://storage.example/fonarev/note.pdf?X-Amz-Signature=fresh';
  assert.equal(await api.getCertificationFileUrl(async path => {
    assert.equal(path, '/minio/files/note.pdf');
    return { filename: 'note.pdf', url };
  }, 'note.pdf'), url);
  await assert.rejects(api.getCertificationFileUrl(async () => ({ filename: 'note.pdf' }), 'note.pdf'), /indisponible/);
  await assert.rejects(api.getCertificationFileUrl(async () => ({ url: 'javascript:alert(1)' }), 'note.pdf'), /indisponible/);
});
test('certification preview renews a previously stored signed MinIO URL', async () => {
  let calls = 0;
  const fetcher = async path => {
    assert.equal(path, '/minio/files/notes/note%20certif.pdf');
    return { url: `https://storage.example/fonarev/notes/note.pdf?X-Amz-Signature=fresh${++calls}` };
  };
  const stored = 'https://storage.example/fonarev/notes/note%20certif.pdf?X-Amz-Signature=expired';
  assert.match(await api.getCertificationFileUrl(fetcher, stored), /fresh1$/);
  assert.match(await api.getCertificationFileUrl(fetcher, stored), /fresh2$/);
});
test('PECMU dashboard statistics use the dedicated endpoint and preserve zero counters', async () => {
  const stats = { total: 0, certified: 0, notCertified: 0, eligible: 0, notEligible: 0, treated: 0, hospitalized: 0, nonHospitalized: 0, stabilizedOrCured: 0, deceased: 0, transferred: 0, lostToFollowUp: 0, closed: 0, orientedToOtherPrograms: 0 };
  for (const response of [stats, { data: stats }]) {
    assert.deepEqual(await ficheApi.getFichePecmuStatistics(async path => {
      assert.equal(path, '/fiche-pecmu/statistics');
      return response;
    }), stats);
  }
  await assert.rejects(ficheApi.getFichePecmuStatistics(async () => { throw new Error('Unavailable'); }), /Unavailable/);
});
test('every dossier tab stays available when correcting earlier or later steps', () => {
  const tabs = ['identity', 'certification', 'decision', 'consents', 'care', 'psychological', 'followups', 'closure', 'orientations', 'history', 'readmission'];
  for (const status of Object.keys(api.statusLabels)) {
    for (const tab of tabs) assert.equal(api.isWorkflowTabAvailable(status, tab), true, `${status}: ${tab}`);
  }
});

test('F2 preserves ordered alert sources and removes legacy top-level fields from writes', async () => {
  const { readAlertSources } = require('../app/reparations/services/pecmuAlertSources.ts');
  const legacy = { alertSourceStructureType: 'ONG', alertSourceStructureName: 'Centre', alertSourceFullName: 'Contact' };
  const sources = [...readAlertSources(legacy), { structureType: 'AUTRE', otherStructureType: ' Famille ' }, {}];
  const expected = [
    { structureType: 'ONG', structureName: 'Centre', contactName: 'Contact' },
    { structureType: 'AUTRE', otherStructureType: 'Famille' },
  ];
  assert.deepEqual(readAlertSources({ ...legacy, alertSources: [] }), []);
  assert.deepEqual(readAlertSources({ ...legacy, alertSources: expected }), expected);
  assert.deepEqual(readAlertSources({ sourceNom: 'Ancien brouillon local' }), [{ contactName: 'Ancien brouillon local' }]);
  await ficheApi.createFichePecmu(async (path, options) => {
    const body = JSON.parse(options.body);
    assert.equal(path, '/fiche-pecmu');
    assert.equal(body.status, 'BROUILLON');
    assert.equal(body.victimeId, 42);
    assert.deepEqual(body.alertSources, expected);
    assert.equal('alertSourceStructureName' in body, false);
    return { id: 1 };
  }, {}, 42, { status: 'BROUILLON', sources });
  const partial = ficheApi.mapF2ValuesToFichePecmuPayload({}, true, [{ phone: ' 123 ' }]);
  assert.deepEqual(partial.alertSources, [{ phone: '123' }]);
});

test('a confirmed duplicate keeps the draft status payload and explicitly confirms the warning', async () => {
  await ficheApi.submitFichePecmu(async (path, options) => {
    assert.equal(path, '/fiche-pecmu/7');
    assert.equal(options.method, 'PATCH');
    assert.equal(options.headers['X-Confirm-Duplicate'], 'true');
    assert.deepEqual(JSON.parse(options.body), { status: 'SOUMIS' });
  }, 7, true);
});

test('medical readmission retries the creation with the same idempotency key and previous episode', async () => {
  const seen = new Map();
  const payload = { fichePecmuId: 7, previousCareId: 12, admissionType: 'READMISSION', careMode: 'OUTPATIENT' };
  const fetcher = async (path, options) => {
    assert.equal(path, '/acte-medical-pecmu');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), payload);
    const key = options.headers['Idempotency-Key'];
    assert.equal(key, 'test-readmission');
    if (seen.has(key)) return seen.get(key);
    seen.set(key, { id: 13 });
    throw Error('Réponse perdue');
  };
  await assert.rejects(api.createPecmuCareEpisode(fetcher, payload, 'test-readmission'), /perdue/);
  assert.deepEqual(await api.createPecmuCareEpisode(fetcher, payload, 'test-readmission'), { id: 13 });
  assert.equal(seen.size, 1);
});

test('all admission modes keep clinical outcome detail on the evolution PUT after creating the episode', async () => {
  for (const mode of ['STANDARD', 'TRANSFER', 'READMISSION']) {
    const inputs = { admissionType: mode, outcome: 'STABILIZED_OR_CURED', outcomeDetail: 'CURED', outcomeDate: '2026-12-08' };
    if (mode !== 'STANDARD') inputs.previousCareId = 12;
    const { care, evolution } = api.splitPecmuCareEvolution(inputs, true);
    const requests = [];
    const fetcher = async (path, options) => { requests.push([options.method, path, JSON.parse(options.body)]); return { id: 13 }; };
    const created = await api.createPecmuCareEpisode(fetcher, care, 'test-opening');
    await api.workflowJson(fetcher, `/acte-medical-pecmu/${created.id}`, evolution, 'PUT');
    assert.deepEqual(requests, [
      ['POST', '/acte-medical-pecmu', { admissionType: mode, ...(mode === 'STANDARD' ? {} : { previousCareId: 12 }) }],
      ['PUT', '/acte-medical-pecmu/13', { outcome: 'STABILIZED_OR_CURED', outcomeDate: '2026-12-08', outcomeDetail: 'CURED' }],
    ]);
  }
});

test('supports clearing and changing an evolution detail while keeping the old medical API payload compatible', () => {
  const outcome = 'STABILIZED_OR_CURED';
  for (const detail of ['CURED', 'STABILIZED', undefined, '']) {
    const { evolution } = api.splitPecmuCareEvolution({ outcome, outcomeDetail: detail }, true);
    assert.equal(evolution.outcomeDetail, detail || null);
    assert.deepEqual(api.splitPecmuCareEvolution({ outcome, outcomeDetail: detail }, false).evolution, { outcome });
  }
  for (const outcome of ['DECEASED', 'TRANSFERRED', 'LOST_TO_FOLLOW_UP']) {
    const values = { outcome, outcomeDetail: 'CURED' };
    assert.deepEqual(api.splitPecmuCareEvolution(values, true).evolution, { outcome, outcomeDetail: null });
    assert.deepEqual(api.splitPecmuCareEvolution(values).evolution, { outcome });
  }
  assert.deepEqual(api.splitPecmuCareEvolution({ outcomeDetail: 'CURED' }, true), { care: {}, evolution: {} });
  assert.equal(api.medicalOutcomeLabel({ outcome }), 'Stabilisé/guéri');
  assert.equal(api.medicalOutcomeLabel({ outcome, outcomeDetail: 'CURED' }), 'Guéri');
  assert.equal(api.medicalOutcomeLabel({ outcome, outcomeDetail: 'STABILIZED' }), 'Stabilisé');
  assert.equal(api.medicalOutcomeLabel({ outcome: 'DECEASED', outcomeDetail: 'CURED' }), 'Décédé');
});

test('invoice retry keeps the key when storage succeeded and the HTTP response was lost', async () => {
  const invoices = ['un.pdf', 'deux.jpg'].map(name => new File(['fichier'], name));
  const uploaded = new WeakSet();
  const stored = new Map();
  const names = [];
  const fetcher = async (path, options) => {
    assert.equal(path, '/acte-medical-pecmu/13/documents/INVOICE');
    assert.equal(options.method, 'POST');
    const file = options.body.get('file');
    names.push(file.name);
    const key = options.headers['Idempotency-Key'];
    assert.ok(key);
    if (stored.has(key)) return stored.get(key);
    stored.set(key, { id: stored.size + 1 });
    if (file.name === 'deux.jpg') throw Error('Réponse perdue');
    return stored.get(key);
  };
  await assert.rejects(api.uploadCareInvoices(fetcher, 13, invoices, uploaded), /deux.jpg.*#13.*perdue/);
  await api.uploadCareInvoices(fetcher, 13, invoices, uploaded);
  assert.deepEqual(names, ['un.pdf', 'deux.jpg', 'deux.jpg']);
  assert.equal(stored.size, 2);
});

test('care and transfer select preserve partner-only and historical locations', () => {
  const { careLocationFields } = require('../app/reparations/pecmu/careLocationFields.ts');
  const { spreadsheetPartners } = require('../app/reparations/constants/spreadsheetPartners.ts');
  for (const scope of ['care', 'transfer']) {
    const [province, zone, structure] = careLocationFields(scope, spreadsheetPartners);
    const location = { [province.key]: 'Kongo-Central', [zone.key]: 'Muanda' };
    assert.equal(zone.options(location).Muanda, 'Muanda');
    assert.equal(zone.options(location).Moanda, 'Moanda');
    assert.equal(structure.options(location)['HGR Muanda'], 'HGR Muanda');
    assert.equal(zone.options({ [province.key]: 'Kinshasa' }).Muanda, undefined);
    const old = { [province.key]: 'Ancienne province', [zone.key]: 'Ancienne zone', [structure.key]: 'Ancien dispensaire' };
    for (const field of [province, zone, structure]) assert.equal(field.options(old)[old[field.key]], old[field.key]);
    assert.deepEqual(province.resetOnChange, [zone.key, structure.key]);
    assert.deepEqual(zone.resetOnChange, [structure.key]);
  }
});

test('resuming care after a lost invoice response skips accepted documents and reuses the invoice key after reload', async () => {
  const { draftInvoices, newInvoiceSlot, sendCareDraftFiles } = require('../app/reparations/pecmu/pecmuCareDraft.ts');
  const report = new File(['rapport'], 'rapport.pdf');
  const first = newInvoiceSlot();
  const second = newInvoiceSlot();
  const draft = {
    values: {}, files: { [first]: new File(['1'], 'une.pdf'), [second]: new File(['2'], 'deux.pdf') },
    async setFile(slot) { delete this.files[slot]; },
    async patch(patch) { Object.assign(this.values, patch); },
  };
  const requests = [];
  const fetcher = async (path, options) => {
    requests.push({ path, name: options.body.get('file').name, key: options.headers?.['Idempotency-Key'] });
    if (requests.length === 3) throw Error('Réponse perdue');
  };
  await assert.rejects(sendCareDraftFiles(fetcher, 7, 13, draft, { MEDICAL_REPORT: report }), /deux.pdf.*perdue/);
  assert.deepEqual(draftInvoices(draft).map(([slot]) => slot), [second]);
  draft.files[second] = new File(['2'], 'deux.pdf');
  await sendCareDraftFiles(fetcher, 7, 13, draft, { MEDICAL_REPORT: new File(['rapport'], 'rapport.pdf') });
  assert.deepEqual(requests.map(req => req.name), ['rapport.pdf', 'une.pdf', 'deux.pdf', 'deux.pdf']);
  assert.ok(requests[2].key && requests[2].key !== requests[1].key);
  assert.equal(requests[3].key, requests[2].key);
  assert.deepEqual(draft.files, {});
});

test('a new medical episode requires its own zone and partner', () => {
  const { initialCareLocation, careLocationFields } = require('../app/reparations/pecmu/careLocationFields.ts');
  const partners = [{ nom: 'Centre partenaire', province: 'Ituri', zoneSante: 'Bunia' }];
  const initial = initialCareLocation('Ituri', partners);
  assert.deepEqual(initial, { careProvince: 'Ituri' });
  const [, zone, structure] = careLocationFields('care', partners);
  assert.ok(zone.required && structure.required);
  assert.deepEqual(structure.options(initial), {});
  assert.deepEqual(structure.options({ ...initial, careHealthZone: 'Bunia' }), { 'Centre partenaire': 'Centre partenaire' });
});

test('a transfer only preselects a partner listed in the receiving zone', () => {
  const { initialCareLocation } = require('../app/reparations/pecmu/careLocationFields.ts');
  const transfer = { transferProvince: 'Sud-Kivu', transferHealthZone: 'KADUTU', transferStructureName: 'CENTRE MÉDICAL' };
  const base = { careProvince: 'Sud-Kivu', careHealthZone: 'KADUTU' };
  const local = [{ nom: 'Centre médical', province: 'Sud-Kivu', zoneSante: 'Ibanda' }];
  assert.deepEqual(initialCareLocation('Ituri', local, transfer), { ...base, careStructureName: undefined });
  const fetched = { structure: 'Centre médical', province: 'Sud Kivu', healthZone: 'Kadutu' };
  assert.deepEqual(initialCareLocation('Ituri', [...local, fetched], transfer), { ...base, careStructureName: 'Centre médical' });
});
