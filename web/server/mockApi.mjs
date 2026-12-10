/**
 * Deterministic in-memory Alpha API implementation for offline dev previews
 * and Playwright E2E + visual parity tests. Mirrors every REST endpoint and
 * DTO shape in Alpha-API.
 */

const ALL_PERMISSIONS = [
  'EOD - View',
  'EOD - Edit',
  'EOD - Export',
  'Account Payments - View',
  'Account Payments - Edit',
  'Account Payments - Export',
  'Roster - View',
  'Roster - Edit own shifts',
  'Roster - Edit all shifts',
  'Roster - Edit public holidays',
  'Roster - Manage Leave',
  'Roster - Export',
  'Manage Employees - View',
  'Users - Edit',
  'Stores - Edit',
  'Invoicing - View',
  'Invoicing - Edit',
  'Invoicing - Export',
  'BAS - View',
  'BAS - Edit',
  'Budget - View',
  'Budget - Edit',
  'Monthly Summary - View',
  'Monthly Summary - Export',
  'Document AI - Review',
  'Document AI - Configure',
].map((permissionName, idx) => ({ permissionID: idx + 1, permissionName }));

function buildMinimalSamplePdf(lines) {
  const escaped = lines.map((l) => l.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'));
  const textOps = escaped
    .map((l, i) => `BT /F1 12 Tf 50 ${760 - i * 24} Td (${l}) Tj ET`)
    .join('\n');
  const stream = textOps + '\n';
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
    `5 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}endstream\nendobj\n`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function createSeedState() {
  const stores = [
    { storeID: 1, storeName: 'Local Test Store', storeHours: 8.5 },
    { storeID: 2, storeName: 'Northside Pharmacy', storeHours: 9.0 },
  ];

  const users = [
    {
      userID: 1,
      username: 'admin',
      password: 'admin',
      first_name: 'Local',
      last_name: 'Admin',
      nickname: 'Local A.',
      role: 'Pharmacist',
      bgColour: '#37474F',
      textColour: '#FFFFFF',
      inactiveDate: null,
    },
    {
      userID: 2,
      username: 'sarah',
      password: 'password',
      first_name: 'Sarah',
      last_name: 'Kim',
      nickname: 'Sarah K.',
      role: 'Dispensary Tech',
      bgColour: '#0F60FF',
      textColour: '#FFFFFF',
      inactiveDate: null,
    },
    {
      userID: 3,
      username: 'mark',
      password: 'password',
      first_name: 'Mark',
      last_name: 'Taylor',
      nickname: 'Mark T.',
      role: 'Retail Assistant',
      bgColour: '#2E7D32',
      textColour: '#FFFFFF',
      inactiveDate: null,
    },
    {
      userID: 4,
      username: 'elena',
      password: null, // First-time password setup user
      first_name: 'Elena',
      last_name: 'Ross',
      nickname: 'Elena',
      role: 'Intern',
      bgColour: '#8E5BD9',
      textColour: '#FFFFFF',
      inactiveDate: '2026-10-01',
    },
  ];

  const employments = [
    { employmentID: 1, userID: 1, storeID: 1 },
    { employmentID: 2, userID: 1, storeID: 2 },
    { employmentID: 3, userID: 2, storeID: 1 },
    { employmentID: 4, userID: 3, storeID: 1 },
    { employmentID: 5, userID: 4, storeID: 1 },
  ];

  const userPermissions = [
    ...ALL_PERMISSIONS.map((p) => ({ userID: 1, permissionID: p.permissionID })),
    { userID: 2, permissionID: 1 },
    { userID: 2, permissionID: 7 },
    { userID: 2, permissionID: 8 },
  ];

  // Seed EOD + TillReport for current month (2026-12) and last year (2025-12)
  const eod = [];
  const tillReports = [];
  for (const year of [2025, 2026]) {
    for (let day = 1; day <= 15; day++) {
      const date = `${year}-12-${String(day).padStart(2, '0')}`;
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow === 0) continue; // Closed Sundays
      const scale = year === 2026 ? 1.08 : 1.0;
      const cash = Number((640 + day * 18) * scale);
      const eftpos = Number((3820 + day * 45) * scale);
      const amex = Number((210 + day * 6) * scale);
      const googleSquare = Number((125 + day * 4) * scale);
      const cheque = day % 5 === 0 ? 85 : 0;
      const totalTakings = Number((cash + eftpos + amex + googleSquare + cheque + (day === 4 ? 14.5 : -2.0)).toFixed(2));
      const scripts = Math.round((145 + (day % 6) * 14) * scale);
      const customers = Math.round(scripts * 1.65);
      const otcSales = Number((customers * (14.2 + (day % 4) * 0.9)).toFixed(2));
      const govtRecovery = Number((scripts * 22.4).toFixed(2));
      const totalGovtContribution = Number((govtRecovery * 0.96).toFixed(2));
      const totalSales = Number((totalTakings + govtRecovery).toFixed(2));
      const gp = Number((totalSales * 0.36).toFixed(2));

      eod.push({
        existsInDB: true,
        date,
        storeID: 1,
        cashAmount: Number(cash.toFixed(2)),
        eftposAmount: Number(eftpos.toFixed(2)),
        amexAmount: Number(amex.toFixed(2)),
        googleSquareAmount: Number(googleSquare.toFixed(2)),
        chequeAmount: cheque,
        medschecks: day % 2 === 0 ? 4 : 3,
        stockOnHandAmount: 245000 + day * 250,
        scriptsOnFile: 320 + day * 2,
        smsPatients: 88 + day,
        tillBalance: 0,
        runningTillBalance: 0,
        notes: day === 4 ? 'Small till float variance checked' : '',
      });

      const addTill = (key, quantity, amount) =>
        tillReports.push({
          storeID: 1,
          assignedDate: date,
          periodStartDate: date,
          periodEndDate: date,
          key,
          quantity,
          amount,
        });

      addTill('Total Takings', 0, totalTakings);
      addTill('Script Count', scripts, scripts);
      addTill('Govt Recovery', scripts, govtRecovery);
      addTill('Total Customers Served', customers, customers);
      addTill('Total Sales', customers + scripts, totalSales);
      addTill('Gross Profit ($)', 0, gp);
      addTill('Total Government Contribution', 0, totalGovtContribution);
      addTill('Total GST Free Sales', Math.round(scripts * 1.1), Number((totalSales * 0.62).toFixed(2)));
      addTill('Total GST Sales', Math.round(customers * 0.8), Number((totalSales * 0.38).toFixed(2)));
      addTill('Total GST Collected', 0, Number((totalSales * 0.034).toFixed(2)));
      addTill('Total Sales-OTC Sales', Math.round(customers * 1.15), otcSales);
      addTill('Avg. OTC Sales Per Customer', 0, Number((otcSales / customers).toFixed(2)));
    }
  }

  const paymentContacts = [
    { contactID: 1, contactName: '6CPA Pharmacy Programs', storeID: 1, accountCode: '200' },
    { contactID: 2, contactName: 'LanternPay', storeID: 1, accountCode: '200' },
    { contactID: 3, contactName: 'TAC Victoria', storeID: 1, accountCode: '200' },
    { contactID: 4, contactName: 'Aged Care Facility A', storeID: 1, accountCode: '200' },
  ];

  const accountPayments = [
    {
      contactName: '6CPA Pharmacy Programs',
      contactID: 1,
      storeID: 1,
      invoiceNumber: '6CPA-2026-12',
      invDate: '2026-12-03',
      dueDate: '2026-12-31',
      description: 'Monthly 6CPA claim settlement',
      quantity: 1,
      unitAmount: 2840.5,
      accountAdjusted: true,
      accountCode: '200',
      taxRate: 'GST Free Income',
    },
    {
      contactName: 'LanternPay',
      contactID: 2,
      storeID: 1,
      invoiceNumber: 'LP-90211',
      invDate: '2026-12-05',
      dueDate: '2026-12-31',
      description: 'LanternPay claim remittance',
      quantity: 1,
      unitAmount: 1455.25,
      accountAdjusted: false,
      accountCode: '200',
      taxRate: 'GST Free Income',
    },
    {
      contactName: 'Aged Care Facility A',
      contactID: 4,
      storeID: 1,
      invoiceNumber: 'ACF-1004 1',
      invDate: '2026-12-07',
      dueDate: '2026-12-31',
      description: 'Webster pack account payment',
      quantity: 1,
      unitAmount: 960.0,
      accountAdjusted: true,
      accountCode: '200',
      taxRate: 'GST on Income',
    },
  ];

  const invoiceSuppliers = [
    { contactID: 1, supplierName: 'Symbion Pharmacy Services', storeID: 1 },
    { contactID: 2, supplierName: 'Sigma Healthcare', storeID: 1 },
    { contactID: 3, supplierName: 'Clifford Hallam Healthcare', storeID: 1 },
    { contactID: 4, supplierName: 'API Services Australia', storeID: 1 },
  ];

  const invoices = [
    {
      supplierName: 'Symbion Pharmacy Services',
      storeID: 1,
      supplierID: 1,
      invoiceNo: 'SYM-882410',
      invoiceDate: '2026-12-02',
      dueDate: '2027-01-01',
      description: 'pharmacy stock',
      quantity: 1,
      unitAmount: 4215.8,
      importedInvoiceAmount: 4215.8,
      variance: 0,
      credits: 120.0,
      totalAfterCredits: 4095.8,
      notes: 'Matched Z-Office receipt',
      invoiceExists: true,
      importExists: true,
      creditExists: true,
    },
    {
      supplierName: 'Sigma Healthcare',
      storeID: 1,
      supplierID: 2,
      invoiceNo: 'SIG-44109',
      invoiceDate: '2026-12-04',
      dueDate: '2027-01-03',
      description: 'pharmacy stock',
      quantity: 1,
      unitAmount: 1984.5,
      importedInvoiceAmount: 1940.0,
      variance: 44.5,
      credits: 0,
      totalAfterCredits: 1984.5,
      notes: 'Check cold-chain surcharge',
      invoiceExists: true,
      importExists: true,
      creditExists: false,
    },
    {
      supplierName: 'Clifford Hallam Healthcare',
      storeID: 1,
      supplierID: 3,
      invoiceNo: 'CH2-77215',
      invoiceDate: '2026-12-06',
      dueDate: '2027-01-05',
      description: 'pharmacy stock',
      quantity: 1,
      unitAmount: 842.15,
      importedInvoiceAmount: 842.1,
      variance: 0.05,
      credits: 0,
      totalAfterCredits: 842.15,
      notes: '',
      invoiceExists: true,
      importExists: true,
      creditExists: false,
    },
  ];

  const credits = [
    {
      creditID: 1,
      supplierName: 'Symbion Pharmacy Services',
      supplierID: 1,
      storeID: 1,
      creditNo: 'CR-11902',
      creditDate: '2026-12-03',
      referenceInvoiceNo: 'SYM-882410',
      creditAmount: 120.0,
      notes: 'Damaged outer carton',
      zOfficeAmount: 120.0,
      zOfficeStatus: 'Finalised',
      readOnly: false,
      sourceSystem: 'ALPHA+Z',
    },
    {
      creditID: 0,
      supplierName: 'Sigma Healthcare',
      supplierID: 2,
      storeID: 1,
      creditNo: 'ZCR-5519',
      creditDate: '2026-12-06',
      referenceInvoiceNo: 'SIG-44109',
      creditAmount: 44.5,
      notes: 'Z-Office credit note (read-only)',
      zOfficeAmount: 44.5,
      zOfficeStatus: 'Finalised',
      readOnly: true,
      sourceSystem: 'Z',
    },
  ];

  const shifts = [
    {
      shiftID: 1,
      storeID: 1,
      userID: 1,
      shiftStartTime: '09:00:00',
      shiftEndTime: '17:30:00',
      shiftStartDate: '2026-12-07',
      shiftEndDate: null,
      thirtyMinBreaks: 1,
      tenMinBreaks: 1,
      repeating: true,
      daysPerRepeat: 1,
      first_name: 'Local',
      last_name: 'Admin',
      nickname: 'Local A.',
      role: 'Pharmacist',
      profileBG: '#37474F',
      profileText: '#FFFFFF',
    },
    {
      shiftID: 2,
      storeID: 1,
      userID: 2,
      shiftStartTime: '08:30:00',
      shiftEndTime: '17:00:00',
      shiftStartDate: '2026-12-07',
      shiftEndDate: null,
      thirtyMinBreaks: 1,
      tenMinBreaks: 2,
      repeating: true,
      daysPerRepeat: 1,
      first_name: 'Sarah',
      last_name: 'Kim',
      nickname: 'Sarah K.',
      role: 'Dispensary Tech',
      profileBG: '#0F60FF',
      profileText: '#FFFFFF',
    },
    {
      shiftID: 3,
      storeID: 1,
      userID: 3,
      shiftStartTime: '10:00:00',
      shiftEndTime: '16:00:00',
      shiftStartDate: '2026-12-09',
      shiftEndDate: '2026-12-12',
      thirtyMinBreaks: 1,
      tenMinBreaks: 0,
      repeating: true,
      daysPerRepeat: 1,
      first_name: 'Mark',
      last_name: 'Taylor',
      nickname: 'Mark T.',
      role: 'Retail Assistant',
      profileBG: '#2E7D32',
      profileText: '#FFFFFF',
    },
  ];

  const shiftModifications = [
    // Cancel Sunday shifts
    {
      shiftID: 1,
      storeID: 1,
      userID: 1,
      shiftStartTime: '09:00:00',
      shiftEndTime: '17:30:00',
      shiftStartDate: null,
      shiftEndDate: null,
      thirtyMinBreaks: 1,
      tenMinBreaks: 1,
      repeating: false,
      daysPerRepeat: 0,
      originalDate: '2026-12-13',
    },
    {
      shiftID: 2,
      storeID: 1,
      userID: 2,
      shiftStartTime: '08:30:00',
      shiftEndTime: '17:00:00',
      shiftStartDate: null,
      shiftEndDate: null,
      thirtyMinBreaks: 1,
      tenMinBreaks: 2,
      repeating: false,
      daysPerRepeat: 0,
      originalDate: '2026-12-13',
    },
  ];

  const specialDates = [
    { eventID: 1, eventDate: '2026-12-09', storeStatus: 'Open', note: 'Staff Training' },
    { eventID: 2, eventDate: '2026-12-25', storeStatus: 'Public Holiday', note: 'Christmas Day' },
  ];

  const leaves = [
    {
      leaveID: 1,
      storeID: 1,
      userID: 3,
      employeeFirstName: 'Mark',
      employeeLastName: 'Taylor',
      employeeRole: 'Retail Assistant',
      fromDate: '2026-12-09 10:00:00',
      toDate: '2026-12-09 16:00:00',
      leaveType: 'Annual Leave',
      leaveReason: 'Family event',
    },
  ];

  const basRecords = {
    '1:2026-12': {
      date: '2026-12-01',
      storeID: 1,
      cashAdjustment: 0,
      eftposAdjustment: 0,
      amexAdjustment: 0,
      googleSquareAdjustment: 0,
      chequeAdjustment: 0,
      medicareAdjustment: 125.4,
      totalIncomeAdjustment: 125.4,
      cashCorrect: true,
      eftposCorrect: true,
      amexCorrect: true,
      googleSquareCorrect: false,
      chequeCorrect: true,
      medicareCorrect: false,
      totalIncomeCorrect: false,
      gstCorrect: true,
      basDailyScript: 48200.0,
    },
  };

  const budgetRecords = {
    '1:2026-12': {
      date: '2026-12-01',
      storeID: 1,
      monthlyRent: 14500,
      dailyOutgoings: 420,
      buildingOutgoings: 2100,
      monthlyLoan: 3200,
      cpaIncome: 2840.5,
      lanternIncome: 1455.25,
      otherIncome: 960.0,
      atoGSTrefund: 1250.0,
      monthlyWages: 41200,
    },
  };

  const targets = [
    // Store 1 — Dec 2026 monthly targets matching seeded till/EOD volumes
    { date: '2026-12-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 4800, useTarget1Growth: true, target2Growth: 12, target2Actual: 5200, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 1, targetName: 'OTCCustomer', target1Growth: 4, target1Actual: 15.5, useTarget1Growth: true, target2Growth: 10, target2Actual: 17.0, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 1, targetName: 'GPDollar', target1Growth: 5, target1Actual: 88000, useTarget1Growth: true, target2Growth: 12, target2Actual: 96000, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 1, targetName: 'ScriptsOnFile', target1Growth: 5, target1Actual: 335, useTarget1Growth: true, target2Growth: 10, target2Actual: 355, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 5, target1Actual: 80, useTarget1Growth: false, target2Growth: 15, target2Actual: 95, useTarget2Growth: false },
    { date: '2026-12-01', storeID: 1, targetName: 'SMSPatients', target1Growth: 5, target1Actual: 95, useTarget1Growth: true, target2Growth: 10, target2Actual: 105, useTarget2Growth: true },
    // Store 1 — Earlier 2026 months (Oct & Nov) for YTD continuity
    { date: '2026-11-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 4600, useTarget1Growth: true, target2Growth: 10, target2Actual: 4950, useTarget2Growth: true },
    { date: '2026-11-01', storeID: 1, targetName: 'OTCCustomer', target1Growth: 4, target1Actual: 15.2, useTarget1Growth: true, target2Growth: 9, target2Actual: 16.6, useTarget2Growth: true },
    { date: '2026-11-01', storeID: 1, targetName: 'GPDollar', target1Growth: 5, target1Actual: 84000, useTarget1Growth: true, target2Growth: 10, target2Actual: 91000, useTarget2Growth: true },
    { date: '2026-11-01', storeID: 1, targetName: 'ScriptsOnFile', target1Growth: 5, target1Actual: 325, useTarget1Growth: true, target2Growth: 10, target2Actual: 345, useTarget2Growth: true },
    { date: '2026-11-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 5, target1Actual: 75, useTarget1Growth: false, target2Growth: 15, target2Actual: 90, useTarget2Growth: false },
    { date: '2026-11-01', storeID: 1, targetName: 'SMSPatients', target1Growth: 5, target1Actual: 90, useTarget1Growth: true, target2Growth: 10, target2Actual: 100, useTarget2Growth: true },
    { date: '2026-10-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 4550, useTarget1Growth: true, target2Growth: 10, target2Actual: 4900, useTarget2Growth: true },
    { date: '2026-10-01', storeID: 1, targetName: 'OTCCustomer', target1Growth: 4, target1Actual: 15.0, useTarget1Growth: true, target2Growth: 9, target2Actual: 16.4, useTarget2Growth: true },
    { date: '2026-10-01', storeID: 1, targetName: 'GPDollar', target1Growth: 5, target1Actual: 83000, useTarget1Growth: true, target2Growth: 10, target2Actual: 90000, useTarget2Growth: true },
    { date: '2026-10-01', storeID: 1, targetName: 'ScriptsOnFile', target1Growth: 5, target1Actual: 320, useTarget1Growth: true, target2Growth: 10, target2Actual: 340, useTarget2Growth: true },
    { date: '2026-10-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 5, target1Actual: 72, useTarget1Growth: false, target2Growth: 15, target2Actual: 88, useTarget2Growth: false },
    { date: '2026-10-01', storeID: 1, targetName: 'SMSPatients', target1Growth: 5, target1Actual: 88, useTarget1Growth: true, target2Growth: 10, target2Actual: 98, useTarget2Growth: true },
    // Store 1 — Prior year Dec 2025 monthly targets
    { date: '2025-12-01', storeID: 1, targetName: 'NoOfScripts', target1Growth: 4, target1Actual: 4450, useTarget1Growth: true, target2Growth: 10, target2Actual: 4800, useTarget2Growth: true },
    { date: '2025-12-01', storeID: 1, targetName: 'OTCCustomer', target1Growth: 3, target1Actual: 14.9, useTarget1Growth: true, target2Growth: 8, target2Actual: 16.0, useTarget2Growth: true },
    { date: '2025-12-01', storeID: 1, targetName: 'GPDollar', target1Growth: 4, target1Actual: 81000, useTarget1Growth: true, target2Growth: 10, target2Actual: 88000, useTarget2Growth: true },
    { date: '2025-12-01', storeID: 1, targetName: 'ScriptsOnFile', target1Growth: 4, target1Actual: 315, useTarget1Growth: true, target2Growth: 8, target2Actual: 335, useTarget2Growth: true },
    { date: '2025-12-01', storeID: 1, targetName: 'MedsChecks', target1Growth: 5, target1Actual: 70, useTarget1Growth: false, target2Growth: 12, target2Actual: 85, useTarget2Growth: false },
    { date: '2025-12-01', storeID: 1, targetName: 'SMSPatients', target1Growth: 4, target1Actual: 86, useTarget1Growth: true, target2Growth: 9, target2Actual: 95, useTarget2Growth: true },
    // Store 2 — Dec 2026 monthly targets
    { date: '2026-12-01', storeID: 2, targetName: 'NoOfScripts', target1Growth: 5, target1Actual: 5600, useTarget1Growth: true, target2Growth: 12, target2Actual: 6100, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 2, targetName: 'OTCCustomer', target1Growth: 4, target1Actual: 12.5, useTarget1Growth: true, target2Growth: 10, target2Actual: 13.8, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 2, targetName: 'GPDollar', target1Growth: 5, target1Actual: 112000, useTarget1Growth: true, target2Growth: 12, target2Actual: 122000, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 2, targetName: 'ScriptsOnFile', target1Growth: 5, target1Actual: 1850, useTarget1Growth: true, target2Growth: 10, target2Actual: 1950, useTarget2Growth: true },
    { date: '2026-12-01', storeID: 2, targetName: 'MedsChecks', target1Growth: 5, target1Actual: 30, useTarget1Growth: false, target2Growth: 15, target2Actual: 36, useTarget2Growth: false },
    { date: '2026-12-01', storeID: 2, targetName: 'SMSPatients', target1Growth: 5, target1Actual: 980, useTarget1Growth: true, target2Growth: 10, target2Actual: 1050, useTarget2Growth: true },
  ];

  // Document AI mock state
  const driveStatus = {
    configured: true,
    connected: true,
    account: 'pharmacy.docs@rainbowhealth.com.au',
    scannerConfigured: true,
  };

  const watchFolders = [
    { id: 1, folderId: 'fld-inv', folderName: 'Invoices 2026', kind: 'INVOICE' },
    { id: 2, folderId: 'fld-stmt', folderName: 'Supplier Statements', kind: 'STATEMENT' },
  ];

  const schedule = {
    enabled: true,
    intervalMinutes: 120,
    nextRunAt: '2026-12-09T03:30:00Z',
    lastRunAt: '2026-12-09T01:30:00Z',
    running: false,
    lastError: null,
  };

  const batches = [
    {
      batch: {
        id: 101,
        kind: 'INVOICE_BATCH',
        status: 'REVIEW_REQUIRED',
        sourceLabel: 'Invoices 2026 (2 PDFs)',
        documentCount: 2,
        transactionCount: 2,
        createdAt: '2026-12-09T01:15:00Z',
        error: null,
      },
      documents: [
        {
          id: 501,
          fileName: 'Symbion_882411_[RECEIVED MARKED_OFF SCANNED].pdf',
          rows: [
            {
              sourceFile: 'Symbion_882411_[RECEIVED MARKED_OFF SCANNED].pdf',
              supplierName: 'Symbion Pharmacy Services',
              invoiceNo: 'SYM-882411',
              invoiceDate: '2026-12-08',
              dueDate: '2027-01-07',
              documentType: 'INVOICE',
              amountCents: 128540,
              fieldConfidences: { supplier: 0.98, reference: 0.97, date: 0.95, dueDate: 0.92, type: 0.99, amount: 0.86 },
              dueDateEstimated: true,
            },
          ],
          evidenceByRow: [
            {
              SUPPLIER: { pageIndex: 0, x: 48, y: 74, width: 220, height: 18, pageWidth: 595, pageHeight: 842 },
              REFERENCE: { pageIndex: 0, x: 48, y: 98, width: 160, height: 18, pageWidth: 595, pageHeight: 842 },
              DATE: { pageIndex: 0, x: 48, y: 122, width: 140, height: 18, pageWidth: 595, pageHeight: 842 },
              AMOUNT: { pageIndex: 0, x: 48, y: 146, width: 160, height: 18, pageWidth: 595, pageHeight: 842 },
            },
          ],
          periodStart: null,
          periodEnd: null,
          statementAmountCents: null,
          statementAmountConfidence: null,
          error: null,
          entered: false,
        },
        {
          id: 502,
          fileName: 'CH2_77299_[MARKED_OFF SCANNED].pdf',
          rows: [
            {
              sourceFile: 'CH2_77299_[MARKED_OFF SCANNED].pdf',
              supplierName: 'CH2',
              invoiceNo: 'CH2-77299',
              invoiceDate: '2026-12-08',
              dueDate: '2027-01-07',
              documentType: 'INVOICE',
              amountCents: 65000,
              fieldConfidences: { supplier: 0.94, reference: 0.96, date: 0.96, dueDate: 0.94, type: 0.99, amount: 0.97 },
              dueDateEstimated: false,
            },
          ],
          evidenceByRow: [
            {
              SUPPLIER: { pageIndex: 0, x: 48, y: 74, width: 200, height: 18, pageWidth: 595, pageHeight: 842 },
              REFERENCE: { pageIndex: 0, x: 48, y: 98, width: 150, height: 18, pageWidth: 595, pageHeight: 842 },
              DATE: { pageIndex: 0, x: 48, y: 122, width: 140, height: 18, pageWidth: 595, pageHeight: 842 },
              AMOUNT: { pageIndex: 0, x: 48, y: 146, width: 150, height: 18, pageWidth: 595, pageHeight: 842 },
            },
          ],
          periodStart: null,
          periodEnd: null,
          statementAmountCents: null,
          statementAmountConfidence: null,
          error: null,
          entered: false,
        },
      ],
    },
    {
      batch: {
        id: 102,
        kind: 'STATEMENT',
        status: 'REVIEW_REQUIRED',
        sourceLabel: 'Symbion_Statement_Dec2026.pdf',
        documentCount: 1,
        transactionCount: 2,
        createdAt: '2026-12-09T01:20:00Z',
        error: null,
      },
      documents: [
        {
          id: 503,
          fileName: 'Symbion_Statement_Dec2026.pdf',
          rows: [
            {
              sourceFile: 'Symbion_Statement_Dec2026.pdf',
              supplierName: 'Symbion Pharmacy Services',
              invoiceNo: 'SYM-882410',
              invoiceDate: '2026-12-02',
              dueDate: '2027-01-01',
              documentType: 'INVOICE',
              amountCents: 421580,
              fieldConfidences: { supplier: 0.99, reference: 0.98, date: 0.97, type: 0.99, amount: 0.99 },
            },
            {
              sourceFile: 'Symbion_Statement_Dec2026.pdf',
              supplierName: 'Symbion Pharmacy Services',
              invoiceNo: 'CR-11902',
              invoiceDate: '2026-12-03',
              dueDate: null,
              documentType: 'CREDIT',
              amountCents: -12000,
              fieldConfidences: { supplier: 0.98, reference: 0.97, date: 0.95, type: 0.98, amount: 0.96 },
            },
          ],
          evidenceByRow: [
            {
              SUPPLIER: { pageIndex: 0, x: 48, y: 74, width: 220, height: 18, pageWidth: 595, pageHeight: 842 },
              REFERENCE: { pageIndex: 0, x: 48, y: 98, width: 160, height: 18, pageWidth: 595, pageHeight: 842 },
              DATE: { pageIndex: 0, x: 48, y: 122, width: 140, height: 18, pageWidth: 595, pageHeight: 842 },
              AMOUNT: { pageIndex: 0, x: 48, y: 146, width: 160, height: 18, pageWidth: 595, pageHeight: 842 },
            },
            {
              SUPPLIER: { pageIndex: 0, x: 48, y: 74, width: 220, height: 18, pageWidth: 595, pageHeight: 842 },
              REFERENCE: { pageIndex: 0, x: 48, y: 170, width: 160, height: 18, pageWidth: 595, pageHeight: 842 },
              DATE: { pageIndex: 0, x: 48, y: 194, width: 140, height: 18, pageWidth: 595, pageHeight: 842 },
              AMOUNT: { pageIndex: 0, x: 48, y: 218, width: 160, height: 18, pageWidth: 595, pageHeight: 842 },
            },
          ],
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          statementAmountCents: 409580,
          statementAmountConfidence: 0.98,
          error: null,
          entered: false,
        },
      ],
    },
  ];

  const pdfBuffers = {
    501: buildMinimalSamplePdf([
      'TAX INVOICE',
      'Supplier: Symbion Pharmacy Services',
      'Invoice Reference: SYM-882411',
      'Invoice Date: 08/12/2026',
      'Total Amount (Inc GST): $1,285.40',
    ]),
    502: buildMinimalSamplePdf([
      'TAX INVOICE',
      'Supplier: Clifford Hallam Healthcare (CH2)',
      'Invoice Reference: CH2-77299',
      'Invoice Date: 08/12/2026',
      'Total Amount (Inc GST): $650.00',
    ]),
    503: buildMinimalSamplePdf([
      'MONTHLY STATEMENT',
      'Supplier: Symbion Pharmacy Services',
      'Invoice: SYM-882410   02/12/2026   $4,215.80',
      'Credit:  CR-11902     03/12/2026   -$120.00',
      'Statement Closing Balance: $4,095.80',
    ]),
  };

  return {
    stores,
    users,
    employments,
    userPermissions,
    eod,
    tillReports,
    paymentContacts,
    accountPayments,
    invoiceSuppliers,
    invoices,
    credits,
    shifts,
    shiftModifications,
    specialDates,
    leaves,
    basRecords,
    budgetRecords,
    targets,
    driveStatus,
    watchFolders,
    schedule,
    batches,
    pdfBuffers,
    nextIds: { user: 10, store: 10, shift: 10, leave: 10, contact: 10, supplier: 10, credit: 10, event: 10 },
  };
}

function json(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders });
  res.end(data === undefined ? '' : JSON.stringify(data));
}

function empty(res, status = 200) {
  res.writeHead(status);
  res.end();
}

export function createMockApiHandler() {
  const db = createSeedState();

  return async function handle(method, apiPath, query, bodyBuf, headers, res) {
    const bodyText = bodyBuf.toString('utf8');
    const parseJson = () => (bodyText.trim() ? JSON.parse(bodyText) : null);

    // ---- Users ----
    if (method === 'GET' && apiPath === '/users') return json(res, 200, db.users);
    if (method === 'POST' && apiPath === '/users') {
      const payload = parseJson();
      const created = { ...payload, userID: db.nextIds.user++, password: null };
      db.users.push(created);
      return json(res, 200, created);
    }

    let m;
    if ((m = apiPath.match(/^\/users\/by-username\/(.+)$/)) && method === 'GET') {
      const uname = decodeURIComponent(m[1]);
      return json(res, 200, db.users.find((u) => u.username === uname) || null);
    }
    if ((m = apiPath.match(/^\/users\/store\/(\d+)$/)) && method === 'GET') {
      const storeId = Number(m[1]);
      const uids = new Set(db.employments.filter((e) => e.storeID === storeId).map((e) => e.userID));
      return json(res, 200, db.users.filter((u) => uids.has(u.userID)));
    }
    if ((m = apiPath.match(/^\/users\/(\d+)\/employments$/)) && method === 'GET') {
      const uid = Number(m[1]);
      return json(res, 200, db.employments.filter((e) => e.userID === uid));
    }
    if ((m = apiPath.match(/^\/users\/(\d+)\/permissions$/)) && method === 'GET') {
      const uid = Number(m[1]);
      const pids = new Set(db.userPermissions.filter((p) => p.userID === uid).map((p) => p.permissionID));
      return json(res, 200, ALL_PERMISSIONS.filter((p) => pids.has(p.permissionID)));
    }
    if ((m = apiPath.match(/^\/users\/(\d+)\/stores$/)) && method === 'GET') {
      const uid = Number(m[1]);
      const sids = new Set(db.employments.filter((e) => e.userID === uid).map((e) => e.storeID));
      return json(res, 200, db.stores.filter((s) => sids.has(s.storeID)));
    }
    if ((m = apiPath.match(/^\/users\/(.+)\/verify-password$/)) && method === 'POST') {
      const uname = decodeURIComponent(m[1]);
      const user = db.users.find((u) => u.username === uname);
      if (!user) return json(res, 200, null);
      if (user.password === null) {
        return json(res, 200, user, { 'X-Alpha-Session': `mock-session-${user.userID}` });
      }
      if (user.password === bodyText) {
        return json(res, 200, user, { 'X-Alpha-Session': `mock-session-${user.userID}` });
      }
      return json(res, 200, null);
    }
    if ((m = apiPath.match(/^\/users\/(\d+)\/password$/)) && method === 'PUT') {
      const uid = Number(m[1]);
      const u = db.users.find((x) => x.userID === uid);
      if (u) u.password = bodyText;
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/users\/(\d+)\/reset-password$/)) && method === 'POST') {
      const uid = Number(m[1]);
      const u = db.users.find((x) => x.userID === uid);
      if (u) u.password = null;
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/users\/(\d+)$/)) && method === 'DELETE') {
      const uid = Number(m[1]);
      db.users = db.users.filter((u) => u.userID !== uid);
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/users\/(.+)$/)) && method === 'PUT') {
      const uname = decodeURIComponent(m[1]);
      const payload = parseJson();
      const idx = db.users.findIndex((u) => u.username === uname || u.userID === payload.userID);
      if (idx >= 0) db.users[idx] = { ...db.users[idx], ...payload };
      return empty(res, 200);
    }

    // ---- Stores / Permissions / Employments ----
    if (apiPath === '/stores' && method === 'GET') return json(res, 200, db.stores);
    if (apiPath === '/stores' && method === 'POST') {
      const s = parseJson();
      db.stores.push({ storeID: db.nextIds.store++, storeName: s.storeName, storeHours: Number(s.storeHours) });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/stores\/(\d+)$/)) && method === 'PUT') {
      const sid = Number(m[1]);
      const s = parseJson();
      const idx = db.stores.findIndex((x) => x.storeID === sid);
      if (idx >= 0) db.stores[idx] = { ...db.stores[idx], ...s, storeID: sid };
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/stores\/(\d+)$/)) && method === 'DELETE') {
      const sid = Number(m[1]);
      db.stores = db.stores.filter((x) => x.storeID !== sid);
      return empty(res, 200);
    }
    if (apiPath === '/permissions' && method === 'GET') return json(res, 200, ALL_PERMISSIONS);
    if ((m = apiPath.match(/^\/user-permissions\/(\d+)$/)) && method === 'DELETE') {
      const uid = Number(m[1]);
      db.userPermissions = db.userPermissions.filter((p) => p.userID !== uid);
      return empty(res, 200);
    }
    if (apiPath === '/user-permissions' && method === 'POST') {
      const items = parseJson() || [];
      db.userPermissions.push(...items);
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/employments\/(\d+)$/)) && method === 'DELETE') {
      const uid = Number(m[1]);
      db.employments = db.employments.filter((e) => e.userID !== uid);
      return empty(res, 200);
    }
    if (apiPath === '/employments' && method === 'POST') {
      const items = parseJson() || [];
      db.employments.push(...items);
      return empty(res, 200);
    }

    // ---- EOD ----
    if (apiPath === '/eod' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      return json(
        res,
        200,
        db.eod.filter((e) => e.storeID === storeId && e.date >= start && e.date <= end)
      );
    }
    if (apiPath === '/eod' && (method === 'POST' || method === 'PUT')) {
      const payload = { ...parseJson(), existsInDB: true };
      const idx = db.eod.findIndex((e) => e.storeID === payload.storeID && e.date === payload.date);
      if (idx >= 0) db.eod[idx] = payload;
      else db.eod.push(payload);
      return json(res, 200, payload);
    }

    // ---- Till Reports & Z-Data ----
    if ((apiPath === '/till-report' || apiPath === '/till-report/refresh') && (method === 'GET' || method === 'POST')) {
      const storeId = Number(query.get('storeId'));
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      return json(
        res,
        200,
        db.tillReports.filter((t) => t.storeID === storeId && t.assignedDate >= start && t.assignedDate <= end)
      );
    }
    if (apiPath === '/till-report/refresh/script-totals' && method === 'POST') {
      const storeId = Number(query.get('storeId'));
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      return json(
        res,
        200,
        db.tillReports.filter(
          (t) =>
            t.storeID === storeId &&
            t.assignedDate >= start &&
            t.assignedDate <= end &&
            (t.key === 'Script Count' || t.key === 'Govt Recovery')
        )
      );
    }
    if ((apiPath === '/till-report/by-key' || apiPath === '/till-report/refresh/by-key') && (method === 'GET' || method === 'POST')) {
      const storeId = Number(query.get('storeId'));
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      const key = query.get('key') || '';
      return json(
        res,
        200,
        db.tillReports.filter(
          (t) => t.storeID === storeId && t.assignedDate >= start && t.assignedDate <= end && t.key === key
        )
      );
    }
    if (apiPath === '/till-report/import' && method === 'POST') {
      const rows = parseJson() || [];
      for (const r of rows) {
        const idx = db.tillReports.findIndex(
          (t) => t.storeID === r.storeID && t.assignedDate === r.assignedDate && t.key === r.key
        );
        if (idx >= 0) db.tillReports[idx] = r;
        else db.tillReports.push(r);
      }
      return empty(res, 200);
    }
    if (apiPath === '/z-data/status' && method === 'GET') {
      const storeId = Number(query.get('storeId') || 1);
      return json(res, 200, {
        siteId: `SITE-${storeId}`,
        storeId,
        connected: true,
        connectedSinceUtc: '2026-12-09T00:00:00Z',
      });
    }
    if (apiPath === '/z-data/test' && method === 'GET') {
      const storeId = Number(query.get('storeId') || 1);
      return json(res, 200, {
        siteId: `SITE-${storeId}`,
        storeId,
        agentConnected: true,
        sqlQuerySucceeded: true,
        operation: 'ScriptTotals',
        rowCount: 14,
        fromDate: '2026-12-01',
        toDateExclusive: '2026-12-10',
        generatedUtc: new Date().toISOString(),
        elapsedMs: 42,
        message: 'Connected to Z-Office SQL Server and verified live read access.',
      });
    }
    if ((m = apiPath.match(/^\/z-data\/invoices\/(.+)$/)) && method === 'GET') {
      const invNo = decodeURIComponent(m[1]).toUpperCase();
      const hit = db.invoices.find((i) => i.invoiceNo.toUpperCase() === invNo);
      if (hit) {
        return json(res, 200, {
          rows: [{ invoiceNumber: hit.invoiceNo, receivedDate: hit.invoiceDate, supplierName: hit.supplierName, amountIncludingGst: hit.importedInvoiceAmount }],
        });
      }
      if (invNo === 'SYM-882411') {
        return json(res, 200, { rows: [{ invoiceNumber: 'SYM-882411', receivedDate: '2026-12-08', supplierName: 'Symbion Pharmacy Services', amountIncludingGst: 1285.4 }] });
      }
      return json(res, 200, { rows: [] });
    }

    // ---- Account Payments & Contacts ----
    if (apiPath === '/account-payment-contacts' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      return json(res, 200, db.paymentContacts.filter((c) => c.storeID === storeId));
    }
    if (apiPath === '/account-payment-contacts' && method === 'POST') {
      const c = parseJson();
      db.paymentContacts.push({ ...c, contactID: db.nextIds.contact++ });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/account-payment-contacts\/(\d+)$/)) && method === 'PUT') {
      const id = Number(m[1]);
      const c = parseJson();
      const idx = db.paymentContacts.findIndex((x) => x.contactID === id);
      if (idx >= 0) db.paymentContacts[idx] = { ...db.paymentContacts[idx], ...c, contactID: id };
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/account-payment-contacts\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.paymentContacts = db.paymentContacts.filter((x) => x.contactID !== id);
      return empty(res, 200);
    }
    if (apiPath === '/account-payments' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const ym = query.get('yearMonth') || '';
      return json(
        res,
        200,
        db.accountPayments.filter((p) => p.storeID === storeId && p.invDate.startsWith(ym))
      );
    }
    if (apiPath === '/account-payments/total' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const ym = query.get('yearMonth') || '';
      const type = query.get('type') || 'OTHER';
      const rows = db.accountPayments.filter((p) => p.storeID === storeId && p.invDate.startsWith(ym));
      let sum = 0;
      for (const r of rows) {
        const lower = r.contactName.toLowerCase();
        if (type === 'CPA' && lower.includes('6cpa')) sum += r.unitAmount;
        else if (type === 'TAC' && (lower.includes('lantern') || lower.includes('tac'))) sum += r.unitAmount;
        else if (type === 'OTHER' && !lower.includes('6cpa') && !lower.includes('lantern') && !lower.includes('tac')) sum += r.unitAmount;
      }
      return json(res, 200, Number(sum.toFixed(2)));
    }
    if (apiPath === '/account-payments' && method === 'POST') {
      const p = parseJson();
      if (db.accountPayments.some((x) => x.storeID === p.storeID && x.invoiceNumber === p.invoiceNumber)) {
        return json(res, 409, { message: 'Duplicate invoice number for this store' });
      }
      db.accountPayments.push(p);
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/account-payments\/(\d+)\/(.+)$/)) && method === 'DELETE') {
      const storeId = Number(m[1]);
      const invNo = decodeURIComponent(m[2]);
      db.accountPayments = db.accountPayments.filter((x) => !(x.storeID === storeId && x.invoiceNumber === invNo));
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/account-payments\/(.+)$/)) && method === 'PUT') {
      const origInv = decodeURIComponent(m[1]);
      const p = parseJson();
      if (
        p.invoiceNumber !== origInv &&
        db.accountPayments.some((x) => x.storeID === p.storeID && x.invoiceNumber === p.invoiceNumber)
      ) {
        return json(res, 409, { message: 'Duplicate invoice number for this store' });
      }
      const idx = db.accountPayments.findIndex((x) => x.storeID === p.storeID && x.invoiceNumber === origInv);
      if (idx === -1) return json(res, 404, { message: 'Payment not found' });
      db.accountPayments[idx] = p;
      return empty(res, 200);
    }

    // ---- Invoices, Suppliers, Credits ----
    if (apiPath === '/invoice-suppliers' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      return json(res, 200, db.invoiceSuppliers.filter((s) => s.storeID === storeId));
    }
    if (apiPath === '/invoice-suppliers' && method === 'POST') {
      const s = parseJson();
      db.invoiceSuppliers.push({ contactID: db.nextIds.supplier++, supplierName: s.supplierName, storeID: s.storeID });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/invoice-suppliers\/(\d+)$/)) && method === 'PUT') {
      const id = Number(m[1]);
      const s = parseJson();
      const idx = db.invoiceSuppliers.findIndex((x) => x.contactID === id);
      if (idx >= 0) db.invoiceSuppliers[idx] = { ...db.invoiceSuppliers[idx], ...s, contactID: id };
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/invoice-suppliers\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.invoiceSuppliers = db.invoiceSuppliers.filter((x) => x.contactID !== id);
      return empty(res, 200);
    }
    if ((apiPath === '/invoices/reconciliation/table-data' || apiPath === '/invoices/table-data' || apiPath === '/invoices') && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const ym = query.get('yearMonth') || '';
      return json(res, 200, db.invoices.filter((i) => i.storeID === storeId && (!ym || i.invoiceDate.startsWith(ym))));
    }
    if (apiPath === '/invoices/total' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const ym = query.get('yearMonth') || '';
      const total = db.invoices
        .filter((i) => i.storeID === storeId && i.invoiceDate.startsWith(ym))
        .reduce((a, b) => a + b.totalAfterCredits, 0);
      return json(res, 200, Number(total.toFixed(2)));
    }
    if (apiPath === '/invoices/check-duplicate' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const supplierId = Number(query.get('supplierId'));
      const invId = (query.get('invoiceId') || '').toLowerCase();
      return json(
        res,
        200,
        db.invoices.some((i) => i.storeID === storeId && i.supplierID === supplierId && i.invoiceNo.toLowerCase() === invId)
      );
    }
    if (apiPath === '/invoices' && method === 'POST') {
      const inv = parseJson();
      db.invoices.push({ ...inv, variance: Number((inv.unitAmount - (inv.importedInvoiceAmount || 0)).toFixed(2)), totalAfterCredits: Number((inv.unitAmount - (inv.credits || 0)).toFixed(2)), invoiceExists: true });
      return empty(res, 200);
    }
    if (apiPath === '/invoices/import-data' && method === 'POST') {
      return empty(res, 200);
    }
    if (
      (apiPath.startsWith('/invoices/reconciliation/') || apiPath === '/credits/reconciliation/refresh') &&
      method === 'POST'
    ) {
      const body = parseJson();
      const rows = Array.isArray(body) ? body : [body];
      const out = rows.map((r) => {
        const known =
          r.invoiceNo === 'SYM-882411'
            ? 1285.4
            : r.invoiceNo === 'CH2-77299'
              ? 650.0
              : db.invoices.find((i) => i.invoiceNo === r.invoiceNo)?.importedInvoiceAmount ?? null;
        return known === null
          ? null
          : {
              supplierName: r.supplierName === 'CH2' ? 'Clifford Hallam Healthcare' : r.supplierName,
              storeID: Number(query.get('storeId') || 1),
              supplierID: 1,
              invoiceNo: r.invoiceNo,
              invoiceDate: r.invoiceDate || '2026-12-08',
              dueDate: r.dueDate,
              description: 'pharmacy stock',
              quantity: 1,
              unitAmount: Math.abs(r.amountCents) / 100,
              importedInvoiceAmount: known,
              variance: 0,
              credits: 0,
              totalAfterCredits: known,
              notes: '',
              invoiceExists: false,
              importExists: true,
              creditExists: false,
              reconciliationType: r.documentType,
            };
      }).filter(Boolean);
      return json(res, 200, out);
    }
    if ((m = apiPath.match(/^\/invoices\/(.+)$/)) && method === 'GET') {
      const invNo = decodeURIComponent(m[1]).toLowerCase();
      return json(res, 200, db.invoices.find((i) => i.invoiceNo.toLowerCase() === invNo) || null);
    }
    if ((m = apiPath.match(/^\/invoices\/(.+)$/)) && method === 'PUT') {
      const orig = decodeURIComponent(m[1]);
      const storeId = Number(query.get('storeId'));
      const supplierId = Number(query.get('supplierId'));
      const inv = parseJson();
      const idx = db.invoices.findIndex((i) => i.storeID === storeId && i.supplierID === supplierId && i.invoiceNo === orig);
      if (idx >= 0) db.invoices[idx] = { ...db.invoices[idx], ...inv };
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/invoices\/(.+)$/)) && method === 'DELETE') {
      const invNo = decodeURIComponent(m[1]);
      const storeId = Number(query.get('storeId'));
      const supplierId = Number(query.get('supplierId'));
      db.invoices = db.invoices.filter((i) => !(i.storeID === storeId && i.supplierID === supplierId && i.invoiceNo === invNo));
      return empty(res, 200);
    }

    // ---- Credits ----
    if ((apiPath === '/credits/reconciliation/table-data' || apiPath === '/credits') && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const ym = query.get('yearMonth') || '';
      const onlyAlpha = apiPath === '/credits';
      return json(
        res,
        200,
        db.credits.filter(
          (c) => c.storeID === storeId && c.creditDate.startsWith(ym) && (!onlyAlpha || !c.readOnly)
        )
      );
    }
    if (apiPath === '/credits' && method === 'POST') {
      const c = parseJson();
      db.credits.push({ ...c, creditID: db.nextIds.credit++, sourceSystem: 'ALPHA', readOnly: false });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/credits\/(\d+)$/)) && method === 'PUT') {
      const id = Number(m[1]);
      const c = parseJson();
      const idx = db.credits.findIndex((x) => x.creditID === id);
      if (idx >= 0) db.credits[idx] = { ...db.credits[idx], ...c, creditID: id };
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/credits\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.credits = db.credits.filter((x) => x.creditID !== id);
      return empty(res, 200);
    }

    // ---- BAS / Budget / Targets ----
    if (apiPath === '/bas-checker' && method === 'GET') {
      const key = `${query.get('storeId')}:${query.get('yearMonth')}`;
      return json(res, 200, db.basRecords[key] || null);
    }
    if (apiPath === '/bas-checker' && method === 'POST') {
      const b = parseJson();
      db.basRecords[`${b.storeID}:${b.date.slice(0, 7)}`] = b;
      return empty(res, 200);
    }
    if (apiPath === '/budget-expenses' && method === 'GET') {
      const key = `${query.get('storeId')}:${query.get('yearMonth')}`;
      return json(res, 200, db.budgetRecords[key] || null);
    }
    if (apiPath === '/budget-expenses' && method === 'POST') {
      const b = parseJson();
      db.budgetRecords[`${b.storeID}:${b.date.slice(0, 7)}`] = b;
      return empty(res, 200);
    }
    if (apiPath === '/targets' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const ym = query.get('yearMonth') || '';
      return json(res, 200, db.targets.filter((t) => t.storeID === storeId && t.date.startsWith(ym)));
    }
    if (apiPath === '/targets' && method === 'POST') {
      const t = parseJson();
      const idx = db.targets.findIndex(
        (x) => x.storeID === t.storeID && x.date === t.date && x.targetName === t.targetName
      );
      if (idx >= 0) db.targets[idx] = t;
      else db.targets.push(t);
      return empty(res, 200);
    }
    if (apiPath === '/targets/targets-by-key' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const key = query.get('key');
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      return json(
        res,
        200,
        db.targets.filter(
          (t) =>
            t.storeID === storeId &&
            t.targetName === key &&
            (!start || t.date >= start) &&
            (!end || t.date <= end)
        )
      );
    }

    // ---- Roster & Leave ----
    if (apiPath === '/roster/shifts' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      return json(res, 200, db.shifts.filter((s) => s.storeID === storeId));
    }
    if (apiPath === '/roster/shifts' && method === 'POST') {
      const s = parseJson();
      const u = db.users.find((x) => x.userID === s.userID);
      db.shifts.push({
        ...s,
        shiftID: db.nextIds.shift++,
        first_name: u?.first_name,
        last_name: u?.last_name,
        nickname: u?.nickname,
        role: u?.role,
        profileBG: u?.bgColour,
        profileText: u?.textColour,
      });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/roster\/shifts\/(\d+)\/end-date$/)) && method === 'PUT') {
      const id = Number(m[1]);
      const s = db.shifts.find((x) => x.shiftID === id);
      if (s) s.shiftEndDate = query.get('endDate');
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/roster\/shifts\/(\d+)$/)) && method === 'PUT') {
      const id = Number(m[1]);
      const s = parseJson();
      const u = db.users.find((x) => x.userID === s.userID);
      const idx = db.shifts.findIndex((x) => x.shiftID === id);
      if (idx >= 0) {
        db.shifts[idx] = {
          ...db.shifts[idx],
          ...s,
          shiftID: id,
          first_name: u?.first_name ?? db.shifts[idx].first_name,
          last_name: u?.last_name ?? db.shifts[idx].last_name,
          nickname: u?.nickname ?? db.shifts[idx].nickname,
          role: u?.role ?? db.shifts[idx].role,
          profileBG: u?.bgColour ?? db.shifts[idx].profileBG,
          profileText: u?.textColour ?? db.shifts[idx].profileText,
        };
      }
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/roster\/shifts\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.shifts = db.shifts.filter((x) => x.shiftID !== id);
      return empty(res, 200);
    }
    if (apiPath === '/roster/shift-modifications' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      return json(res, 200, db.shiftModifications.filter((x) => x.storeID === storeId));
    }
    if (apiPath === '/roster/shift-modifications' && method === 'POST') {
      const mod = parseJson();
      const u = db.users.find((x) => x.userID === mod.userID);
      db.shiftModifications.push({
        ...mod,
        first_name: u?.first_name,
        last_name: u?.last_name,
        nickname: u?.nickname,
        role: u?.role,
        profileBG: u?.bgColour,
        profileText: u?.textColour,
      });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/roster\/shift-modifications\/(\d+)\/cutoff$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      const cutoff = query.get('cutoffDate') || '';
      db.shiftModifications = db.shiftModifications.filter(
        (x) => !(x.shiftID === id && (x.originalDate || '') > cutoff)
      );
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/roster\/shift-modifications\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.shiftModifications = db.shiftModifications.filter((x) => x.shiftID !== id);
      return empty(res, 200);
    }
    if (apiPath === '/roster/special-dates' && method === 'GET') {
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      return json(res, 200, db.specialDates.filter((d) => d.eventDate >= start && d.eventDate <= end));
    }
    if (apiPath === '/roster/special-date' && (method === 'POST' || method === 'PUT')) {
      const sd = parseJson();
      const idx = db.specialDates.findIndex((x) => x.eventDate === sd.eventDate);
      if (idx >= 0) db.specialDates[idx] = { ...db.specialDates[idx], ...sd };
      else db.specialDates.push({ ...sd, eventID: db.nextIds.event++ });
      return empty(res, 200);
    }
    if (apiPath === '/leave' && method === 'GET') {
      const storeId = Number(query.get('storeId'));
      const start = query.get('startDate') || '';
      const end = query.get('endDate') || '';
      return json(
        res,
        200,
        db.leaves.filter(
          (l) => l.storeID === storeId && l.toDate.slice(0, 10) >= start && l.fromDate.slice(0, 10) <= end
        )
      );
    }
    if (apiPath === '/leave' && method === 'POST') {
      const l = parseJson();
      const u = db.users.find((x) => x.userID === l.userID);
      db.leaves.push({
        ...l,
        leaveID: db.nextIds.leave++,
        employeeFirstName: u?.first_name || l.employeeFirstName || '',
        employeeLastName: u?.last_name || l.employeeLastName || '',
        employeeRole: u?.role || l.employeeRole || '',
      });
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/leave\/(\d+)$/)) && method === 'PUT') {
      const id = Number(m[1]);
      const l = parseJson();
      const idx = db.leaves.findIndex((x) => x.leaveID === id);
      if (idx >= 0) db.leaves[idx] = { ...db.leaves[idx], ...l, leaveID: id };
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/leave\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.leaves = db.leaves.filter((x) => x.leaveID !== id);
      return empty(res, 200);
    }

    // ---- Document AI ----
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/drive\/status$/)) && method === 'GET') {
      return json(res, 200, db.driveStatus);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/drive\/connect$/)) && method === 'POST') {
      db.driveStatus.connected = true;
      db.driveStatus.account = 'pharmacy.docs@rainbowhealth.com.au';
      return json(res, 200, { authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?mock=1' });
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/drive$/)) && method === 'DELETE') {
      db.driveStatus.connected = false;
      db.driveStatus.account = null;
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/drive\/folders$/)) && method === 'GET') {
      const parent = query.get('parentId');
      if (!parent) {
        return json(res, 200, [
          { id: 'fld-inv', name: 'Invoices 2026' },
          { id: 'fld-stmt', name: 'Supplier Statements' },
          { id: 'fld-arch', name: 'Archive FY2026' },
        ]);
      }
      return json(res, 200, [{ id: `${parent}-sub`, name: 'December 2026' }]);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/drive\/watch-folders$/)) && method === 'GET') {
      return json(res, 200, db.watchFolders);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/drive\/watch-folders$/)) && method === 'PUT') {
      const inputs = parseJson() || [];
      db.watchFolders = inputs.map((f, i) => ({ id: i + 1, ...f }));
      return json(res, 200, db.watchFolders);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/schedule$/)) && method === 'GET') {
      return json(res, 200, db.schedule);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/schedule$/)) && method === 'PUT') {
      const s = parseJson();
      db.schedule.enabled = Boolean(s.enabled);
      db.schedule.intervalMinutes = Number(s.intervalMinutes);
      db.schedule.nextRunAt = s.enabled ? new Date(Date.now() + s.intervalMinutes * 60_000).toISOString() : null;
      return json(res, 200, db.schedule);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/scan-now$/)) && method === 'POST') {
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/stores\/(\d+)\/review-queue$/)) && method === 'GET') {
      return json(
        res,
        200,
        db.batches.filter((b) => b.batch.status !== 'COMPLETED' && b.batch.status !== 'DISMISSED').map((b) => b.batch)
      );
    }
    if ((m = apiPath.match(/^\/document-ai\/review-batches\/(\d+)$/)) && method === 'GET') {
      const id = Number(m[1]);
      const found = db.batches.find((b) => b.batch.id === id);
      if (!found) return json(res, 404, { message: 'Batch not found' });
      return json(res, 200, found);
    }
    if ((m = apiPath.match(/^\/document-ai\/review-batches\/(\d+)\/statement-comparison$/)) && method === 'GET') {
      const enteredInvoices = [
        ...db.invoices.map((inv, idx) => ({
          documentId: 501,
          rowIndex: idx,
          notes: inv.notes || '',
          values: {
            sourceFile: `${inv.invoiceNo}.pdf`,
            supplierName: inv.supplierName,
            invoiceNo: inv.invoiceNo,
            invoiceDate: inv.invoiceDate,
            dueDate: inv.dueDate,
            documentType: 'INVOICE',
            amountCents: Math.round(inv.unitAmount * 100),
            fieldConfidences: { supplier: 1, reference: 1, date: 1, type: 1, amount: 1 },
          },
        })),
        ...db.credits
          .filter((c) => !c.readOnly)
          .map((c, idx) => ({
            documentId: 0,
            rowIndex: idx,
            notes: c.notes || '',
            values: {
              sourceFile: '',
              supplierName: c.supplierName,
              invoiceNo: c.creditNo,
              invoiceDate: c.creditDate,
              dueDate: null,
              documentType: 'CREDIT',
              amountCents: -Math.round(Math.abs(c.creditAmount) * 100),
              fieldConfidences: { supplier: 1, reference: 1, date: 1, type: 1, amount: 1 },
            },
          })),
      ];
      return json(res, 200, {
        enteredRows: enteredInvoices.map((e) => e.values),
        pendingDocuments: 0,
        enteredInvoices,
      });
    }
    if ((m = apiPath.match(/^\/document-ai\/review-documents\/(\d+)\/pdf$/)) && method === 'GET') {
      const docId = Number(m[1]);
      const buf = db.pdfBuffers[docId] || db.pdfBuffers[501];
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      res.end(buf);
      return;
    }
    if ((m = apiPath.match(/^\/document-ai\/review-batches\/(\d+)\/(complete|complete-statement)$/)) && method === 'POST') {
      const id = Number(m[1]);
      const found = db.batches.find((b) => b.batch.id === id);
      if (found) found.batch.status = 'COMPLETED';
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/review-batches\/(\d+)\/(retry|rescan)$/)) && method === 'POST') {
      const id = Number(m[1]);
      const found = db.batches.find((b) => b.batch.id === id);
      if (found) found.batch.status = 'REVIEW_REQUIRED';
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/review-batches\/(\d+)\/dismiss$/)) && method === 'POST') {
      const id = Number(m[1]);
      const found = db.batches.find((b) => b.batch.id === id);
      if (found) found.batch.status = 'DISMISSED';
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/review-batches\/(\d+)$/)) && method === 'DELETE') {
      const id = Number(m[1]);
      db.batches = db.batches.filter((b) => b.batch.id !== id);
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/review-documents\/(\d+)\/(dismiss|rescan)$/)) && method === 'POST') {
      const docId = Number(m[1]);
      const action = m[2];
      if (action === 'dismiss') {
        for (const b of db.batches) {
          b.documents = b.documents.filter((d) => d.id !== docId);
          b.batch.documentCount = b.documents.length;
        }
      }
      return empty(res, 200);
    }
    if ((m = apiPath.match(/^\/document-ai\/review-documents\/(\d+)$/)) && method === 'DELETE') {
      const docId = Number(m[1]);
      for (const b of db.batches) {
        b.documents = b.documents.filter((d) => d.id !== docId);
        b.batch.documentCount = b.documents.length;
      }
      return empty(res, 200);
    }

    return json(res, 404, { message: `Unhandled mock endpoint: ${method} ${apiPath}` });
  };
}
