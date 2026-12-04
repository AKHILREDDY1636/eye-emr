// Step 2: registration, OPD visit, queue board, overview.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, db } from '../../src/platform/db/pool.js';
import { todayIST, ageFromDob } from '../../src/domain/dates.js';
import { as, uniqueMobile } from '../helpers.js';

const fo = as('frontoffice');
let doctorId;
let optomId;

async function register(body) {
  return fo.post('/api/patients', body);
}
async function newVisit(patientId, docId = doctorId) {
  return fo.post('/api/visits', { patientId, doctorId: docId });
}
async function auditCount(entity, entityId) {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM audit_log WHERE entity = $1 AND entity_id = $2', [entity, entityId]);
  return rows[0].n;
}

beforeAll(async () => {
  const res = await fo.get('/api/doctors');
  doctorId = res.body.doctors.find((d) => d.fullName === 'Dr. Arjun Rao').id;
  ({ rows: [{ id: optomId }] } = await db.query("SELECT id FROM app_user WHERE username = 'optom'"));
});
afterAll(closePool);

describe('POST /api/patients', () => {
  it('evaluator step 1: registers Ajay Kumar with a UHID and age 58 (relative to today)', async () => {
    const res = await register({ firstName: 'Ajay', lastName: 'Kumar', gender: 'M', dob: '1968-03-14', mobile: '9000000001' });
    expect(res.status).toBe(201);
    expect(res.body.patient).toMatchObject({
      fullName: 'Ajay Kumar',
      gender: 'M',
      dob: '1968-03-14', // a string, not a shifted JS Date
      dobIsEstimated: false,
      age: ageFromDob('1968-03-14', todayIST()),
    });
    expect(res.body.patient.uhid).toMatch(/^UH\d{6,}$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(await auditCount('patient', res.body.patient.id)).toBe(1);
  });

  it('UHIDs pad to 6 digits but never truncate past UH999999', async () => {
    const { rows: [{ last_value: saved }] } = await db.query('SELECT last_value FROM patient_uhid_seq');
    try {
      for (const [last, expected] of [[6, 'UH000007'], [999998, 'UH999999'], [1234566, 'UH1234567']]) {
        await db.query('SELECT setval($1, $2)', ['patient_uhid_seq', last]);
        const { rows } = await db.query('SELECT next_uhid() AS u');
        expect(rows[0].u).toBe(expected);
      }
    } finally {
      await db.query('SELECT setval($1, $2)', ['patient_uhid_seq', saved]);
    }
  });

  it('age only → estimated DOB, flagged dob_is_estimated', async () => {
    const res = await register({ firstName: 'Lakshmi', gender: 'F', age: 40, mobile: uniqueMobile() });
    expect(res.status).toBe(201);
    expect(res.body.patient).toMatchObject({ age: 40, dobIsEstimated: true, lastName: '' });
    const { rows } = await db.query('SELECT dob_is_estimated FROM patient WHERE id = $1', [res.body.patient.id]);
    expect(rows[0].dob_is_estimated).toBe(true);
  });

  it.each(['900000001', '90000000011', '90000-0001', 'abcdefghij'])('mobile "%s" → 400', async (mobile) => {
    const res = await register({ firstName: 'Bad', gender: 'M', age: 30, mobile });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.field)).toContain('mobile');
  });

  it('rejects both dob and age, neither, a future dob and an impossible date', async () => {
    const base = { firstName: 'Ravi', gender: 'M', mobile: uniqueMobile() };
    for (const extra of [{ dob: '1990-01-01', age: 36 }, {}, { dob: '2999-01-01' }, { dob: '2027-02-29' }]) {
      expect((await register({ ...base, ...extra })).status).toBe(400);
    }
  });

  it('likely duplicate (same mobile + first name, any case) → 409 with candidates; confirmDuplicate → 201', async () => {
    const mobile = uniqueMobile();
    const first = await register({ firstName: 'Sita', lastName: 'Devi', gender: 'F', age: 30, mobile });
    expect(first.status).toBe(201);

    const dup = await register({ firstName: '  sITA ', lastName: 'R', gender: 'F', age: 31, mobile });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_PATIENT_WARNING');
    expect(dup.body.error.details.candidates).toEqual([
      expect.objectContaining({ uhid: first.body.patient.uhid, fullName: 'Sita Devi', age: 30 }),
    ]);
    // The warning message itself carries no patient data.
    expect(dup.body.error.message).not.toMatch(/sita|\d{10}/i);

    const confirmed = await register({ firstName: 'Sita', lastName: 'R', gender: 'F', age: 31, mobile, confirmDuplicate: true });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.patient.uhid).not.toBe(first.body.patient.uhid);
  });

  it('same mobile, different first name is not a duplicate', async () => {
    const mobile = uniqueMobile();
    expect((await register({ firstName: 'Anil', gender: 'M', age: 50, mobile })).status).toBe(201);
    expect((await register({ firstName: 'Anita', gender: 'F', age: 48, mobile })).status).toBe(201);
  });

  it('OPTOMETRIST cannot register → 403', async () => {
    const res = await as('optom').post('/api/patients', { firstName: 'X', gender: 'M', age: 1, mobile: uniqueMobile() });
    expect(res.status).toBe(403);
  });
});

describe('POST /api/patients/search', () => {
  it('finds by UHID, mobile and name; terms stay out of the URL', async () => {
    const mobile = uniqueMobile();
    const { body } = await register({ firstName: 'Zubin', lastName: 'Irani', gender: 'M', age: 33, mobile });
    for (const q of [body.patient.uhid, body.patient.uhid.toLowerCase(), mobile, 'zubin', 'Irani', 'bin ira']) {
      const res = await fo.post('/api/patients/search', { q });
      expect(res.status).toBe(200);
      expect(res.body.patients.map((p) => p.id)).toContain(body.patient.id);
    }
  });

  it('treats % and _ literally', async () => {
    const res = await fo.post('/api/patients/search', { q: '%%' });
    expect(res.body.patients).toEqual([]);
  });
});

describe('GET /api/doctors', () => {
  it('lists active doctors only (id + name)', async () => {
    const res = await fo.get('/api/doctors');
    expect(res.status).toBe(200);
    expect(res.body.doctors).toEqual([{ id: doctorId, fullName: 'Dr. Arjun Rao' }]);
  });
});

describe('POST /api/visits', () => {
  it('evaluator step 2: same visit twice → same id, created=false the second time', async () => {
    const { body } = await register({ firstName: 'Vikram', gender: 'M', age: 45, mobile: uniqueMobile() });
    const first = await newVisit(body.patient.id);
    const second = await newVisit(body.patient.id);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ created: true, visit: { queueStage: 'OPTOM', status: 'OPTOM', visitDate: todayIST() } });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ created: false, visit: { id: first.body.visit.id } });
    // One audit row and one stage-log row: the repeat wrote nothing.
    expect(await auditCount('visit', first.body.visit.id)).toBe(1);
    const { rows } = await db.query('SELECT stage FROM visit_stage_log WHERE visit_id = $1', [first.body.visit.id]);
    expect(rows).toEqual([{ stage: 'OPTOM' }]);
  });

  it('5 parallel creates for one patient → exactly one visit row, same id everywhere', async () => {
    const { body } = await register({ firstName: 'Parallel', gender: 'O', age: 20, mobile: uniqueMobile() });
    const results = await Promise.all(Array.from({ length: 5 }, () => newVisit(body.patient.id)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.visit.id)).size).toBe(1);
    const { rows } = await db.query('SELECT count(*)::int AS n FROM visit WHERE patient_id = $1', [body.patient.id]);
    expect(rows[0].n).toBe(1);
  });

  it('a doctor id that is not an active DOCTOR → 400', async () => {
    const { body } = await register({ firstName: 'Nodoc', gender: 'M', age: 20, mobile: uniqueMobile() });
    const res = await newVisit(body.patient.id, optomId);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_DOCTOR');
  });

  it('unknown patient → 404; malformed ids → 400', async () => {
    expect((await newVisit('7d3c2b1a-0f9e-4d8c-b7a6-5e4d3c2b1a0f')).status).toBe(404);
    expect((await newVisit('not-a-uuid')).status).toBe(400);
  });
});

describe('GET /api/queue', () => {
  it('shows a new visit under OPTOM with name, UHID, doctor and waiting time; no-store', async () => {
    const { body } = await register({ firstName: 'Queue', lastName: 'Tester', gender: 'F', age: 60, mobile: uniqueMobile() });
    const visit = (await newVisit(body.patient.id)).body.visit;

    const res = await as('billing').get('/api/queue'); // any role can read the board
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body.stages)).toEqual(['OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE']);
    expect(res.body.date).toBe(todayIST());
    expect(res.body.stages.OPTOM).toContainEqual(
      expect.objectContaining({
        visitId: visit.id,
        patientName: 'Queue Tester',
        uhid: body.patient.uhid,
        doctorName: 'Dr. Arjun Rao',
        waitingMinutes: 0,
      }),
    );
  });
});

describe('GET /api/visits/:id/overview', () => {
  it('returns patient, visit, journey (time + user per stage) and alerts', async () => {
    const { body } = await register({ firstName: 'Journey', gender: 'M', dob: '1980-06-15', mobile: uniqueMobile() });
    const visit = (await newVisit(body.patient.id)).body.visit;

    const res = await as('optom').get(`/api/visits/${visit.id}/overview`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      patient: { id: body.patient.id, uhid: body.patient.uhid, dob: '1980-06-15' },
      visit: { id: visit.id, queueStage: 'OPTOM', doctor: { fullName: 'Dr. Arjun Rao' }, registeredBy: 'Priya Sharma' },
      journey: [{ stage: 'OPTOM', byName: 'Priya Sharma' }],
      alerts: [],
    });
  });

  it('ADMIN → 403; unknown or malformed id → 404', async () => {
    const { body } = await register({ firstName: 'Adminless', gender: 'M', age: 20, mobile: uniqueMobile() });
    const visit = (await newVisit(body.patient.id)).body.visit;
    expect((await as('admin').get(`/api/visits/${visit.id}/overview`)).status).toBe(403);
    expect((await fo.get('/api/visits/7d3c2b1a-0f9e-4d8c-b7a6-5e4d3c2b1a0f/overview')).status).toBe(404);
    expect((await fo.get('/api/visits/123/overview')).status).toBe(404);
  });
});
