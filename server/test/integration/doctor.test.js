// Step 4A: doctor backend (evaluator steps 9–12) plus integrity probes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, db } from '../../src/platform/db/pool.js';
import { reviewDate, todayIST } from '../../../shared/dates.js';
import { allergyClash, splitSalts } from '../../../shared/clinical.js';
import { as, uniqueMobile } from '../helpers.js';

const fo = as('frontoffice');
const optom = as('optom');
const doctor = as('arjun.rao');

let doctorId;
const ids = { diagnosis: {}, medicine: {}, service: {} };

/** Patient + visit, optionally with allergies, sent to the doctor. */
async function doctorVisit({ allergies = ['Moxifloxacin'], send = true } = {}) {
  const { body } = await fo.post('/api/patients', { firstName: 'Doc', gender: 'M', age: 58, mobile: uniqueMobile() });
  const patientId = body.patient.id;
  const visitId = (await fo.post('/api/visits', { patientId, doctorId })).body.visit.id;
  for (const salt of allergies) await optom.post(`/api/patients/${patientId}/allergies`, { salt });
  if (send) await optom.post(`/api/visits/${visitId}/send-to-doctor`);
  return { patientId, visitId };
}
const url = (visitId, path = '') => `/api/visits/${visitId}${path}`;

beforeAll(async () => {
  doctorId = (await fo.get('/api/doctors')).body.doctors[0].id;
  for (const [table, key] of [['diagnosis_master', 'diagnosis'], ['medicine_master', 'medicine']]) {
    const { rows } = await db.query(`SELECT id, name FROM ${table}`);
    for (const r of rows) ids[key][r.name] = r.id;
  }
  const { rows } = await db.query('SELECT id, code FROM service');
  for (const r of rows) ids.service[r.code] = r.id;
});
afterAll(closePool);

describe('shared helpers', () => {
  it('reviewDate = today + n × unit (default 1 W)', () => {
    expect(reviewDate('2026-12-04')).toBe('2026-12-11');
    expect(reviewDate('2026-12-04', 1, 'M')).toBe('2027-01-04');
    expect(reviewDate('2027-01-31', 1, 'M')).toBe('2027-02-28');
    expect(() => reviewDate('2026-12-04', 0, 'W')).toThrow();
  });

  it('allergyClash splits combination salts and ignores case', () => {
    expect(splitSalts('Moxifloxacin + Dexamethasone')).toEqual(['Moxifloxacin', 'Dexamethasone']);
    expect(allergyClash('Moxifloxacin + Dexamethasone', ['moxifloxacin'])).toBe('Moxifloxacin');
    expect(allergyClash('Ciprofloxacin', ['Moxifloxacin'])).toBeNull();
    expect(allergyClash('Timolol', [])).toBeNull();
  });
});

describe('masters for the doctor', () => {
  it('diagnoses by name or ICD; medicines default-first with dose; services with GENERAL rate', async () => {
    expect((await doctor.get('/api/masters/diagnoses?q=H52.1')).body.diagnoses[0].name).toBe('Myopia');
    expect((await doctor.get('/api/masters/diagnoses?q=cataract')).body.diagnoses.map((d) => d.name)).toContain('Senile cataract');
    const meds = (await doctor.get('/api/masters/medicines')).body.medicines;
    expect(meds.length).toBeGreaterThan(0);
    expect(meds.every((m) => m.isDefault)).toBe(true);
    expect(meds.find((m) => m.name.startsWith('Moxifloxacin 0.5%')).defaultDose).toBe('1 drop 4 times a day x 7 days');
    const oct = (await doctor.get('/api/masters/services?q=oct')).body.services.find((s) => s.code === 'OCT');
    expect(oct).toMatchObject({ name: 'OCT Retina', type: 'OPD', eyeRelated: true, generalRatePaise: 250000 });
    const orderable = (await doctor.get('/api/masters/services?orderable=1')).body.services;
    expect(orderable.some((s) => s.type === 'PACKAGE')).toBe(false);
    const packages = (await doctor.get('/api/masters/services?type=PACKAGE')).body.services;
    expect(packages.find((s) => s.code === 'MICS').generalRatePaise).toBe(3500000);
  });
});

describe('diagnosis', () => {
  it('evaluator step 9: Myopia without an eye → 422; with an eye → first is primary', async () => {
    const { visitId } = await doctorVisit();
    const noEye = await doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis.Myopia });
    expect(noEye.status).toBe(422);
    expect(noEye.body.error.code).toBe('EYE_REQUIRED');
    const first = await doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis.Myopia, eye: 'BE' });
    expect(first.body.diagnosis).toMatchObject({ name: 'Myopia', icd: 'H52.1', eye: 'BE', isPrimary: true });
    const second = await doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis['Senile cataract'], eye: 'LE' });
    expect(second.body.diagnosis.isPrimary).toBe(false);
    expect((await doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis.Myopia, eye: 'RE' })).status).toBe(409);
    // Removing the primary promotes the next one.
    expect((await doctor.delete(url(visitId, `/diagnoses/${first.body.diagnosis.id}`))).status).toBe(204);
    const notes = (await doctor.get(url(visitId, '/workup'))).body.doctor;
    expect(notes.diagnoses).toEqual([expect.objectContaining({ name: 'Senile cataract', isPrimary: true })]);
  });

  it('non-eye diagnosis with an eye → 422; concurrent adds still give exactly one primary', async () => {
    const { visitId } = await doctorVisit();
    const bad = await doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis['Essential hypertension'], eye: 'RE' });
    expect(bad.body.error.code).toBe('EYE_NOT_ALLOWED');
    await Promise.all([
      doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis.Myopia, eye: 'RE' }),
      doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis.Astigmatism, eye: 'LE' }),
      doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis['Essential hypertension'] }),
    ]);
    const { rows } = await db.query('SELECT count(*) FILTER (WHERE is_primary)::int AS p, count(*)::int AS n FROM diagnosis WHERE visit_id = $1', [visitId]);
    expect(rows[0]).toEqual({ p: 1, n: 3 });
  });
});

describe('medicines + allergy check', () => {
  it('evaluator step 10: Moxifloxacin with a Moxifloxacin allergy → saved with clash; sign blocked (422)', async () => {
    const { visitId } = await doctorVisit();
    const res = await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Moxifloxacin 0.5% eye drops'], eye: 'BE' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ clash: true, salt: 'Moxifloxacin', medicine: { blocking: true, dose: '1 drop 4 times a day x 7 days' } });
    const sign = await doctor.post(url(visitId, '/sign'));
    expect(sign.status).toBe(422);
    expect(sign.body.error).toMatchObject({ code: 'ALLERGY_CLASH', details: { clashes: [{ name: 'Moxifloxacin 0.5% eye drops', salt: 'Moxifloxacin' }] } });
    expect((await doctor.get(url(visitId, '/workup'))).body.doctor.unresolvedClashes).toBe(1);
  });

  it('the combination "Moxifloxacin + Dexamethasone" drop clashes too', async () => {
    const { visitId } = await doctorVisit();
    const res = await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Moxifloxacin + Dexamethasone eye drops'], eye: 'RE' });
    expect(res.body).toMatchObject({ clash: true, salt: 'Moxifloxacin' });
  });

  it('evaluator step 11a: Replace with Ciprofloxacin → no clash → sign OK', async () => {
    const { visitId } = await doctorVisit();
    const moxi = await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Moxifloxacin 0.5% eye drops'], eye: 'BE' });
    expect((await doctor.delete(url(visitId, `/medicines/${moxi.body.medicine.id}`))).status).toBe(204);
    const cipro = await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Ciprofloxacin 0.3% eye drops'], eye: 'BE' });
    expect(cipro.body).toMatchObject({ clash: false, salt: null });
    const sign = await doctor.post(url(visitId, '/sign'));
    expect(sign.status).toBe(200);
    expect(sign.body.routedTo).toBe('BILLING'); // no surgery advised
  });

  it('override with a reason (≥ 5 chars) → sign OK; reason kept on the Rx', async () => {
    const { visitId } = await doctorVisit();
    const moxi = await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Moxifloxacin 0.5% eye drops'], eye: 'BE' });
    const short = await doctor.patch(url(visitId, `/medicines/${moxi.body.medicine.id}`), { overrideReason: 'ok' });
    expect(short.status).toBe(400);
    const ok = await doctor.patch(url(visitId, `/medicines/${moxi.body.medicine.id}`), { overrideReason: 'Tolerated before, patient informed' });
    expect(ok.status).toBe(200);
    expect(ok.body.medicine).toMatchObject({ blocking: false, overrideReason: 'Tolerated before, patient informed' });
    expect((await doctor.post(url(visitId, '/sign'))).status).toBe(200);
    const rx = await optom.get(url(visitId, '/rx'));
    expect(rx.body.medicines[0]).toMatchObject({ clashSalt: 'Moxifloxacin', overrideReason: 'Tolerated before, patient informed' });
  });

  it('override is refused when there is no clash; an allergy added AFTER prescribing still blocks sign', async () => {
    const { visitId, patientId } = await doctorVisit({ allergies: [] });
    const tim = await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Timolol 0.5% eye drops'], eye: 'LE' });
    expect(tim.body.clash).toBe(false);
    expect((await doctor.patch(url(visitId, `/medicines/${tim.body.medicine.id}`), { overrideReason: 'just because' })).body.error.code).toBe('NO_CLASH');
    await optom.post(`/api/patients/${patientId}/allergies`, { salt: 'timolol' });
    const sign = await doctor.post(url(visitId, '/sign'));
    expect(sign.status).toBe(422);
    expect(sign.body.error.details.clashes[0].salt).toBe('Timolol');
  });

  it('eye rule applies to medicines (Paracetamol tablet takes no eye)', async () => {
    const { visitId } = await doctorVisit();
    expect((await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Paracetamol 500 mg tablet'], eye: 'RE' })).body.error.code).toBe('EYE_NOT_ALLOWED');
    expect((await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Timolol 0.5% eye drops'] })).body.error.code).toBe('EYE_REQUIRED');
  });
});

describe('orders, surgery advice, review, sign & route', () => {
  it('evaluator step 11b: OCT Retina · BE; MICS · LE · Routine; review 1 M; sign → COUNSELOR; Rx prints', async () => {
    const { visitId } = await doctorVisit();
    const order = await doctor.post(url(visitId, '/orders'), { serviceId: ids.service.OCT, eye: 'BE' });
    expect(order.status).toBe(201);
    expect(order.body.order).toMatchObject({ code: 'OCT', name: 'OCT Retina', eye: 'BE' });
    expect((await doctor.post(url(visitId, '/orders'), { serviceId: ids.service.OCT, eye: 'RE' })).status).toBe(409);
    expect((await doctor.post(url(visitId, '/orders'), { serviceId: ids.service.MICS, eye: 'LE' })).body.error.code).toBe('PACKAGE_NOT_ORDERABLE');
    expect((await doctor.post(url(visitId, '/orders'), { serviceId: ids.service.OCT })).body.error.code).toBe('EYE_REQUIRED');

    expect((await doctor.put(url(visitId, '/surgery-advice'), { packageServiceId: ids.service.OCT, eye: 'LE', priority: 'ROUTINE' })).body.error.code).toBe('NOT_A_PACKAGE');
    expect((await doctor.put(url(visitId, '/surgery-advice'), { packageServiceId: ids.service.MICS, priority: 'ROUTINE' })).status).toBe(400);
    const advice = await doctor.put(url(visitId, '/surgery-advice'), { packageServiceId: ids.service.MICS, eye: 'LE', priority: 'ROUTINE', note: 'Explain IOL options' });
    expect(advice.body.surgeryAdvice).toMatchObject({ packageCode: 'MICS', eye: 'LE', priority: 'ROUTINE', advisedByName: 'Dr. Arjun Rao' });

    const review = await doctor.put(url(visitId, '/review'), { n: 1, unit: 'M' });
    expect(review.body.reviewDate).toBe(reviewDate(todayIST(), 1, 'M'));
    expect((await doctor.put(url(visitId, '/review'), {})).body.reviewDate).toBe(reviewDate(todayIST())); // default 1 W
    await doctor.put(url(visitId, '/review'), { n: 1, unit: 'M' });

    await doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis['Senile cataract'], eye: 'LE' });
    await doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Ciprofloxacin 0.3% eye drops'], eye: 'BE' });

    const sign = await doctor.post(url(visitId, '/sign'));
    expect(sign.status).toBe(200);
    expect(sign.body).toMatchObject({ routedTo: 'COUNSELOR', visit: { status: 'SIGNED', queueStage: 'COUNSELOR' } });
    expect((await doctor.get('/api/queue')).body.stages.COUNSELOR.map((v) => v.visitId)).toContain(visitId);
    const journey = (await fo.get(url(visitId, '/overview'))).body.journey.map((j) => j.stage);
    expect(journey).toEqual(['OPTOM', 'DOCTOR', 'COUNSELOR']);

    const rx = await as('billing').get(url(visitId, '/rx'));
    expect(rx.status).toBe(200);
    expect(rx.body).toMatchObject({
      visit: { status: 'SIGNED', signedByName: 'Dr. Arjun Rao' },
      diagnoses: [{ name: 'Senile cataract', eye: 'LE', isPrimary: true }],
      medicines: [{ name: 'Ciprofloxacin 0.3% eye drops', eye: 'BE' }],
      orders: [{ name: 'OCT Retina', eye: 'BE' }],
      surgeryAdvice: { packageName: 'MICS Cataract with IOL', eye: 'LE', priority: 'ROUTINE' },
      reviewDate: reviewDate(todayIST(), 1, 'M'),
    });
    const { rows } = await db.query("SELECT action, before, after FROM audit_log WHERE entity = 'visit' AND entity_id = $1 AND action = 'SIGN'", [visitId]);
    expect(rows[0].before).toMatchObject({ status: 'DOCTOR' });
    expect(rows[0].after).toMatchObject({ status: 'SIGNED', queueStage: 'COUNSELOR' });
  });

  it('advice removed before signing → routed to BILLING', async () => {
    const { visitId } = await doctorVisit();
    await doctor.put(url(visitId, '/surgery-advice'), { packageServiceId: ids.service.MICS, eye: 'LE', priority: 'URGENT' });
    expect((await doctor.delete(url(visitId, '/surgery-advice'))).status).toBe(204);
    expect((await doctor.post(url(visitId, '/sign'))).body.routedTo).toBe('BILLING');
  });

  it('sign before the optometrist sends → 409 VISIT_NOT_READY', async () => {
    const { visitId } = await doctorVisit({ send: false });
    expect((await doctor.post(url(visitId, '/sign'))).body.error.code).toBe('VISIT_NOT_READY');
  });
});

describe('sign-lock (evaluator step 12)', () => {
  async function signedVisit() {
    const { visitId } = await doctorVisit();
    await doctor.post(url(visitId, '/orders'), { serviceId: ids.service.HFA, eye: 'RE' });
    expect((await doctor.post(url(visitId, '/sign'))).status).toBe(200);
    return visitId;
  }

  it('every doctor write after signing → 409 VISIT_SIGNED; sign twice → 409', async () => {
    const visitId = await signedVisit();
    const attempts = [
      doctor.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Ciprofloxacin 0.3% eye drops'], eye: 'BE' }),
      doctor.post(url(visitId, '/diagnoses'), { diagnosisId: ids.diagnosis.Myopia, eye: 'RE' }),
      doctor.post(url(visitId, '/orders'), { serviceId: ids.service.OCT, eye: 'BE' }),
      doctor.put(url(visitId, '/surgery-advice'), { packageServiceId: ids.service.MICS, eye: 'LE', priority: 'ROUTINE' }),
      doctor.put(url(visitId, '/review'), { n: 2, unit: 'W' }),
      doctor.post(url(visitId, '/sign')),
      optom.post(url(visitId, '/iop'), { method: 'NCT', reIop: 18 }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('VISIT_SIGNED');
    }
    const { rows } = await db.query('SELECT id FROM visit_order WHERE visit_id = $1', [visitId]);
    expect((await doctor.delete(url(visitId, `/orders/${rows[0].id}`))).body.error.code).toBe('VISIT_SIGNED');
  });

  it('direct SQL on the new child tables of a SIGNED visit fails (trigger)', async () => {
    const visitId = await signedVisit();
    const sql = [
      ['INSERT INTO diagnosis (visit_id, diagnosis_id, name) VALUES ($1, $2, $3)', [visitId, ids.diagnosis.Myopia, 'Myopia']],
      ['INSERT INTO visit_medicine (visit_id, medicine_id) VALUES ($1, $2)', [visitId, ids.medicine['Ciprofloxacin 0.3% eye drops']]],
      ['UPDATE visit_order SET eye = $2 WHERE visit_id = $1', [visitId, 'LE']],
      ['DELETE FROM visit_order WHERE visit_id = $1', [visitId]],
      ["INSERT INTO surgery_advice (visit_id, package_service_id, eye, priority, advised_by) SELECT $1, $2, 'LE', 'ROUTINE', id FROM app_user LIMIT 1", [visitId, ids.service.MICS]],
    ];
    for (const [text, params] of sql) {
      await expect(db.query(text, params)).rejects.toMatchObject({ code: 'EMR01' });
    }
  });

  it('two concurrent signs → exactly one succeeds', async () => {
    const { visitId } = await doctorVisit();
    const results = await Promise.all([doctor.post(url(visitId, '/sign')), doctor.post(url(visitId, '/sign'))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM visit_stage_log WHERE visit_id = $1 AND stage = 'BILLING'", [visitId]);
    expect(rows[0].n).toBe(1);
  });

  it('RBAC: OPTOMETRIST cannot sign or prescribe → 403; FRONT_OFFICE cannot read the Rx → 403', async () => {
    const { visitId } = await doctorVisit();
    expect((await optom.post(url(visitId, '/sign'))).status).toBe(403);
    expect((await optom.post(url(visitId, '/medicines'), { medicineId: ids.medicine['Ciprofloxacin 0.3% eye drops'], eye: 'BE' })).status).toBe(403);
    expect((await fo.get(url(visitId, '/rx'))).status).toBe(403);
  });
});
