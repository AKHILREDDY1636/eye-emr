// Display copy for each role's Step 1 dashboard: what the console is for and
// which assessment step builds it. Placeholder text only, no features yet.
export const CONSOLE_INFO = {
  'front-office': {
    summary: 'Register patients, create OPD visits and watch the live queue.',
    upcoming: [
      ['Patient registration (UHID, age ↔ DOB, duplicate warning)', 2],
      ['OPD visit (one per patient per day)', 2],
      ['Live queue board', 2],
      ['Patient overview: visit journey', 2],
    ],
  },
  optometrist: {
    summary: 'Complaints, history and allergy, vision, Glass Rx and IOP.',
    upcoming: [
      ['Complaints with duration and site', 3],
      ['History and drug allergy (banner chip)', 3],
      ['Vision, Glass Rx (AUTO Near), IOP (AUTO corrected)', 3],
      ['Auto-save and send to doctor', 3],
    ],
  },
  doctor: {
    summary: 'Diagnosis, medicines, investigations, surgery advice and signing.',
    upcoming: [
      ['Diagnosis and medicines with allergy check', 4],
      ['Investigations and surgery advised', 4],
      ['Sign & lock, printable Rx', 4],
    ],
  },
  counselor: {
    summary: 'Counselling dashboard, surgery booking, estimates and OT slots.',
    upcoming: [
      ['Counselling dashboard and OT list', 5],
      ['Booking with live estimate and discount cap', 5],
      ['Confirm into a free OT slot', 5],
    ],
  },
  billing: {
    summary: 'Advance receipts and bills with saved, gapless numbering.',
    upcoming: [
      ['Advance receipt', 6],
      ['Bill: Get Investigations, Package, auto-adjust advance', 6],
      ['Split pay modes, draft vs saved numbering', 6],
    ],
  },
  admin: {
    summary: 'Service master, rate list and clinical masters.',
    upcoming: [
      ['Service master and rate list per bed category', 7],
      ['Complaint and medicine masters', 7],
      ['Cached master reads with invalidation', 7],
    ],
  },
};
