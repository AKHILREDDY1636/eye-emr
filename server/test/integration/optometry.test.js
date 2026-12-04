// Step 3A: optometrist backend (evaluator steps 3–8) plus integrity probes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, db } from '../../src/platform/db/pool.js';
import { startDate, todayIST } from '../../../shared/dates.js';
import { as, uniqueMobile } from '../helpers.js';

const fo = as('frontoffice');
const optom = as('optom');
const doctor = as('arjun.rao');

let doctorId;
const complaintIds = {};

/** A fresh patient + today's visit. */
async function newPatientVisit(firstName = 'Opto') {
  const { body } = await fo.post('/api/patients', { firstName, gender: 'M', age: 50, mobile: uniqueMobile() });
  const v = await fo.post('/api/visits', { patientId: body.patient.id, doctorId });
  return { patientId: body.patient.id, visitId: v.body.visit.id };
}

beforeAll(async () => {
  doctorId = (await fo.get('/api/doctors')).body.doctors[0].id;
  const { rows } = await db.query('SELECT id, name FROM complaint_master');
  for (const r of rows) complaintIds[r.name] = r.id;
});
afterAll(closePool);

describe('GET /api/masters/complaints (type-ahead)', () => {
  it('evaluator step 3: "vision" → starts-with first, then contains, alphabetical', async () => {
    const res = await optom.get('/api/masters/complaints?q=vision');
    expect(res.status).toBe(200);
    expect(res.body.complaints.map((c) => c.name)).toEqual([
      'Vision fluctuation',
      'Blurry vision for distance',
      'Blurry vision for near',
      'Diminished vision',
    ]);
  });

  it('empty q → the isDefault items; % and _ are literal; any role can read', async () => {
    const defaults = (await optom.get('/api/masters/complaints')).body.complaints;
    expect(defaults.length).toBeGreaterThan(0);
    expect(defaults.every((c) => c.isDefault)).toBe(true);
    expect((await optom.get('/api/masters/complaints?q=%25')).body.complaints).toEqual([]);
    expect((await as('billing').get('/api/masters/complaints?q=red')).status).toBe(200);
  });
});

describe('GET /api/masters/salts and /api/settings/history', () => {
  it('splits combination salts and de-duplicates', async () => {
    const salts = (await optom.get('/api/masters/salts?q=moxi')).body.salts;
    expect(salts).toEqual(['Moxifloxacin']);
    const all = (await optom.get('/api/masters/salts')).body.salts;
    expect(all).toContain('Dexamethasone');
    expect(new Set(all.map((s) => s.toLowerCase())).size).toBe(all.length);
  });

  it('returns the seeded history options and family relations', async () => {
    const res = await optom.get('/api/settings/history');
    expect(res.body.historyOptions.SYSTEMIC).toContain('Diabetes');
    expect(res.body.familyRelations).toContain('Father');
  });
});

describe('complaints', () => {
  it('evaluator step 4: Blurry vision for distance · 6 M · RE → start date today − 6 M; again → 409', async () => {
    const { visitId } = await newPatientVisit();
    const body = { complaintId: complaintIds['Blurry vision for distance'], eye: 'RE', durationN: 6, durationUnit: 'M' };
    const first = await optom.post(`/api/visits/${visitId}/complaints`, body);
    expect(first.status).toBe(201);
    expect(first.body.complaint).toMatchObject({ name: 'Blurry vision for distance', eye: 'RE', startDate: startDate(todayIST(), 6, 'M') });
    const dup = await optom.post(`/api/visits/${visitId}/complaints`, { ...body, eye: 'LE' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE');
  });

  it('eye-related complaint without an eye → 422 EYE_REQUIRED', async () => {
    const { visitId } = await newPatientVisit();
    const res = await optom.post(`/api/visits/${visitId}/complaints`, { complaintId: complaintIds.Redness, durationN: 2, durationUnit: 'D' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('EYE_REQUIRED');
  });

  it('evaluator step 5: Headache · 2 W has no site; with an eye → 422 EYE_NOT_ALLOWED', async () => {
    const { visitId } = await newPatientVisit();
    const withEye = await optom.post(`/api/visits/${visitId}/complaints`, { complaintId: complaintIds.Headache, eye: 'BE', durationN: 2, durationUnit: 'W' });
    expect(withEye.status).toBe(422);
    expect(withEye.body.error.code).toBe('EYE_NOT_ALLOWED');
    const ok = await optom.post(`/api/visits/${visitId}/complaints`, { complaintId: complaintIds.Headache, durationN: 2, durationUnit: 'W' });
    expect(ok.status).toBe(201);
    expect(ok.body.complaint.eye).toBeNull();
  });

  it('soft delete frees the complaint to be added again', async () => {
    const { visitId } = await newPatientVisit();
    const body = { complaintId: complaintIds.Itching, eye: 'BE', durationN: 3, durationUnit: 'D' };
    const { body: created } = await optom.post(`/api/visits/${visitId}/complaints`, body);
    expect((await optom.delete(`/api/visits/${visitId}/complaints/${created.complaint.id}`)).status).toBe(204);
    expect((await optom.post(`/api/visits/${visitId}/complaints`, body)).status).toBe(201);
    const { rows } = await db.query('SELECT count(*)::int AS n FROM visit_complaint WHERE visit_id = $1', [visitId]);
    expect(rows[0].n).toBe(2); // the deleted row is kept (soft delete)
  });

  it('rejects bad durations and unknown units with 400', async () => {
    const { visitId } = await newPatientVisit();
    for (const extra of [{ durationN: -1, durationUnit: 'D' }, { durationN: 1.5, durationUnit: 'D' }, { durationN: 2, durationUnit: 'X' }]) {
      expect((await optom.post(`/api/visits/${visitId}/complaints`, { complaintId: complaintIds.Headache, ...extra })).status).toBe(400);
    }
  });
});

describe('history and allergy (patient-level)', () => {
  it('evaluator step 5: allergy Moxifloxacin; duplicate (any case) → 409; NKDA conflicts → 409', async () => {
    const { patientId } = await newPatientVisit();
    const first = await optom.post(`/api/patients/${patientId}/allergies`, { salt: 'Moxifloxacin' });
    expect(first.status).toBe(201);
    expect((await optom.post(`/api/patients/${patientId}/allergies`, { salt: '  moxifloxacin ' })).status).toBe(409);
    const nkda = await optom.post(`/api/patients/${patientId}/allergies`, { nkda: true });
    expect(nkda.status).toBe(409);
    expect(nkda.body.error.code).toBe('ALLERGY_CONFLICT');
  });

  it('NKDA blocks salts until removed', async () => {
    const { patientId } = await newPatientVisit();
    const { body } = await optom.post(`/api/patients/${patientId}/allergies`, { nkda: true });
    expect((await optom.post(`/api/patients/${patientId}/allergies`, { salt: 'Timolol' })).body.error.code).toBe('ALLERGY_CONFLICT');
    expect((await optom.delete(`/api/patients/${patientId}/allergies/${body.allergy.id}`)).status).toBe(204);
    expect((await optom.post(`/api/patients/${patientId}/allergies`, { salt: 'Timolol' })).status).toBe(201);
  });

  it('family history needs a relation from the seed list; others must not have one', async () => {
    const { patientId } = await newPatientVisit();
    expect((await optom.post(`/api/patients/${patientId}/history`, { type: 'FAMILY', text: 'Glaucoma' })).status).toBe(400);
    expect((await optom.post(`/api/patients/${patientId}/history`, { type: 'FAMILY', text: 'Glaucoma', relation: 'Cousin' })).status).toBe(422);
    expect((await optom.post(`/api/patients/${patientId}/history`, { type: 'SYSTEMIC', text: 'Diabetes', relation: 'Father' })).status).toBe(400);
    expect((await optom.post(`/api/patients/${patientId}/history`, { type: 'FAMILY', text: 'Glaucoma', relation: 'Father' })).status).toBe(201);
    expect((await optom.post(`/api/patients/${patientId}/history`, { type: 'SYSTEMIC', text: 'Diabetes' })).status).toBe(201);
    expect((await optom.post(`/api/patients/${patientId}/history`, { type: 'SYSTEMIC', text: 'diabetes' })).status).toBe(409);
  });
});

describe('vision and Glass Rx (optimistic locking)', () => {
  it('vision: v0 → 1 → 2; a stale version → 409 STALE_VERSION with the current version', async () => {
    const { visitId } = await newPatientVisit();
    const data = { distance: { unaided: { re: '6/12', le: '6/9' } }, near: { unaided: { re: 'N8' } } };
    const v1 = await optom.put(`/api/visits/${visitId}/vision`, { version: 0, data });
    expect(v1.status).toBe(200);
    expect(v1.body.vision.version).toBe(1);
    const v2 = await optom.put(`/api/visits/${visitId}/vision`, { version: 1, data: { ...data, distance: { bcva: { re: '6/6' } } } });
    expect(v2.body.vision.version).toBe(2);
    const stale = await optom.put(`/api/visits/${visitId}/vision`, { version: 1, data });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ code: 'STALE_VERSION', details: { currentVersion: 2 } });
    expect((await optom.put(`/api/visits/${visitId}/vision`, { version: 0, data })).status).toBe(409);
  });

  it('vision rejects values outside the VA lists', async () => {
    const { visitId } = await newPatientVisit();
    const res = await optom.put(`/api/visits/${visitId}/vision`, { version: 0, data: { distance: { unaided: { re: '20/20' } } } });
    expect(res.status).toBe(400);
  });

  it('evaluator steps 6–7: Glass Rx Near AUTO; Sph +35 flagged but saved', async () => {
    const { visitId } = await newPatientVisit();
    const rx = {
      version: 0,
      re: { sph: -2, cyl: -0.5, axis: 180, add: 2 },
      le: { sph: 1.5, cyl: -0.75, axis: 90, add: 2 },
    };
    const res = await optom.put(`/api/visits/${visitId}/glass-rx`, rx);
    expect(res.status).toBe(200);
    expect(res.body.glassRx.re.near).toEqual({ sph: 0, cyl: -0.5, axis: 180 });
    expect(res.body.glassRx.le.near).toEqual({ sph: 3.5, cyl: -0.75, axis: 90 });
    expect(res.body.glassRx.re.nearAuto).toBe(true);
    expect(res.body.glassRx.flags).toEqual([]);

    const flagged = await optom.put(`/api/visits/${visitId}/glass-rx`, { ...rx, version: 1, re: { ...rx.re, sph: 35 } });
    expect(flagged.status).toBe(200);
    expect(flagged.body.glassRx.re.sph).toBe(35);
    expect(flagged.body.glassRx.flags).toEqual([expect.objectContaining({ field: 're.sph', code: 'OUT_OF_RANGE' })]);
  });

  it('a manual Near overrides AUTO for that eye only', async () => {
    const { visitId } = await newPatientVisit();
    const res = await optom.put(`/api/visits/${visitId}/glass-rx`, {
      version: 0,
      re: { sph: -2, cyl: -0.5, axis: 180, add: 2 },
      le: { sph: 1.5, cyl: -0.75, axis: 90, add: 2 },
      nearOverride: { re: { sph: 0.25, cyl: -0.5, axis: 180 } },
    });
    expect(res.body.glassRx.re).toMatchObject({ near: { sph: 0.25, cyl: -0.5, axis: 180 }, nearAuto: false });
    expect(res.body.glassRx.le).toMatchObject({ near: { sph: 3.5 }, nearAuto: true });
  });

  it('two concurrent saves of the same version → exactly one wins, the other 409', async () => {
    const { visitId } = await newPatientVisit();
    const make = (sph) => optom.put(`/api/visits/${visitId}/glass-rx`, { version: 0, re: { sph, cyl: null, axis: null, add: null } });
    const results = await Promise.all([make(-1), make(-1.25)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('IOP', () => {
  it('evaluator step 7: RE 18 / CCT 585 → 16.0; LE 22 / CCT 505 → 24.0', async () => {
    const { visitId } = await newPatientVisit();
    const res = await optom.post(`/api/visits/${visitId}/iop`, { method: 'NCT', reIop: 18, leIop: 22, reCct: 585, leCct: 505 });
    expect(res.status).toBe(201);
    expect(res.body.iop).toMatchObject({ reIop: 18, leIop: 22, reCorrected: 16, leCorrected: 24, flags: [] });
  });

  it('out-of-range values are flagged, not blocked; at least one eye required', async () => {
    const { visitId } = await newPatientVisit();
    const res = await optom.post(`/api/visits/${visitId}/iop`, { method: 'NCT', reIop: 85, reCct: 290 });
    expect(res.status).toBe(201);
    expect(res.body.iop.flags.map((f) => f.field)).toEqual(['re.iop', 're.cct']);
    expect((await optom.post(`/api/visits/${visitId}/iop`, { method: 'NCT' })).status).toBe(400);
  });
});

describe('workup + send to doctor', () => {
  it('evaluator step 8: everything persists (hard refresh), then send → DOCTOR; second send → 409', async () => {
    const { visitId, patientId } = await newPatientVisit('Workup');
    await optom.post(`/api/visits/${visitId}/complaints`, { complaintId: complaintIds.Headache, durationN: 2, durationUnit: 'W' });
    await optom.post(`/api/patients/${patientId}/allergies`, { salt: 'Moxifloxacin' });
    await optom.put(`/api/visits/${visitId}/glass-rx`, { version: 0, re: { sph: -2, cyl: -0.5, axis: 180, add: 2 } });
    await optom.post(`/api/visits/${visitId}/iop`, { method: 'NCT', reIop: 18, reCct: 585 });

    const workup = await doctor.get(`/api/visits/${visitId}/workup`); // doctor may read
    expect(workup.status).toBe(200);
    expect(workup.headers['cache-control']).toBe('no-store');
    expect(workup.body).toMatchObject({
      editable: true,
      patient: { id: patientId },
      allergies: [{ salt: 'Moxifloxacin', isNkda: false }],
      complaints: [{ name: 'Headache', eye: null }],
      glassRx: { version: 1, re: { near: { sph: 0 } } },
      iop: [{ reCorrected: 16 }],
      vision: { version: 0 },
    });

    const sent = await optom.post(`/api/visits/${visitId}/send-to-doctor`);
    expect(sent.status).toBe(200);
    expect(sent.body.visit).toMatchObject({ status: 'DOCTOR', queueStage: 'DOCTOR' });
    const again = await optom.post(`/api/visits/${visitId}/send-to-doctor`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('STAGE_CHANGED');

    const queue = await optom.get('/api/queue');
    expect(queue.body.stages.DOCTOR.map((v) => v.visitId)).toContain(visitId);
    const overview = await fo.get(`/api/visits/${visitId}/overview`);
    expect(overview.body.journey.map((j) => j.stage)).toEqual(['OPTOM', 'DOCTOR']);

    // The optometrist may still edit until the doctor signs.
    expect((await optom.post(`/api/visits/${visitId}/iop`, { method: 'NCT', leIop: 20 })).status).toBe(201);
  });

  it('RBAC: DOCTOR cannot write optometry → 403; FRONT_OFFICE cannot read the workup → 403', async () => {
    const { visitId, patientId } = await newPatientVisit();
    expect((await doctor.post(`/api/visits/${visitId}/iop`, { method: 'NCT', reIop: 18 })).status).toBe(403);
    expect((await doctor.put(`/api/visits/${visitId}/glass-rx`, { version: 0 })).status).toBe(403);
    expect((await doctor.post(`/api/patients/${patientId}/allergies`, { salt: 'Timolol' })).status).toBe(403);
    expect((await doctor.post(`/api/visits/${visitId}/send-to-doctor`)).status).toBe(403);
    expect((await fo.get(`/api/visits/${visitId}/workup`)).status).toBe(403);
  });
});

describe('sign-lock', () => {
  async function signedVisit() {
    const { visitId } = await newPatientVisit('Signed');
    await optom.post(`/api/visits/${visitId}/complaints`, { complaintId: complaintIds.Headache, durationN: 1, durationUnit: 'D' });
    // Signing is Step 4; simulate it directly in the database.
    await db.query("UPDATE visit SET status = 'SIGNED', signed_at = now() WHERE id = $1", [visitId]);
    return visitId;
  }

  it('API writes to a SIGNED visit → 409 VISIT_SIGNED (service check)', async () => {
    const visitId = await signedVisit();
    const res = await optom.post(`/api/visits/${visitId}/iop`, { method: 'NCT', reIop: 18 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VISIT_SIGNED');
    expect((await optom.put(`/api/visits/${visitId}/glass-rx`, { version: 0 })).body.error.code).toBe('VISIT_SIGNED');
    expect((await optom.post(`/api/visits/${visitId}/send-to-doctor`)).body.error.code).toBe('VISIT_SIGNED');
    expect((await optom.get(`/api/visits/${visitId}/workup`)).body.editable).toBe(false);
  });

  it('direct SQL on a SIGNED visit\'s child tables fails (database trigger)', async () => {
    const visitId = await signedVisit();
    await expect(db.query("INSERT INTO iop_reading (visit_id, method, re_iop) VALUES ($1, 'NCT', 18)", [visitId])).rejects.toMatchObject({ code: 'EMR01' });
    await expect(db.query('UPDATE visit_complaint SET duration_n = 9 WHERE visit_id = $1', [visitId])).rejects.toMatchObject({ code: 'EMR01' });
    await expect(db.query('DELETE FROM visit_complaint WHERE visit_id = $1', [visitId])).rejects.toMatchObject({ code: 'EMR01' });
    await expect(db.query("INSERT INTO glass_rx (visit_id, re_sph) VALUES ($1, -1)", [visitId])).rejects.toMatchObject({ code: 'EMR01' });
    await expect(db.query("INSERT INTO vision_reading (visit_id, data) VALUES ($1, '{}')", [visitId])).rejects.toMatchObject({ code: 'EMR01' });
  });

  it('patient-level history and allergy stay editable after signing (they carry forward)', async () => {
    const visitId = await signedVisit();
    const { rows } = await db.query('SELECT patient_id FROM visit WHERE id = $1', [visitId]);
    expect((await optom.post(`/api/patients/${rows[0].patient_id}/allergies`, { salt: 'Timolol' })).status).toBe(201);
  });
});
